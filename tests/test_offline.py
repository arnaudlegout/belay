"""Deuxième visite : ni téléchargement, ni réseau nécessaires."""
from common import *
problems = []
with site() as (browser, url):
    prof = new_page(browser, "prof", problems)
    create_session(prof, url)
    open_file(prof, "TP.ipynb", notebook(("code", "import seaborn, sklearn, pandas\nprint('ok', seaborn.__version__)")))
    act(prof, "TP", "Distribuer")
    alice = new_page(browser, "Alice", problems)
    alice.goto(prof.locator("[data-invite]").get_attribute("data-invite"))
    alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=45_000)
    alice.locator(".nb-head h2", has_text="TP").wait_for(timeout=10_000)
    for _ in range(120):  # le téléchargement démarre un peu après l'entrée
        if alice.evaluate("caches.open('belay-python').then(c => c.keys()).then(k => k.length)") > 20: break
        alice.wait_for_timeout(500)
    else: raise SystemExit("ÉCHEC : Python n'est pas téléchargé d'avance")
    alice.locator(".hint", has_text="Téléchargement de Python").wait_for(state="detached", timeout=60_000)
    size = alice.evaluate("""async () => { const c = await caches.open('belay-python'); let n = 0;
        for (const k of await c.keys()) n += (await (await c.match(k)).arrayBuffer()).byteLength; return [(await c.keys()).length, Math.round(n / 1e6)] }""")
    step(f"préchargé : {size[0]} fichiers, {size[1]} Mo")
    prof.close()
    alice.context.set_offline(True)
    alice.reload()
    print("   réseau coupé :", alice.evaluate("fetch('https://cdn.jsdelivr.net/npm/yjs/package.json').then(() => 'NON', () => 'oui')"))
    run(alice, 0)
    try: done(alice, 0, 40_000)
    except AssertionError: print("ÉCHEC, noyau :", alice.locator(".kernel").inner_text()[-400:]); raise SystemExit(1)
    step("hors ligne : " + repr(cell(alice, 0).locator(".outputs").inner_text()))
    missing = []
    completes(alice, 0, [("import pandas as pd\npd.DataFrame().", ["groupby"], [])], lambda label, ok, seen: print("complétion hors ligne :", ok) or ok or missing.append(label))
    print("erreurs JS :", problems); raise SystemExit(bool(missing))
