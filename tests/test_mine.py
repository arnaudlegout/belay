"""Ce que l'apprenant a créé : renommer, déplacer, supprimer ; et l'accès du formateur à ses données."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"
def write(rel, data): f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
write("nb.ipynb", notebook(("code", "1"))); write("pkg/calc.py", b"w = 10"); write("data/d.csv", b"a\n1\n")

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url); prof.get_by_label("Nom de la formation").fill("Py"); prof.get_by_role("button", name="Créer une formation préconfigurée").click(); prof.get_by_role("button", name="Créer la formation").click(); prof.locator("[data-invite]").wait_for()
    act(prof, "Exos", "Nouveau fichier Python ici…"); prof.locator("dialog input").fill("donné"); prof.get_by_role("button", name="Créer", exact=True).click(); expect(prof.locator(".nb-head h2")).to_have_text("donné.py"); act(prof, "donné.py", "Distribuer")
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); alice.locator(".item", has_text="donné.py").wait_for(timeout=20_000); side(alice, "Mes notebooks")
    go = lambda p, name: (p.locator(".item .label").get_by_text(name, exact=True).click(), expect(p.locator(".nb-head h2")).to_have_text(name))
    folder = lambda name: alice.locator(".folder", has=alice.locator(".folder-name .label", has_text=__import__("re").compile(f"^{name}$"))).locator(".folder-body")
    menu = lambda: alice.get_by_role("button", name="Ajouter", exact=True).click()
    def add(name, where):
        menu(); alice.get_by_role("menuitem", name="Nouveau fichier Python…").click(); alice.locator(".places .label").get_by_text(where, exact=True).click(); alice.locator("dialog input").first.fill(name); alice.get_by_role("button", name="Créer", exact=True).click(); expect(alice.locator(".nb-head h2")).to_have_text(name + ".py")
    choose_dir(alice, root); menu(); alice.get_by_role("menuitem", name="Importer un répertoire…").click(); expect(folder("TP/data").locator(".item.file:enabled")).to_have_count(1, timeout=10_000); add("perso", "Exos"); add("libre", "Racine"); step("fichiers de l'apprenant en place")

    # Le formateur voit aussi les données, importées ou créées par Python, tant que l'apprenant est connecté
    go(alice, "libre.py"); alice.locator(".script .cm-content").click(); alice.keyboard.insert_text("open('sortie.bin', 'wb').write(b'\\x00')\nprint('ok')"); alice.get_by_role("button", name="Exécuter", exact=True).click(); expect(alice.locator(".script .outputs")).to_have_text("ok", timeout=90_000)
    side(prof, "Apprenants"); who = prof.locator(".learner", has_text="Alice"); head = who.locator(".learner-name")
    if head.get_attribute("aria-expanded") == "false": head.click()
    files = who.locator(".item.file .label"); expect(files).to_have_text(["d.csv", "sortie.bin"], timeout=10_000)
    def grab(name):
        with prof.expect_download() as dl: who.locator(".item.file", has_text=name).click()
        return dl.value.suggested_filename, pathlib.Path(dl.value.path()).read_bytes()
    check("Données de l'apprenant récupérées", grab("d.csv") == ("d.csv", b"a\n1\n") and grab("sortie.bin") == ("sortie.bin", b"\0"))
    # Rangés par répertoire chez le formateur, tous ouverts
    tree = lambda name: who.locator(".learner-folder", has=prof.locator(".folder-name .label", has_text=__import__("re").compile(f"^{name}$"))).locator(".folder-body .label")
    got = [(f.locator(".folder-name .label").inner_text(), f.locator(".folder-name small").inner_text(), f.locator(".folder-body .label").all_inner_texts()) for f in who.locator(".learner-folder").all()]
    check("Fichiers de l'apprenant par répertoire", got == [("EspaceFormation", "1", ["mon_notebook"]), ("Exos", "2", ["donné.py", "perso.py"]), ("TP", "1", ["nb"]), ("TP/data", "1", ["d.csv"]), ("TP/pkg", "1", ["calc.py"])], got); got = who.locator(":scope > .item .label").all_inner_texts(); check("Puis ceux de la racine", got == ["libre.py", "sortie.bin"], got)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/learner-files.png")
    # Un clic n'est pas perdu si la barre se redessine pendant qu'on appuie
    button = alice.get_by_role("button", name="Ajouter", exact=True); button.hover(); alice.mouse.down(); side(prof, "Notebooks"); act(prof, "Exos", "Nouveau fichier Python ici…"); prof.locator("dialog input").fill("vite"); prof.get_by_role("button", name="Créer", exact=True).click(); act(prof, "vite.py", "Distribuer"); alice.wait_for_timeout(1500)
    alice.mouse.up(); expect(alice.get_by_role("menuitem", name="Nouveau notebook…")).to_be_visible(); alice.keyboard.press("Escape"); expect(alice.locator(".item", has_text="vite.py")).to_be_visible(timeout=5_000); print("ok  Clic gardé pendant un redessin"); side(prof, "Apprenants")

    # Renommer, déplacer, supprimer : ce qu'il a créé, jamais ce que le formateur lui a donné
    def actions(name): alice.get_by_role("button", name=f"Actions : {name}", exact=True).first.click(); got = alice.locator(".menu button").evaluate_all("l => l.map(b => b.ariaLabel)"); alice.keyboard.press("Escape"); return got
    check("Menu d'un fichier à lui", actions("libre.py") == ["Renommer (F2)", "Déplacer vers…", "Supprimer…"], actions("libre.py")); check("Menu d'une donnée", actions("d.csv") == ["Télécharger", "Renommer (F2)", "Déplacer vers…", "Supprimer…"], actions("d.csv"))
    check("Rien à renommer dans ce que le formateur a donné", alice.get_by_role("button", name="Actions : donné.py").count() == 0 and "Renommer (F2)" not in actions("Exos"), actions("Exos"))
    if SHOTS: alice.get_by_role("button", name="Actions : libre.py", exact=True).click(); alice.screenshot(path=f"{SHOTS}/mine-menu.png"); alice.keyboard.press("Escape")
    label = lambda name: alice.locator("#panel-own .label").get_by_text(name, exact=True)
    def named(new): alice.locator(".rename").fill(new); alice.keyboard.press("Enter"); alice.locator(".rename").wait_for(state="detached")
    label("libre.py").dblclick(); named("rangé"); expect(alice.locator(".nb-head h2")).to_have_text("rangé.py"); expect(who.locator(".item", has_text="rangé.py")).to_be_visible(timeout=8_000)
    label("rangé.py").click(); alice.keyboard.press("F2"); named("perso.py"); expect(label("rangé.py")).to_have_count(0)
    row = alice.locator("#panel-own > .folder:not(:has(.folder-name)) .own", has_text="perso.py"); row.locator(".more").click(); alice.get_by_role("menuitem", name="Déplacer vers…").click(); places = alice.locator(".menu:popover-open button").evaluate_all("l => l.map(b => b.ariaLabel)"); check("Déplacer vers", places == ["EspaceFormation", "Exos", "TP", "TP/data", "TP/pkg", "Nouveau répertoire…"], places); alice.get_by_role("menuitem", name="Exos", exact=True).click()
    expect(folder("Exos").locator(".label").get_by_text("perso (2).py", exact=True)).to_be_visible(); expect(alice.locator(".nb-head h2")).to_have_text("perso (2).py"); print("ok  Nom déjà pris à l'arrivée : « (2) »")
    label("perso.py").click(); alice.keyboard.press("F2"); alice.locator(".rename").fill("nb"); alice.keyboard.press("Enter"); expect(label("nb.py")).to_be_visible()
    # Un répertoire renommé pendant que Python tourne : ses fichiers suivent
    folder("TP").locator(".own", has_text="nb").first.locator(".item").click(); expect(alice.locator(".cells")).to_be_visible(); cell(alice, 0).locator(".cm-content").click(); alice.keyboard.press("Control+a"); alice.keyboard.insert_text("open('ici.txt', 'w').write('1'); open('data/d.csv').read()"); alice.keyboard.press("Control+Enter"); alice.wait_for_timeout(300); done(alice, 0, 90_000)
    act(alice, "TP", "Renommer (F2)"); named("Travail"); expect(folder("Travail/data").locator(".item.file .label")).to_have_text(["d.csv"]); expect(folder("TP")).to_have_count(0); expect(files).to_have_text(["d.csv", "sortie.bin"], timeout=8_000); expect(tree("Travail/data")).to_have_text(["d.csv"], timeout=8_000)
    act(alice, "d.csv", "Renommer (F2)"); named("e.csv"); cell(alice, 0).locator(".cm-content").click(); alice.keyboard.press("Control+a"); alice.keyboard.insert_text("import os; print(os.getcwd(), open('ici.txt').read(), open('data/e.csv').read().split(), os.path.exists('data/d.csv'))"); alice.keyboard.press("Control+Enter"); alice.wait_for_timeout(300); done(alice, 0); got = cell(alice, 0).locator(".outputs").inner_text().strip(); check("Python suit le répertoire et la donnée renommés", got == "/formation/Travail 1 ['a', '1'] False", got); step("renommer et déplacer")
    # Suppression, vue par le formateur, et rechargement
    go(alice, "perso (2).py"); who.locator(".item", has_text="perso (2).py").click(); expect(prof.locator(".nb-head h2")).to_have_text("perso (2).py"); act(alice, "perso (2).py", "Supprimer…"); expect(alice.locator(".workspace")).to_contain_text("Fichier supprimé."); expect(prof.locator(".workspace")).to_contain_text("Alice a supprimé ce fichier.", timeout=8_000); expect(who.locator(".item", has_text="perso (2).py")).to_have_count(0)
    act(alice, "e.csv", "Supprimer…"); act(alice, "Travail/pkg", "Supprimer…"); expect(folder("Travail/pkg")).to_have_count(0); expect(files).to_have_text(["sortie.bin"], timeout=8_000)
    shown = alice.locator("#panel-own .label").all_inner_texts(); alice.reload(); expect(label("nb.py")).to_be_visible(timeout=15_000); got = alice.locator("#panel-own .label").all_inner_texts(); check("Identique après rechargement", got == shown, (got, shown))
    alice.close(); expect(files).to_have_count(0, timeout=40_000); step("fichiers de l'apprenant visibles seulement tant qu'il est connecté")
    print("problèmes :", problems); raise SystemExit(bool(problems))
