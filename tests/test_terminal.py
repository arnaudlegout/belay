"""Terminal of a Python file: shell commands, rm with confirmation, python, ipython, pip, stop, history and completion."""
import os, re
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
with site() as (browser, url):
    p = new_page(browser, "prof", problems); create_session(p, url, "Terminal"); kb = p.keyboard
    def add(kind, name):
        p.get_by_role("button", name="Ajouter", exact=True).click(); p.get_by_role("menuitem", name=f"Nouveau {kind}…").click(); p.locator("dialog input").first.fill(name); p.get_by_role("button", name="Créer", exact=True).click(); expect(p.locator(".nb-head h2")).to_have_text(name, timeout=15_000)  # otherwise the text goes into the previous file
    sh = lambda line, **k: command(p, line, **k)
    def is_(line, wanted): got = sh(line); check(line, got == wanted, got)
    def has(line, *wanted): got = sh(line); check(line, all(w in got for w in wanted), got)
    ps = p.locator(".terminal-line .ps"); side_ = lambda: p.locator("#panel-notebooks .label").all_inner_texts(); typed = lambda: p.locator(".terminal-input .cm-content").inner_text().replace("\u200b", "").strip()
    def asks(text): expect(ps).to_have_text(re.compile(re.escape(text)), timeout=20_000)
    add("notebook", "nb"); add("fichier Python", "a.py"); p.locator(".script .cm-content").click(); kb.insert_text("import sys\nx = 42\nprint(sys.argv, __name__)\n")

    # Shell
    check("Un répertoire par défaut", ps.inner_text() == "formation $ ", ps.inner_text()); is_("ls", "a.py      nb.ipynb"); is_("mkdir TP", ""); check("mkdir se voit dans la barre", "TP" in side_(), side_())
    is_("cp a.py TP/b.py", ""); is_("touch 'TP/mon texte.txt' TP/c.csv", ""); is_("cd TP", ""); check("Invite", ps.inner_text() == "TP $ ", ps.inner_text()); is_("pwd", "/formation/TP"); is_("ls *.py", "b.py"); is_("ls -la", "d   -  ./\nd   -  ../\n-  44  b.py\n-   0  c.csv\n-   0  mon texte.txt")
    is_("echo un  \"deux  trois\" *.csv", "un deux  trois c.csv"); is_("head -n 1 b.py", "import sys"); is_("tail -1 b.py", "print(sys.argv, __name__)"); is_("grep -in SYS b.py", "1:import sys\n3:print(sys.argv, __name__)"); has("wc b.py", "3", "44 b.py"); has("tree ..", "├── a.py", "    ├── b.py"); has("cat ../nb.ipynb", '"cells"')
    is_("mv b.py d.py", ""); is_("mv d.py ..", ""); is_("cd ..", ""); check("mv se voit dans la barre", side_() == ["TP", "c.csv", "mon texte.txt", "a.py", "d.py", "nb"], side_()); is_("mv TP Exos", ""); is_("mv d.py d.txt", ""); check("Un .py renommé en .txt", "d.txt" in side_() and "Exos" in side_(), side_()); is_("cp -r Exos Copie", ""); check("cp -r", side_().count("c.csv") == 2, side_())
    # Clear refusals
    has("ls | wc", "one simple command"); has("ls -R", "invalid option '-R'", "Usage"); has("git status", "git: command not found"); has("a.py", "python a.py"); has("cd /etc", "outside of /formation"); has("cat rien", "cat: rien: No such file or directory"); has("cp Exos X", "-r not specified"); has("python rien.py", "No such file"); has("python -c 1", "not supported here"); has("rm a.py", "file of this terminal"); has("help", "ipython", "rm -f"); step("shell")
    # rm asks, rm -f does not
    sh("rm d.txt", wait=False); asks("rm: remove regular file 'd.txt'? (y/n)"); kb.type("n"); kb.press("Enter"); shell_ready(p); check("rm, non", "d.txt" in side_()); sh("rm d.txt", wait=False); asks("d.txt"); kb.press("Control+c"); shell_ready(p); check("rm, Ctrl+C", "d.txt" in side_()); sh("rm d.txt", wait=False); asks("d.txt"); kb.type("y"); kb.press("Enter"); shell_ready(p); check("rm, oui", "d.txt" not in side_())
    has("rm Copie", "rm -r"); sh("rm -r Copie", wait=False); asks("rm: remove directory 'Copie' and its contents (2 files)?"); kb.type("y"); kb.press("Enter"); shell_ready(p); check("rm -r", "Copie" not in side_(), side_()); is_("rm -f Exos/c.csv rien", ""); check("rm -f", "c.csv" not in side_(), side_()); step("rm")

    # Programs: a brand new Python each time
    is_("python a.py un 'deux trois'", "['a.py', 'un', 'deux trois'] __main__"); got = play(p); check("Bouton ▷", got == "['a.py'] __main__" and p.locator(".terminal-entry .typed").last.inner_text() == "formation $ python a.py", got)
    for name, code in {"sale.py": "import os, math, sys, builtins\nmath.pi = 3; builtins.sale = 1; os.environ['SALE'] = '1'; os.chdir('/tmp'); sys.path.append('/x')\nimport atexit; atexit.register(print, 'au revoir')", "propre.py": "import os, math, builtins\nprint(math.pi > 3, hasattr(builtins, 'sale'), 'SALE' in os.environ, os.getcwd())"}.items():
        add("fichier Python", name); p.locator(".script .cm-content").click(); kb.insert_text(code)
    is_("python sale.py", "au revoir"); is_("python propre.py", "True False False /formation"); p.locator(".item .label").get_by_text("a.py", exact=True).click(); expect(p.locator(".nb-head h2")).to_have_text("a.py"); check("Un terminal par fichier, retrouvé", p.locator(".terminal-log").inner_text().count("rm -f") == 2 and "sale.py" not in p.locator(".terminal-log").inner_text())
    is_("python --version", "Python 3.14.2"); step("programmes")
    # python -i and >>>
    sh("python -i a.py"); check("python -i garde les variables", sh("x + 1") == "43"); check("Invite >>>", ps.inner_text() == ">>> ")
    p.locator(".terminal-input .cm-content").click(); kb.type("for i in range(2):"); kb.press("Enter"); p.wait_for_timeout(300); kb.type("print(i)"); kb.press("Enter"); p.wait_for_timeout(300); kb.press("Enter"); p.wait_for_timeout(200); shell_ready(p); check("Bloc sur plusieurs lignes", printed(p).inner_text().strip() == "0\n1" and p.locator(".typed").last.inner_text().startswith(">>> for i in range(2):\n...     print(i)"), p.locator(".terminal-entry").last.inner_text())
    got = sh("1/0"); check("Erreur", got.startswith("Traceback") and "process.py" not in got and got.endswith("ZeroDivisionError: division by zero"), got); has("def f(:", "SyntaxError"); is_("x", "42")
    p.locator(".terminal-input .cm-content").click(); kb.insert_text("import math\nmath.sq"); kb.type("r"); got = labels(p, 15_000); check("Complétion", "sqrt" in got, got); kb.press("Escape"); kb.press("Control+c"); expect(p.locator(".terminal-input .cm-content")).to_have_text(re.compile(r"^\W*$"))
    sh("import time\nwhile True: time.sleep(.1)", wait=False); p.wait_for_timeout(300)
    if p.locator(".terminal-line").get_attribute("data-state") != "running": kb.press("Enter")
    expect(p.locator(".terminal-line")).to_have_attribute("data-state", "running"); p.wait_for_timeout(500); kb.press("Control+c"); shell_ready(p, 10_000); check("Ctrl+C garde l'interpréteur", "KeyboardInterrupt" in printed(p).inner_text() and sh("x") == "42", printed(p).inner_text()); kb.press("Control+d"); expect(ps).to_have_text("formation $ "); step("interpréteur Python")

    # A program that ignores Ctrl+C is stopped anyway
    add("fichier Python", "têtu.py"); p.locator(".script .cm-content").click(); kb.insert_text("while True:\n    try:\n        while True: pass\n    except KeyboardInterrupt: print('encore')"); kb.press("Control+Enter"); p.wait_for_timeout(2500); p.locator(".terminal-input .cm-content").click(); kb.press("Control+c"); expect(printed(p)).to_contain_text("encore", timeout=5_000); p.once("dialog", lambda d: None); p.get_by_role("button", name="Restart the terminal").click(); shell_ready(p); expect(p.locator(".terminal-entry")).to_have_count(0); step("arrêt")

    # IPython and pip
    p.locator(".item .label").get_by_text("a.py", exact=True).click(); got = sh("ipython"); check("Accueil d'IPython", re.fullmatch(r"Python 3\.14\.2 \(.+\) \[.+\]\nType 'copyright', 'credits' or 'license' for more information\nIPython [\d.]+ -- An enhanced Interactive Python\. Type '\?' for help\.", got), got); is_("%run a.py", "['a.py'] __main__"); is_("x + 1", "Out[2]: 43"); got = play(p); check("▷ dans IPython : %run", p.locator(".typed").last.inner_text() == "In [3]: %run a.py", p.locator(".typed").last.inner_text()); has("import pandas as pd; pd.DataFrame({'a': [1, 2]})", "   a\n0  1\n1  2"); check("Tableau en texte", p.locator(".terminal iframe").count() == 0); is_("!ls *.py", "a.py\npropre.py\nsale.py\ntêtu.py")
    sh("!rm propre.py", wait=False); asks("rm: remove regular file 'propre.py'?"); kb.type("y"); kb.press("Enter"); shell_ready(p); p.wait_for_timeout(400); check("rm dans IPython", "propre.py" not in side_(), side_()); sh("exit"); has("pip install cowsay", "Successfully installed cowsay"); has("pip list", "cowsay", "numpy", "seaborn"); got = sh("python"); check("Accueil de Python", re.fullmatch(r'Python 3\.14\.2 \(.+, .+ \d{4}, [\d:]+\) \[.+\] on emscripten\nType "help", "copyright", "credits" or "license" for more information\.', got), got); is_("import cowsay; cowsay.__name__", "'cowsay'"); sh("exit()"); step("IPython et pip")

    # History, completion of names, clearing, reload
    kb.press("ArrowUp"); check("↑ : dernière commande du shell", typed() == "python", typed()); kb.press("ArrowUp"); check("↑ ↑", typed() == "pip list", typed()); kb.press("ArrowDown"); kb.press("ArrowDown"); check("↓ : retour à la ligne vide", typed() == "", typed())
    kb.type("cat Ex"); kb.press("Tab"); p.wait_for_timeout(200); kb.press("Tab"); p.wait_for_timeout(200); check("Tab : chemin", typed() == 'cat "Exos/mon texte.txt"', typed()); kb.press("Control+c"); kb.type("ec"); kb.press("Tab"); p.wait_for_timeout(200); check("Tab : commande", typed() == "echo", typed()); kb.press("Control+c"); kb.type("tail -n 1 "); kb.press("Tab"); got = labels(p); check("Tab : liste", "sale.py" in got and "Exos/" in got, got); kb.press("Escape"); kb.press("Control+c")
    if SHOTS: p.screenshot(path=f"{SHOTS}/terminal.png")
    # Two tiles of the same width; the space between them is the handle
    box = lambda s: p.locator(s).bounding_box(); grip = p.get_by_role("separator", name="Terminal height"); editor, term = box(".script"), box(".terminal"); check("Deux tuiles alignées, séparées", abs(editor["x"] - term["x"]) < 1 and abs(editor["width"] - term["width"]) < 1 and term["y"] - editor["y"] - editor["height"] == 8, (editor, term))
    b = grip.bounding_box(); x, y = b["x"] + 40, b["y"] + b["height"] / 2; p.mouse.move(x, y); p.mouse.down(); p.mouse.move(x, y - 80, steps=4); p.mouse.up(); check("La poignée agrandit le terminal", abs(box(".terminal")["height"] - term["height"] - 80) < 2, box(".terminal")); grip.dblclick(); check("Un double-clic rétablit la hauteur", abs(box(".terminal")["height"] - term["height"]) < 2, box(".terminal"))
    p.locator(".terminal-input .cm-content").click(); kb.press("Control+l"); expect(p.locator(".terminal-entry")).to_have_count(0); sh("echo gardé"); sh("python"); p.reload(); expect(p.locator(".terminal-log")).to_contain_text("gardé", timeout=20_000); expect(ps).to_have_text("formation $ "); check("Après rechargement : le texte reste, l'historique aussi", "echo gardé" in sh("history")); check("Le curseur revient dans le terminal", p.evaluate("Boolean(document.activeElement.closest('.terminal'))"))
    p.get_by_role("button", name="Hide the terminal").click(); expect(p.locator(".terminal-screen")).to_be_hidden(); p.reload(); expect(p.locator(".nb-head h2")).to_have_text("a.py"); expect(p.locator(".terminal-screen")).to_be_hidden(); got = play(p); check("▷ déplie le terminal", "__main__" in got and p.locator(".terminal-screen").is_visible(), got); step("écran")
    p.locator(".item .label").get_by_text("nb", exact=True).click(); expect(p.locator(".nb-head h2")).to_have_text("nb"); expect(p.locator(".terminal")).to_have_count(0)
    print("problèmes :", problems); raise SystemExit(bool(problems))
