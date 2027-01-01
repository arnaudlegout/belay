"""Bouton « Ajouter » : même place et même menu chez le formateur et l'apprenant ; fichiers Python et texte distribués, montrés, ajoutés par l'apprenant."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"
def write(rel, data): f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
write("nb.ipynb", notebook(("code", "import outils, pkg.calc; outils.v + pkg.calc.w"))); write("outils.py", b"v = 1"); write("pkg/__init__.py", b""); write("pkg/calc.py", b"w = 10"); write("data/d.csv", b"a\n1\n")

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url); prof.get_by_label("Nom de la formation").fill("Py"); prof.get_by_role("button", name="Créer une formation préconfigurée").click(); prof.get_by_role("button", name="Créer la formation").click()
    prof.locator("[data-invite]").wait_for()
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); alice.locator(".item", has_text="mon_notebook").wait_for(timeout=20_000); side(alice, "Mes notebooks")
    plus = lambda p: p.get_by_role("button", name="Ajouter", exact=True)
    def menu(p): plus(p).click(); return p.locator(".menu button").evaluate_all("l => l.map(b => [b.ariaLabel, b.querySelector('.mark').className, b.querySelector('code')?.textContent ?? ''])")
    place = lambda p: p.evaluate("(() => { const [t, b] = ['.side-tabs', '.panel:not([hidden]) .add'].map(s => document.querySelector(s).getBoundingClientRect()); return [b.x, b.y - t.y, b.width, b.height] })()")  # sous les onglets : le formateur peut avoir un bandeau en haut
    a, b = place(prof), place(alice); check("Même place, même taille", a == b, (a, b))
    a, b = menu(prof), menu(alice); check("Même menu", a == b and len(a) == 6, (a, b)); check("Un pictogramme par type", len({m for _, m, _ in a}) == 6, a)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/add-prof.png"); alice.screenshot(path=f"{SHOTS}/add-alice.png")
    for p in (prof, alice): p.keyboard.press("Escape")
    step("menus")

    # Import par le formateur, distribution d'un notebook avec les fichiers Python dont il a besoin
    choose_dir(prof, root); act(prof, "Exos", "Importer un répertoire ici…"); expect(prof.locator(".notice")).to_contain_text("5 fichiers ajoutés", timeout=10_000)
    prof.get_by_role("button", name="Distribuer, ").click(); on = lambda: prof.locator(".checklist label.member:has(input:checked:not(:disabled)) .label, .checklist label:not(.group):has(input:checked:not(:disabled)) .label").all_inner_texts()
    prof.locator(".checklist label:not(.group)").get_by_text("nb", exact=True).click(); check("Cocher un notebook ne coche que lui", on() == ["nb"], on()); [prof.locator(".checklist label:not(.group)").get_by_text(t, exact=True).click() for t in ("outils.py", "__init__.py", "calc.py", "d.csv")]; check("Puis ce que l'on choisit", set(on()) == {"nb", "outils.py", "__init__.py", "calc.py", "d.csv"}, on()); prof.get_by_role("button", name="Envoyer").click()
    go = lambda p, name: (p.locator(".item .label").get_by_text(name, exact=True).click(), expect(p.locator(".nb-head h2")).to_have_text(name))
    alice.locator(".item .label").get_by_text("calc.py", exact=True).wait_for(timeout=15_000); go(alice, "nb"); run(alice, 0); done(alice, 0, 90_000); got = cell(alice, 0).locator(".outputs").inner_text().strip(); check("Modules distribués importés chez l'apprenant", got == "11", got)
    go(alice, "outils.py"); alice.locator(".script .cm-content").click(); alice.keyboard.press("Control+End"); alice.keyboard.insert_text("00"); alice.keyboard.press("Escape"); go(alice, "nb"); run(alice, 0); alice.wait_for_timeout(200); done(alice, 0); got = cell(alice, 0).locator(".outputs").inner_text().strip(); check("Module modifié par l'apprenant", got == "110", got); step("distribution")

    # Ajouts de l'apprenant
    def add(kind, name=None, where=None, inside=None):
        if where: alice.get_by_role("button", name=f"Actions : {where}", exact=True).click(); alice.get_by_role("menuitem", name=f"Nouveau {kind} ici…").click()
        else: plus(alice).click(); alice.get_by_role("menuitem", name=f"Nouveau {kind}…").click()
        if inside: alice.locator(".places .label").get_by_text(inside, exact=True).click()
        if name: alice.locator("dialog input").first.fill(name)
        alice.get_by_role("button", name="Créer", exact=True).click(); alice.locator("dialog").wait_for(state="detached")
    folder = lambda name: alice.locator(".folder", has=alice.locator(".folder-name .label", has_text=__import__("re").compile(f"^{name}$"))).locator(".folder-body")
    add("fichier Python", "essai", inside="EspaceFormation"); expect(alice.locator(".nb-head h2")).to_have_text("essai.py"); alice.locator(".script .cm-content").click(); alice.keyboard.insert_text("print(open('mémo.txt').read())"); alice.keyboard.press("Escape")
    add("fichier texte", "mémo"); alice.locator(".text-file .cm-content").click(); alice.keyboard.insert_text("à retenir")
    add("répertoire", "brouillons", "EspaceFormation"); expect(folder("EspaceFormation/brouillons")).to_have_text("Répertoire vide."); add("fichier Python", None, "EspaceFormation/brouillons"); expect(folder("EspaceFormation/brouillons").locator(".label")).to_have_text(["script.py"])
    go(alice, "essai.py"); alice.get_by_role("button", name="Exécuter", exact=True).click(); expect(alice.locator(".script .outputs")).to_have_text("à retenir", timeout=90_000)
    add("fichier Python", "perso", inside="Exos"); add("fichier Python", "libre", inside="Racine"); expect(alice.locator("#panel-own .folder").last.locator(".label")).to_have_text(["libre.py"]); expect(folder("Exos").locator(".label").get_by_text("perso.py", exact=True)).to_be_visible(); go(alice, "essai.py")
    if SHOTS: alice.screenshot(path=f"{SHOTS}/alice-script.png")
    side(prof, "Apprenants"); prof.locator(".learner .item", has_text="essai.py").click(); expect(prof.locator(".script .outputs")).to_have_text("à retenir", timeout=10_000); prof.locator(".script .cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.insert_text("\nprint('du prof')"); prof.get_by_role("button", name="Exécuter", exact=True).click()
    expect(alice.locator(".script .outputs")).to_contain_text("du prof", timeout=15_000); step("fichier Python de l'apprenant vu, modifié et exécuté par le formateur")

    # Choix du répertoire : celui du fichier ouvert d'abord, et la racine pour le formateur
    radios = lambda p: p.locator(".places .label").all_inner_texts(); ticked = lambda p: p.locator(".places label:has(:checked) .label").inner_text()
    def choose(p, kind): plus(p).click(); p.get_by_role("menuitem", name=f"{kind}…").click(); p.locator(".places").wait_for()
    side(prof, "Notebooks"); go(prof, "notebook_prof"); choose(prof, "Nouveau fichier Python"); check("Répertoires du formateur", radios(prof) == ["EspaceProf", "EspaceFormation", "Exos", "Exos/data", "Exos/pkg", "Racine"] and ticked(prof) == "EspaceProf", (radios(prof), ticked(prof)))
    prof.locator(".places label", has_text="Racine").click(); prof.locator("dialog input").first.fill("seul")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/where.png")
    prof.get_by_role("button", name="Créer", exact=True).click(); expect(prof.locator(".nb-head h2")).to_have_text("seul.py"); check("À la racine, sans titre", prof.locator("#panel-notebooks .folder").last.inner_text().split() == ["seul.py", "⋯"] and "Sans répertoire" not in prof.locator(".sidebar").inner_text(), prof.locator("#panel-notebooks .folder").last.inner_text())
    if SHOTS: prof.screenshot(path=f"{SHOTS}/root.png")
    with prof.expect_file_chooser() as fc: plus(prof).click(); prof.get_by_role("menuitem", name="Importer des fichiers…").click()
    fc.value.set_files([{"name": "x.py", "mimeType": "text/plain", "buffer": b"x = 1"}]); prof.locator(".places label", has_text="Exos/pkg").click(); prof.get_by_role("button", name="Importer", exact=True).click(); expect(prof.locator(".nb-head h2")).to_have_text("x.py"); choose(prof, "Nouveau fichier texte"); check("Importé dans le répertoire choisi, reproposé ensuite", ticked(prof) == "Exos/pkg", ticked(prof)); prof.get_by_role("button", name="Annuler").click()
    choose(alice, "Nouveau fichier Python"); check("Répertoires de l'apprenant : tous, et la racine", radios(alice) == ["EspaceFormation", "EspaceFormation/brouillons", "Exos", "Exos/data", "Exos/pkg", "Racine"] and ticked(alice) == "EspaceFormation", (radios(alice), ticked(alice)))
    if SHOTS: alice.screenshot(path=f"{SHOTS}/where-alice.png")
    alice.locator("dialog input").first.press("Escape"); choose(alice, "Nouveau fichier Python")
    alice.locator(".places label", has_text="brouillons").click(); check("Le nom proposé suit le répertoire", alice.locator("dialog input").first.input_value() == "script2.py", alice.locator("dialog input").first.input_value()); alice.get_by_role("button", name="Créer", exact=True).click(); expect(folder("EspaceFormation/brouillons").locator(".label")).to_have_text(["script.py", "script2.py"]); step("choix du répertoire")

    # Import par l'apprenant : rien n'est écrasé
    write("outils.py", b"v = 2")
    for _ in range(2): choose_dir(alice, root); plus(alice).click(); alice.get_by_role("menuitem", name="Importer un répertoire…").click(); folder("TP/data").locator(".item", has_text="d.csv").wait_for(timeout=10_000); alice.wait_for_timeout(300)
    check("Réimporter à l'identique n'ajoute rien", folder("TP").locator(".label").all_inner_texts() == ["nb", "outils.py"], folder("TP").locator(".label").all_inner_texts())
    write("outils.py", b"v = 3"); choose_dir(alice, root); plus(alice).click(); alice.get_by_role("menuitem", name="Importer un répertoire…").click(); expect(folder("TP").locator(".label")).to_have_text(["nb", "outils.py", "outils (2).py"])
    # Le formateur distribue un fichier qui porte le nom d'un des siens
    side(prof, "Notebooks"); prof.get_by_role("button", name="Actions : EspaceFormation", exact=True).click(); prof.get_by_role("menuitem", name="Nouveau fichier Python ici…").click(); prof.locator("dialog input").fill("essai"); prof.get_by_role("button", name="Créer", exact=True).click(); expect(prof.locator(".nb-head h2")).to_have_text("essai.py"); act(prof, "essai.py", "Distribuer")
    if prof.locator("dialog").count(): prof.get_by_role("button", name="Envoyer").click()
    expect(folder("EspaceFormation").locator(".label").get_by_text("essai (2).py", exact=True)).to_be_visible(timeout=10_000); expect(folder("EspaceFormation").locator(".label").get_by_text("essai.py", exact=True)).to_be_visible(); print("ok  Deux fichiers du même nom : les deux restent")
    # En direct, renommage du répertoire, rechargement
    act(prof, "essai.py", "Montrer en direct"); prof.locator(".script .cm-content").click(); prof.keyboard.insert_text("direct = 1"); side(alice, "Formateur"); alice.locator("#panel-live .item", has_text="essai.py").click(); expect(alice.locator(".script .cm-content")).to_contain_text("direct = 1", timeout=10_000); check("En direct : lecture seule", alice.get_by_role("button", name="Exécuter", exact=True).count() == 0)
    act(prof, "EspaceFormation", "Renommer (F2)"); prof.locator(".rename").fill("Atelier"); prof.keyboard.press("Enter"); act(prof, "Exos", "Renommer (F2)"); prof.locator(".rename").fill("Exercices"); prof.keyboard.press("Enter"); side(alice, "Mes notebooks"); expect(folder("Atelier/brouillons").locator(".label")).to_have_text(["script.py", "script2.py"], timeout=10_000); expect(folder("Exercices").locator(".label").get_by_text("perso.py", exact=True)).to_be_visible(); expect(folder("Exos")).to_have_count(0)
    alice.reload(); expect(folder("TP").locator(".label")).to_have_text(["nb", "outils.py", "outils (2).py"], timeout=15_000); expect(folder("TP/data").locator(".item", has_text="d.csv")).to_have_count(1); step("rien de perdu après renommage et rechargement")
    print("problèmes :", problems); raise SystemExit(bool(problems))
