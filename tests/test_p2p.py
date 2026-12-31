"""Un prof et deux apprenants, par les vrais relais publics."""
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
    row = lambda t: prof.locator(".own", has_text=t)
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

    # Direct : ce que tape le prof apparaît chez l'apprenant
    row("Cours").locator(".item").click()
    alice.locator(".item", has_text="Cours").click()
    cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("\n# en direct")
    expect(cell(alice, 0).locator(".cm-content")).to_contain_text("# en direct", timeout=5_000)
    assert cell(alice, 0).locator(".cm-content").get_attribute("contenteditable") == "false"
    step("vue en direct du prof OK, en lecture seule")

    # L'apprenant exécute ; le prof voit code, sortie et erreur
    alice.locator(".item", has_text="Exercice 3").click()
    cell(alice, 1).locator(".cm-content").click(); alice.keyboard.press("Control+End"); alice.keyboard.type("\nzz")
    run(alice, 1); done(alice, 1)
    act(prof, "Exercice 3", "Voir chez tous")
    card = lambda n: prof.locator(".card", has_text=n)
    expect(card("Alice").locator(".error-output")).to_contain_text("NameError", timeout=8_000)
    expect(card("Bob")).to_be_visible(); assert card("Bob").locator(".error-output").count() == 0
    alice.get_by_role("button", name="Demander de l’aide").click()
    expect(card("Alice").locator(".hand")).to_be_visible(timeout=5_000)
    prof.locator(".toggle").click(); expect(prof.locator(".toggle")).to_have_attribute("data-badge", "1"); prof.locator(".toggle").click()
    step("vue d'ensemble : erreur et demande d'aide visibles")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/overview.png"); alice.screenshot(path=f"{SHOTS}/alice.png")

    # Le prof corrige et exécute dans la session d'Alice
    card("Alice").get_by_role("button", name="Ouvrir").click()
    cell(prof, 1).locator(".cm-content").click(); prof.keyboard.press("Control+End")
    for _ in "zz": prof.keyboard.press("Backspace")
    prof.keyboard.type("x * 2"); prof.keyboard.press("Control+Enter")
    expect(cell(alice, 1).locator(".outputs")).to_contain_text("40", timeout=20_000)
    expect(cell(prof, 1).locator(".outputs")).to_contain_text("40", timeout=5_000)
    step("prise en main : correction et exécution chez Alice OK")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/takeover.png")

    # Mise à jour à la demande
    alice.locator(".item", has_text="Cours").click()
    row("Exercice 3").locator(".item").click()
    cell(prof, 2).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("00")
    row("Exercice 3").locator("small", has_text="modifié").wait_for()
    act(prof, "Exercice 3", "Mettre à jour chez les apprenants")
    bob.locator(".cells .cell").nth(2).locator(".cm-content", has_text="y = 100").wait_for(timeout=10_000)
    alice.locator(".item", has_text="Exercice 3 (version").wait_for(timeout=10_000)
    assert bob.locator(".item", has_text="(version").count() == 0
    act(prof, "Exercice 3", "Voir chez tous")
    prof.get_by_role("button", name="Ouvrir sur l’écran de tous").click()
    expect(alice.locator(".nb-head h2")).to_have_text("Exercice 3", timeout=5_000)
    step("mise à jour poussée, ancienne version archivée, ouverture chez tous OK")

    # Le prof part, l'apprenant continue ; le prof revient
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
    expect(card("Alice")).to_contain_text("# hors ligne", timeout=10_000)
    step("travail hors ligne d'Alice visible")

    # Retrait : disparaît chez Bob (non modifié), part aux archives chez Alice
    act(prof, "Exercice 3", "Retirer chez les apprenants")
    expect(bob.locator(".item", has_text="Exercice 3")).to_have_count(0, timeout=10_000)
    alice.locator(".item", has_text="Exercice 3 (retiré)").wait_for(timeout=10_000)
    step("retrait OK")
    print("erreurs JS :", problems)
