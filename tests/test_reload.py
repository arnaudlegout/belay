"""Rechargement : chacun retrouve sa page comme il l'a laissée (onglet, fichier, endroit, curseur, répertoires repliés)."""
import os, re, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"; (root / "avancé").mkdir(parents=True)
PNG = __import__("base64").b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
LONG = [x for i in range(30) for x in (("markdown", f"## Partie {i}\n\nDu texte."), ("code", "\n".join(f"v{i}_{k} = {k}" for k in range(6))))]
(root / "a.ipynb").write_bytes(notebook(("code", "1"))); (root / "long.ipynb").write_bytes(notebook(*LONG)); (root / "outil.py").write_bytes(b"x = 1\ny = 2\n")
(root / "photo.png").write_bytes(PNG); (root / "gros.csv").write_bytes(b"".join(b"%d;ligne %d\n" % (k, k) for k in range(1_300_000))); (root / "avancé/fin.txt").write_bytes(b"bonjour")
for k in range(30): (root / f"z{k:02}.txt").write_bytes(b"z")

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url, "Recharger"); choose_dir(prof, root)
    asked = []; prof.on("download", lambda d: asked.append(d.suggested_filename))
    title = lambda p, name: expect(p.locator(".nb-head h2")).to_have_text(name, timeout=20_000)
    item = lambda p, name: p.locator(".panel:visible .item:not(.folder-name)").filter(has=p.locator(".label").get_by_text(name, exact=True))
    tab = lambda p: p.locator("[role=tab][aria-selected=true] span").first.inner_text()
    scroll = lambda p, where=".workspace": p.locator(where).evaluate("e => e.scrollTop")
    def reload(p, name): p.reload(); title(p, name); p.wait_for_timeout(700)
    prof.get_by_role("button", name="Ajouter", exact=True).click(); prof.get_by_role("menuitem", name="Importer un répertoire…").click(); title(prof, "a"); prof.wait_for_timeout(500)

    # Formateur : fichier, défilement, cellule en cours de frappe, puis en mode commande
    item(prof, "long").click(); title(prof, "long"); c = cell(prof, 41); c.scroll_into_view_if_needed(); c.locator(".cm-line").nth(3).click(); prof.keyboard.press("Home"); prof.keyboard.type("AB"); prof.wait_for_timeout(300); before = scroll(prof)
    reload(prof, "long"); check("Même endroit dans le notebook", before > 1000 and abs(scroll(prof) - before) < 4, (before, scroll(prof)))
    prof.keyboard.type("C"); check("Le curseur est resté en place", "ABCv20_3 = 3" in text(prof, 41), text(prof, 41))
    prof.keyboard.press("Escape"); reload(prof, "long"); check("Mode commande : même cellule", prof.evaluate("document.activeElement.dataset.cell") == cell(prof, 41).get_attribute("data-cell")); expect(prof.locator(".cell.selected")).to_have_count(1)
    cell(prof, 40).locator(".editor > *").dblclick(delay=80); prof.keyboard.press("Control+End"); prof.keyboard.type(" Suite"); reload(prof, "long"); prof.keyboard.type("."); check("Texte en cours de modification", "Du texte. Suite." in text(prof, 40), text(prof, 40))
    # Fichier Python, puis image
    item(prof, "outil.py").click(); title(prof, "outil.py"); prof.locator(".cm-line").nth(1).click(); prof.keyboard.press("End"); reload(prof, "outil.py"); prof.keyboard.type("5"); expect(prof.locator(".cm-line").nth(1)).to_have_text("y = 25")
    item(prof, "photo.png").click(); title(prof, "photo.png"); reload(prof, "photo.png"); expect(prof.locator(".picture img")).to_have_count(1)
    # Répertoire replié, et barre de gauche défilée
    prof.locator(".folder-name", has_text="avancé").click(); panel = "#panel-notebooks"; prof.locator(panel).evaluate("e => e.scrollTop = 300"); side_before = scroll(prof, panel)
    reload(prof, "photo.png"); check("Barre de gauche au même endroit", side_before > 100 and scroll(prof, panel) == side_before, (side_before, scroll(prof, panel))); expect(prof.locator(".folder-name", has_text="avancé")).to_have_attribute("aria-expanded", "false")
    # Un grand fichier attend un clic, même après deux rechargements
    item(prof, "gros.csv").click(); prof.locator("dialog").get_by_role("button", name="Ouvrir dans l’éditeur").click(); title(prof, "gros.csv"); prof.wait_for_timeout(1500)
    for _ in range(2): prof.reload(); expect(prof.locator(".workspace .empty")).to_contain_text("« gros.csv » est un grand fichier", timeout=20_000); expect(prof.locator("dialog")).to_have_count(0)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/reload_large.png")
    prof.locator(".workspace").get_by_role("button", name="Ouvrir…").click(); prof.locator("dialog").get_by_role("button", name="Ouvrir dans l’éditeur").click(); title(prof, "gros.csv"); step("formateur seul")

    # Apprenant : onglet « Formateur », fichier en direct, puis un des siens
    for name in ("a", "long", "photo.png"): act(prof, name, "Distribuer")
    act(prof, "outil.py", "Montrer en direct"); item(prof, "a").click(); title(prof, "a")
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); title(alice, "a"); arrived(alice, "photo.png")
    side(alice, "Formateur"); item(alice, "outil.py").click(timeout=20_000); title(alice, "outil.py"); reload(alice, "outil.py"); check("Apprenant : onglet « Formateur »", tab(alice) == "Formateur", tab(alice))
    side(alice, "Mes notebooks"); item(alice, "long").click(); title(alice, "long"); cell(alice, 31).scroll_into_view_if_needed(); alice.wait_for_timeout(300); before = scroll(alice); alice.locator(".folder-name", has_text="TP").click()
    reload(alice, "long"); check("Apprenant : même endroit", before > 500 and abs(scroll(alice) - before) < 4, (before, scroll(alice))); check("Apprenant : même onglet", tab(alice) == "Mes notebooks"); expect(alice.locator(".folder-name", has_text="TP")).to_have_attribute("aria-expanded", "false")
    expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000); alice.wait_for_timeout(1500); title(alice, "long"); step("apprenant")

    # Formateur dans le notebook d'un apprenant, puis « Voir chez tous »
    side(prof, "Apprenants"); prof.locator(".learner-name").click(); item(prof, "photo.png").click(); title(prof, "photo.png"); expect(prof.locator(".picture img")).to_have_count(1, timeout=15_000)
    reload(prof, "photo.png"); check("Formateur : onglet « Apprenants »", tab(prof) == "Apprenants", tab(prof)); expect(prof.locator(".learner-name")).to_have_attribute("aria-expanded", "true"); expect(prof.locator(".context")).to_contain_text("Copie de Alice")
    expect(prof.locator(".picture img")).to_have_count(1, timeout=45_000)  # l'image revient avec l'apprenant
    side(prof, "Notebooks"); act(prof, "long", "Voir chez tous"); title(prof, "long"); expect(prof.locator(".everyone button")).to_have_count(1); prof.locator(".workspace").evaluate("e => e.scrollTop = 900"); reload(prof, "long")
    expect(prof.locator(".everyone button")).to_have_attribute("aria-pressed", "true"); check("« Voir chez tous » au même endroit", abs(scroll(prof) - 900) < 4, scroll(prof))
    if SHOTS: prof.screenshot(path=f"{SHOTS}/reload_everyone.png")
    step("notebooks des apprenants")

    # Retirée puis acceptée à nouveau : même page ; un fichier retiré laisse la place au premier
    side(prof, "Apprenants"); expect(prof.locator(".present")).to_have_text("1/1", timeout=45_000); prof.get_by_role("button", name="Retirer Alice de la formation").click(); alice.get_by_role("button", name="Redemander l’accès").click(timeout=20_000)
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); title(alice, "long")
    side(prof, "Notebooks"); item(prof, "outil.py").click(); title(prof, "outil.py"); act(prof, "outil.py", "Supprimer…"); expect(prof.locator(".workspace .empty")).to_contain_text("supprimé"); reload(prof, "a")
    check("Rien ne s'est téléchargé", not asked, asked)
    print("problèmes :", problems); raise SystemExit(bool(problems))
