"""Complétion d'après le texte seul, sans que Python ait démarré : propositions, signatures, touches."""
import os
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else seen)
    if not ok: problems.append(label)

IMPORTS = "import numpy as np\nimport pandas as pd\nimport matplotlib.pyplot as plt\nimport seaborn as sns\nfrom sklearn.linear_model import LinearRegression\n%matplotlib inline\ndf = pd.read_csv('a.csv')"
CASES = [("df.", ["head", "groupby", "describe"], ["_mgr", "__doc__"]), ("df.head().", ["groupby"], []), ("df.groupby('v').mean().", ["head", "plot"], []), ("df['v'].str.", ["upper", "contains"], []),
    ("df[df.a > 3].", ["describe"], []), ("a = np.arange(6)\n(a + 1).resh", ["reshape"], []), ("fig, ax = plt.subplots()\nax.set_x", ["set_xlabel"], []), ("m = LinearRegression().fit([[1]], [1])\nm.", ["coef_", "predict"], []),
    ("df.sort_values(b", ["by="], []), ("df.sort_values('a', kind='", ["quicksort", "stable"], ["ascending="]), ("infos = {'cle_un': 1, 'cle_deux': 2}\ninfos['", ["cle_un", "cle_deux"], []), ("sns.boxp", ["boxplot"], []),
    ("import random\nrandom.cho", ["choice", "choices"], []), ("import nump", ["numpy"], []), ("from math import sq", ["sqrt"], []), ("def f(noms: list[str]):\n    for n in noms:\n        n.", ["upper"], []),
    ("class A:\n    def lire(self): return 1\n    def g(self):\n        self.", ["lire"], ["__init__"]), ("f'{df.", ["head"], []), ("(df\n  .dropna()\n  .", ["groupby"], []), ("total_ventes = 3\ntot", ["total_ventes"], []), ("s = 'é😀'; s.up", ["upper"], []),
    ("pri", ["print"], []), ("# pri", [], ["print"]), ("x = 'pri", [], ["print"]), ("def pri", [], ["print"]), ("x = 12.", [], ["real"])]

with site() as (browser, url):
    p = new_page(browser, "prof", problems); create_session(p, url)
    open_file(p, "C.ipynb", notebook(("code", IMPORTS), ("code", "")))
    kb = p.keyboard
    write(p, 1, "import sys\nsys."); check("import sys, puis sys.", "argv" in labels(p, 25_000)); step("première proposition, analyse chargée")
    check("Python n'a pas démarré", p.locator(".kernel").get_attribute("data-status") == "off", p.locator(".kernel").inner_text())
    completes(p, 1, CASES, check); step("propositions")
    write(p, 1, "df."); p.locator(".cm-completionLabel", has_text="groupby").wait_for(); got = labels(p); check("Les méthodes courantes d'abord", {"head", "groupby", "describe"} <= set(got[:30]), got[:30])
    write(p, 1, "df.gro"); labels(p); doc = p.locator(".cm-completionInfo .doc"); doc.wait_for(); check("Explication sans les variantes", doc.inner_text().startswith("Group"), doc.inner_text()[:80])
    if SHOTS: p.screenshot(path=f"{SHOTS}/complete.png")
    # Touches
    write(p, 1, "import sys\nsys.exi"); labels(p); p.locator(".cm-completionInfo .signature", has_text="exit(").wait_for(timeout=4_000)
    kb.press("Tab"); p.wait_for_timeout(200); check("Tab accepte", text(p, 1) == "import sys\nsys.exit", text(p, 1))
    write(p, 1, "import sys\nsys.exi"); labels(p); kb.press("Escape"); kb.press("Tab"); check("Tab demande la liste", "exit" in labels(p)); kb.press("Escape")
    write(p, 1, "x"); kb.press("Escape"); kb.press("Escape"); kb.press("Enter"); kb.press("Home"); kb.press("Tab"); check("Tab indente en début de ligne", text(p, 1) == "    x", repr(text(p, 1)))
    write(p, 1, "print"); labels(p); p.wait_for_timeout(200); kb.press("Enter"); kb.type("1"); check("Entrée après un mot complet", text(p, 1) == "print\n1", repr(text(p, 1)))
    # Parenthèses fermées d'office, et signature avec l'argument en cours
    write(p, 1, "df.sort_values("); check("Parenthèse fermée", text(p, 1) == "df.sort_values()", text(p, 1))
    now = p.locator(".cm-signature b"); expect(now).to_contain_text("by:", timeout=6_000)
    kb.type("'a', ascending=False"); expect(now).to_contain_text("ascending:", timeout=6_000); print("ok  Signature suivie")
    if SHOTS: p.screenshot(path=f"{SHOTS}/signature.png")
    kb.type(")"); expect(now).to_have_count(0); check("Parenthèse fermante sautée", text(p, 1) == "df.sort_values('a', ascending=False)", text(p, 1))
    kb.press("Backspace"); kb.type(", "); p.locator(".cm-signature").wait_for(); kb.press("Escape"); kb.press("Escape"); expect(p.locator(".cm-signature")).to_have_count(0); print("ok  Échap ferme la signature")
    write(p, 1, "df."); p.locator(".cm-completionLabel", has_text="groupby").wait_for(); print("   ordre :", labels(p)[:16])
    print("problèmes :", problems); raise SystemExit(bool(problems))
