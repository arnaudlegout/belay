"""Sauvegarde automatique : écriture, perte des données du navigateur, reprise, suppression.
Le sélecteur de répertoire est remplacé par un répertoire du navigateur (OPFS), qui a la même interface."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
LIST = """async () => { const out = {}; const walk = async (d, path) => { for await (const [n, e] of d.entries()) e.kind === 'file' ? (out[path + n] = (await e.getFile()).size) : await walk(e, path + n + '/') }
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Belay', {create: true}), ''); return out }"""
WIPE = """async () => { localStorage.clear(); for (const d of await indexedDB.databases()) await new Promise((ok, ko) => { const r = indexedDB.deleteDatabase(d.name); r.onsuccess = ok; r.onerror = r.onblocked = () => ko(d.name) }) }"""
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "Mes exos"
def write(rel, data): f = root / rel; f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(data)
write("Exo 1.ipynb", notebook(("code", "import pandas as pd; len(open('data/b.bin', 'rb').read()) == 2 and pd.read_csv('data/v.csv').shape"))); write("data/v.csv", b"\xef\xbb\xbfa,b\n1,2\n"); write("data/b.bin", b"\0\1")

def save_now(p):  # comme lorsqu'on change d'onglet ; seule la première sauvegarde attend les 10 secondes
    p.evaluate("() => { Object.defineProperty(document, 'hidden', {get: () => true, configurable: true}); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden }"); p.wait_for_timeout(1500)
with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url)
    expect(prof.locator(".inactive")).to_contain_text("n’existent que dans ce navigateur")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/home-inactive.png")
    box = prof.get_by_label("Sauvegarde automatique")
    assert not box.is_checked(); box.click(); expect(box).to_be_checked()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/backup-home.png")
    prof.get_by_label("Nom de la formation").fill("Data 2027")
    choose_dir(prof, root); choose_text(prof, "evaluation.txt", "Votre avis :\n".encode())
    prof.get_by_role("button", name="Créer une formation préconfigurée").click()
    prof.get_by_role("button", name="Importer le répertoire d’exercices…").click(); expect(prof.locator(".chosen").first).to_contain_text("Mes exos")
    prof.get_by_role("button", name="Importer le fichier d’évaluation…").click(); expect(prof.locator(".chosen").last).to_have_text("evaluation.txt")
    prof.get_by_role("button", name="Créer la formation").click(); prof.get_by_role("button", name="Envoyer").click(timeout=15_000)
    expect(box).to_be_checked(); page_url = prof.url
    def type_at_end(p, i, text): cell(p, i).locator(".cm-content").click(); p.keyboard.press("Control+End"); p.keyboard.type(text)
    prof.locator(".own .item", has_text="notebook_prof").click(); type_at_end(prof, 0, "\nprint('sortie gardée')"); run(prof, 0); done(prof, 0)
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite"))
    alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000)
    alice.get_by_role("button", name="Évaluer la formation").click(timeout=15_000); alice.locator(".text-file .cm-content").click(); alice.keyboard.type("Très bien ! ")
    prof.wait_for_timeout(11_500); files = prof.evaluate(LIST)
    print("sauvegarde :", len(files), "fichiers,", sum(files.values()), "octets, état", repr(prof.locator(".autosave small").inner_text()))
    if SHOTS: prof.screenshot(path=f"{SHOTS}/backup.png")
    expect(prof.locator(".backup-notice")).to_be_hidden(); step("sauvegardé sans rien faire")
    box.click(); expect(prof.locator(".backup-notice")).to_contain_text("n’existe que dans ce navigateur"); prof.get_by_role("button", name="Activer la sauvegarde").click()
    expect(prof.locator(".backup-notice")).to_be_hidden(); expect(box).to_be_checked(); step("bandeau quand la sauvegarde est coupée")
    box.click(); prof.wait_for_timeout(200)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/notice.png")
    prof.get_by_role("button", name="Ne plus afficher ce message").click(); expect(prof.locator(".backup-notice")).to_be_hidden()
    prof.reload(); prof.locator("[data-invite]").wait_for(); prof.wait_for_timeout(500); expect(prof.locator(".backup-notice")).to_be_hidden()
    box.click(); expect(box).to_be_checked(); step("bandeau fermé pour de bon")
    other = new_page(browser, "autre navigateur", problems); other.add_init_script("delete window.showDirectoryPicker; Object.defineProperty(navigator, 'userAgent', {value: 'Gecko/20100101 Firefox/140.0'}); navigator.clipboard.writeText = async t => { window.copied = t }"); other.goto(url)
    expect(other.get_by_role("alert").locator("h2")).to_have_text("Formateur : utilisez Chrome"); expect(other.get_by_role("alert")).to_contain_text("partiellement dans Firefox")
    other.get_by_role("button", name="Copier l’adresse pour l’ouvrir dans Chrome").click(); expect(other.locator(".warning [role=status]")).to_contain_text("collez-la dans Chrome"); assert other.evaluate("window.copied") == url
    if SHOTS: other.screenshot(path=f"{SHOTS}/firefox-home.png")
    create_session(other, url); expect(other.locator(".backup-notice")).to_contain_text("Utilisez Chrome")
    if SHOTS: other.screenshot(path=f"{SHOTS}/firefox-session.png")
    other.close()

    recover = prof.locator(".recover button"); again = "Choisir un autre répertoire…"; said = prof.locator(".recover [role=status]")
    prof.goto(url); recover.click(); expect(said).to_have_text("Aucune formation perdue dans le répertoire « Belay »."); assert not prof.evaluate("window.picks"); expect(recover).to_have_text(again)
    prof.reload(); prof.wait_for_timeout(500); prof.evaluate(WIPE); prof.reload()  # données effacées : un clic, le répertoire, et tout revient
    expect(prof.locator(".sessions li")).to_have_count(0)
    # Mauvais répertoire : rien n'est retenu, la sauvegarde ne s'y active pas, et le même bouton en propose un autre
    prof.evaluate("window.backupDir = 'Photos'"); recover.click(); expect(said).to_have_text("Le répertoire « Photos » ne contient aucune formation sauvegardée."); expect(recover).to_have_text(again); expect(recover).to_be_enabled(); assert not box.is_checked()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/recover-wrong.png")
    recover.click(); prof.wait_for_timeout(300); assert prof.evaluate("window.picks") == ["belay", "belay"]
    prof.evaluate("() => { window.real = showDirectoryPicker; window.showDirectoryPicker = async () => { throw new DOMException('', 'AbortError') } }"); recover.click(); prof.wait_for_timeout(200); expect(recover).to_be_enabled(); expect(said).to_contain_text("« Photos »")
    prof.evaluate("() => { window.showDirectoryPicker = async () => { for await (const d of (await (await navigator.storage.getDirectory()).getDirectoryHandle('Belay')).values()) return d } }"); recover.click(); expect(said).to_have_text("1 formation restaurée : Data 2027. Pour les autres, choisissez le répertoire qui les réunit."); expect(recover).to_have_text(again); assert not box.is_checked()
    # Répertoire de la formation elle-même : elle est restaurée, mais la sauvegarde ne s'y installe jamais
    if SHOTS: prof.screenshot(path=f"{SHOTS}/recover-alone.png")
    recover.click(); expect(said).to_contain_text("« Data 2027 » est déjà dans ce navigateur."); files = prof.evaluate(LIST); box.click(); prof.wait_for_timeout(500); assert not box.is_checked()
    prof.locator(".sessions a").click(); prof.locator("[data-invite]").wait_for(timeout=15_000); prof.locator(".own .item", has_text="notebook_prof").click(); expect(cell(prof, 0).locator(".outputs")).to_contain_text("sortie gardée"); assert prof.url == page_url and prof.evaluate(LIST) == files
    # Retenu par une ancienne version : oublié à l'ouverture de l'accueil
    prof.goto(url); prof.evaluate("""async () => { let d; for await (const x of (await (await navigator.storage.getDirectory()).getDirectoryHandle('Belay')).values()) d = x
        await new Promise(ok => { const r = indexedDB.open('belay-backup', 1); r.onupgradeneeded = () => r.result.createObjectStore('settings'); r.onsuccess = () => { const t = r.result.transaction('settings', 'readwrite'); t.objectStore('settings').put(d, 'directory'); t.objectStore('settings').put(true, 'enabled'); t.oncomplete = () => (r.result.close(), ok()) } }) }""")
    prof.reload(); prof.wait_for_timeout(700); assert not box.is_checked(); assert prof.evaluate(LIST) == files; prof.evaluate(WIPE); prof.reload()
    prof.evaluate("window.backupDir = 'Belay'"); recover.click(); expect(said).to_have_text("1 formation restaurée : Data 2027."); expect(recover).to_have_text("Restaurer des formations perdues")
    assert "absente" not in prof.locator(".versions").inner_text(); expect(box).to_be_checked()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/recover.png")
    step("bouton : rien de perdu, mauvais répertoire refusé, formation restaurée seule ou avec les autres")
    # Sauvegarde déjà activée dans un répertoire vide : le bouton en demande un autre tout de suite, et c'est lui qui sert ensuite
    prof.reload(); prof.wait_for_timeout(500); prof.evaluate(WIPE); prof.reload(); prof.evaluate("window.backupDir = 'Photos'"); box.click(); expect(box).to_be_checked(); expect(prof.locator("main")).to_contain_text("dans le répertoire « Photos »"); prof.wait_for_timeout(300)
    prof.evaluate("window.backupDir = 'Belay'"); recover.click(); expect(said).to_have_text("1 formation restaurée : Data 2027."); expect(prof.locator("main")).to_contain_text("dans le répertoire « Belay »")
    # Sauvegarde en service : chercher ailleurs ne la déplace pas
    prof.evaluate("async () => { const top = await navigator.storage.getDirectory(); const copy = async (a, b) => { for await (const e of a.values()) if (e.kind === 'file') { const w = await (await b.getFileHandle(e.name, {create: true})).createWritable(); await w.write(await e.getFile()); await w.close() } else await copy(e, await b.getDirectoryHandle(e.name, {create: true})) }; await copy(await top.getDirectoryHandle('Belay'), await top.getDirectoryHandle('Ancien', {create: true})) }")
    recover.click(); expect(recover).to_have_text(again); prof.evaluate("window.backupDir = 'Ancien'"); recover.click(); expect(said).to_have_text("Aucune formation perdue dans le répertoire « Ancien »."); expect(prof.locator("main")).to_contain_text("dans le répertoire « Belay »")
    prof.evaluate("window.backupDir = 'Belay'"); step("répertoire vide remplacé, sauvegarde en service laissée en place")
    prof.reload(); prof.wait_for_timeout(500); prof.evaluate(WIPE); prof.reload()
    prof.get_by_label("Nom de la formation").wait_for(); assert prof.locator(".sessions li").count() == 0 and not box.is_checked()
    box.click(); expect(prof.locator(".sessions li")).to_have_count(1); print("proposée :", prof.locator(".sessions li").inner_text())
    versions = prof.locator(".versions span"); assert versions.first.inner_text() == "Navigateur : absente"; saved = versions.last.inner_text().removeprefix("Sauvegarde : "); assert "2" in saved
    if SHOTS: prof.screenshot(path=f"{SHOTS}/backup-restore.png")
    prof.locator(".sessions a").click(); prof.locator("[data-invite]").wait_for(timeout=15_000); assert prof.url == page_url
    assert prof.locator(".folder-name .label").all_inner_texts() == ["EspaceProf", "EspaceFormation", "Exos", "Exos/data"]; expect(prof.locator(".evaluation .count-text")).to_have_text("1 sur 1")
    prof.locator(".own .item", has_text="notebook_prof").click(); expect(cell(prof, 0).locator(".outputs")).to_contain_text("sortie gardée")
    prof.locator(".own .item", has_text="Exo 1").click(); run(prof, 0); done(prof, 0); assert "(1, 2)" in cell(prof, 0).locator(".outputs").inner_text()
    step("navigateur vidé, formation reprise : répertoires, sorties, données")
    expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=60_000)
    prof.locator(".own .item", has_text="notebook_prof").click(); type_at_end(prof, 1, "  # après la reprise")
    mine = alice.locator(".item", has_text="notebook_prof"); side(alice, "Formateur"); mine.click(); expect(cell(alice, 1)).to_contain_text("# après la reprise", timeout=10_000); assert mine.count() == 1
    with prof.expect_download() as dl: prof.get_by_role("button", name="Voir les évaluations").click()
    assert "Très bien !" in pathlib.Path(dl.value.path()).read_bytes().decode("utf-8", "ignore")
    step("Alice reconnue, son travail et sa copie de notebook_prof suivent toujours")

    save_now(prof); prof.goto(url); prof.wait_for_timeout(300)  # perte partielle : un seul notebook
    assert prof.locator(".sessions li").count() == 1
    expect(prof.locator(".versions span")).to_have_count(2); here, there = (t.split(" : ")[1] for t in prof.locator(".versions span").all_inner_texts()); print("versions :", here, "|", there); assert here == there
    if SHOTS: prof.screenshot(path=f"{SHOTS}/versions.png")
    prof.evaluate("async () => { const s = JSON.parse(localStorage[Object.keys(localStorage).find(k => k.startsWith('belay:prof:'))]); await new Promise(ok => indexedDB.deleteDatabase(`belay/${s.id}/prof/${s.notebooks[0].id}`).onsuccess = ok) }")
    prof.goto(page_url); prof.locator(".own .item", has_text="notebook_prof").click(timeout=15_000); expect(cell(prof, 1)).to_contain_text("# après la reprise")
    step("notebook perdu par le navigateur : repris tout seul")
    before = prof.evaluate(LIST); type_at_end(prof, 1, " x"); save_now(prof); after = prof.evaluate(LIST)
    changed = [n for n in after if after[n] != before.get(n)]; print("fichiers réécrits après une frappe :", len(changed)); assert 1 <= len(changed) <= 3
    act(prof, "Exo 1", "Supprimer…"); save_now(prof); assert len(prof.evaluate(LIST)) == len(after) - 2
    prof.goto(url); prof.get_by_role("button", name="Supprimer Data 2027").click(); expect(prof.locator(".sessions li")).to_have_count(0)
    prof.wait_for_timeout(300); assert prof.evaluate(LIST) == {}; prof.reload(); prof.wait_for_timeout(500); assert prof.locator(".sessions li").count() == 0
    step("suppression : sauvegarde effacée, rien ne réapparaît")
    # Bandeau fermé, mais sauvegarde activée et en panne : le problème reste signalé, sans croix
    prof.evaluate("localStorage['belay:backup-notice'] = 'closed'"); box.is_checked() or box.click(); create_session(prof, url, "Panne"); save_now(prof)
    prof.evaluate("navigator.storage.getDirectory().then(d => d.removeEntry('Belay', {recursive: true}))"); save_now(prof)
    expect(prof.locator(".backup-notice")).to_be_visible(timeout=15_000); expect(prof.get_by_role("button", name="Ne plus afficher ce message")).to_be_hidden(); step("panne signalée malgré tout :  " + prof.locator(".backup-notice span").first.inner_text())
    print("erreurs JS :", problems); raise SystemExit(bool(problems))
