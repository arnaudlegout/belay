"""Jupyter shortcuts and Markdown cells."""
import os
from common import *
SHOTS = os.environ.get("SHOTS")
MD = r"""# Régression
Inline $\hat{y} = Xw$, prix \$5 et `$code$`.
$$\min_w \|Xw - y\|_2^2$$
\begin{align} a &= b \\ c &= d \end{align}
<div class="alert alert-info">Note</div> <span style="color: red; position: fixed; background: url(http://x/y)">rouge</span> [aller](#Fin)

| a | b |
|---|---|
| 1 | $x_1$ |"""
problems = []
with site() as (browser, url):
    p = new_page(browser, "prof", problems); create_session(p, url)
    open_file(p, "E.ipynb", notebook(("markdown", MD), ("code", "a = 1"), ("code", "b = 2")))
    kb = p.keyboard
    src = lambda: p.evaluate("[...document.querySelectorAll('.cells .cell')].map(c => c.dataset.type[0] + ':' + (c.querySelector('.cm-content')?.cmTile?.view.state.doc.toString() ?? c.querySelector('.cm-content')?.innerText ?? 'rendu'))")
    sel = lambda: p.evaluate("[...document.querySelectorAll('.cells .cell')].findIndex(c => c.classList.contains('selected'))")
    mode = lambda: p.evaluate("document.activeElement.classList.contains('cell') ? 'commande' : document.activeElement.classList.contains('cm-content') ? 'édition' : document.activeElement.tagName")
    md = p.locator(".markdown").first
    print("formules :", md.locator(".katex").count(), "affichées :", md.locator(".katex-display").count(), "erreurs :", md.locator(".katex-error").count())
    print("rouge :", md.locator("span[style*=color]").first.get_attribute("style"), "| alerte :", md.locator(".alert-info").count(), "|", repr(md.locator("p").first.inner_text()[-24:]))
    if SHOTS: p.screenshot(path=f"{SHOTS}/markdown.png")
    def check(label, got, want):
        print("ok " if got == want else "KO ", label, got if got == want else f"{got} attendu {want}")
        if got != want: problems.append(label)
    cell(p, 1).locator(".cm-content").click(); kb.press("Escape")
    check("Échap", (mode(), sel()), ("commande", 1))
    kb.press("a"); check("A", (len(src()), sel(), mode()), (4, 1, "commande"))
    kb.press("Enter"); kb.type("haut"); kb.press("Escape"); check("Entrée puis saisie", src()[1], "c:haut")
    kb.press("b"); check("B", (len(src()), sel()), (5, 2))
    kb.press("d"); kb.press("d"); check("D D sans effet", len(src()), 5)
    kb.press("x"); check("X", (len(src()), sel()), (4, 2)); kb.press("z"); check("Z", len(src()), 5); kb.press("x")
    kb.press("k"); kb.press("k"); kb.press("j"); check("K K J", sel(), 1)
    kb.press("c"); kb.press("v"); check("C V", src()[1:3], ["c:haut", "c:haut"])
    kb.press("m"); check("M", src()[2], "m:haut"); kb.press("2"); check("2", src()[2], "m:## haut")
    kb.press("Shift+Enter"); check("Maj+Entrée sur texte", (src()[2], sel(), mode()), ("m:rendu", 3, "commande"))
    kb.press("Control+Enter"); done(p, 3); check("Ctrl+Entrée reste", (sel(), mode()), (3, "commande"))
    kb.press("Shift+M"); check("Maj+M", src()[3], "c:a = 1\nb = 2")
    kb.press("Enter"); kb.press("Control+Home"); kb.press("End"); kb.press("Control+Shift+-"); check("Couper en deux", src()[3:], ["c:a = 1", "c:b = 2"])
    kb.press("Shift+Enter"); check("Maj+Entrée à la fin crée une cellule", (len(src()), sel(), mode()), (6, 5, "édition"))
    kb.type("while True: pass"); kb.press("Control+Enter"); expect(cell(p, 5)).to_have_attribute("data-state", "running", timeout=20_000); p.wait_for_timeout(600)
    kb.press("i"); kb.press("i"); p.wait_for_timeout(500); check("I I sans effet", cell(p, 5).get_attribute("data-state"), "running")
    p.get_by_role("button", name="Arrêter le calcul").click(); expect(cell(p, 5).locator(".error-output")).to_contain_text("KeyboardInterrupt", timeout=8_000)
    chosen = lambda: p.evaluate("getSelection().toString().trim()")
    p.evaluate("getSelection().removeAllRanges()")
    cell(p, 5).locator(".error-output").click(); kb.press("Control+a"); text = chosen()
    check("Ctrl+A dans une erreur", (text.startswith("---"), text.endswith("KeyboardInterrupt:"), "while True: pass" in text, "a = 1" in text), (True, True, True, False))
    cell(p, 4).locator(".cm-content").click(); kb.press("Control+a"); check("Ctrl+A dans le code", chosen(), "b = 2")
    cell(p, 0).locator(".markdown h1").click(); kb.press("Control+a"); text = chosen()
    check("Ctrl+A dans un texte", ("Régression" in text, "a = 1" in text, "Belay" in text), (True, False, False))
    cell(p, 0).locator(".markdown h1").click(); kb.press("h"); p.locator(".shortcuts").wait_for(); print("ok  H")
    p.keyboard.press("Escape")
    width = lambda: cell(p, 1).bounding_box()["width"]; before = width()
    p.locator(".toggle").click(); check("Barre repliée", (p.locator(".sidebar").is_visible(), width() > before + 200), (False, True))
    if SHOTS: p.screenshot(path=f"{SHOTS}/collapsed.png")
    p.reload(); cell(p, 1).wait_for(); check("Repli conservé au rechargement", p.locator(".sidebar").is_visible(), False)
    # Folded or not, the file fills the window at any width, and the sidebar is always on its left
    def narrow():
        bad = []
        for w in (1040, 780, 761, 760, 759, 600):
            p.set_viewport_size({"width": w, "height": 850}); p.wait_for_timeout(80); folded = not p.locator(".sidebar").is_visible(); box = p.locator(".workspace").bounding_box(); room = w - 16 if folded else w - 334; side = p.locator(".sidebar").bounding_box()
            if abs(box["width"] - room) > 2 or side and (side["x"] != 8 or side["y"] != box["y"]) or cell(p, 1).bounding_box()["width"] < box["width"] - 62: bad.append((w, folded, box))
            cell(p, 1).hover(); cut = p.evaluate("(() => { const r = document.querySelector('.workspace').getBoundingClientRect(); return [...document.querySelectorAll('.kernel-tools button, .cell-tools button')].filter(b => b.checkVisibility()).map(b => [b.title || b.textContent, b.getBoundingClientRect()]).filter(([, b]) => b.left < r.left || b.right > r.right).map(([name]) => name) })()")
            if cut: bad.append((w, folded, cut))
            head = p.locator(".nb-head").bounding_box()["height"]
            if head > 40: bad.append((w, folded, "title", head))  # always a single line
        p.set_viewport_size({"width": 1360, "height": 850}); return bad
    check("Fenêtre étroite, barre repliée", narrow(), [])
    cell(p, 1).locator(".cm-content").click(); p.keyboard.press("Control+b"); check("Ctrl+B déplie", p.locator(".sidebar").is_visible(), True)
    check("Fenêtre étroite, barre dépliée", narrow(), [])
    # Python's status text changes without moving the buttons or the notebook
    where = lambda: [p.get_by_role("button", name=n, exact=True).bounding_box() for n in ("Tout exécuter", "Redémarrer Python")] + [p.locator(".cells").bounding_box()]
    seen = set()
    for text in ("", "Python prêt", "Installation de scikit-learn et de ses dépendances, " * 5):
        p.locator(".kernel").evaluate("(e, t) => (e.textContent = t)", text); seen.add(json.dumps(where()))
    check("Boutons immobiles quand l'état change", len(seen), 1)
    if SHOTS: p.screenshot(path=f"{SHOTS}/status.png")
    lost = 0
    for i in range(12):  # reloading right after typing must not lose anything
        cell(p, 1).locator(".cm-content").click(); p.keyboard.press("Control+End"); p.keyboard.type(f" #{i}fin"); p.reload()
        cell(p, 1).wait_for(); lost += f"#{i}fin" not in cell(p, 1).inner_text()
    check("Frappe conservée malgré un rechargement immédiat", lost, 0)
    print("problèmes :", problems); raise SystemExit(bool(problems))
