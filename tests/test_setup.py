"""Accueil, création depuis le modèle, évaluations, suppression."""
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
    p.locator(".item", has_text="evaluation.txt").wait_for(timeout=15_000); return p
with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url)
    prof.get_by_label("Nom de la formation").fill("Data 2027")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/home.png")
    with prof.expect_file_chooser() as fc: prof.get_by_role("button", name="Créer une formation Elara").click()
    fc.value.set_files(root)
    prof.locator(".checklist label", has_text="corrigé").locator("input").uncheck(timeout=15_000)
    print("proposés :", prof.locator(".checklist .label").all_inner_texts()); prof.get_by_role("button", name="Envoyer").click()
    folders = prof.locator(".folder-name .label").all_inner_texts(); print("répertoires :", folders)
    assert folders == ["EspaceProf", "EspaceFormation", "EspaceEvaluation", "Exos", "Exos/avancé"]
    page_url = prof.url
    prof.get_by_role("button", name="Tout exécuter").click(); done(prof, 1, 60_000); print(cell(prof, 1).locator(".outputs").inner_text())
    assert prof.locator(".nb-head h2").inner_text() == "notebook_prof"
    if SHOTS: prof.screenshot(path=f"{SHOTS}/setup.png")
    alice, bob = join(browser, prof, "Alice"), join(browser, prof, "Bob/x")
    alice.locator(".item", has_text="Exo 1").wait_for(); assert alice.locator(".item", has_text="corrigé").count() == 0
    alice.locator(".item", has_text="Exo 1").click(); run(alice, 0); done(alice, 0, 60_000); assert "(1, 2)" in cell(alice, 0).locator(".outputs").inner_text()
    for p in (alice, bob):  # notebook_prof suivi en direct, en lecture seule, avec les versions affichées
        p.locator(".item", has_text="notebook_prof").click(); expect(cell(p, 1).locator(".outputs")).to_contain_text("scikit-learn", timeout=10_000)
        assert cell(p, 0).locator(".cm-content").get_attribute("contenteditable") == "false"; assert p.locator(".item", has_text="mon_notebook").count() == 1
    cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("  # vu par tous")
    for p in (alice, bob): expect(cell(p, 0)).to_contain_text("# vu par tous", timeout=8_000)
    if SHOTS: alice.screenshot(path=f"{SHOTS}/setup_alice.png")
    step("deux apprenants, exercice et données OK")
    alice.locator(".item", has_text="evaluation.txt").click(); ed = alice.locator(".text-file .cm-content"); ed.click(); alice.keyboard.press("Control+End"); alice.keyboard.type("Très bien, été 😀")
    alice.wait_for_timeout(500); alice.reload(); alice.locator(".item", has_text="evaluation.txt").click()
    expect(alice.locator(".text-file")).to_contain_text("Très bien, été 😀", timeout=15_000); step("évaluation enregistrée toute seule")
    if SHOTS: alice.screenshot(path=f"{SHOTS}/evaluation.png")
    expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=30_000); prof.wait_for_timeout(1000)
    alice.close()  # collecte possible même après son départ
    with prof.expect_download() as dl: prof.get_by_role("button", name="Collecter les évaluations").click()
    data = pathlib.Path(dl.value.path()).read_bytes(); z = zipfile.ZipFile(io.BytesIO(data)); assert z.testzip() is None
    print(dl.value.suggested_filename, z.namelist(), "|", prof.locator(".notice").inner_text())
    assert z.namelist() == ["Alice_évaluation.txt", "Bob-x_évaluation.txt"] and "Très bien, été 😀" in z.read("Alice_évaluation.txt").decode()
    # Même nom : on ouvre l'existante
    prof.goto(url); prof.get_by_label("Nom de la formation").fill("  data  2027 "); prof.get_by_role("button", name="Créer une formation vide").click()
    prof.locator("[data-invite]").wait_for(); assert prof.url == page_url, prof.url; assert prof.locator(".folder-name").count() == 5
    # Suppression, puis recréation sous le même nom
    prof.goto(url); expect(prof.locator(".sessions li")).to_have_count(1); prof.get_by_role("button", name="Supprimer Data 2027").click()
    expect(prof.locator(".sessions li")).to_have_count(0); prof.wait_for_timeout(500)
    left = prof.evaluate("Promise.all([indexedDB.databases(), Object.keys(localStorage)]).then(([d, l]) => [...d.map(x => x.name).filter(n => n.startsWith('belay/')), ...l.filter(k => k.startsWith('belay:') && k !== 'belay:sidebar')])")
    assert not left, left
    prof.get_by_label("Nom de la formation").fill("Data 2027"); prof.get_by_role("button", name="Créer une formation vide").click(); prof.locator("[data-invite]").wait_for(); assert prof.url != page_url
    step("même nom rouvert, suppression complète, recréation OK"); print("erreurs JS :", problems); raise SystemExit(bool(problems))
