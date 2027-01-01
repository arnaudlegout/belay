"""Textes de plus de 20 Mo : une fenêtre laisse le choix entre ouvrir et télécharger ; ensuite, des fichiers comme les autres."""
import base64, os, re, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"; root.mkdir()
def write_file(name, data): (root / name).parent.mkdir(exist_ok=True); (root / name).write_bytes(data)
BIG = b"n;texte\r\n" + b"".join(b"%d;ligne %d\r\n" % (k, k) for k in range(1_300_000))
PNG = b"\0"
EXCEL = "ville;prix\r\nNîmes;3\r\n".encode("cp1252")
write_file("nb.ipynb", notebook(("code", "1"))); write_file("data/ventes.csv", 'ville,"prix, TTC",n\nNice,"1,5",2\n'.encode()); write_file("lisez.txt", b"bonjour"); write_file("excel.csv", EXCEL); write_file("gros.csv", BIG); write_file("intact.csv", BIG); write_file("casse.png", b"\x89PNG\0\1"); write_file("donnees.parquet", b"PAR1\0\1"); write_file("logo.png", PNG)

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
    # Gros fichier : au choix
    label(prof, "gros.csv").click(); expect(dialog(prof)).to_contain_text("grand fichier"); expect(dialog(prof)).to_contain_text("risque d’être lent")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/large.png")
    dialog(prof).get_by_role("button", name="Annuler").click(); expect(dialog(prof)).to_have_count(0); title(prof, "nb"); prof.wait_for_timeout(500); label(prof, "gros.csv").click()
    with prof.expect_download() as dl: dialog(prof).get_by_role("button", name="Télécharger").click()
    check("Gros fichier téléchargé", pathlib.Path(dl.value.path()).read_bytes() == BIG); title(prof, "nb"); prof.wait_for_timeout(500); label(prof, "gros.csv").click(); dialog(prof).get_by_role("button", name="Ouvrir dans l’éditeur").click(); title(prof, "gros.csv"); check("Gros fichier ouvert", lines(prof)[:2] == ["n;texte", "0;ligne 0"], lines(prof)[:3])
    content(prof).click(); prof.keyboard.press("Control+Home"); prof.keyboard.type("X"); prof.reload(); prof.locator(".workspace").get_by_role("button", name="Ouvrir…").click(timeout=15_000)  # un grand fichier ne se rouvre pas tout seul
    with prof.expect_download() as dl: dialog(prof).get_by_role("button", name="Télécharger").click()
    check("Rechargé aussitôt : rien de perdu", pathlib.Path(dl.value.path()).read_bytes() == b"X" + BIG); step("gros fichier")
    # L'apprenant ouvre et modifie sa copie ; une mise à jour ne lui fait rien perdre
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click(); prof.get_by_role("button", name="Accepter").click(timeout=45_000); alice.get_by_role("button", name="Ajouter", exact=True).wait_for(timeout=20_000)
    act(prof, "TP", "Distribuer ce répertoire…"); prof.get_by_role("button", name="Envoyer").click(); side(alice, "Mes notebooks"); label(alice, "gros.csv").wait_for(timeout=30_000); title(alice, "nb"); check("Le premier notebook s'ouvre à l'arrivée", True)
    label(alice, "gros.csv").click(); dialog(alice).get_by_role("button", name="Ouvrir dans l’éditeur").click(); title(alice, "gros.csv"); content(alice).click(); alice.keyboard.press("Control+Home"); alice.keyboard.type("Y"); label(alice, "nb").click(); title(alice, "nb"); got = execute(alice, "print(open('gros.csv').readline().strip())"); check("Modifié chez l'apprenant", got == "YXn;texte", got)
    side(prof, "Apprenants"); who = prof.locator(".learner"); who.locator(".learner-name").click(); who.locator(".item", has_text="gros.csv").click(timeout=10_000); dialog(prof).get_by_role("button", name="Ouvrir dans l’éditeur").click(timeout=20_000); title(prof, "gros.csv"); expect(prof.locator(".cm-line").first).to_contain_text("Xn;texte", timeout=20_000); print("ok  Le formateur l'ouvre"); content(prof).click(); prof.keyboard.press("Control+Home"); prof.keyboard.type("P"); alice.wait_for_timeout(1500); check("Et le modifie", grab(alice, "gros.csv") == b"PYX" + BIG)
    side(prof, "Notebooks"); act(prof, "gros.csv", "Montrer en direct"); act(prof, "intact.csv", "Montrer en direct"); side(alice, "Formateur"); label(alice, "gros.csv").click(timeout=10_000); dialog(alice).get_by_role("button", name="Ouvrir dans l’éditeur").click(timeout=30_000); title(alice, "gros.csv"); check("Gros fichier montré en direct", lines(alice)[0] == "Xn;texte", lines(alice)[:2]); step("en direct")
    # Jamais ouvert par le formateur : l'apprenant en lit une copie, qui suit dès que le formateur y écrit
    label(alice, "intact.csv").click(); dialog(alice).get_by_role("button", name="Ouvrir dans l’éditeur").click(timeout=30_000); title(alice, "intact.csv"); check("Lecture seule", lines(alice)[0] == "n;texte" and content(alice).get_attribute("contenteditable") == "false", lines(alice)[:2])
    label(prof, "intact.csv").click(); dialog(prof).get_by_role("button", name="Ouvrir dans l’éditeur").click(); title(prof, "intact.csv"); button = prof.get_by_role("button", name="Actions : intact.csv").locator("xpath=.."); prof.wait_for_timeout(800); check("Ouvrir ne modifie rien", "modifié" not in button.inner_text(), button.inner_text())
    content(prof).click(); prof.keyboard.press("Control+Home"); prof.keyboard.type("Z"); expect(alice.locator(".cm-line").first).to_have_text(re.compile(r"^Z\W*(Formateur)?\W*n;texte"), timeout=30_000); expect(button).to_contain_text("modifié depuis l’envoi"); step("la copie suit")
    print("problèmes :", problems); raise SystemExit(bool(problems))
