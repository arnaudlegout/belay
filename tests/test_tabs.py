"""One tab per learner: each one comes back to the place where it was left, whatever the type of file."""
import os, tempfile
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
tmp = tempfile.TemporaryDirectory(); root = pathlib.Path(tmp.name) / "TP"; root.mkdir()
(root / "long.ipynb").write_bytes(notebook(*[x for i in range(30) for x in (("markdown", f"## Partie {i}\n\nDu texte."), ("code", "\n".join(f"v{i}_{k} = {k}" for k in range(6))))]))
(root / "outil.py").write_bytes(b"".join(b"x%d = %d\n" % (k, k) for k in range(400))); (root / "notes.txt").write_bytes(b"".join(b"ligne %d\n" % k for k in range(400)))

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url, "Onglets"); choose_dir(prof, root)
    prof.get_by_role("button", name="Ajouter", exact=True).click(); prof.get_by_role("menuitem", name="Importer un répertoire…").click(); prof.locator(".folder-name", has_text="TP").wait_for()
    act(prof, "TP", "Distribuer ce répertoire…"); prof.get_by_role("button", name="Envoyer").click()
    people = {}
    for name in ("Alice", "Bob"):
        p = people[name] = new_page(browser, name, problems); p.goto(prof.locator("[data-invite]").get_attribute("data-invite")); p.get_by_label("Votre prénom").fill(name); p.get_by_role("button", name="Entrer").click()
    for name, p in people.items(): prof.locator(".request", has_text=name).get_by_role("button", name="Accepter").click(timeout=45_000)
    for p in people.values():
        for name in ("long", "outil.py", "notes.txt"): arrived(p, name)
    alice, bob = people.values(); step("apprenants prêts")

    title = lambda name: expect(prof.locator(".nb-head h2")).to_have_text(name, timeout=15_000)
    # A Python or text file scrolls in its editor; the others scroll with the page.
    FIND = "document.querySelector(':is(.program, .text-file) .cm-scroller') ?? document.querySelector('.workspace')"
    where = lambda: prof.evaluate(f"({FIND}).scrollTop")
    def scroll(to):
        """Returns the place reached: an editor that measures its lines on the way may move it a little."""
        prof.evaluate(f"to => {{ ({FIND}).scrollTop = to }}", to); prof.wait_for_timeout(300); got = where(); assert abs(got - to) < 200, (got, to); return got
    def tab(who, name=None):
        prof.locator(".everyone button", has_text=who).click(); expect(prof.locator(".everyone button[aria-pressed=true]")).to_have_text(who)
        if name: title(name); prof.wait_for_timeout(400)
    def at(label, wanted): got = where(); check(label, abs(got - wanted) < 4, (got, wanted))

    for name in ("long", "outil.py", "notes.txt"):
        act(prof, name, "Voir chez tous"); title(name)
        if name != "long": seen = prof.evaluate("(() => { const page = document.querySelector('.workspace'), e = document.querySelector('.cm-scroller'), r = e.getBoundingClientRect(); return [page.scrollHeight - page.clientHeight, e.scrollHeight > e.clientHeight, r.top >= document.querySelector('.nb-head').getBoundingClientRect().bottom, r.bottom <= innerHeight] })()"); check(f"{name} : seul l’éditeur défile, sous le titre", seen == [0, True, True, True], seen)
        expect(prof.locator(".context")).to_contain_text("Copie de Alice"); a = scroll(1500)
        tab("Bob", name); at(f"{name} : premier passage, au début", 0); b = scroll(700)
        tab("Alice", name); at(f"{name} : Alice au même endroit", a); tab("Bob", name); at(f"{name} : Bob au même endroit", b)
        if name == "long": nb = a, b
    act(prof, "long", "Voir chez tous"); title("long"); tab("Bob", "long"); at("Vue quittée puis rouverte", nb[1])
    prof.reload(); title("long"); prof.wait_for_timeout(700); at("Après rechargement", nb[1]); tab("Alice", "long"); at("Après rechargement, l’autre onglet", nb[0])
    for p in people.values(): expect(p.locator(".connection")).to_have_text("Relié au formateur", timeout=60_000)
    step("« Voir chez tous »")

    # "See all": a different file in each tab, then the same file of the trainer in both
    item = lambda p, name: p.locator(".panel:visible .item:not(.folder-name)", has_text=name)
    item(alice, "outil.py").click(); item(bob, "notes.txt").click(); prof.wait_for_timeout(1000); side(prof, "Apprenants"); prof.get_by_role("button", name="Voir tous").click()
    title("outil.py"); prof.wait_for_timeout(400); a = scroll(900); tab("Bob", "notes.txt"); b = scroll(1200); tab("Alice", "outil.py"); at("Voir tous : fichier Python d’Alice", a); SHOTS and prof.screenshot(path=f"{SHOTS}/tabs_python.png"); tab("Bob", "notes.txt"); at("Voir tous : texte de Bob", b)
    item(bob, "long").click(); title("long"); item(bob, "notes.txt").click(); title("notes.txt"); prof.wait_for_timeout(400); at("Bob revient à son fichier", b)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/tabs.png")
    side(prof, "Notebooks"); act(prof, "long", "Montrer en direct")
    for p in people.values(): side(p, "Formateur"); item(p, "long").click(timeout=20_000)
    side(prof, "Apprenants"); tab("Alice", "long"); a = scroll(1000); tab("Bob", "long"); b = scroll(300); tab("Alice", "long"); at("Même fichier en direct : Alice", a); tab("Bob", "long"); at("Même fichier en direct : Bob", b)
    step("« Voir tous »")
    print("problèmes :", problems); raise SystemExit(bool(problems))
