"""Douze apprenants : délai d'arrivée, et aucune connexion entre eux."""
import os
from common import *
N = 12
SPY = """const R = RTCPeerConnection; window.pcs = [];
window.RTCPeerConnection = class extends R { constructor(...a) { super(...a); pcs.push(this) } }"""
CONNECTED = "pcs.filter(p => p.connectionState === 'connected').length"
problems = []
with site() as (browser, url):
    prof = new_page(browser, "prof", problems)
    prof.add_init_script(SPY)
    create_session(prof, url)
    open_file(prof, "Exercice.ipynb", notebook(*[("code", f"valeur_{i} = {i}") for i in range(20)]))
    act(prof, "Exercice", "Distribuer")
    invite = prof.locator("[data-invite]").get_attribute("data-invite")
    pages = []
    for i in range(N):
        p = new_page(browser, f"A{i}", problems)
        p.add_init_script(SPY)
        p.add_init_script("Object.defineProperty(navigator, 'serviceWorker', {value: undefined})")  # pas de préchargement ici
        p.goto(invite, wait_until="domcontentloaded")
        p.get_by_label("Votre prénom").fill(f"Apprenant {i:02}"); p.get_by_role("button", name="Entrer").click()
        pages.append(p)
    step(f"{N} pages ouvertes")
    accept = prof.get_by_role("button", name="Accepter")
    admitted = 0
    while admitted < N:
        accept.first.click(timeout=45_000); admitted += 1
    step("12 acceptés")
    for p in pages: p.locator(".nb-head h2", has_text="Exercice").wait_for(timeout=20_000)
    step("12 notebooks reçus")
    # Douze connectés et douze appels : tout tient dans l'onglet, sans repousser le reste
    for x in pages: x.get_by_role("button", name="Demander de l’aide").click()
    learners = prof.get_by_role("tab", name="Apprenants"); expect(learners.locator(".calls")).to_have_text("12", timeout=10_000); expect(learners.locator(".present")).to_have_text("12/12")
    grip = prof.locator(".resizer"); grip.press("ArrowLeft"); assert prof.locator(".sidebar").evaluate("e => e.offsetWidth") == 304
    fits = learners.evaluate("t => [t.scrollWidth - t.clientWidth, t.querySelector('.marks').getBoundingClientRect().left - t.firstChild.getBoundingClientRect().right, t.closest('.sidebar').scrollWidth - t.closest('.sidebar').clientWidth]"); assert fits[0] <= 0 and fits[1] >= 4 and fits[2] <= 0, fits
    expect(prof.locator(".request")).to_have_count(12); assert prof.locator("#panel-notebooks .own").first.is_visible()
    if os.environ.get("SHOTS"): prof.wait_for_timeout(1200); prof.screenshot(path=os.environ["SHOTS"] + "/calls12.png")
    grip.dblclick()
    for x in pages: x.get_by_role("button", name="Annuler la demande d’aide").click()
    expect(prof.locator(".request")).to_have_count(0)
    act(prof, "Exercice", "Voir chez tous")
    tabs = prof.locator(".everyone button"); expect(prof.locator(".everyone button[data-online=true]:enabled")).to_have_count(N, timeout=10_000)
    names = [f"Apprenant {i:02}" for i in range(N)]; assert tabs.all_inner_texts() == names; tabs.last.click(); expect(prof.locator(".context")).to_contain_text("Apprenant 11")
    if os.environ.get("SHOTS"): prof.screenshot(path=os.environ["SHOTS"] + "/everyone12.png")
    t = time.time()
    cell(pages[-1], 0).locator(".cm-content").click(); pages[-1].keyboard.type("#vu ")
    expect(cell(prof, 0)).to_contain_text("#vu", timeout=5_000)
    step(f"frappe visible chez le prof en {1000*(time.time()-t):.0f} ms (saisie comprise)")
    prof.wait_for_timeout(6_000)
    step(f"connexions : prof {prof.evaluate(CONNECTED)}, apprenants {[p.evaluate(CONNECTED) for p in pages]}")
    print("erreurs JS :", problems)
