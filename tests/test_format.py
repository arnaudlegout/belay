"""Mise en forme du code, seulement à la demande."""
from common import *
problems = []
def check(label, got, want):
    print("ok " if got == want else "KO ", label, "" if got == want else f"{got!r} attendu {want!r}")
    if got != want: problems.append(label)
MESSY = "x=[1,2 ,3]\nif x :\n  print( 'a' )"
CLEAN = 'x = [1, 2, 3]\nif x:\n    print("a")'
DIRECT = [("magic", "%matplotlib inline\nx=1\nf = !ls *.csv", "%matplotlib inline\nx = 1\nf = !ls *.csv"), ("%%timeit", "%%timeit -n 3\nx=1", "%%timeit -n 3\nx = 1"), ("%%html", "%%html\n<b>x=1</b>", None),
    ("point-virgule final", "y=1\nplt.plot( y );", "y = 1\nplt.plot(y);"), ("deux instructions", "a=1;b=2", "a = 1\nb = 2"), ("incomplet", "print( 'a'", None), ("aide", "df.head?", None), ("déjà propre", "x = 1", None),
    ("modulo en début de ligne", "s = ('%d'\n     % 3)", 's = "%d" % 3'), ("chaîne avec %", "s='''\n%a\n'''\nx=1", 's = """\n%a\n"""\nx = 1'), ("await", "await  f( 1 )", "await f(1)"), ("accents", "é='😀'", 'é = "😀"'), ("vide", "  ", None)]
with site() as (browser, url):
    p = new_page(browser, "prof", problems); create_session(p, url)
    open_file(p, "F.ipynb", notebook(("code", "a=1"), ("code", ""), ("code", "b=2")))
    kb = p.keyboard
    p.evaluate("import('./app/format.js').then(f => f.load())"); step("Ruff chargé")
    for label, code, want in DIRECT: check(label, p.evaluate("c => import('./app/format.js').then(f => f.format(c))", code), want)
    check("curseur suivi", p.evaluate("import('./app/format.js').then(f => { const a='x=[1,2 ,3]', b='x = [1, 2, 3]'; return b.slice(0, f.follow(a, b, 6)) })"), "x = [1, 2")
    def put(code): cell(p, 1).locator(".cm-content").click(); kb.press("Control+a"); kb.press("Delete"); kb.insert_text(code); kb.press("Escape"); p.wait_for_timeout(100)
    put(MESSY); cell(p, 1).locator(".cm-content").click(); kb.press("Control+Enter"); done(p, 1); expect(cell(p, 1).locator(".outputs")).to_have_text("a"); check("Exécuter ne change pas le texte", text(p, 1), MESSY)
    kb.press("f"); check("F après exécution", text(p, 1), CLEAN); kb.press("Enter"); kb.press("Control+z"); check("Ctrl+Z rend le texte d'origine", text(p, 1), MESSY)
    kb.press("Escape"); kb.press("Escape"); kb.press("f"); check("F en mode commande", text(p, 1), CLEAN)
    put(MESSY); cell(p, 1).locator(".cm-content").click(); kb.press("Control+End"); cell(p, 1).get_by_role("button", name="Mettre en forme").click(); check("Bouton", text(p, 1), CLEAN)
    if os.environ.get("SHOTS"): p.screenshot(path=os.environ["SHOTS"] + "/format.png")
    put("print( 'a'"); cell(p, 1).locator(".cm-content").click(); kb.press("Escape"); kb.press("f"); p.wait_for_timeout(200); check("Code incomplet intact", text(p, 1), "print( 'a'")
    cell(p, 2).locator(".cm-content").click(); kb.press("Escape"); kb.press("f"); check("F sur une cellule non modifiée", text(p, 2), "b = 2")
    p.reload(); cell(p, 2).wait_for(); check("Enregistré", text(p, 2), "b = 2")
    print("problèmes :", problems); raise SystemExit(bool(problems))
