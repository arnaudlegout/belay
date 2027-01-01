"""Ce que fait l'apprenant de son côté : créer des notebooks dans EspaceFormation, tout télécharger."""
import io, os, tempfile, zipfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "MesExercices"
def write(rel, data): f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
DATA = bytes(range(256)) * 40
write("Exo 1.ipynb", notebook(("code", "print('exo')"))); write("data/v.bin", DATA); write("avancé/Exo 9.ipynb", notebook(("code", "9")))
def join(p, prof):
    p.goto(prof.locator("[data-invite]").get_attribute("data-invite")); p.get_by_label("Votre prénom").fill("Alice"); p.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); expect(p.locator(".connection")).to_have_text("Relié au formateur", timeout=15_000)
MINE, HIS = "Télécharger mes notebooks…", "Télécharger les notebooks du formateur…"
def fetch(p, label, choose=lambda: None):
    p.get_by_role("button", name=label, exact=True).click(); p.locator(".checklist").wait_for(); choose()
    with p.expect_download() as dl: p.locator("dialog").get_by_role("button", name="Télécharger", exact=True).click()
    z = zipfile.ZipFile(io.BytesIO(pathlib.Path(dl.value.path()).read_bytes())); assert z.testzip() is None
    print("  ", dl.value.suggested_filename, sorted(z.namelist())); return dl.value.suggested_filename, z
with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url)
    prof.get_by_label("Nom de la formation").fill("Data 2027"); prof.get_by_role("button", name="Créer une formation préconfigurée").click()
    choose_dir(prof, root); choose_text(prof, "eval.txt", b"Q :")
    prof.get_by_role("button", name="Importer le répertoire d’exercices…").click(); expect(prof.locator(".chosen").first).to_contain_text("MesExercices")
    prof.get_by_role("button", name="Importer le fichier d’évaluation…").click(); expect(prof.locator(".chosen").last).to_have_text("eval.txt")
    prof.get_by_role("button", name="Créer la formation").click(); prof.get_by_role("button", name="Envoyer").click(timeout=15_000)
    alice = new_page(browser, "Alice", problems); join(alice, prof)
    folder = lambda name: alice.locator(".folder", has=alice.locator(".folder-name .label", has_text=__import__("re").compile(f"^{name}$")))
    labels = lambda name: folder(name).locator(".folder-body .label")
    new = alice.get_by_role("button", name="Nouveau notebook"); alice.locator(".item.file:enabled", has_text="v.bin").wait_for(timeout=20_000)
    expect(new).to_have_count(1); expect(folder("EspaceFormation").get_by_role("button", name="Nouveau notebook")).to_have_count(1)
    def create(title=None):
        new.click()
        if title: alice.locator("dialog input").fill(title)
        alice.get_by_role("button", name="Créer", exact=True).click(); alice.locator("dialog").wait_for(state="detached")
    create(); expect(alice.locator(".nb-head h2")).to_have_text("Notebook 1"); create("mes essais"); create("Mes essais")
    expect(labels("EspaceFormation")).to_have_text(["mon_notebook", "Notebook 1", "mes essais", "Mes essais (2)"])
    cell(alice, 0).locator(".cm-content").click(); alice.keyboard.type("open('créé.txt', 'w').write('x'); print('fait')"); run(alice, 0); done(alice, 0)
    mine = prof.locator(".learner .item", has_text="Mes essais (2)"); expect(mine.locator(".active")).to_have_text("actif", timeout=8_000)
    side(prof, "Apprenants"); mine.click(); side(prof, "Notebooks"); expect(cell(prof, 0)).to_contain_text("créé.txt", timeout=8_000); step("notebooks créés dans EspaceFormation, visibles du formateur")
    if SHOTS: alice.screenshot(path=f"{SHOTS}/learner.png")

    course = ["EspaceFormation/mon_notebook.ipynb", "EspaceFormation/Notebook 1.ipynb", "EspaceFormation/mes essais.ipynb", "EspaceFormation/Mes essais (2).ipynb", "EspaceFormation/créé.txt"]
    exos = ["Exos/Exo 1.ipynb", "Exos/avancé/Exo 9.ipynb", "Exos/data/v.bin"]
    def everything():
        assert all(b.is_checked() for b in alice.locator("dialog input").all()); assert alice.locator(".checklist .group").all_inner_texts() == ["EspaceFormation", "Exos", "Exos/avancé", "Exos/data"]
        if SHOTS: alice.screenshot(path=f"{SHOTS}/download.png")
    name, z = fetch(alice, MINE, everything); assert name == "Data 2027 - Mes notebooks.zip" and sorted(z.namelist()) == sorted(course + exos)
    nb = json.loads(z.read("EspaceFormation/Mes essais (2).ipynb")); assert nb["nbformat"] == 4 and "fait" in json.dumps(nb["cells"][0]["outputs"]); assert z.read("Exos/data/v.bin") == DATA
    whole = lambda g: alice.locator("dialog").get_by_role("checkbox", name=f"Répertoire {g}", exact=True)
    def some():  # tout Exos décoché, sous-répertoires compris, puis un seul fichier repris
        whole("Exos").uncheck(); assert not whole("Exos/data").is_checked(); alice.locator(".checklist .member", has_text="Exo 9").click(); assert whole("Exos/avancé").is_checked() and whole("Exos").evaluate("e => e.indeterminate")
        alice.locator(".checklist .member", has_text="créé.txt").click(); expect(alice.locator(".check-all small")).to_have_text("5 sur 8")
    _, z = fetch(alice, MINE, some); assert sorted(z.namelist()) == sorted(course[:4] + exos[1:2])
    side(alice, "Formateur"); _, z = fetch(alice, HIS); side(alice, "Mes notebooks"); assert z.namelist() == ["notebook_prof.ipynb"] and "import pandas" in z.read("notebook_prof.ipynb").decode()
    step("tout, une sélection, les notebooks du formateur : zip corrects")

    # Renommage par le formateur, exercice retiré après modification, puis tout en un clic
    act(prof, "EspaceFormation", "Renommer (F2)"); prof.locator(".rename").fill("Atelier"); prof.keyboard.press("Enter")
    expect(labels("Atelier")).to_have_count(4, timeout=8_000); expect(folder("EspaceFormation")).to_have_count(0)
    alice.locator(".item", has_text="Exo 1").click(); cell(alice, 0).locator(".cm-content").click(); alice.keyboard.type("# à moi "); act(prof, "Exo 1", "Retirer chez les apprenants")
    alice.locator(".item", has_text="Exo 1 (retiré)").wait_for(timeout=10_000)
    _, z = fetch(alice, MINE); names = z.namelist()
    assert "Atelier/Notebook 1.ipynb" in names and "Exos/avancé/Exo 9.ipynb" in names and "# à moi" in z.read("Archives/Exo 1 (retiré).ipynb").decode() and not any("eval" in n for n in names)
    alice.reload(); expect(labels("Atelier")).to_have_count(4, timeout=15_000)
    expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=60_000)
    act(prof, "Atelier", "Supprimer…"); expect(folder("Atelier")).to_have_count(0, timeout=8_000)
    for t in ("Notebook 1", "mes essais", "Mes essais (2)"): expect(alice.locator(".item .label").get_by_text(t, exact=True)).to_have_count(1)
    expect(new).to_have_count(1); step("renommage suivi, archives comprises, rien de perdu si le répertoire est supprimé")

    # Évaluation écrite pendant l'absence du formateur : l'apprenant est prévenu, et tout arrive au retour
    alice.get_by_role("button", name="Évaluer la formation").click(); context = alice.locator(".context"); expect(context).to_contain_text("au fur et à mesure")
    prof_url = prof.url; prof.goto("about:blank"); expect(context).to_contain_text("n’est pas connecté", timeout=40_000)
    alice.locator(".text-file .cm-content").click(); alice.keyboard.type("écrit seul"); alice.wait_for_timeout(300)
    prof.goto(prof_url); expect(prof.locator(".evaluation .count-text")).to_have_text("1 sur 1", timeout=60_000); expect(context).to_contain_text("au fur et à mesure"); step("évaluation écrite sans le formateur : arrivée à son retour")

    # Formation vide : pas d'EspaceFormation, la création reste possible
    other = new_page(browser, "prof 2", problems); create_session(other, url, "Vide"); bob = new_page(browser, "Bob", problems); join(bob, other)
    bob.get_by_role("button", name="Nouveau notebook").click(); bob.get_by_role("button", name="Créer", exact=True).click(); expect(bob.locator(".nb-head h2")).to_have_text("Notebook 1")
    expect(bob.get_by_role("button", name="Nouveau notebook")).to_have_count(1); step("formation vide OK")
    print("erreurs JS :", problems); raise SystemExit(bool(problems))
