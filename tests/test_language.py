"""French and English interface: source code, then flag, both roles, reload, French by default and status between languages."""
import tempfile, pathlib
from common import *
import language

check_list = []
def check(label, ok, detail=""):
    print(("  ok  " if ok else "ÉCHEC ") + label, "" if ok else detail); check_list.append(ok)
problems, SHOTS = [], os.environ.get("SHOTS")
for label, found in (("Commentaires en anglais", language.comments()), ("Textes dans les deux langues", language.texts())): check(label, not found, "\n   " + "\n   ".join(found))

# Everything one can read on the page, tooltips included; not what was typed, nor the terminal and the outputs.
READ = """() => { const out = [], skip = '.cm-editor, .outputs, .terminal, script, style, .language, .autosave small'
  const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) { const el = n.nodeType === 3 ? n.parentElement : n; if (el.closest(skip)) continue
    if (n.nodeType === 3) n.data.trim() && out.push(n.data.trim())
    else for (const a of ['title', 'aria-label', 'aria-description', 'placeholder', 'alt']) n.getAttribute(a) && out.push(a + '=' + n.getAttribute(a)) }
  return out }"""
read = lambda p: p.evaluate(READ)
flag = lambda p: p.locator(".language:visible").click()
KEPT = ("Arnaud Legout", "Données", "Été")  # names typed by people, the same in both languages
def french(lines): return [l for l in lines if language.FRENCH.search(l.replace("Formation", "")) and not any(k in l for k in KEPT)]
def both_ways(p, where, shot=True):
    """In place: English everywhere, then exactly the same French as before."""
    before = read(p); flag(p); expect(p.locator("html")).to_have_attribute("lang", "en"); p.wait_for_timeout(200); english = read(p)
    check(f"{where} : tout est en anglais", not french(english) and len(english) == len(before), (french(english), len(english), len(before)))
    if SHOTS and shot: p.screenshot(path=f"{SHOTS}/en_{where.replace(' ', '_')}.png")
    flag(p); expect(p.locator("html")).to_have_attribute("lang", "fr"); p.wait_for_timeout(200); after = read(p)
    check(f"{where} : le français est revenu à l’identique", after == before, [(a, b) for a, b in zip(before, after) if a != b][:5])
    if SHOTS and shot: p.screenshot(path=f"{SHOTS}/fr_{where.replace(' ', '_')}.png")
    return english

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url); prof.locator(".sessions, .hint").first.wait_for(); prof.wait_for_timeout(500)
    both_ways(prof, "Accueil"); prof.get_by_label("Nom de la formation").fill("Cours")
    prof.get_by_role("button", name="Créer une formation préconfigurée").click(); both_ways(prof, "Préparation")
    assert prof.get_by_role("radio", name="Français").is_checked()
    flag(prof); prof.get_by_role("button", name="Create the course").click(); prof.locator("[data-invite]").wait_for(); expect(prof.locator("[data-invite]")).to_have_text("Copy the invitation link"); prof.locator(".nb-head h2").wait_for(); prof.wait_for_timeout(500)
    check("Formation créée en anglais", not french(read(prof)), french(read(prof))); flag(prof)

    # Python keeps its variables; its status follows the flag
    cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+A"); prof.keyboard.type("x = 41"); run(prof, 0); done(prof, 0, 90_000)
    expect(prof.locator(".kernel")).to_have_text("Python prêt"); both_ways(prof, "Formateur"); flag(prof); expect(prof.locator(".kernel")).to_have_text("Python ready")
    cell(prof, 1).locator(".cm-content").click(); prof.keyboard.press("Control+A"); prof.keyboard.type("x + 1"); run(prof, 1); done(prof, 1); expect(cell(prof, 1).locator(".outputs")).to_contain_text("42"); check("Python garde ses variables", True)
    # CodeMirror's search panel
    prof.keyboard.press("Enter"); prof.keyboard.press("Control+F"); expect(prof.locator(".cm-search [name=next]")).to_have_text("next"); prof.keyboard.press("Escape"); flag(prof)
    cell(prof, 1).locator(".cm-content").click(); prof.keyboard.press("Control+F"); expect(prof.locator(".cm-search [name=next]")).to_have_text("suivant"); prof.keyboard.press("Escape"); step("formateur")

    # The language chosen stays after a reload, and the page then reads exactly as after a switch in place
    flag(prof); prof.wait_for_timeout(300); prof.reload(); prof.locator(".nb-head h2").wait_for(); prof.wait_for_timeout(800); fresh = read(prof); check("Choix gardé au rechargement", not french(fresh), french(fresh))
    flag(prof); flag(prof); check("Basculer ou recharger : même page", read(prof) == fresh, [(a, b) for a, b in zip(fresh, read(prof)) if a != b][:5])
    # Dialogs and menus, in English
    def dialog(open_it, where):
        open_it(); d = prof.locator("dialog, .menu").last; d.wait_for(); lines = read(prof); check(f"{where} en anglais", not french(lines), french(lines))
        if SHOTS: prof.screenshot(path=f"{SHOTS}/en_{where}.png")
        prof.keyboard.press("Escape"); expect(prof.locator("dialog, .menu")).to_have_count(0)
    b = lambda name: prof.get_by_role("button", name=name)
    dialog(lambda: b("Notebook keyboard shortcuts").click(), "Raccourcis"); dialog(lambda: prof.get_by_role("button", name="Add", exact=True).click(), "Ajouter")
    dialog(lambda: b("Distribute, ").click(), "Distribuer"); dialog(lambda: b(__import__("re").compile("^Live, ")).click(), "En direct"); dialog(lambda: prof.get_by_role("button", name="Actions: notebook_prof").click(), "Menu d’un fichier"); dialog(lambda: prof.get_by_role("button", name="Actions: Exos").click(), "Menu d’un répertoire")
    dialog(lambda: (prof.get_by_role("button", name="Add", exact=True).click(), prof.get_by_role("menuitem", name="New Python file…").click()), "Nouveau fichier")

    # A learner whose browser is in English: French all the same the first time, then their choice is kept
    flag(prof); context = browser.new_context(viewport={"width": 1360, "height": 850}, locale="en-US"); alice = context.new_page(); alice.on("pageerror", lambda e: problems.append(f"Alice: {e}"))
    alice.goto(prof.locator("[data-invite]").get_attribute("data-invite")); alice.get_by_label("Votre prénom").wait_for(); check("Première visite en français, même dans un navigateur anglais", alice.evaluate("navigator.language + document.documentElement.lang") == "en-USfr")
    flag(alice); alice.reload(); alice.get_by_label("Your first name").fill("Alice"); check("Choix de l’apprenant gardé au rechargement", not french(read(alice)), french(read(alice)))
    link = prof.locator("[data-invite]").get_attribute("data-invite"); assert not link.endswith(".en")
    alice.get_by_role("button", name="Enter").click(); alice.get_by_text("Waiting to be accepted").wait_for(timeout=45_000); flag(alice); both_ways(alice, "Attente")
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); arrived(alice, "mon_notebook"); expect(alice.locator(".connection")).to_have_text("Relié au formateur"); alice.wait_for_timeout(1500)
    expect(alice.locator(".panel-tools + .hint")).to_have_count(0, timeout=180_000); both_ways(alice, "Apprenant"); flag(alice)
    side(alice, "Trainer"); alice.locator(".panel:visible .item", has_text="notebook_prof").click(); alice.locator(".nb-head h2", has_text="notebook_prof").wait_for(); lines = read(alice); check("Fichier en direct en anglais", not french(lines), french(lines))
    if SHOTS: alice.screenshot(path=f"{SHOTS}/en_Apprenant_direct.png")
    # Each one reads the status of the same Python in their own language
    side(alice, "My notebooks"); alice.locator(".panel:visible .item", has_text="mon_notebook").click(); alice.locator(".nb-head h2", has_text="mon_notebook").wait_for()
    side(prof, "Apprenants"); prof.locator(".learner .item:not(.learner-name)", has_text="mon_notebook").first.click(); prof.locator(".nb-head h2", has_text="mon_notebook").wait_for()
    for p in (prof, alice): p.evaluate("window.said = []; new MutationObserver(() => said.push(document.querySelector('.kernel')?.textContent)).observe(document.querySelector('.kernel'), {childList: true, characterData: true, subtree: true})")
    run(alice, 0); done(alice, 0, 90_000); prof.wait_for_timeout(800); said = [p.evaluate("[...new Set(said)]") for p in (prof, alice)]
    check("État de Python, chacun dans sa langue", "Démarrage de Python…" in said[0] and "Python prêt" in said[0] and "Starting Python…" in said[1] and "Python ready" in said[1], said)
    alice.get_by_role("button", name="Ask the trainer for help").click(); prof.locator(".request").get_by_text("demande de l’aide sur « mon_notebook »").wait_for(timeout=15_000); both_ways(prof, "Formateur et apprenant")
    alice.get_by_role("button", name="Cancel the request for help").wait_for(); b("Retirer Alice de la formation").click(); alice.get_by_text("Access withdrawn").first.wait_for(timeout=15_000); lines = read(alice); check("Accès retiré en anglais", not french(lines), french(lines))
    if SHOTS: alice.screenshot(path=f"{SHOTS}/en_Retire.png")
    # Narrow sidebar: both tabs still on one line, at the same size
    sizes = lambda: prof.evaluate("[...document.querySelectorAll('.side-tabs [role=tab]')].map(e => [e.offsetWidth, e.offsetHeight, e.scrollWidth > e.clientWidth])")
    for lang in ("fr", "en"): s = sizes(); check(f"Onglets de même taille ({lang})", abs(s[0][0] - s[1][0]) <= 1 and s[0][1] == s[1][1] and not s[0][2] and not s[1][2], s); flag(prof)
    # English chosen for all the learners when preparing the course: from the first page on; the flag still wins, and is remembered
    other = new_page(browser, "prof 2", problems); other.goto(url); other.get_by_label("Nom de la formation").fill("Course"); other.get_by_role("button", name="Créer une formation préconfigurée").click(); other.get_by_label("Anglais").check()
    if SHOTS: other.screenshot(path=f"{SHOTS}/fr_choix.png", full_page=True)
    other.get_by_role("button", name="Créer la formation").click(); link = other.locator("[data-invite]").get_attribute("data-invite"); check("Le formateur reste en français", link.endswith(".en") and other.locator("html").get_attribute("lang") == "fr", link)
    bob = new_page(browser, "Bob", problems); bob.goto(link); bob.get_by_label("Your first name").fill("Bob"); bob.get_by_role("button", name="Enter").click(); bob.get_by_role("heading", name="Waiting to be accepted").wait_for(timeout=45_000)
    other.get_by_role("button", name="Accepter").click(timeout=45_000); arrived(bob, "mon_notebook"); lines = read(bob); check("Formation en anglais pour les apprenants", not french(lines), french(lines))
    bob.reload(); expect(bob.locator(".connection")).to_have_text("Connected to the trainer", timeout=45_000); flag(bob); bob.reload(); expect(bob.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000); check("Le drapeau l’emporte et reste retenu", bob.locator("html").get_attribute("lang") == "fr")
    step("fin")
check("Aucune erreur de page", not problems, problems)
raise SystemExit(not all(check_list))
