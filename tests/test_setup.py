"""Home page, creation from the template, evaluations, deletion."""
import io, os, tempfile, zipfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "MesExercices"
def write(rel, data): f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
write("Exo 1.ipynb", notebook(("code", "import pandas as pd; pd.read_csv('data/v.csv').shape"))); write("Exo 1 corrigé.ipynb", notebook(("code", "secret = 1")))
write("data/v.csv", b"a,b\n1,2\n"); write("avancé/Exo 9.ipynb", notebook(("code", "9")))
def join(browser, prof, name):
    p = new_page(browser, name, problems); p.goto(prof.locator("[data-invite]").get_attribute("data-invite"))
    p.get_by_label("Votre prénom").fill(name); p.get_by_role("button", name="Entrer").click()
    prof.locator(".request", has_text=name).get_by_role("button", name="Accepter").click(timeout=45_000)
    p.get_by_role("button", name="Évaluer la formation").wait_for(timeout=15_000); return p
with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url)
    prof.get_by_label("Nom de la formation").fill("Data 2027")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/home.png", full_page=True)
    assert prof.locator(".author a").evaluate_all("l => l.map(a => a.href)") == ["https://arnaudlegout.fr/" + p for p in ("", "formation/", "consulting/")]
    # Step 2: nothing opens on its own, and cancelling creates nothing
    prof.get_by_role("button", name="Créer une formation préconfigurée").click(); create = prof.get_by_role("button", name="Créer la formation"); create.wait_for()
    assert not prof.evaluate("window.picks"); prof.get_by_role("button", name="Annuler").click(); prof.get_by_label("Nom de la formation").wait_for(); assert prof.locator(".sessions li").count() == 0
    prof.get_by_label("Nom de la formation").fill("Data 2027"); prof.get_by_role("button", name="Créer une formation préconfigurée").click()
    exos, evalu = prof.get_by_role("button", name="Importer le répertoire d’exercices…"), prof.get_by_role("button", name="Importer le fichier d’évaluation…")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/step2-empty.png")
    exos.click(); expect(prof.locator(".chosen").first).to_contain_text("Rien de choisi")  # picker cancelled
    choose_dir(prof, root); exos.click(); expect(prof.locator(".chosen").first).to_have_text("MesExercices : 3 notebooks, 1 autre fichier")
    choose_text(prof, "eval.docx", b"PK\x03\x04\x00"); evalu.click(); prof.wait_for_timeout(300); expect(prof.locator(".chosen").last).to_contain_text("Rien de choisi")
    choose_text(prof, "Questions Elara.txt", "Le plus réussi :\r\n\r\nNote :\r\n".encode("cp1252")); evalu.click(); expect(prof.locator(".chosen").last).to_have_text("Questions Elara.txt")
    course = prof.get_by_role("button", name="Importer les exemples du cours…"); chosen = prof.locator(".chosen").nth(1)
    choose_text(prof, "Cassé.ipynb", b"{}"); course.click(); prof.wait_for_timeout(300); expect(chosen).to_contain_text("Rien de choisi")
    choose_text(prof, "Exemples.ipynb", notebook(("code", "exemple = 6 * 7\nexemple"))); course.click(); expect(chosen).to_have_text("Exemples.ipynb")
    assert set(prof.evaluate("window.picks")) == {"exercices", "exemples", "evaluation"}  # Chrome remembers a place for each
    if SHOTS: prof.screenshot(path=f"{SHOTS}/step2.png")
    create.click()
    prof.locator(".checklist label", has_text="corrigé").locator("input").uncheck(timeout=15_000)
    print("proposés :", prof.locator(".checklist .label").all_inner_texts()); prof.get_by_role("button", name="Envoyer").click()
    folders = prof.locator(".folder-name .label").all_inner_texts(); print("répertoires :", folders)
    assert folders == ["EspaceProf", "EspaceFormation", "Exos", "Exos/avancé", "Exos/data"]
    page_url = prof.url
    prof.get_by_role("button", name="Tout exécuter").click(); done(prof, 1, 60_000); print(cell(prof, 1).locator(".outputs").inner_text())
    assert prof.locator(".nb-head h2").inner_text() == "notebook_prof"
    if SHOTS: prof.screenshot(path=f"{SHOTS}/setup.png")
    alice, bob = join(browser, prof, "Alice"), join(browser, prof, "Bob/x"); badge = prof.locator(".evaluation .count-text"); expect(badge).to_have_text("0 sur 2"); expect(badge).to_have_attribute("title", "Pas encore remplie (2)\n• Alice\n• Bob/x")
    assert alice.locator(".nb-head h2").inner_text() != "Questions Elara.txt" and alice.locator(".sidebar", has_text="Questions Elara").count() == 0
    assert alice.locator(".folder-name .label").all_inner_texts() == ["EspaceFormation", "Exos", "Exos/avancé", "Exos/data"]
    assert prof.locator("#panel-notebooks .own .item", has_text="Exemples").locator("small").inner_text() == "distribué, une copie chacun"
    for p in (alice, bob): expect(p.locator(".folder", has=p.locator(".folder-name", has_text="EspaceFormation")).locator(".folder-body .label")).to_have_text(["Exemples", "mon_notebook"])
    alice.locator(".item", has_text="Exemples").click(); run(alice, 0); done(alice, 0); assert "42" in cell(alice, 0).locator(".outputs").inner_text()
    alice.locator(".item", has_text="Exo 1").wait_for(); assert alice.locator(".item", has_text="corrigé").count() == 0
    alice.locator(".item", has_text="Exo 1").click(); run(alice, 0); done(alice, 0, 60_000); assert "(1, 2)" in cell(alice, 0).locator(".outputs").inner_text()
    for p in (alice, bob):  # notebook_prof followed live, read-only, with the versions displayed
        side(p, "Formateur"); p.locator(".item", has_text="notebook_prof").click(); expect(cell(p, 1).locator(".outputs")).to_contain_text("scikit-learn", timeout=10_000)
        assert cell(p, 0).locator(".cm-content").get_attribute("contenteditable") == "false"; assert p.locator(".item", has_text="mon_notebook").count() == 1
    cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("  # vu par tous")
    for p in (alice, bob): expect(cell(p, 0)).to_contain_text("# vu par tous", timeout=8_000)
    if SHOTS: alice.screenshot(path=f"{SHOTS}/setup_alice.png")
    if SHOTS: prof.get_by_role("button", name="Actions : évaluation").click(); prof.screenshot(path=f"{SHOTS}/evaluation-menu.png"); prof.keyboard.press("Escape")
    step("deux apprenants, exercice et données OK")
    alice.get_by_role("button", name="Évaluer la formation").click(); expect(alice.locator(".text-file")).to_contain_text("Le plus réussi"); ed = alice.locator(".text-file .cm-content"); ed.click(); alice.keyboard.press("Control+End"); alice.keyboard.type("Très bien, été 😀")
    alice.wait_for_timeout(500); expect(badge).to_have_text("1 sur 2"); expect(badge).to_have_attribute("title", "Évaluation remplie (1)\n• Alice\n\nPas encore remplie (1)\n• Bob/x"); alice.reload(); alice.get_by_role("button", name="Évaluer la formation").click()
    expect(alice.locator(".text-file")).to_contain_text("Très bien, été 😀", timeout=15_000); step("évaluation enregistrée toute seule")
    side(prof, "Apprenants"); prof.get_by_role("button", name="Voir tous").click(); prof.locator(".everyone button", has_text="Alice").click(); expect(prof.locator(".workspace .empty")).to_contain_text("Alice remplit son évaluation"); prof.locator(".everyone button", has_text="Bob").click(); expect(prof.locator(".nb-head h2")).to_have_text("notebook_prof"); side(prof, "Notebooks")
    if SHOTS: alice.screenshot(path=f"{SHOTS}/evaluation.png")
    expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=30_000); prof.wait_for_timeout(1000)
    alice.goto("about:blank"); prof.reload(); expect(badge).to_have_text("1 sur 2", timeout=15_000)  # counting and collecting still possible even after she left
    if SHOTS: prof.screenshot(path=f"{SHOTS}/collect.png")
    with prof.expect_download() as dl: prof.get_by_role("button", name="Voir les évaluations").click()
    data = pathlib.Path(dl.value.path()).read_bytes(); z = zipfile.ZipFile(io.BytesIO(data)); assert z.testzip() is None
    print(dl.value.suggested_filename, z.namelist(), "|", prof.locator(".notice").inner_text())
    assert z.namelist() == ["Alice_évaluation.txt"] and "pas encore remplie : Bob/x" in prof.locator(".notice").inner_text() and "Très bien, été 😀" in z.read("Alice_évaluation.txt").decode()
    assert "Le plus réussi :\r\n" in z.read("Alice_évaluation.txt").decode()
    expect(bob.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000)  # the trainer has just reloaded: what is written before only arrives when Bob reopens the page
    bob.get_by_role("button", name="Évaluer la formation").click(); bob.locator(".text-file .cm-content").click(); bob.keyboard.insert_text("Vite"); bob.close(); expect(badge).to_have_text("2 sur 2"); expect(badge).to_have_attribute("title", "Évaluation remplie (2)\n• Alice\n• Bob/x")  # closed right away
    with prof.expect_download() as dl: prof.get_by_role("button", name="Voir les évaluations").click()
    z = zipfile.ZipFile(dl.value.path()); assert z.namelist() == ["Alice_évaluation.txt", "Bob-x_évaluation.txt"] and "Vite" in z.read("Bob-x_évaluation.txt").decode()
    # Replace, then delete the file: Alice's work stays in her archives
    choose_text(prof, "v2.txt", b"Nouvelle question :"); act(prof, "évaluation", "Remplacer le fichier…"); expect(badge).to_have_text("0 sur 2")
    alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); side(alice, "Mes notebooks"); old = alice.locator(".item", has_text="Questions Elara (retiré).txt"); old.click(timeout=45_000)
    expect(alice.locator(".text-file")).to_contain_text("Très bien, été 😀"); alice.get_by_role("button", name="Évaluer la formation").click(); expect(alice.locator(".text-file")).to_contain_text("Nouvelle question")
    act(prof, "évaluation", "Supprimer…"); expect(alice.get_by_role("button", name="Évaluer la formation")).to_be_hidden(timeout=8_000); expect(prof.get_by_role("button", name="Voir les évaluations")).to_be_hidden()
    step("évaluation remplacée puis supprimée, réponses gardées dans les archives")
    # Same name: the existing one opens
    prof.goto(url); prof.get_by_label("Nom de la formation").fill("  data  2027 "); prof.get_by_role("button", name="Créer une formation vide").click()
    prof.locator("[data-invite]").wait_for(); assert prof.url == page_url, prof.url; assert prof.locator(".folder-name").count() == 5
    # Deletion, then creation again under the same name
    prof.goto(url); expect(prof.locator(".sessions li")).to_have_count(1); prof.get_by_role("button", name="Supprimer Data 2027").click()
    expect(prof.locator(".sessions li")).to_have_count(0); prof.wait_for_timeout(500)
    left = prof.evaluate("Promise.all([indexedDB.databases(), Object.keys(localStorage)]).then(([d, l]) => [...d.map(x => x.name).filter(n => n.startsWith('belay/')), ...l.filter(k => k.startsWith('belay:') && k !== 'belay:sidebar')])")
    assert not left, left
    prof.get_by_label("Nom de la formation").fill("Data 2027"); prof.get_by_role("button", name="Créer une formation vide").click(); prof.locator("[data-invite]").wait_for(); assert prof.url != page_url
    # Empty course: import the evaluation from the top bar
    if SHOTS: prof.screenshot(path=f"{SHOTS}/empty.png")
    choose_text(prof, "avis.txt", "Été".encode()); prof.get_by_role("button", name="Ajouter une évaluation…").click(); expect(prof.locator(".evaluation .count-text")).to_have_text("0 sur 0")
    act(prof, "évaluation", "Ouvrir le fichier"); expect(prof.locator(".text-file")).to_contain_text("Été")
    # Old course: evaluation.txt stored in EspaceEvaluation
    prof.evaluate("""() => { const k = Object.keys(localStorage).find(k => k.startsWith('belay:prof:')), s = JSON.parse(localStorage[k]), n = s.notebooks[0]
        delete n.evaluation; n.title = 'evaluation.txt'; n.folder = 'vieux'; s.folders = [{id: 'vieux', name: 'EspaceEvaluation', path: null, collapsed: false}]; localStorage[k] = JSON.stringify(s) }""")
    prof.reload(); expect(prof.locator(".evaluation .count-text")).to_have_text("0 sur 0"); assert prof.locator(".folder-name").count() == 0; step("formation vide et ancienne formation OK")
    # Without Chrome's pickers (Firefox)
    fox = new_page(browser, "firefox", problems); fox.add_init_script("delete window.showDirectoryPicker; delete window.showOpenFilePicker"); fox.goto(url)
    fox.get_by_label("Nom de la formation").fill("Data 2027"); fox.get_by_role("button", name="Créer une formation préconfigurée").click()
    with fox.expect_file_chooser() as fc: fox.get_by_role("button", name="Importer le répertoire d’exercices…").click()
    fc.value.set_files(root); expect(fox.locator(".chosen").first).to_contain_text("MesExercices : 3 notebooks")
    with fox.expect_file_chooser() as fc: fox.get_by_role("button", name="Importer les exemples du cours…").click()
    fc.value.set_files({"name": "exemples.csv", "mimeType": "text/csv", "buffer": b"a,b"}); expect(fox.locator(".chosen").nth(1)).to_have_text("exemples.csv")
    with fox.expect_file_chooser() as fc: fox.get_by_role("button", name="Importer le fichier d’évaluation…").click()
    fc.value.set_files({"name": "e.txt", "mimeType": "text/plain", "buffer": b"Q"}); expect(fox.locator(".chosen").last).to_have_text("e.txt")
    fox.get_by_role("button", name="Créer la formation").click(); fox.get_by_role("button", name="Envoyer").click(timeout=15_000); fox.get_by_role("button", name="Voir les évaluations").wait_for(); assert not fox.get_by_role("button", name="Ajouter une évaluation…").is_visible()
    step("même nom rouvert, suppression complète, recréation OK"); print("erreurs JS :", problems); raise SystemExit(bool(problems))
