"""Fichiers Python : éditeur, exécution, imports entre fichiers, échanges de fichiers (texte, CSV, parquet) avec d'autres fichiers et des notebooks."""
import os
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)

A = """import pandas as pd
import matplotlib.pyplot as plt

def double(x):
    \"\"\"Le double de x.\"\"\"
    return 2 * x

if __name__ == "__main__":
    df = pd.DataFrame({"ville": ["Nice", "Été"], "n": [1, 2]})
    df.to_csv("t.csv", index=False)
    df.to_parquet("t.parquet")
    with open("t.txt", "w") as f:
        f.write("du texte")
    print("écrit par", __name__)
"""
B = """import a
import pandas as pd
print(a.double(21), __name__, __file__)
print(pd.read_csv("t.csv").n.sum(), pd.read_parquet("t.parquet").ville.tolist(), open("t.txt").read())
a.double(1)
"""
with site() as (browser, url):
    p = new_page(browser, "prof", problems); create_session(p, url); kb = p.keyboard
    editor = p.locator(".script .cm-content"); out = p.locator(".script .outputs"); cell_ = p.locator(".script .cell")
    def add(kind, name=None):
        p.get_by_role("button", name="Ajouter", exact=True).click(); p.get_by_role("menuitem", name=f"Nouveau {kind}…").click()
        if name: p.locator("dialog input").fill(name)
        else: name = p.locator("dialog input").input_value()
        p.get_by_role("button", name="Créer", exact=True).click(); return name
    def opened(name): expect(p.locator(".nb-head h2")).to_have_text(name)
    def put(code): editor.click(); kb.press("Control+a"); kb.press("Delete"); kb.insert_text(code); kb.press("Escape")
    def go(name): p.locator(".item .label").get_by_text(name, exact=True).click(); opened(name)
    def execute(press=None):
        press() if press else p.get_by_role("button", name="Exécuter", exact=True).click()
        p.wait_for_timeout(150); expect(p.locator(".kernel")).to_have_attribute("data-status", "idle", timeout=90_000); return out.inner_text().strip()

    add("fichier Python", "a"); opened("a.py")
    # Fichier vide : un clic n'importe où dans le cadre place le curseur sur la première ligne
    look = lambda sel: p.evaluate("""s => { const e = document.querySelector(s + ' .editor'), c = e.querySelector('.cm-content'), g = e.querySelector('.cm-gutters'), b = e.getBoundingClientRect(), v = (x, ...k) => k.map(n => getComputedStyle(x)[n]); return [b.right, v(e, 'backgroundColor', 'borderColor', 'borderRadius', 'boxShadow'), v(c, 'fontFamily', 'fontSize', 'lineHeight', 'minHeight'), v(g, 'display', 'color')] }""", sel)
    def anywhere(frame, body):
        b = p.locator(frame).bounding_box()
        for x, y in ((.5, .5), (.97, .97), (.03, .9), (.97, .03), (.012, .5)):
            p.locator(".nb-head h2").click(); p.mouse.click(b["x"] + b["width"] * x, b["y"] + b["height"] * y); kb.type("k"); got = p.locator(body).inner_text().strip(); check(f"Clic à {x:.0%}, {y:.0%} de {frame}", got == "k" and b["height"] > 200, (got, b)); kb.press("Backspace")
    anywhere(".script .cm-editor", ".script .cm-content")
    put(A)
    check("Coloration", editor.locator("span[class]").count() > 10)
    got = execute(); check("a.py s'exécute", got == "écrit par __main__", got); step("a.py exécuté")
    created = p.locator("#panel-notebooks > .folder:not(:has(.folder-name)) .label"); expect(created).to_have_count(4, timeout=10_000); got = sorted(created.all_inner_texts()); check("Fichiers créés à côté du script", got == ["a.py", "t.csv", "t.parquet", "t.txt"], got)
    if SHOTS: p.screenshot(path=f"{SHOTS}/script.png")
    add("fichier Python", "b.py"); opened("b.py"); put(B)
    got = execute(lambda: kb.press("Control+Enter"))
    check("b.py importe a.py et lit ses fichiers", got == "42 __main__ /formation/b.py\n3 ['Nice', 'Été'] du texte", got)  # sans la dernière valeur
    go("a.py"); put(A.replace("2 * x", "3 * x")); go("b.py"); got = execute(); check("a.py modifié : relu à l'exécution suivante", got.startswith("63 "), got); step("imports")

    # Complétion, signature, mise en forme
    editor.click(); kb.press("Control+a"); kb.press("Delete"); kb.insert_text("import a\na.dou"); p.wait_for_timeout(100); kb.type("b")
    got = labels(p, 30_000); check("Complétion de a. dans b.py", "double" in got, got)
    kb.press("Tab"); expect(editor).to_contain_text("a.double"); kb.type("("); sig = p.locator(".cm-signature"); sig.wait_for(timeout=8_000); check("Signature de a.double", "x" in sig.inner_text(), sig.inner_text()); kb.press("Escape"); kb.press("Escape")
    add("fichier Python", "c.py"); opened("c.py"); editor.click(); kb.insert_text("def triple(nombre): return 3 * nombre\nimport b"); kb.press("Escape"); go("b.py")
    editor.click(); kb.press("Control+a"); kb.press("Delete"); kb.insert_text("from c import tri"); p.wait_for_timeout(100); kb.type("p"); got = labels(p); check("Fichier ajouté ensuite : connu de la complétion", "triple" in got, got); kb.press("Escape")
    put("x=[1,2 ,3]\nprint( x )"); p.get_by_role("button", name="Mettre en forme").click(); expect(editor).to_contain_text("x = [1, 2, 3]")
    put("y=1"); cell_.focus(); kb.press("f"); expect(editor).to_contain_text("y = 1"); step("complétion et mise en forme")

    # Erreurs, sys.exit, input, arrêt, variables neuves
    put("print('avant')\nvieux = 1\n1/0"); got = execute(); check("Erreur avec sa ligne", "avant" in got and "ZeroDivisionError" in got and "b.py" in got and "1/0" in got and "kernel.py" not in got and "_run_script" not in got, got)
    put("print('vieux' in globals())"); got = execute(); check("Variables neuves", got == "False", got)
    put("def f(:"); got = execute(); check("Erreur de syntaxe", "SyntaxError" in got and "kernel" not in got, got)
    go("c.py"); put("def f(:"); go("b.py"); put("import c"); got = execute(); check("Faute dans un fichier importé", "SyntaxError" in got and "c.py" in got and "kernel.py" not in got, got)
    put("import sys\nprint(sys.argv)\nsys.exit('fini')"); got = execute(); check("sys.exit", "fini" in got and "SystemExit" not in got, got)
    put("import polars as pl\nprint(pl.read_parquet('t.parquet', use_pyarrow=True).shape)"); got = execute(); check("Autre librairie", "(2, 2)" in got, got)
    put("import matplotlib.pyplot as plt\nplt.plot([1, 2])\nplt.show()"); execute(); check("Figure", out.locator("img").count() == 1)
    put("print('Bonjour', input('Nom ? '))"); p.get_by_role("button", name="Exécuter", exact=True).click(); f = p.locator(".prompt input"); f.wait_for(); f.fill("Zoé"); f.press("Enter"); expect(out).to_contain_text("Bonjour Zoé")
    put("while True: pass"); p.get_by_role("button", name="Exécuter", exact=True).click(); p.wait_for_timeout(800); p.get_by_role("button", name="Arrêter le calcul").click(); expect(out).to_contain_text("KeyboardInterrupt", timeout=15_000); step("exécution")

    # Notebook et fichier texte
    add("notebook"); opened("Notebook 1"); nb = lambda i: cell(p, i).locator(".outputs").inner_text().strip()
    def book(i, code):
        cell(p, i).locator(".cm-content").click(); kb.press("Control+a"); kb.press("Delete"); kb.insert_text(code); kb.press("Control+Enter"); p.wait_for_timeout(150); done(p, i); return nb(i)
    got = book(0, "import a, pandas as pd\nprint(a.double(1), pd.read_csv('t.csv').shape, pd.read_parquet('t.parquet').shape, open('t.txt').read())"); check("Notebook : importe a.py et lit ses fichiers", got == "3 (2, 2) (2, 2) du texte", got)
    add("fichier texte", "notes"); opened("notes.txt"); anywhere(".text-file .cm-editor", ".text-file .cm-content"); p.locator(".text-file .cm-content").click(); writing = look(".text-file"); p.screenshot(path=f"{SHOTS}/text.png") if SHOTS else None
    go("a.py"); rest = look(".script"); editor.click(); check("Même apparence pendant la frappe", look(".script") == writing, (look(".script"), writing)); go("notes.txt"); check("Même apparence au repos", look(".text-file") == rest, (look(".text-file"), rest)); go("Notebook 1"); book_ = look(".cell"); check("Et que les notebooks", book_[0] == rest[0] and book_[1] == rest[1] and book_[2][:3] == rest[2][:3] and book_[3] == rest[3], (book_, rest)); go("notes.txt"); p.locator(".text-file .cm-content").click(); kb.type("tapé ici")
    go("Notebook 1"); got = book(0, "print(open('notes.txt').read()); open('notes.txt', 'a').write(', puis par Python'); open('nb.csv', 'w').write('k\\n7')"); check("Fichier texte lu", got.startswith("tapé ici"), got)
    go("notes.txt"); expect(p.locator(".text-file .cm-content")).to_have_text("tapé ici, puis par Python"); print("ok  Fichier texte modifié par Python : visible dans l'éditeur")
    go("a.py"); put("def double(x): return 'neuf'"); go("Notebook 1"); got = book(0, "import a; a.double(1)"); check("Notebook : a.py relu après modification", got == "'neuf'", got)
    go("b.py"); put("print(open('notes.txt').read(), open('nb.csv').read().split())"); got = execute(); check("Fichiers d'un notebook lus par b.py", got == "tapé ici, puis par Python ['k', '7']", got); step("notebook et texte")

    # Noms, renommage, suppression, rechargement, import depuis le disque
    add("fichier Python", "a.py"); opened("a (2).py"); act(p, "a (2).py", "Renommer (F2)"); p.locator(".rename").fill("outils"); kb.press("Enter"); opened("outils.py")
    act(p, "c.py", "Supprimer…"); go("b.py"); put("import os; print(sorted(os.listdir('.')))"); got = execute(); check("Renommés et supprimés : Python suit", "outils.py" in got and "a (2).py" not in got and "c.py" not in got, got)
    with p.expect_file_chooser() as fc: p.get_by_role("button", name="Ajouter", exact=True).click(); p.get_by_role("menuitem", name="Importer des fichiers…").click()
    fc.value.set_files([{"name": "importe.py", "mimeType": "text/plain", "buffer": "é = 1\r\nprint(é)\r\n".encode()}, {"name": "latin.py", "mimeType": "text/plain", "buffer": "# é".encode("latin-1")}])
    opened("importe.py"); expect(p.locator(".notice")).to_contain_text("1 fichier Python ajouté ; 1 fichier de données ajouté"); got = execute(); check("Fichier importé", got == "1", got)
    with p.expect_download() as dl: p.get_by_role("button", name="Télécharger (.py)").click()
    check("Téléchargé", dl.value.suggested_filename == "importe.py" and pathlib.Path(dl.value.path()).read_bytes().decode() == "é = 1\nprint(é)\n")
    p.reload(); go("b.py"); expect(editor).to_contain_text("os.listdir"); expect(out).to_contain_text("outils.py"); step("après rechargement")
    print("problèmes :", problems); raise SystemExit(bool(problems))
