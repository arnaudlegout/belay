"""Un fichier écrit par Python est un fichier comme les autres : rangé là où Python l'écrit, ouvert, modifié, renommé, distribué."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"; root.mkdir()
(root / "nb.ipynb").write_bytes(notebook(("code", "1"))); (root / "importé.bin").write_bytes(b"\0avant")
MAKE = r"""import os
with open('notes.txt', 'w') as f: f.write('un\n')
open('ventes.csv', 'w', newline='').write('a,b\r\n1,2\r\n'); open('outil.py', 'w').write('v = 7')
os.makedirs('sorties'); open('sorties/r.csv', 'w').write('x\n1\n'); open('/formation/haut.txt', 'w').write('racine')
open('image.bin', 'wb').write(b'\0\1'); open('tmp.txt', 'w').write('x'); print('fait')"""

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url, "Créés"); choose_dir(prof, root)
    prof.get_by_role("button", name="Ajouter", exact=True).click(); prof.get_by_role("menuitem", name="Importer un répertoire…").click(); expect(prof.locator(".nb-head h2")).to_have_text("nb")
    re = __import__("re")
    def folder(p, name): return p.locator(".folder", has=p.locator(".folder-name .label", has_text=re.compile(f"^{name}$"))).locator(".folder-body")
    def names(p, name): return sorted(folder(p, name).locator(".label").all_inner_texts())
    def loose(p): return p.locator(".panel:visible > .folder:not(:has(.folder-name)) .label")
    def execute(p, code, timeout=90_000):
        cell(p, 0).locator(".cm-content").click(); p.keyboard.press("Control+a"); p.keyboard.insert_text(code); p.keyboard.press("Control+Enter"); p.wait_for_timeout(300); done(p, 0, timeout); p.wait_for_timeout(400); return cell(p, 0).locator(".outputs").inner_text().strip()
    def go(p, name, where=None): (folder(p, where) if where else p.locator(".panel:visible")).locator(".item .label").get_by_text(name, exact=True).click(); expect(p.locator(".nb-head h2")).to_have_text(name)
    def actions(p, name): p.get_by_role("button", name=f"Actions : {name}", exact=True).click(); got = p.locator(".menu:popover-open button").evaluate_all("l => l.map(b => b.ariaLabel)"); p.keyboard.press("Escape"); return got
    def rename(p, name, new): act(p, name, "Renommer (F2)"); p.locator(".rename").fill(new); p.keyboard.press("Enter"); p.locator(".rename").wait_for(state="detached")
    content = lambda p: p.locator(".text-file .cm-content")
    def grab(p, name):
        return fetch_file(p, p.locator(".panel:visible .item:not(.folder-name)").filter(has=p.locator(".label").get_by_text(name, exact=True)))[1]

    # Chacun est rangé là où Python l'a écrit, sans section à part
    execute(prof, MAKE); expect(folder(prof, "TP/sorties").locator(".label")).to_have_text(["r.csv"], timeout=10_000)
    check("À côté du notebook", names(prof, "TP") == sorted(["nb", "importé.bin", "notes.txt", "ventes.csv", "outil.py", "image.bin", "tmp.txt"]), names(prof, "TP")); check("Chemin absolu : à la racine", loose(prof).all_inner_texts() == ["haut.txt"], loose(prof).all_inner_texts())
    check("Aucune section à part", prof.get_by_text("créés par Python").count() == 0 and prof.get_by_text("Données", exact=True).count() == 0); step("fichiers rangés")
    # Mêmes propriétés que ceux du bouton « Ajouter »
    act(prof, "TP", "Nouveau fichier texte ici…"); prof.locator("dialog input").fill("main.csv"); prof.get_by_role("button", name="Créer", exact=True).click(); expect(prof.locator(".nb-head h2")).to_have_text("main.csv")
    for a, b in (("main.csv", "ventes.csv"), ("main.csv", "notes.txt"), ("importé.bin", "image.bin")): x, y = actions(prof, a), actions(prof, b); check(f"Menu de {b}, comme {a}", x == y and "Renommer (F2)" in y and "Déplacer vers…" in y and "Distribuer" in y, (x, y))
    go(prof, "ventes.csv"); check("Ouvert dans l'éditeur", content(prof).inner_text().split() == ["a,b", "1,2"], content(prof).inner_text()); content(prof).click(); prof.keyboard.press("Control+End"); prof.keyboard.type("3,4")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/created.png")
    go(prof, "nb"); got = execute(prof, "import os, outil; os.remove('tmp.txt'); open('importé.bin', 'wb').write(b'\\0apres'); open('notes.txt', 'a').write('deux\\n'); print(outil.v, open('ventes.csv').read().split())"); check("Modification relue par Python", got == "7 ['a,b', '1,2', '3,4']", got)
    check("Effacé par Python : disparu", "tmp.txt" not in names(prof, "TP"), names(prof, "TP")); check("Donnée importée, mise à jour sur place", grab(prof, "importé.bin") == b"\0apres"); go(prof, "notes.txt"); check("Complété par Python", content(prof).inner_text().split() == ["un", "deux"], content(prof).inner_text())
    # D'un texte à autre chose, et retour
    go(prof, "nb"); execute(prof, "open('notes.txt', 'wb').write(b'\\0\\1')"); check("Texte devenu binaire", grab(prof, "notes.txt") == b"\0\1", names(prof, "TP")); go(prof, "nb"); execute(prof, "open('notes.txt', 'w').write('retour')"); go(prof, "notes.txt"); check("Et retour", content(prof).inner_text().strip() == "retour" and names(prof, "TP").count("notes.txt") == 1, names(prof, "TP"))
    rename(prof, "image.bin", "photo"); expect(folder(prof, "TP").get_by_text("photo.bin", exact=True)).to_be_visible(); act(prof, "photo.bin", "Déplacer vers…"); prof.get_by_role("menuitem", name="TP/sorties", exact=True).click(); rename(prof, "ventes.csv", "ventes 2027"); expect(folder(prof, "TP").get_by_text("ventes 2027.csv", exact=True)).to_be_visible()
    go(prof, "nb"); got = execute(prof, "print(sorted(os.listdir()), os.listdir('sorties'))"); check("Python suit", "'ventes 2027.csv'" in got and "image.bin" not in got and "photo.bin" in got and "'ventes.csv'" not in got, got); step("ouvrir, modifier, renommer, déplacer, effacer")
    # Beaucoup de fichiers d'un coup
    execute(prof, "os.makedirs('/formation/jeu'); [open(f'/formation/jeu/{i}.txt', 'w').write(str(i)) for i in range(60)]; 0"); expect(folder(prof, "jeu").locator(".item")).to_have_count(60, timeout=10_000)
    before = prof.locator("#panel-notebooks .label").all_inner_texts(); prof.reload(); prof.locator(".nb-head h2").wait_for(timeout=15_000); got = prof.locator("#panel-notebooks .label").all_inner_texts(); check("Identique après rechargement", got == before, (got, before)); step("rechargement")

    # Distribués comme les autres, et retrouvés par l'apprenant
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click(); prof.get_by_role("button", name="Accepter").click(timeout=45_000); alice.get_by_role("button", name="Ajouter", exact=True).wait_for(timeout=20_000)
    act(prof, "nb", "Distribuer"); title = alice.locator(".nb-head h2"); expect(title).to_have_text("nb", timeout=15_000); side(alice, "Mes notebooks"); alice.wait_for_timeout(800); check("Distribuer un notebook n'envoie que lui", names(alice, "TP") == ["nb"], names(alice, "TP"))
    prof.get_by_role("button", name="Distribuer, ").click(); [prof.locator(".checklist label", has_text=t).locator("input").first.check() for t in ("importé.bin", "ventes 2027.csv", "outil.py")]; prof.get_by_role("button", name="Envoyer").click()
    side(alice, "Mes notebooks"); expect(folder(alice, "TP").locator(".label").get_by_text("ventes 2027.csv", exact=True)).to_be_visible(timeout=15_000); arrived(alice, "importé.bin")
    go(alice, "nb"); got = execute(alice, "import os; open('importé.bin', 'ab').write(b'!'); open('à moi.csv', 'w').write('z'); print(open('ventes 2027.csv').read().split())"); check("Lu chez l'apprenant", got == "['a,b', '1,2', '3,4']", got)
    check("Modifié par son Python", grab(alice, "importé.bin") == b"\0apres!"); go(alice, "à moi.csv"); check("Ouvert chez l'apprenant", content(alice).inner_text().strip() == "z")
    side(prof, "Apprenants"); who = prof.locator(".learner"); who.locator(".learner-name").click(); who.locator(".item", has_text="à moi.csv").click(timeout=10_000); expect(content(prof)).to_have_text("z", timeout=10_000); content(prof).click(); prof.keyboard.type("y"); expect(content(alice)).to_contain_text("y", timeout=8_000); check("Le formateur l'ouvre et le modifie", True); step("distribution")
    # Le formateur renomme, met à jour puis retire un fichier que l'apprenant a modifié : ses versions vont aux archives, comme pour un notebook
    archives = alice.locator(".archives .item")
    side(prof, "Notebooks"); rename(prof, "importé.bin", "donnée.bin"); arrived(alice, "donnée.bin"); check("Renommé, toujours modifié", grab(alice, "donnée.bin") == b"\0apres!")
    side(prof, "Notebooks"); go(prof, "nb"); execute(prof, "open('donnée.bin', 'wb').write(b'\\0trois')"); act(prof, "donnée.bin", "Mettre à jour chez les apprenants"); expect(archives).to_have_count(1, timeout=10_000); check("Mise à jour : sa version est dans les archives", fetch_file(alice, archives.first)[1] == b"\0apres!"); alice.wait_for_timeout(1000); check("La nouvelle est en place", grab(alice, "donnée.bin") == b"\0trois")
    go(alice, "nb"); execute(alice, "open('donnée.bin', 'ab').write(b'?')"); act(prof, "donnée.bin", "Retirer chez les apprenants"); expect(archives).to_have_count(2, timeout=8_000); check("Retiré : version modifiée gardée", fetch_file(alice, archives.filter(has_text="retiré"))[1] == b"\0trois?"); check("Plus dans son répertoire", "donnée.bin" not in names(alice, "TP")); step("renommée et retirée")

    # Fichiers rangés à part par une ancienne version : ils rejoignent leur répertoire
    prof.evaluate("""async () => { const {Blobs} = await import('./app/files.js'), s = JSON.parse(Object.entries(localStorage).find(([k]) => k.startsWith('belay:prof:'))[1]), f = {hash: await new Blobs('prof/' + s.id).put(new TextEncoder().encode('\\0trois').buffer), size: 6}
      localStorage['belay:files:prof/' + s.id] = JSON.stringify([{path: '/formation/TP/ancien.bin', hash: f.hash, size: f.size, base: null}, {path: '/formation/TP/nb.ipynb', hash: f.hash, size: f.size, base: null}]) }""")
    prof.reload(); prof.locator(".nb-head h2").wait_for(timeout=15_000); got = names(prof, "TP"); check("Anciens fichiers adoptés", "ancien.bin" in got and "nb (2).ipynb" in got and grab(prof, "ancien.bin") == b"\0trois", got)
    print("problèmes :", problems); raise SystemExit(bool(problems))
