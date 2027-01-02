"""Without the trainer's acceptance, the invitation link gives nothing: neither name, nor list, nor file."""
import os
from common import *
SHOTS = os.environ.get("SHOTS")
problems = []
SECRETS = ["Formation secrète", "Cours confidentiel", "Exercice confidentiel", "donnees.csv", "contenu-secret"]
# Everything that leaves the trainer's page is noted in window.sent: [kind, recipients, content]
def spy(route):
    r = route.fetch(); body = r.text()
    for action in ("control", "sync", "file"):
        a = f"const {action} = room.makeAction("; assert body.count(a) == 1, action
        line = next(l for l in body.splitlines() if a in l)
        body = body.replace(line, line + f"; {{ const real = {action}.send; {action}.send = (data, o) => {{ (window.sent ??= []).push(['{action}', [o?.target ?? 'TOUS'].flat(), JSON.stringify(data?.t ? data : o?.metadata ?? null)]); return real.call({action}, data, o) }} }}")
    route.fulfill(response=r, body=body)
TRACES = """async () => JSON.stringify([document.documentElement.outerHTML, document.title, Object.entries(localStorage), (await indexedDB.databases()).map(d => d.name)])"""
with site() as (browser, url):
    context = browser.new_context(viewport={"width": 1360, "height": 850}, locale="fr-FR"); context.add_init_script("Object.defineProperty(navigator, 'serviceWorker', {value: undefined})"); context.route("**/app/link.js*", spy)
    context.add_init_script(PICKERS); prof = context.new_page(); prof.on("pageerror", lambda e: problems.append(f"prof: {e}")); prof.on("dialog", lambda d: d.accept())
    create_session(prof, url, "Formation secrète")
    open_file(prof, "Cours confidentiel.ipynb", notebook(("code", "x = 'contenu-secret'"))); open_file(prof, "Exercice confidentiel.ipynb", notebook(("code", "y = 'contenu-secret'")))
    act(prof, "Cours confidentiel", "Montrer en direct"); act(prof, "Exercice confidentiel", "Distribuer")
    invite = prof.locator("[data-invite]").get_attribute("data-invite")
    mallory = new_page(browser, "Mallory", problems); asked = []; mallory.on("request", lambda r: asked.append(r.url)); mallory.goto(invite); mallory.get_by_label("Votre prénom").fill("Mallory"); mallory.get_by_role("button", name="Entrer").click()
    request = prof.locator(".request", has_text="Mallory"); request.wait_for(timeout=45_000); step("demande reçue, pas encore acceptée")
    # Meanwhile the trainer works: live typing, new distribution
    prof.locator(".own .item", has_text="Cours confidentiel").click(); cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("  # suite")
    prof.locator(".own .item", has_text="Exercice confidentiel").click(); cell(prof, 0).locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.type("  # version 2")
    prof.locator(".own", has_text="Exercice confidentiel").locator("small", has_text="modifié").wait_for()
    act(prof, "Exercice confidentiel", "Mettre à jour chez les apprenants"); prof.wait_for_timeout(6000)
    def nothing(when):
        sent = prof.evaluate("window.sent ?? []"); print(f"   {when} : {len(sent)} envoi(s)", sent[:5]); traces = mallory.evaluate(TRACES); found = [s for s in SECRETS if s in traces]
        print("   traces chez l'inconnu :", found or "aucune"); return sent, found
    sent, found = nothing("avant acceptation"); assert not sent and not found
    if SHOTS: mallory.screenshot(path=f"{SHOTS}/waiting.png")
    mallory.reload(); prof.wait_for_timeout(4000); request.wait_for(timeout=45_000); sent, found = nothing("après rechargement"); assert not sent and not found
    # Her page only shows a message, and nothing is downloaded
    expect(mallory.get_by_role("heading")).to_have_text("En attente d’acceptation"); assert mallory.locator("button:not(.language, .theme), .sidebar, .top").count() == 0 and mallory.title() == "Belay"
    outside = [u for u in asked if not u.startswith((url, "data:", "blob:"))]; assert not outside, outside[:3]; step("inconnu : page d'attente, rien reçu, rien téléchargé")

    # A second stranger waits while the first one is accepted: everything goes to her only
    oscar = new_page(browser, "Oscar", problems); oscar.goto(invite); oscar.get_by_label("Votre prénom").fill("Oscar"); oscar.get_by_role("button", name="Entrer").click()
    other = prof.locator(".request", has_text="Oscar"); other.wait_for(timeout=45_000); request.get_by_role("button", name="Accepter").click()
    expect(mallory.locator(".connection")).to_have_text("Relié au formateur", timeout=15_000); mallory.locator(".item", has_text="Exercice confidentiel").wait_for(timeout=10_000); expect(mallory.locator(".top h1")).to_have_text("Formation secrète")
    prof.locator(".own .item", has_text="Cours confidentiel").click(); cell(prof, 0).locator(".cm-content").click(); prof.keyboard.type("# direct "); prof.wait_for_timeout(1500)
    allowed = prof.evaluate("Object.keys(JSON.parse(Object.entries(localStorage).find(([k]) => k.startsWith('belay:prof:'))[1]).learners)"); sent = prof.evaluate("window.sent")
    assert len(allowed) == 1 and {s[0] for s in sent} >= {"control", "sync"} and all(s[1] == allowed for s in sent), [s for s in sent if s[1] != allowed][:3]
    assert not [s for s in SECRETS if s in oscar.evaluate(TRACES)]; before = len(sent)
    other.get_by_role("button", name="Refuser").click(); expect(oscar.get_by_role("heading")).to_have_text("Demande refusée", timeout=8_000)
    extra = [s for s in prof.evaluate("window.sent")[before:] if s[1] != allowed]; assert [s[2] for s in extra] == ['{"t":"refused"}'], extra
    if SHOTS: oscar.screenshot(path=f"{SHOTS}/refused.png")
    step("acceptée : tout arrive ; refusé : le refus, et rien d'autre")
    # Accepted once, she finds her space again without a new request
    mallory.reload(); expect(mallory.locator(".connection")).to_have_text("Relié au formateur", timeout=45_000); assert prof.locator(".request").count() == 0
    step("déjà acceptée : retour direct")
    # Removed, after confirmation: her page closes, nothing is sent to her any more, but nothing is erased on her side
    OWN = "async () => JSON.stringify((await indexedDB.databases()).map(d => d.name).filter(n => /own|live/.test(n)).sort())"; kept = mallory.evaluate(OWN); assert kept.count("belay/") == 2, kept
    prof.evaluate("window.confirm = t => (window.asked = String(t), window.answer)"); side(prof, "Apprenants"); bin = prof.get_by_role("button", name="Retirer Mallory de la formation"); who = prof.locator(".learner", has_text="Mallory")
    if SHOTS: prof.screenshot(path=f"{SHOTS}/trash.png")
    bin.click(); assert "Retirer Mallory de la formation ?" in prof.evaluate("window.asked"); assert who.count() == 1; expect(mallory.locator(".connection")).to_have_text("Relié au formateur")
    docs = "async () => (await indexedDB.databases()).filter(d => /\\/u\\//.test(d.name)).length"; prof.wait_for_timeout(500); assert prof.evaluate(docs) > 0
    prof.evaluate("window.answer = true"); bin.click(); expect(who).to_have_count(0); expect(mallory.get_by_role("heading")).to_have_text("Accès retiré", timeout=8_000); mallory.wait_for_timeout(1000); before = len(prof.evaluate("window.sent"))
    if SHOTS: mallory.screenshot(path=f"{SHOTS}/removed.png")
    side(prof, "Notebooks"); prof.locator(".own .item", has_text="Cours confidentiel").click(); cell(prof, 0).locator(".cm-content").click(); prof.keyboard.type("# après "); prof.wait_for_timeout(1500)
    sent = prof.evaluate("window.sent"); assert len(sent) == before and prof.evaluate(docs) == 0, sent[before:]; shown = mallory.content() + mallory.title(); assert not [s for s in SECRETS if s in shown] and mallory.evaluate(OWN) == kept
    # The red pill asks for access again, without reloading; nothing is sent before this click, even if the trainer reloads their page
    again = mallory.get_by_role("button", name="Redemander l’accès"); expect(again).to_be_visible(); assert mallory.locator(".top h1").count() == 0
    prof.reload(); prof.locator("#tab-learners").wait_for(); prof.wait_for_timeout(6000); assert prof.locator(".request").count() == 0  # neither her, nor Oscar, already refused
    again.click(); request.wait_for(timeout=45_000); expect(mallory.locator(".top .connection")).to_have_text("En attente de l’accord du formateur"); expect(again).to_have_count(0)
    if SHOTS: mallory.screenshot(path=f"{SHOTS}/asked-again.png")
    request.get_by_role("button", name="Refuser").click(); expect(again).to_contain_text("Accès refusé"); again.click(); request.get_by_role("button", name="Accepter").click(); expect(mallory.locator(".connection")).to_have_text("Relié au formateur", timeout=8_000)
    mallory.locator(".item", has_text="Exercice confidentiel").click(); run(mallory, 0); done(mallory, 0, 60_000); step("accès redemandé par la pastille, puis rendu sans recharger ; Python repart")
    prof.evaluate("window.confirm = t => (window.asked = String(t), true)"); side(prof, "Apprenants"); bin.click(); expect(again).to_be_visible(timeout=8_000)
    mallory.reload(); request.wait_for(timeout=45_000); expect(mallory.get_by_role("heading")).to_have_text("En attente d’acceptation"); step("retirée : page fermée, rien d'effacé chez elle, nouvelle demande nécessaire")
    # Accepted again, she works; removed while away, she finds out when she comes back, and her work is not lost
    assert not [s for s in SECRETS if s in mallory.content()]; side(prof, "Notebooks"); act(prof, "Cours confidentiel", "Ne plus montrer en direct"); request.get_by_role("button", name="Accepter").click(); mallory.locator(".item", has_text="Exercice confidentiel").click(timeout=15_000); side(mallory, "Formateur"); expect(mallory.locator("#panel-live .item", has_text="Cours confidentiel")).to_have_count(1); side(mallory, "Mes notebooks"); cell(mallory, 0).locator(".cm-content").click(); mallory.keyboard.type("# mon travail "); mallory.wait_for_timeout(1000)
    mallory.goto("about:blank"); side(prof, "Apprenants"); expect(who.locator(".left")).to_have_count(1, timeout=40_000); bin.click(); expect(who).to_have_count(0)
    mallory.goto(invite); expect(mallory.get_by_role("heading", name="Accès retiré")).to_be_visible(timeout=45_000); assert prof.locator(".request").count() == 0 and "mon travail" not in mallory.content()
    mallory.reload(); request.get_by_role("button", name="Accepter").click(timeout=45_000); mallory.locator(".item", has_text="Exercice confidentiel").click(timeout=15_000); expect(cell(mallory, 0)).to_contain_text("# mon travail"); assert mallory.locator("#panel-own .item:not(.folder-name)").count() == 1
    step("retirée en son absence : avertie au retour, travail retrouvé après une nouvelle acceptation")
    print("erreurs JS :", problems); raise SystemExit(bool(problems))
