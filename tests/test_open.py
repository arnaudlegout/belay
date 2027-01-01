"""Un clic ouvre tout fichier, importé ou non : .csv en couleurs, encodage d'origine gardé, images ; et tout se montre en direct."""
import base64, os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"; root.mkdir()
def write_file(name, data): (root / name).parent.mkdir(exist_ok=True); (root / name).write_bytes(data)
BIG = b"n;texte\r\n" + b"".join(b"%d;ligne %d\r\n" % (k, k) for k in range(80_000))
PNG, WIDE = (base64.b64decode(x) for x in ("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGMwaHgARAwoFABeZQlhSlPFVgAAAABJRU5ErkJggg==", "iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAEElEQVR4nGMwaHgAQQxYWADM3g4RVTBFAAAAAABJRU5ErkJggg=="))  # 2 x 3 et 3 x 3
EXCEL = "ville;prix\r\nNîmes;3\r\n".encode("cp1252")
write_file("nb.ipynb", notebook(("code", "1"))); write_file("data/ventes.csv", 'ville,"prix, TTC",n\nNice,"1,5",2\n'.encode()); write_file("lisez.txt", b"bonjour"); write_file("excel.csv", EXCEL); write_file("gros.csv", BIG); write_file("casse.png", b"\x89PNG\0\1"); write_file("donnees.parquet", b"PAR1\0\1"); write_file("logo.png", PNG)

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url, "Ouvrir"); choose_dir(prof, root)
    prof.get_by_role("button", name="Ajouter", exact=True).click(); prof.get_by_role("menuitem", name="Importer un répertoire…").click(); expect(prof.locator(".nb-head h2")).to_have_text("nb")
    label = lambda p, name: p.locator(".panel:visible .item .label").get_by_text(name, exact=True)
    title = lambda p, name: expect(p.locator(".nb-head h2")).to_have_text(name, timeout=15_000)
    content = lambda p: p.locator(".text-file .cm-content")
    lines = lambda p: [l.replace("\u200b", "") for l in p.locator(".text-file .cm-line").all_inner_texts()]
    dialog = lambda p: p.locator("dialog")
    def execute(p, code, timeout=90_000):
        cell(p, 0).locator(".cm-content").click(); p.keyboard.press("Control+a"); p.keyboard.insert_text(code); p.keyboard.press("Control+Enter"); p.wait_for_timeout(300); done(p, 0, timeout); p.wait_for_timeout(300); return cell(p, 0).locator(".outputs").inner_text().strip()
    def menu(p, name): p.get_by_role("button", name=f"Actions : {name}", exact=True).click(); got = p.locator(".menu:popover-open button").evaluate_all("l => l.map(b => b.ariaLabel)"); p.keyboard.press("Escape"); return got
    def grab(p, name):
        """Télécharge par le bouton du fichier ouvert ou, pour un gros fichier fermé, par la fenêtre."""
        p.wait_for_timeout(600)
        with p.expect_download() as dl:
            if p.locator(".nb-head h2").inner_text() != name: label(p, name).click(); dialog(p).get_by_role("button", name="Télécharger").click()
            else: p.get_by_role("button", name=__import__("re").compile(r"^Télécharger \(")).click()
        return pathlib.Path(dl.value.path()).read_bytes()
    same = [menu(prof, n) for n in ("nb", "lisez.txt", "ventes.csv", "gros.csv", "logo.png")]; check("Même menu pour tous les fichiers", all(m == same[0] for m in same) and menu(prof, "donnees.parquet") == same[0][1:] and same[0][:2] == ["Ouvrir", "Télécharger"] and "Montrer en direct" in same[0], same)
    label(prof, "lisez.txt").click(); title(prof, "lisez.txt"); check(".txt importé : ouvert d'un clic", lines(prof) == ["bonjour"], lines(prof))
    label(prof, "ventes.csv").click(); title(prof, "ventes.csv"); check(".csv importé : ouvert d'un clic", lines(prof)[:2] == ['ville,"prix, TTC",n', 'Nice,"1,5",2'], lines(prof))
    cols = prof.locator(".cm-line").nth(1).locator("[class^=csv-]"); got = [(c.inner_text(), c.get_attribute("class"), c.get_attribute("title")) for c in cols.all()]; check("Une couleur par colonne, son nom au survol", got == [("Nice", "csv-0", "ville"), ('"1,5"', "csv-1", "prix, TTC"), ("2", "csv-2", "n")], got)
    colors = [cols.nth(k).evaluate("e => getComputedStyle(e).color") for k in range(3)]; check("Couleurs différentes", len(set(colors)) == 3, colors); check("En-tête en gras", prof.locator(".cm-line").first.evaluate("e => getComputedStyle(e).fontWeight") == "700")
    content(prof).click(); prof.keyboard.press("Control+End"); prof.keyboard.type("Brest,9,1"); expect(prof.locator(".cm-line").nth(2).locator(".csv-2")).to_have_text("1")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/csv.png")
    step("petits fichiers")
    # Un fichier d'Excel garde son encodage et ses fins de ligne
    label(prof, "excel.csv").click(); title(prof, "excel.csv"); check("Accents d'Excel lus", lines(prof)[:2] == ["ville;prix", "Nîmes;3"], lines(prof)); content(prof).click(); prof.keyboard.press("Control+End"); prof.keyboard.type("Orléans;4")
    got = grab(prof, "excel.csv"); check("Encodage et fins de ligne gardés", got == EXCEL + "Orléans;4".encode("cp1252"), got)
    label(prof, "nb").click(); title(prof, "nb"); got = execute(prof, "print(open('excel.csv', encoding='cp1252').read().split(), open('data/ventes.csv').read().split()[-1])"); check("Python lit les modifications", got == "['ville;prix', 'Nîmes;3', 'Orléans;4'] Brest,9,1", got)
    order = prof.locator("#panel-notebooks > .folder").first.locator(".folder-body .label").all_inner_texts(); check("Tous par ordre alphabétique", order == ["casse.png", "donnees.parquet", "excel.csv", "gros.csv", "lisez.txt", "logo.png", "nb"], order)
    # Une image s'affiche ; sans éditeur pour lui, un fichier se télécharge, et ce qui était ouvert le reste
    picture = lambda p: expect(p.locator(".picture img")).to_have_js_property("naturalWidth", 2, timeout=15_000)
    def saved(p, name):
        """Par « Télécharger », dans le menu du fichier."""
        p.locator(".panel:visible").get_by_role("button", name=f"Actions : {name}").click()
        return fetch_file(p, p.get_by_role("menuitem", name="Télécharger"))
    label(prof, "casse.png").click(); title(prof, "casse.png"); expect(prof.locator(".picture")).to_contain_text("illisible")
    label(prof, "logo.png").click(); title(prof, "logo.png"); picture(prof); check("Image affichée, et téléchargeable", save_open(prof) == ("logo.png", PNG) == saved(prof, "logo.png"))
    if SHOTS: prof.screenshot(path=f"{SHOTS}/image.png"); prof.get_by_role("button", name="Actions : logo.png").click(); prof.screenshot(path=f"{SHOTS}/file-menu.png"); prof.keyboard.press("Escape")
    act(prof, "nb", "Ouvrir"); title(prof, "nb"); check("Parquet téléchargé d'un clic", fetch_file(prof, label(prof, "donnees.parquet")) == ("donnees.parquet", b"PAR1\0\1") == saved(prof, "donnees.parquet")); title(prof, "nb")
    check("Menu : texte et notebook téléchargés", saved(prof, "lisez.txt") == ("lisez.txt", b"bonjour") and saved(prof, "nb")[0] == "nb.ipynb"); step("encodages, images, téléchargements")
    # Python réécrit le fichier ouvert : l'éditeur suit
    label(prof, "nb").click(); title(prof, "nb"); cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+a"); prof.keyboard.insert_text("import time; time.sleep(4); open('excel.csv', 'w').write('a;b\\n1;2')"); prof.keyboard.press("Control+Enter"); label(prof, "excel.csv").click(); title(prof, "excel.csv"); expect(prof.locator(".cm-line").first).to_have_text("a;b", timeout=60_000); check("L'éditeur suit Python", lines(prof) == ["a;b", "1;2"], lines(prof))

    # Une image et un Parquet se montrent en direct comme le reste : la copie suit, se garde, se retire
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click(); prof.get_by_role("button", name="Accepter").click(timeout=45_000); alice.get_by_role("button", name="Ajouter", exact=True).wait_for(timeout=20_000)
    act(prof, "TP", "Distribuer ce répertoire…"); prof.get_by_role("button", name="Envoyer").click(); side(alice, "Mes notebooks"); label(alice, "gros.csv").wait_for(timeout=30_000); title(alice, "nb"); check("Le premier notebook s'ouvre à l'arrivée", True)
    side(alice, "Formateur")
    act(prof, "logo.png", "Montrer en direct"); act(prof, "donnees.parquet", "Montrer en direct"); label(alice, "logo.png").wait_for(timeout=10_000); label(alice, "logo.png").click(); title(alice, "logo.png"); picture(alice); expect(alice.locator(".context")).to_contain_text("lecture seule"); check("Montré en direct, téléchargeable", saved(alice, "donnees.parquet")[1] == b"PAR1\0\1")
    label(prof, "nb").click(); title(prof, "nb"); execute(prof, f"import base64; open('logo.png', 'wb').write(base64.b64decode('{b64(WIDE)}')); 0"); expect(alice.locator(".picture img")).to_have_js_property("naturalWidth", 3, timeout=10_000); check("L'image suit en direct", save_open(alice) == ("logo.png", WIDE)); act(prof, "logo.png", "Ne plus montrer en direct"); expect(alice.locator("#panel-live .item", has_text="logo.png")).to_contain_text("copie", timeout=8_000)
    alice.reload(); alice.locator(".nb-head h2").wait_for(timeout=15_000); side(alice, "Formateur"); label(alice, "logo.png").click(); title(alice, "logo.png"); check("Copie gardée", save_open(alice)[1] == WIDE); act(prof, "logo.png", "Retirer chez les apprenants"); expect(label(alice, "logo.png")).to_have_count(0, timeout=10_000); expect(label(alice, "donnees.parquet")).to_have_count(1)
    side(alice, "Mes notebooks"); act(prof, "logo.png", "Distribuer"); arrived(alice, "logo.png"); act(prof, "logo.png", "Voir chez tous"); expect(prof.locator(".picture img")).to_have_js_property("naturalWidth", 3, timeout=10_000); act(prof, "donnees.parquet", "Voir chez tous"); expect(prof.locator(".workspace")).to_contain_text("s’ouvre en dehors de Belay", timeout=10_000); check("Voir chez tous : un clic pour télécharger", fetch_file(prof, prof.locator(".empty").get_by_role("button", name="Télécharger"))[1] == b"PAR1\0\1")
    side(prof, "Apprenants"); head = prof.locator(".learner-name")
    if head.get_attribute("aria-expanded") == "false": head.click()
    check("Télécharger depuis l'onglet Apprenants", saved(prof, "lisez.txt")[1] == b"bonjour" and saved(prof, "nb")[0] == "nb.ipynb" and saved(prof, "logo.png")[1] == WIDE)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/learner-menu.png"); side(alice, "Mes notebooks"); alice.screenshot(path=f"{SHOTS}/alice-side.png"); side(prof, "Notebooks"); step("images en direct")

    # Un texte distribué comme une donnée par une ancienne version : ouvert et modifié de la même façon
    prof.evaluate("""async data => { const {Blobs} = await import('./app/files.js'), key = Object.keys(localStorage).find(k => k.startsWith('belay:prof:')), s = JSON.parse(localStorage[key])
      const hash = await new Blobs('prof/' + s.id).put(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer); (s.files ??= []).push({id: 'vieux', name: 'vieux.csv', folder: s.folders[0].id, hash, size: 1, given: hash, reserved: false}); localStorage[key] = JSON.stringify(s) }""", b64(EXCEL))
    prof.reload(); expect(prof.locator(".workspace")).to_contain_text("s’ouvre en dehors de Belay", timeout=15_000); label(prof, "vieux.csv").click(); title(prof, "vieux.csv"); content(prof).click(); prof.keyboard.press("Control+End"); prof.keyboard.type("Orléans;4"); prof.reload(); prof.locator(".nb-head h2").wait_for(timeout=15_000); prof.wait_for_timeout(500); label(prof, "vieux.csv").click(); title(prof, "vieux.csv"); check("Rechargé aussitôt : rien de perdu", grab(prof, "vieux.csv") == EXCEL + "Orléans;4".encode("cp1252"), lines(prof))
    label(prof, "nb").click(); title(prof, "nb"); got = execute(prof, "open('vieux.csv', 'a', encoding='cp1252').write('\\né'); 0"); label(prof, "vieux.csv").click(); title(prof, "vieux.csv"); check("L'éditeur montre ce que Python y a écrit", lines(prof)[-1] == "é", lines(prof)); step("ancienne donnée")
    print("problèmes :", problems); raise SystemExit(bool(problems))
