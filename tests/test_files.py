"""Fichiers, système de fichiers de Python, commandes « ! » et input()."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "Cours"
def write(rel, data): f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
CELLS = ["import pandas as pd; pd.read_csv('data/ventes.csv').shape", "!ls", "!cat data/ventes.csv", "nom = input('Votre nom ? ')\nprint('Bonjour', nom)",
         "pd.DataFrame({'z': [1, 2]}).to_csv('resultat.csv', index=False)", "f = !ls *.csv\nprint(f, open('../Cours/resultat.csv').read().split())", "!foo", "import outils; outils.v",
         "import getpass; len(getpass.getpass())", "input('attente')"]
write("TP.ipynb", notebook(*[("code", c) for c in CELLS])); write("Autre.ipynb", notebook(("code", "!ls\n!head -n 1 resultat.csv")))
write("data/ventes.csv", b"a,b\n1,2\n3,4\n"); write("outils.py", b"v = 'module'"); write("data/gros.bin", os.urandom(3_000_000)); write("solution.csv", b"secret"); (root / "images").mkdir(); (root / "images/brut").mkdir(); write("binaires/seul.bin", b"\0")

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url)
    choose_dir(prof, root)
    prof.get_by_role("button", name="Ajouter", exact=True).click(); prof.get_by_role("menuitem", name="Importer un répertoire…").click()
    expect(prof.locator(".notice")).to_contain_text("7 fichiers ajoutés", timeout=10_000)
    top = root.name; got = prof.locator(".folder-name .label").all_inner_texts(); assert got == [top, top + "/binaires", top + "/data", top + "/images", top + "/images/brut"], got  # tous, même vides ou sans texte
    prof.get_by_role("button", name="Distribuer, rien de distribué").click(); box = lambda t: prof.locator(".checklist label", has_text=t).locator("input"); send = prof.get_by_role("button", name="Envoyer")
    assert prof.locator(".checklist input:checked").count() == 0 and send.is_disabled()  # rien n'est coché d'avance
    box("TP").check(); assert prof.locator(".checklist input:checked").count() == 1, prof.locator(".checklist label:has(:checked)").all_inner_texts()  # cocher un fichier n'en coche aucun autre
    prof.get_by_label("Tout sélectionner").check(); box("solution.csv").uncheck(); box("seul.bin").uncheck(); expect(prof.locator(".check-all small")).to_have_text("5 sur 7")
    prof.get_by_role("button", name="Envoyer").click(); prof.get_by_role("button", name="Distribuer, 5 fichiers distribués", exact=True).wait_for()
    alice = new_page(browser, "Alice", problems)
    alice.goto(prof.locator("[data-invite]").get_attribute("data-invite"))
    alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000)
    side(alice, "Mes notebooks"); arrived(alice, "gros.bin"); alice.locator(".item", has_text="ventes").wait_for()
    assert alice.locator(".item", has_text="solution").count() == 0
    step("données reçues par Alice, fichier réservé absent")
    alice.locator(".item", has_text="TP").click()
    out = lambda p, i: cell(p, i).locator(".outputs").inner_text().strip()
    def go(i, want, before=None):
        run(alice, i)
        if before: before()
        done(alice, i, 30_000); got = out(alice, i)
        print("ok " if want in got else "KO ", repr(CELLS[i][:42]), "->", repr(got[-170:]))
        if want not in got: problems.append(CELLS[i])
    go(0, "(2, 2)"); go(1, "outils.py"); assert "TP.ipynb" in out(alice, 1) and "data/" in out(alice, 1); go(2, "3,4")
    def reply(text, by=alice):
        field = cell(by, 3 if by is not alice else 3).locator(".prompt input"); field.wait_for(timeout=10_000); field.fill(text); field.press("Enter")
    go(3, "Bonjour Zoé", lambda: reply("Zoé"))
    go(4, ""); go(5, "['resultat.csv']" if False else "resultat.csv"); go(6, "command not available"); go(7, "module")
    def secret():
        f = cell(alice, 8).locator(".prompt input[type=password]"); f.wait_for(); f.fill("abcd"); f.press("Enter")
    go(8, "4", secret); assert "abcd" not in out(alice, 8)
    # Le prof répond à la place d'Alice
    alice.locator(".cells .cell").nth(3).locator(".run").click()
    side(prof, "Apprenants"); prof.locator(".learner .item", has_text="TP").click()
    field = cell(prof, 3).locator(".prompt input"); field.wait_for(timeout=10_000)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/input.png")
    field.fill("du prof"); field.press("Enter")
    expect(cell(alice, 3).locator(".outputs")).to_contain_text("Bonjour du prof"); step("input() répondu à distance par le prof")
    run(alice, 9); cell(alice, 9).locator(".prompt input").wait_for(); alice.get_by_role("button", name="Arrêter le calcul").click()
    expect(cell(alice, 9).locator(".error-output")).to_contain_text("KeyboardInterrupt"); expect(cell(alice, 9).locator(".prompt input")).to_have_count(0)
    step("input() interruptible")
    # Fichier créé : visible dans un autre notebook et après rechargement
    alice.reload(); alice.locator(".item", has_text="Autre").click(); run(alice, 0); done(alice, 0, 40_000)
    print(repr(out(alice, 0))); assert "resultat.csv" in out(alice, 0) and out(alice, 0).endswith("z"); step("fichier créé conservé et partagé entre notebooks")
    if SHOTS: alice.screenshot(path=f"{SHOTS}/alice-files.png")
    print("problèmes :", problems); raise SystemExit(bool(problems))
