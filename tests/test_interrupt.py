"""Arrêter le calcul, y compris juste après le lancement de la cellule."""
from common import *
DELAYS = [0, 5, 15, 30, 60, 120, 300, 800]
failures = []
with site() as (browser, url):
    p = new_page(browser, "prof", failures); create_session(p, url)
    open_file(p, "I.ipynb", notebook(("code", "garde = 1"), ("code", "import json\nwhile True: pass"), ("code", "garde")))
    run(p, 0); done(p, 0)
    for d in DELAYS:
        run(p, 1); p.wait_for_timeout(d)
        p.get_by_role("button", name="Arrêter le calcul").click()
        try:
            expect(cell(p, 1)).to_have_attribute("data-state", "", timeout=4_000)
            run(p, 2); done(p, 2, 4_000); assert cell(p, 2).locator(".outputs").inner_text().strip() == "1"; print("ok ", d, "ms")
        except AssertionError:
            print("KO ", d, "ms :", cell(p, 1).locator(".outputs").inner_text()[-120:]); failures.append(d)
            p.get_by_role("button", name="Redémarrer Python").click(); run(p, 0); done(p, 0)
    print("échecs :", failures); raise SystemExit(bool(failures))
