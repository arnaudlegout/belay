"""Trainer's notebook: followed live, and read-only copy kept by each learner."""
import os
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
with site() as (browser, url):
    prof = new_page(browser, "prof", problems)
    create_session(prof, url)
    open_file(prof, "Cours.ipynb", notebook(("code", "print(6 * 7)"), ("code", "b = 1")))
    context = lambda p: p.locator(".context").inner_text()
    assert context(prof) == "Visible de vous seul"
    act(prof, "Cours", "Montrer en direct"); expect(prof.locator(".context")).to_have_text("En direct, modifiable par vous seul")
    expect(prof.locator(".own small")).to_have_text("en direct, lecture seule")
    run(prof, 0); done(prof, 0)
    alice = new_page(browser, "Alice", problems)
    invite = prof.locator("[data-invite]").get_attribute("data-invite")
    alice.goto(invite); alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000)
    item = alice.locator(".item", has_text="Cours"); expect(alice.get_by_role("tab", name="Formateur, un fichier en direct")).to_be_visible(timeout=15_000); side(alice, "Formateur"); item.wait_for(timeout=15_000); expect(item.locator("small")).to_have_text("en direct")
    def type_at_end(i, text): cell(prof, i).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type(text)
    type_at_end(1, "  # tapé en direct"); prof.wait_for_timeout(1000)  # Alice has not even opened the notebook
    prof_url = prof.url; prof.goto("about:blank")
    step("Alice a suivi sans ouvrir ; le formateur est parti")

    alice.goto("about:blank"); alice.goto(invite)
    item.wait_for(); expect(item.locator("small")).to_have_text("lecture seule"); item.click()
    expect(cell(alice, 1)).to_contain_text("# tapé en direct"); expect(cell(alice, 0).locator(".outputs")).to_contain_text("42")
    assert cell(alice, 0).locator(".cm-content").get_attribute("contenteditable") == "false" and context(alice) == "Notebook du formateur, lecture seule"
    expect(alice.locator(".nb-title .lock")).to_be_visible()
    with alice.expect_download() as dl: alice.get_by_role("button", name="Télécharger (.ipynb)").click()
    assert "tapé en direct" in pathlib.Path(dl.value.path()).read_text(encoding="utf-8")
    if SHOTS: alice.screenshot(path=f"{SHOTS}/copy.png")
    step("sans le formateur : copie complète, sorties comprises, en lecture seule et téléchargeable")

    alice.goto("about:blank"); prof.goto(prof_url); prof.locator(".own .item", has_text="Cours").click()
    type_at_end(1, "  # pendant son absence"); alice.goto(invite); item.click()
    expect(cell(alice, 1)).to_contain_text("# pendant son absence", timeout=60_000); expect(item.locator("small")).to_have_text("en direct")
    assert alice.locator(".cells .cell").count() == 2
    type_at_end(1, "  # et la suite"); expect(cell(alice, 1)).to_contain_text("# et la suite", timeout=8_000)
    assert cell(alice, 1).locator(".cm-content").inner_text() == cell(prof, 1).locator(".cm-content").inner_text()
    step("retour des deux : la copie rattrape son retard et suit de nouveau")

    prof.get_by_role("button", name="Actions : Cours", exact=True).click()
    if SHOTS: prof.screenshot(path=f"{SHOTS}/menu.png")
    prof.get_by_role("menuitem", name="Ne plus montrer en direct", exact=True).click()
    expect(item.locator("small")).to_have_text("lecture seule"); type_at_end(1, "  # privé"); prof.wait_for_timeout(1500)
    assert "# et la suite" in cell(alice, 1).inner_text() and "# privé" not in cell(alice, 1).inner_text()
    act(prof, "Cours", "Montrer en direct"); expect(cell(alice, 1)).to_contain_text("# privé", timeout=8_000)
    step("direct arrêté : copie figée ; direct repris : copie à jour")
    act(prof, "Cours", "Retirer chez les apprenants"); expect(item).to_have_count(0, timeout=8_000)
    alice.reload(); alice.locator(".sidebar").wait_for(); assert item.count() == 0
    left = alice.evaluate("indexedDB.databases().then(d => d.map(x => x.name).filter(n => n.includes('/live/')))"); assert not left, left
    step("retrait explicite : copie effacée"); print("erreurs JS :", problems); raise SystemExit(bool(problems))
