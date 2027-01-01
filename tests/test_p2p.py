"""A trainer and two learners, through the real public relays."""
import os
from common import *
SHOTS = os.environ.get("SHOTS")
NB = notebook(("markdown", "# Exercice 3"), ("code", "x = 20\nprint(x + 1)"), ("code", "y = 1"))
problems = []
with site() as (browser, url):
    prof = new_page(browser, "prof", problems)
    create_session(prof, url)
    open_file(prof, "Cours.ipynb", notebook(("code", "print('démo')")))
    open_file(prof, "Exercice 3.ipynb", NB)
    row = lambda t: prof.locator("#panel-notebooks .own", has_text=t)
    act(prof, "Exercice 3", "Distribuer")
    act(prof, "Cours", "Montrer en direct")
    invite = prof.locator("[data-invite]").get_attribute("data-invite")
    people = {}
    for name in ("Alice", "Bob"):
        p = people[name] = new_page(browser, name, problems)
        p.goto(invite); p.get_by_label("Votre prénom").fill(name); p.get_by_role("button", name="Entrer").click()
    alice, bob = people["Alice"], people["Bob"]
    step("apprenants sur la page")
    for name, p in people.items():
        prof.locator(".request", has_text=name).wait_for(timeout=45_000)
        step(f"{name} trouvé par le prof")
        assert p.locator(".item").count() == 0, "contenu reçu avant acceptation"
        prof.locator(".request", has_text=name).get_by_role("button", name="Accepter").click()
        expect(p.locator(".connection")).to_have_text("Relié au formateur", timeout=10_000)
        p.locator(".nb-head h2", has_text="Exercice 3").wait_for(timeout=10_000)
    for name, p in people.items(): assert p.locator(".top .me").inner_text() == name and p.title().startswith(name + " · ")
    tag = prof.locator(".learner", has_text="Alice").locator(".item", has_text="Exercice 3").locator(".active"); expect(tag).to_have_text("actif", timeout=5_000)
    if SHOTS: prof.screenshot(path=f"{SHOTS}/active.png")
    step("acceptés, notebook distribué reçu")

    # Live: what the trainer types appears on the learner's side
    row("Cours").locator(".item").click()
    side(alice, "Formateur"); alice.locator(".item", has_text="Cours").click()
    cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("\n# en direct")
    expect(cell(alice, 0).locator(".cm-content")).to_contain_text("# en direct", timeout=5_000)
    assert cell(alice, 0).locator(".cm-content").get_attribute("contenteditable") == "false"
    step("vue en direct du prof OK, en lecture seule")

    # The learner runs; the trainer sees code, output and error
    side(alice, "Mes notebooks"); alice.locator(".item", has_text="Exercice 3").click()
    cell(alice, 1).locator(".cm-content").click(); alice.keyboard.press("Control+End"); alice.keyboard.type("\nzz")
    run(alice, 1); done(alice, 1)
    act(prof, "Exercice 3", "Voir chez tous")
    tab = lambda n: prof.locator(".everyone button", has_text=n); context = prof.locator(".context")
    assert prof.locator(".everyone button").all_inner_texts() == ["Alice", "Bob"]; expect(tab("Alice")).to_have_attribute("aria-pressed", "true"); expect(context).to_contain_text("Copie de Alice")
    expect(cell(prof, 1).locator(".error-output")).to_contain_text("NameError", timeout=8_000); expect(prof.locator(".cells .cell")).to_have_count(3)  # the whole notebook, text included
    expect(tab("Alice")).to_have_attribute("data-error", "true"); expect(tab("Bob")).to_have_attribute("data-error", "false")
    tab("Bob").click(); expect(context).to_contain_text("Copie de Bob"); expect(prof.locator(".error-output")).to_have_count(0)
    cell(prof, 2).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("  # pour Bob"); expect(cell(bob, 2)).to_contain_text("# pour Bob", timeout=5_000); assert "# pour Bob" not in cell(alice, 2).inner_text()
    alice.get_by_role("button", name="Demander de l’aide").click()
    expect(tab("Alice")).to_have_attribute("data-hand", "true", timeout=5_000); assert "demande de l’aide" in tab("Alice").get_attribute("title")
    prof.locator(".toggle").click(); expect(prof.locator(".toggle")).to_have_attribute("data-badge", "1"); prof.locator(".toggle").click()
    # The call is visible whatever the tab; "View" opens their notebook, the tick turns it off on both sides
    learners = prof.get_by_role("tab", name="Apprenants"); call = prof.locator(".request", has_text="Alice"); expect(call).to_contain_text("demande de l’aide sur « Exercice 3 »"); expect(call).to_be_visible()
    expect(learners).to_have_attribute("aria-label", "Apprenants, 2 sur 2 en ligne, 1 demande de l’aide"); expect(learners.locator(".present")).to_have_text("2/2"); expect(learners.locator(".calls")).to_have_text("1")
    if SHOTS: prof.wait_for_timeout(1200); prof.screenshot(path=f"{SHOTS}/call.png"); alice.get_by_role("button", name="Annuler la demande d’aide").hover(); alice.screenshot(path=f"{SHOTS}/asked.png")
    call.get_by_role("button", name="Voir").click(); expect(context).to_contain_text("Copie de Alice"); prof.locator(".cells .cell").first.wait_for()
    alice.reload(); expect(call).to_have_count(0, timeout=20_000); expect(alice.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000)
    # Request about the trainer's notebook: "View" opens the original, even if Alice has moved on to another one since
    ask = alice.get_by_role("button", name="Demander de l’aide au formateur"); assert "« Exercice 3 »" in ask.get_attribute("title"), ask.get_attribute("title")
    side(alice, "Formateur"); alice.locator(".item", has_text="Cours").click(); expect(ask).to_have_attribute("title", __import__("re").compile("« Cours »")); ask.click()
    side(alice, "Mes notebooks"); alice.locator(".item", has_text="Exercice 3").click(); expect(call).to_contain_text("sur « Cours »"); call.get_by_role("button", name="Voir").click(); expect(prof.locator(".nb-head h2")).to_have_text("Cours")
    # Closing takes two clicks and warns that the request disappears on both sides
    call.get_by_role("button", name="Clore l’aide").click(); expect(prof.get_by_role("menu")).to_contain_text("chez vous et chez Alice"); expect(call).to_be_visible()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/close-help.png")
    prof.keyboard.press("Escape"); expect(call).to_be_visible(); expect(alice.get_by_role("button", name="Annuler la demande d’aide")).to_have_attribute("data-on", "true")
    size = lambda: alice.locator(".help").evaluate("e => [e.offsetWidth, e.offsetHeight]"); asked = size()
    call.get_by_role("button", name="Clore l’aide").click(); prof.get_by_role("menuitem", name="Clore la demande d’aide").click()
    expect(call).to_have_count(0); expect(ask).to_have_attribute("data-on", "false", timeout=5_000); assert size() == asked, (size(), asked); act(prof, "Exercice 3", "Voir chez tous"); expect(tab("Alice")).to_have_attribute("data-hand", "false")
    step("un onglet par apprenant, modifiable ; erreur et demande d'aide signalées")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/overview.png"); alice.screenshot(path=f"{SHOTS}/alice.png")

    # The trainer corrects and runs in Alice's session
    tab("Alice").click(); expect(context).to_contain_text("Copie de Alice")
    cell(prof, 1).locator(".cm-content").click(); prof.keyboard.press("Control+End")
    for _ in "zz": prof.keyboard.press("Backspace")
    prof.keyboard.type("x * 2"); prof.keyboard.press("Control+Enter")
    expect(cell(alice, 1).locator(".outputs")).to_contain_text("40", timeout=60_000)  # her page has been reloaded: Python is starting
    expect(cell(prof, 1).locator(".outputs")).to_contain_text("40", timeout=5_000)
    step("prise en main : correction et exécution chez Alice OK")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/takeover.png")

    # The trainer changes a learner's name: double-click or F2, without opening or closing their list
    side(prof, "Apprenants"); who = lambda n: prof.locator(".learner-name", has_text=n); look = "e => { const s = getComputedStyle(e.querySelector('.label, .rename')); return [s.fontSize, s.fontWeight, e.offsetHeight] }"
    opened = who("Alice").get_attribute("aria-expanded"); before = who("Alice").evaluate(look); who("Alice").dblclick(); field = prof.locator(".rename"); expect(field).to_have_value("Alice")
    assert prof.locator(".learner-name:has(.rename)").evaluate(look) == before
    if SHOTS: prof.screenshot(path=f"{SHOTS}/rename-learner.png")
    field.fill("Alicia"); prof.keyboard.press("Enter"); expect(alice.locator(".top .me")).to_have_text("Alicia", timeout=5_000); assert alice.title().startswith("Alicia · ") and alice.locator(".top .me").evaluate("e => e.tagName") == "SPAN"
    expect(who("Alicia")).to_have_attribute("aria-expanded", opened); expect(tab("Alicia")).to_have_count(1); expect(context).to_contain_text("Copie de Alicia"); expect(bob.locator(".top .me")).to_have_text("Bob")
    prof.wait_for_timeout(500); who("Alicia").focus(); prof.keyboard.press("F2"); field.fill("raté"); prof.keyboard.press("Escape"); expect(who("Alicia")).to_have_count(1)
    who("Alicia").focus(); prof.keyboard.press("F2"); field.fill("  "); prof.keyboard.press("Enter"); who("Alicia").focus(); prof.keyboard.press("F2"); field.fill("Alice"); prof.keyboard.press("Enter")
    expect(alice.locator(".top .me")).to_have_text("Alice", timeout=5_000); expect(context).to_contain_text("Copie de Alice,"); side(prof, "Notebooks")
    step("nom changé par le formateur, suivi chez l'apprenant")

    # "See all", in the learners tab: the file each one has open, and not the same one for all
    title = prof.locator(".nb-head h2"); side(alice, "Formateur"); alice.locator(".item", has_text="Cours").click(); side(prof, "Apprenants"); prof.get_by_role("button", name="Voir tous").click()
    assert prof.locator(".everyone button").all_inner_texts() == ["Alice", "Bob"]; expect(tab("Alice")).to_have_attribute("aria-pressed", "true"); expect(title).to_have_text("Cours")
    tab("Bob").click(); expect(title).to_have_text("Exercice 3"); expect(context).to_contain_text("Copie de Bob")
    tab("Alice").click(); expect(title).to_have_text("Cours"); side(alice, "Mes notebooks"); alice.locator(".item", has_text="Exercice 3").click(); expect(title).to_have_text("Exercice 3", timeout=5_000); expect(context).to_contain_text("Copie de Alice")  # followed
    cell(prof, 2).locator(".cm-content").click(); side(alice, "Formateur"); alice.locator(".item", has_text="Cours").click(); prof.wait_for_timeout(1500); expect(title).to_have_text("Exercice 3")  # the trainer is working in it: nothing moves
    if SHOTS: prof.screenshot(path=f"{SHOTS}/see-all.png")
    tab("Alice").click(); expect(title).to_have_text("Cours"); prof.reload(); expect(title).to_have_text("Cours", timeout=15_000); expect(tab("Alice")).to_have_attribute("aria-pressed", "true"); tab("Bob").click(); expect(context).to_contain_text("Copie de Bob")
    for p in people.values(): expect(p.locator(".connection")).to_have_text("Relié au formateur", timeout=60_000)
    assert alice.locator(".nb-head h2").inner_text() == "Cours"; side(prof, "Notebooks"); step("« Voir tous » : le fichier ouvert par chacun")

    # Update on request
    side(alice, "Formateur"); alice.locator(".item", has_text="Cours").click()
    row("Exercice 3").locator(".item").click(); expect(prof.locator(".everyone")).to_have_count(0)
    cell(prof, 2).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("00")
    row("Exercice 3").locator("small", has_text="modifié").wait_for()
    act(prof, "Exercice 3", "Mettre à jour chez les apprenants")
    expect(alice.get_by_role("tab", name="Mes notebooks, nouveau fichier reçu").locator(".new-dot")).to_be_visible(timeout=10_000)
    if SHOTS: alice.screenshot(path=f"{SHOTS}/alice-new.png")
    side(alice, "Mes notebooks"); expect(alice.locator(".side-tabs .new-dot")).to_have_count(0); expect(alice.locator(".folder .new-dot")).to_have_count(1)
    bob.locator(".cells .cell").nth(2).locator(".cm-content", has_text="y = 100").wait_for(timeout=10_000)
    alice.locator(".item", has_text="Exercice 3 (version").wait_for(timeout=10_000)
    bob.locator(".item", has_text="Exercice 3 (version").wait_for(timeout=10_000)
    act(prof, "Exercice 3", "Voir chez tous"); expect(context).to_contain_text("Copie de Alice")
    assert alice.locator(".nb-head h2").inner_text() == "Cours"  # nothing changes on the learner's screen
    alice.locator(".item .label").get_by_text("Exercice 3", exact=True).click()
    expect(alice.locator(".new-dot")).to_have_count(0)
    step("mise à jour poussée, ancienne version archivée")

    # The trainer leaves, the learner carries on; the trainer comes back
    prof_url = prof.url
    prof.goto("about:blank")
    expect(alice.locator(".connection")).to_contain_text("Formateur non connecté", timeout=40_000)
    step("départ du prof détecté")
    cell(alice, 2).locator(".cm-content").click(); alice.keyboard.press("Control+End"); alice.keyboard.type("  # hors ligne")
    expect(cell(alice, 2).locator(".cm-content")).to_contain_text("# hors ligne")
    alice.reload()
    expect(cell(alice, 2).locator(".cm-content")).to_contain_text("# hors ligne", timeout=15_000)
    prof.goto(prof_url)
    for p in people.values(): expect(p.locator(".connection")).to_have_text("Relié au formateur", timeout=60_000)
    step("prof revenu, reconnexion sans nouvelle acceptation")
    act(prof, "Exercice 3", "Voir chez tous")
    tab("Alice").click(); expect(context).to_contain_text("Copie de Alice"); expect(cell(prof, 2)).to_contain_text("# hors ligne", timeout=10_000)
    step("travail hors ligne d'Alice visible")

    # Withdrawal: disappears on Bob's side (unchanged), goes to the archives on Alice's
    act(prof, "Exercice 3", "Retirer chez les apprenants")
    expect(bob.locator(".item .label").get_by_text("Exercice 3", exact=True)).to_have_count(0, timeout=10_000); assert bob.locator(".item", has_text="(retiré)").count() == 0
    alice.locator(".item", has_text="Exercice 3 (retiré)").wait_for(timeout=10_000)
    step("retrait OK")
    # A departure shows in the counter and at the top of the list
    bob.goto("about:blank"); expect(learners.locator(".present")).to_have_text("1/2", timeout=40_000); side(prof, "Apprenants"); who("Bob").dblclick(); field.fill("Robert"); prof.keyboard.press("Enter"); expect(who("Robert")).to_have_count(1)
    bob.goto(invite); expect(bob.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000); expect(bob.locator(".top .me")).to_have_text("Robert"); expect(who("Robert")).to_have_count(1)
    bob.reload(); expect(bob.locator(".top .me")).to_have_text("Robert"); expect(learners.locator(".present")).to_have_text("2/2", timeout=45_000)
    step("nom changé hors ligne, reçu au retour et gardé après rechargement")
    alice.close(); expect(learners.locator(".present")).to_have_text("1/2", timeout=40_000); side(prof, "Apprenants"); gone = prof.locator(".learner").first
    expect(gone).to_contain_text("Alice"); expect(gone.locator(".left")).to_have_text("hors ligne depuis un instant"); expect(prof.locator(".learner .left")).to_have_count(1)
    if SHOTS: prof.wait_for_timeout(300); prof.screenshot(path=f"{SHOTS}/gone.png")
    step("départ d'un apprenant signalé")
    print("erreurs JS :", problems)
