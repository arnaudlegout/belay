"""Light and dark themes with a learner: entrance, waiting, learner's page, requests, learners' tab, evaluation, removal. Each one has their own theme."""
import re
from common import *
from contrast import looks

check_list, problems = [], []
def check(label, ok, detail=""):
    print(("  ok  " if ok else "ÉCHEC ") + label, "" if ok else detail); check_list.append(ok)

with site() as (browser, url):
    prof = new_page(browser, "prof", problems); prof.goto(url); prof.get_by_label("Nom de la formation").fill("Cours"); prof.get_by_role("button", name="Créer une formation préconfigurée").click()
    choose_text(prof, "bilan.txt", "Votre avis ?\n".encode()); prof.get_by_role("button", name="Créer la formation").click(); link = prof.locator("[data-invite]").get_attribute("data-invite")
    alice = new_page(browser, "Alice", problems); alice.goto(link); alice.get_by_label("Votre prénom").wait_for(); looks(alice, "Entrée", check)
    alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click(); alice.get_by_text("En attente").first.wait_for(timeout=45_000); looks(alice, "Attente", check)
    prof.get_by_role("button", name="Accepter").wait_for(timeout=45_000); looks(prof, "Demande d’entrée", check); prof.get_by_role("button", name="Accepter").click(); arrived(alice, "mon_notebook"); alice.wait_for_timeout(800); looks(alice, "Apprenant accueilli", check)
    prof.get_by_role("switch").click(); check("Chacun son thème", [q.evaluate("document.documentElement.dataset.theme") for q in (prof, alice)] == ["light", "dark"])
    alice.locator(".panel:visible .item", has_text="mon_notebook").click(); alice.locator(".nb-head h2", has_text="mon_notebook").wait_for(); cell(alice, 0).locator(".cm-content").click()
    alice.get_by_role("button", name="Demander de l’aide").click(); prof.locator(".help-call").wait_for(timeout=15_000); looks(prof, "Aide demandée", check); looks(alice, "Aide en cours", check)
    side(prof, "Apprenants"); looks(prof, "Onglet Apprenants", check); prof.locator(".learner .item:not(.learner-name)", has_text="mon_notebook").first.click(); prof.locator(".nb-head h2", has_text="mon_notebook").wait_for(); cell(prof, 0).locator(".cm-content").click(); prof.keyboard.type("x = 1"); prof.keyboard.press("Shift+Home")
    alice.locator(".cm-ySelectionInfo").first.wait_for(state="attached", timeout=15_000); looks(alice, "Curseur du formateur", check); looks(prof, "Notebook d’un apprenant", check)
    prof.get_by_role("button", name="Voir tous").first.click(); prof.locator(".everyone button").first.wait_for(); looks(prof, "Voir tous", check)
    side(alice, "Formateur"); alice.locator(".panel:visible .item", has_text="notebook_prof").click(); alice.locator(".nb-head h2", has_text="notebook_prof").wait_for(); looks(alice, "Lecture seule", check)
    prof.get_by_role("button", name="Retirer Alice de la formation").click(); alice.get_by_text("Redemander l’accès").first.wait_for(timeout=15_000); looks(alice, "Accès retiré", check)
    step("fin")
check("Aucune erreur de page", not problems, problems)
raise SystemExit(not all(check_list))
