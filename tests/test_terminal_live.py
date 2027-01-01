"""Terminal partagé : le formateur voit celui d'un apprenant et y tape, les apprenants suivent celui d'un fichier en direct."""
import os, re
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else repr(seen)[:600])
    if not ok: problems.append(label)
with site() as (browser, url):
    prof = new_page(browser, "prof", problems); create_session(prof, url, "Partage")
    def add(p, name, code):
        p.get_by_role("button", name="Ajouter", exact=True).click(); p.get_by_role("menuitem", name="Nouveau fichier Python…").click(); p.locator("dialog input").first.fill(name); p.get_by_role("button", name="Créer", exact=True).click(); expect(p.locator(".nb-head h2")).to_have_text(name, timeout=15_000); p.locator(".script .cm-content").click(); p.keyboard.insert_text(code)
    item = lambda p, name: p.locator(".panel:visible .item .label").get_by_text(name, exact=True); ps = lambda p: p.locator(".terminal-line .ps")
    def go(p, name): item(p, name).click(timeout=20_000); expect(p.locator(".nb-head h2")).to_have_text(name, timeout=15_000)
    add(prof, "corrigé.py", "print('secret')"); play(prof); add(prof, "salut.py", "nom = input('Nom ? ')\nprint('Bonjour', nom)"); act(prof, "salut.py", "Distribuer"); act(prof, "salut.py", "Montrer en direct")
    alice = new_page(browser, "Alice", problems); alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click(); prof.get_by_role("button", name="Accepter").click(timeout=45_000)
    expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=15_000)

    # En direct : l'apprenant suit le terminal de ce fichier, et de lui seul, sans pouvoir y taper
    side(alice, "Formateur"); go(alice, "salut.py"); expect(alice.locator(".terminal-input .cm-content")).to_have_count(0); expect(alice.get_by_role("button", name=PLAY)).to_have_count(0)
    prof.get_by_role("button", name=PLAY).click(); expect(ps(prof)).to_have_text("Nom ? ", timeout=20_000); expect(ps(alice)).to_have_text("Nom ? ", timeout=8_000); prof.keyboard.type("Léo"); prof.keyboard.press("Enter"); expect(printed(alice)).to_contain_text("Bonjour Léo", timeout=8_000); check("Le corrigé reste caché", "secret" not in alice.content())
    if SHOTS: alice.screenshot(path=f"{SHOTS}/terminal_live.png")
    step("en direct")

    # Le formateur ouvre le fichier de l'apprenante : il voit son terminal, y tape et répond à input()
    side(alice, "Mes notebooks"); go(alice, "salut.py"); expect(alice.locator(".terminal-entry")).to_have_count(0); alice.get_by_role("button", name=PLAY).click(); expect(ps(alice)).to_have_text("Nom ? ", timeout=20_000)
    side(prof, "Apprenants"); go(prof, "salut.py"); expect(prof.locator(".context")).to_contain_text("Copie de Alice"); expect(ps(prof)).to_have_text("Nom ? ", timeout=10_000); prof.locator(".terminal-input .cm-content").click(); prof.keyboard.type("Prof"); prof.keyboard.press("Enter"); expect(printed(alice)).to_contain_text("Bonjour Prof", timeout=8_000); shell_ready(prof)
    got = command(prof, "ls"); check("Commande du formateur, chez l'apprenante", got == "salut.py" and alice.locator(".typed").last.inner_text() == "formation $ ls", (got, alice.locator(".typed").last.inner_text()))
    prof.locator(".terminal-input .cm-content").click(); prof.keyboard.type("cat sa"); prof.keyboard.press("Tab"); expect(prof.locator(".terminal-input .cm-content")).to_contain_text("cat salut.py", timeout=5_000); prof.keyboard.press("Control+c")
    command(prof, "python"); prof.locator(".terminal-input .cm-content").click(); prof.keyboard.type("for i in 'ab':"); prof.keyboard.press("Enter"); prof.wait_for_timeout(700); prof.keyboard.type("print(i)"); prof.keyboard.press("Enter"); prof.wait_for_timeout(700); prof.keyboard.press("Enter"); expect(printed(alice)).to_have_text(re.compile(r"a\s*b"), timeout=8_000); prof.wait_for_timeout(300); command(prof, "1/0"); expect(alice.locator(".terminal-log")).to_contain_text("ZeroDivisionError", timeout=8_000)
    expect(prof.locator(".learner .item small.bad")).to_have_text("erreur", timeout=5_000); prof.get_by_role("button", name=PLAY).click(); expect(ps(alice)).to_have_text("Nom ? ", timeout=20_000); prof.get_by_role("button", name="Stop the program").click(); shell_ready(alice, 10_000); check("Arrêté par le formateur", "^C" in printed(alice).inner_text(), printed(alice).inner_text()); step("chez l'apprenante")

    # Ce que le formateur a donné ne s'efface pas ; ce qu'elle crée lui appartient
    got = command(alice, "rm -f salut.py"); check("Son propre fichier ouvert", "file of this terminal" in got, got); got = command(alice, "mv salut.py x.py"); check("mv refusé", "comes from your trainer" in got, got); command(alice, "cp salut.py moi.py"); go(alice, "moi.py"); got = command(alice, "rm -f salut.py"); check("rm -f refusé", "protected" in got, got); command(alice, "mv moi.py à_moi.py"); expect(alice.locator(".nb-head h2")).to_have_text("à_moi.py"); command(alice, "mkdir -p x/y"); expect(alice.locator(".folder-name .label")).to_have_text(["x", "x/y"]); command(alice, "rm -rf x"); expect(alice.locator(".folder-name .label")).to_have_count(0)
    expect(item(prof, "à_moi.py")).to_have_count(1, timeout=8_000); step("droits")
    print("problèmes :", problems); raise SystemExit(bool(problems))
