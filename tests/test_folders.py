"""Répertoires : import, réimport, renommage, distribution groupée, corrigé réservé."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
tmp = tempfile.TemporaryDirectory()
root = pathlib.Path(tmp.name) / "Jour 1"
def write(rel, text):
    f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(notebook(("code", text)))
for i in (1, 2, 10): write(f"Exercice {i}.ipynb", f"n = {i}")
write("Corrigé.ipynb", "secret = 42"); write("bonus/Extra.ipynb", "e = 1"); write(".ipynb_checkpoints/Vieux.ipynb", "x")
(root / "ventes.csv").write_text("a,b")

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url)
    items = lambda p: [t.strip() for t in p.locator(".folder .item:not(.folder-name):not(.file):not([data-focus^='data/']) .label").all_inner_texts()]
    names = lambda p: p.locator(".folder-name .label").all_inner_texts()
    folder = lambda n: prof.locator(".folder", has=prof.locator(".folder-name .label", has_text=__import__("re").compile(f"^{n}$")))
    def import_dir():
        choose_dir(prof, root)
        prof.get_by_role("button", name="Ajouter").click(); prof.get_by_role("menuitem", name="Importer un répertoire…").click()
    import_dir()
    expect(prof.locator(".notice")).to_contain_text("5 notebooks ajoutés", timeout=10_000)
    step(f"{names(prof)} {items(prof)} | {prof.locator('.notice').inner_text()}")
    assert names(prof) == ["Jour 1", "Jour 1/bonus"] and items(prof) == ["Corrigé", "Exercice 1", "Exercice 2", "Exercice 10", "Extra"], items(prof)

    # Renommer, puis réimporter : même répertoire, seul le fichier changé est remplacé
    act(prof, "Jour 1", "Renommer (F2)")
    prof.locator(".rename").fill("Bases"); prof.keyboard.press("Enter")
    write("Exercice 2.ipynb", "n = 222"); import_dir()
    expect(prof.locator(".notice")).to_contain_text("1 fichier remplacé ; 5 fichiers déjà à jour")
    assert names(prof) == ["Bases", "Bases/bonus"], names(prof)
    step("renommage et réimport OK")

    # Plusieurs fichiers dans un répertoire créé à la main, puis déplacement
    prof.get_by_role("button", name="Ajouter").click(); prof.get_by_role("menuitem", name="Nouveau répertoire…").click()
    prof.locator("dialog input").fill("Projet"); prof.get_by_role("button", name="Créer").click()
    with prof.expect_file_chooser() as fc: act(prof, "Projet", "Importer des fichiers ici…")
    fc.value.set_files([{"name": f"P{i}.ipynb", "mimeType": "application/json", "buffer": notebook(("code", f"p = {i}"))} for i in (1, 2)])
    expect(folder("Projet").locator(".own")).to_have_count(3)
    act(prof, "Extra", "Déplacer vers…"); prof.get_by_role("menuitem", name="Projet").click()
    expect(folder("Projet").locator(".own")).to_have_count(4)
    step("import multiple et déplacement OK")

    # Distribuer tout le répertoire sauf le corrigé
    folder("Bases").get_by_role("button", name="Distribuer (5)…").click()
    prof.locator(".checklist label", has_text="Corrigé").locator("input").uncheck()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/dialog.png")
    prof.get_by_role("button", name="Envoyer").click()
    alice = new_page(browser, "Alice", problems)
    alice.goto(prof.locator("[data-invite]").get_attribute("data-invite"))
    alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000)
    alice.locator(".item", has_text="Exercice 10").wait_for(timeout=10_000); alice.wait_for_timeout(500)
    step(f"chez Alice : {names(alice)} {items(alice)}")
    assert names(alice) == ["Bases"] and items(alice) == ["Exercice 1", "Exercice 2", "Exercice 10"]

    # Montrer tout le répertoire en direct : le corrigé réservé est décoché d'office
    folder("Bases").get_by_role("button", name="En direct…").click()
    assert not prof.locator(".checklist label", has_text="Corrigé").locator("input").is_checked()
    every = prof.get_by_label("Tout sélectionner"); boxes = prof.locator(".checklist input"); ticked = lambda: sum(b.is_checked() for b in boxes.all())
    start = [b.is_checked() for b in boxes.all()]; assert every.evaluate("e => e.indeterminate") and not every.is_checked()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/choose.png")
    every.click(); assert ticked() == len(start) and every.is_checked(); expect(prof.locator(".check-all small")).to_have_text(f"{len(start)} sur {len(start)}")
    every.click(); assert ticked() == 0 and not every.is_checked()
    for b, on in zip(boxes.all(), start): b.set_checked(on)
    assert every.evaluate("e => e.indeterminate"); step("tout sélectionner, tout désélectionner OK")
    prof.get_by_role("button", name="Appliquer").click()
    expect(alice.locator("section", has_text="Notebooks du formateur").first.locator(".item")).to_have_count(3)
    assert "secret" not in alice.evaluate("document.body.innerText")

    # Le renommage suit chez l'apprenant, et l'état survit au rechargement
    look = "e => { const t = e.querySelector('.label, .rename'), r = t.getBoundingClientRect(), b = e.getBoundingClientRect(), s = getComputedStyle(t); return [s.fontSize, s.fontWeight, s.fontFamily, r.x, r.y, r.height, b.width, b.height].map(v => +v ? Math.round(v) : v) }"
    for row in (prof.locator(".folder-name").first, prof.locator(".own .item", has_text="Exercice 10")):  # renommer ne change ni la taille ni la place du texte
        row.click(); prof.wait_for_timeout(500); row.click(); prof.wait_for_timeout(500); before = row.evaluate(look); row.dblclick()
        after = prof.locator(".item:has(.rename)").evaluate(look); assert before == after, (before, after)
        if SHOTS: prof.screenshot(path=f"{SHOTS}/rename-{before[1]}.png")
        prof.keyboard.press("Escape"); prof.wait_for_timeout(500)
    step("renommage sur place, sans changement de taille")
    prof.locator(".folder-name").first.dblclick(); prof.locator(".rename").fill("Fondamentaux"); prof.keyboard.press("Enter")
    expect(alice.locator(".folder-name .label")).to_have_text("Fondamentaux")
    ex = lambda t: prof.locator(".own .item", has_text=t)
    ex("Exercice 10").click(); expect(prof.locator(".nb-head h2")).to_have_text("Exercice 10"); assert prof.locator(".rename").count() == 0
    prof.wait_for_timeout(500)
    ex("Exercice 10").dblclick(); prof.locator(".rename").fill("Synthèse"); prof.keyboard.press("Enter")
    expect(prof.locator(".nb-head h2")).to_have_text("Synthèse"); expect(alice.locator(".folder .item", has_text="Synthèse")).to_have_count(1)
    ex("Synthèse").click(); prof.wait_for_timeout(500); prof.keyboard.press("F2"); prof.locator(".rename").fill("raté"); prof.keyboard.press("Escape")
    ex("Synthèse").wait_for(); prof.wait_for_timeout(500); prof.keyboard.press("F2") if ex("Synthèse").evaluate("e => (e.focus(), 1)") else None
    prof.locator(".rename").fill("Exercice 1"); prof.keyboard.press("Enter"); expect(prof.locator(".notice")).to_contain_text("déjà pris")
    import_dir(); expect(prof.locator(".notice")).to_contain_text("déjà à jour"); assert ex("Exercice 10").count() == 0
    step("un clic ouvre, double-clic et F2 renomment, Échap annule, réimport après renommage OK")
    # Largeur de la barre de gauche : glisser, flèches, limites, rechargement, double-clic
    for p in (prof, alice):
        width = lambda: p.locator(".sidebar").evaluate("e => e.offsetWidth"); grip = p.locator(".resizer"); assert width() == 310
        def drag(to): b = grip.bounding_box(); x = b["x"] + 2; p.mouse.move(x, 500); p.mouse.down(); p.mouse.move(x + to - width(), 520, steps=5); p.mouse.up()
        drag(480); assert width() == 480, width()
        grip.press("ArrowRight"); assert width() == 500; p.reload(); p.locator(".folder-name").first.wait_for(); assert width() == 500
        if SHOTS: p.screenshot(path=f"{SHOTS}/wide-{'prof' if p is prof else 'alice'}.png")
        drag(20); assert width() == 220; drag(1300); assert width() == 816, width()
        grip.dblclick(); assert width() == 310; p.reload(); p.locator(".folder-name").first.wait_for(); assert width() == 310
    step("largeur de la barre de gauche OK"); expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000)
    prof.get_by_role("button", name="Voir tous").click()
    expect(prof.locator(".everyone button")).to_have_count(1); act(prof, "Exercice 2", "Voir chez tous")
    expect(cell(prof, 0)).to_contain_text("n = 222", timeout=10_000); expect(prof.locator(".context")).to_contain_text("Copie de Alice")
    # Renvoi pendant que les onglets sont ouverts : on suit le nouvel exemplaire, puis le retrait ferme les onglets
    write("Exercice 2.ipynb", "n = 333"); import_dir(); prof.locator(".own", has_text="Exercice 2").locator("small", has_text="modifié").wait_for(); act(prof, "Exercice 2", "Mettre à jour chez les apprenants")
    expect(cell(prof, 0)).to_contain_text("n = 333", timeout=10_000); expect(prof.locator(".context")).to_contain_text("Copie de Alice")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/folders.png"); alice.screenshot(path=f"{SHOTS}/alice-folders.png")
    prof.reload(); prof.locator(".folder-name").first.wait_for()
    assert names(prof) == ["Fondamentaux", "Fondamentaux/bonus", "Projet"], names(prof)
    assert prof.locator(".own", has_text="Corrigé").locator("small").inner_text() == "réservé"
    act(prof, "Projet", "Supprimer…"); expect(prof.locator(".folder-name")).to_have_count(2)
    step("en direct, renommage propagé, rechargement et suppression OK")
    print("erreurs JS :", problems)
