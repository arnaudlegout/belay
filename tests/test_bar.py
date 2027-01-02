"""The title bar stays on one line at any width: its items shrink, then move into a menu, in the agreed order, and nothing overlaps."""
import os, re
from common import *
from contrast import looks
SHOTS = os.environ.get("SHOTS"); FIREFOX = os.environ.get("BROWSER") == "firefox"
check_list, problems = [], []
def check(label, ok, detail=""):
    print(("  ok  " if ok else "ÉCHEC ") + label, "" if ok else detail); check_list.append(ok)
STATE = """() => { const bar = document.querySelector('.top'), box = bar.getBoundingClientRect(), shown = e => e.checkVisibility() && e.offsetWidth > 0
  const all = [...bar.querySelectorAll('.brand, h1, .role, .me, .connection, button, .autosave, .count-text, .ask-again')].filter(shown), r = all.map(e => e.getBoundingClientRect()), bad = []
  all.forEach((e, i) => { if (r[i].left < 0 || r[i].right > innerWidth + .5 || r[i].top < box.top || r[i].bottom > box.bottom) bad.push('out: ' + e.className)
    all.forEach((f, j) => { if (j > i && !e.contains(f) && !f.contains(e) && Math.min(r[i].right, r[j].right) - Math.max(r[i].left, r[j].left) > .5) bad.push(e.className + ' / ' + f.className) }) })
  const h1 = bar.querySelector('h1'), seen = s => { const e = bar.querySelector(s); return Boolean(e && shown(e)) }
  if (bar.querySelector('.help') && !seen('.help .icon')) bad.push('no hand')
  if ((document.querySelector('.layout')?.offsetHeight ?? innerHeight) !== document.documentElement.clientHeight) bad.push('page height')
  if (box.height !== 56) bad.push('height ' + box.height); if (document.documentElement.scrollWidth > innerWidth) bad.push('page too wide')
  return {bad, fit: bar.dataset.fit, title: h1?.clientWidth, menu: seen('.top-menu'), settings: seen('.settings'), collect: seen('.evaluation button'), count: seen('.count-text'), evaluate: seen('.evaluate'), help: seen('.help'), name: seen('.me'), connection: seen('.connection'), role: seen('.role'), invite: seen('[data-invite]'), time: seen('.saved-at')} }"""
def at(page, width):
    page.set_viewport_size({"width": width, "height": 800}); page.wait_for_timeout(25); return page.evaluate(STATE)
def sweep(page, label, always, widths=range(1500, 599, -20)):
    """Every width: one line, no overlap, and what must never leave the bar."""
    bad, states = [], {}
    for w in widths:
        s = states[w] = at(page, w)
        if s["bad"] or not all(s[k] for k in always) or s["menu"] == s["settings"]: bad.append((w, s))
        if SHOTS and w in (1500, 1100, 900, 700, 600): page.screenshot(path=f"{SHOTS}/bar_{label.replace(' ', '_')}_{w}.png", clip={"x": 0, "y": 0, "width": w, "height": 300})
    check(f"{label} : une ligne, rien ne se chevauche", not bad, bad[:3]); page.set_viewport_size({"width": 1500, "height": 850}); return states
items = lambda p: p.locator(".menu [role=menuitem]").evaluate_all("l => l.map(e => e.ariaLabel)")
def opened(p): p.get_by_role("button", name="Autres commandes").click(); p.locator(".menu").wait_for(); return items(p)

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.set_default_timeout(12_000); prof.goto(url)
    prof.get_by_label("Nom de la formation").fill("Python pour la data science"); prof.get_by_role("button", name="Créer une formation vide").click(); prof.locator("[data-invite]").wait_for()
    link = prof.locator("[data-invite]").get_attribute("data-invite")
    sweep(prof, "Sans évaluation", ["role"], range(1500, 599, -60)); at(prof, 600); check("Menu sans évaluation", "Ajouter une évaluation…" in opened(prof), items(prof)); prof.keyboard.press("Escape")
    # Turned on in a course that is already open: it used to do nothing until the page was reloaded
    at(prof, 1000); late = prof.locator(".saved-at button"); expect(late).to_have_text("Non sauvegardé"); looks(prof, "Non sauvegardé", check)
    if not FIREFOX: late.click(); expect(late).to_have_text(re.compile(r"^\d\d:\d\d$")); check("Sauvegarde faite dès l’activation, heure dans la barre", late.is_disabled())
    at(prof, 1500); FIREFOX or check("Large : l’interrupteur et l’heure", "à " in prof.locator(".autosave small").inner_text())
    choose_text(prof, "avis.txt", b"Votre avis ?\n"); at(prof, 1500)
    prof.get_by_role("button", name="Ajouter une évaluation…").click()
    prof.locator(".evaluation").wait_for()
    alice = new_page(browser, "Alice", problems); alice.goto(link); alice.get_by_label("Votre prénom").fill("Marie-Christine"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000); expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000); alice.locator(".evaluate").wait_for(); step("prêts")

    # --- trainer ---
    full = sweep(prof, "Formateur", ["role", "collect", "count", "invite"])
    check("Large : aucun menu", not full[1500]["menu"] and full[1500]["fit"] == "", full[1500]); steps = [s["fit"] for s in full.values()]
    check("On ne revient jamais en arrière", all(b.startswith(a) for a, b in zip(steps, steps[1:])), steps); first = next(s for s in full.values() if s["fit"])
    check("Le thème et la langue partent en premier", first["fit"] == "menu", first); check("Le nom de la formation reste lisible", all(s["title"] >= 100 for s in full.values()), {w: s["title"] for w, s in full.items()})
    at(prof, 1250); names = opened(prof); check("Premier menu", names[-2].startswith("Passer en mode") and names[-1] == "Switch to English" and "Remplacer le fichier…" in names, names); looks(prof, "Menu du formateur", check); prof.keyboard.press("Escape")
    at(prof, 700); looks(prof, "Formateur étroit", check); at(prof, 600); names = opened(prof); check("Menu le plus complet", "Voir les évaluations" not in names and names[0] == ("Activer" if FIREFOX else "Désactiver") + " la sauvegarde automatique", names); prof.keyboard.press("Escape")
    if not FIREFOX:
        prof.context.grant_permissions(["clipboard-read", "clipboard-write"])
        for w in (1500, 900, 680):
            at(prof, w); place = lambda: prof.evaluate("[...document.querySelectorAll('.top button, .top h1, .top .count-text')].filter(e => e.checkVisibility()).map(e => Math.round(e.getBoundingClientRect().left))"); before = place()
            prof.locator("[data-invite]").click(); expect(prof.locator("[data-invite]")).to_have_text("Lien copié"); check(f"Lien copié, rien ne bouge ({w})", place() == before, (before, place())); expect(prof.locator("[data-invite]")).to_have_text("Copier le lien d’invitation")
        check("Lien copié", prof.evaluate("navigator.clipboard.readText()") == link)
    with_menu = lambda p, name: (opened(p), p.get_by_role("menuitem", name=name).click())
    at(prof, 600); theme = prof.evaluate("document.documentElement.dataset.theme"); with_menu(prof, re.compile("^Passer en mode")); check("Thème changé depuis le menu", prof.evaluate("document.documentElement.dataset.theme") != theme)
    with_menu(prof, "Switch to English"); expect(prof.locator(".role")).to_have_text("Trainer"); sweep(prof, "Trainer", ["role", "collect", "count"], range(1500, 599, -60))
    prof.locator(".language:visible").click(); expect(prof.locator(".role")).to_have_text("Formateur"); step("formateur")

    # --- learner ---
    full = sweep(alice, "Apprenant", ["name", "connection", "help", "evaluate"]); steps = [s["fit"] for s in full.values()]
    check("Apprenant large : aucun menu", not full[1500]["menu"]); check("Apprenant : on ne revient jamais en arrière", all(b.startswith(a) for a, b in zip(steps, steps[1:])), steps)
    at(alice, 600); names = opened(alice); check("Menu de l’apprenant", names == ["Passer en mode sombre", "Switch to English"], names);
    alice.keyboard.press("Escape"); alice.get_by_role("button", name="Évaluer la formation").click(); expect(alice.locator(".nb-head h2")).to_have_text("avis.txt")
    alice.get_by_role("button", name="Demander de l’aide").click(); expect(alice.locator(".help")).to_have_attribute("data-on", "true"); prof.locator(".help-call").wait_for(); looks(alice, "Aide demandée, étroit", check); alice.get_by_role("button", name="Annuler la demande").click()
    # A window narrower than the minimum: nothing is squeezed any more, the page scrolls sideways, and only sideways
    for p in (prof, alice):
        p.set_viewport_size({"width": 500, "height": 800}); p.wait_for_timeout(100); seen = p.evaluate("[document.querySelector('.top').offsetWidth, document.documentElement.scrollWidth, document.documentElement.scrollHeight - document.documentElement.clientHeight]"); check("Sous 600 px, la page garde sa largeur", seen == [600, 600, 0], seen)
    at(alice, 1500); alice.locator(".language:visible").click(); sweep(alice, "Learner", ["name", "connection", "help"], range(1500, 599, -60)); alice.locator(".language:visible").click()
    # Access withdrawn: the learner's bar has only the name and the request
    side(prof, "Apprenants"); prof.get_by_role("button", name=re.compile("^Retirer")).click(); alice.locator(".ask-again").wait_for(timeout=20_000); sweep(alice, "Accès retiré", ["name"], range(1500, 599, -60))
    at(alice, 600); check("« Redemander l’accès » toujours entier", alice.locator(".ask-again strong").evaluate("e => e.scrollWidth <= e.parentElement.clientWidth")); alice.locator(".ask-again").click(); prof.get_by_role("button", name="Accepter").click(timeout=45_000); expect(alice.locator(".help")).to_be_enabled(timeout=45_000)
    # The trainer leaves: the words stay, a grey dot alone would go unnoticed. A very long name does not push anything out.
    prof.goto("about:blank"); expect(alice.locator(".connection")).to_contain_text("Formateur non connecté", timeout=45_000); sweep(alice, "Formateur absent", ["name", "connection", "help"], range(1500, 599, -60))
    at(alice, 600); check("« Non relié » en toutes lettres", alice.locator(".connection").bounding_box()["width"] > 60, alice.locator(".connection").bounding_box())
    other = new_page(browser, "prof2", problems); create_session(other, url, "Une formation au nom vraiment très long " * 4); sweep(other, "Nom très long", ["role"], range(1500, 599, -60)); step("fin")
check("Aucune erreur de page", not problems, problems)
raise SystemExit(not all(check_list))
