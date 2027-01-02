"""Light and dark themes, alone: home, preparation, trainer, every type of file, outputs, menus and dialogs. See test_theme_live.py for learners."""
import re
from common import *
from contrast import looks

check_list, problems = [], []
def check(label, ok, detail=""):
    print(("  ok  " if ok else "ÉCHEC ") + label, "" if ok else detail); check_list.append(ok)
CODE = """import pandas as pd, sys
from math import pi as turn  # a comment
@staticmethod
def area(radius: float, *, unit="cm\\n") -> str:
    '''Doc'''
    return f"{turn * radius ** 2:.1f} {unit}" if radius is not None and True else None
class Shape(object): size = 3
print(area(2), Shape().size); print('careful', file=sys.stderr)
print('\\x1b[31mred \\x1b[32mgreen \\x1b[33myellow \\x1b[34mblue \\x1b[35mmagenta \\x1b[36mcyan \\x1b[37mwhite \\x1b[30mblack \\x1b[38;5;18mnavy \\x1b[38;5;240mgrey\\x1b[0m')
pd.DataFrame({'city': ['Nice', 'Paris'], 'size': [3, 20]})"""
MARKDOWN = """# Title
Text with [a link](https://example.org), `code`, $x^2$ and $\\color{blue}{y}$.

<div class="alert alert-info">Info</div><div class="alert alert-success">Good</div><div class="alert alert-warning">Careful</div><div class="alert alert-danger">Danger</div>
<div style="background-color:#ffffcc">Yellow <b style="color:darkred">red</b> <code>code</code></div>
<p style="color:navy">Navy</p><font color="purple">Purple</font> <span style="background-color:rgba(0,0,255,.1)">See-through</span>

| a | b |
|---|---|
| 1 | 2 |

```
block
```"""
NOTEBOOK = notebook(("markdown", MARKDOWN), ("code", CODE), ("code", "from IPython.display import HTML\nHTML('<style>td {background: #ffffcc; color: #800026}</style><table><tr><td>1</td><td>2</td></tr></table>')"), ("code", "import matplotlib.pyplot as plt\nplt.plot([1, 3, 2]); plt.show()"), ("code", "input('Name? ')"), ("code", "area(2) / 0"))

with site() as (browser, url):
    p = new_page(browser, "prof", problems); p.set_default_timeout(12_000); p.goto(url); p.get_by_label("Nom de la formation").wait_for(); theme = lambda q: q.evaluate("document.documentElement.dataset.theme")
    switch = p.get_by_role("switch", name="Mode sombre"); check("Première visite en clair", theme(p) == "light" and switch.get_attribute("aria-checked") == "false")
    paper = lambda q: q.evaluate("getComputedStyle(document.body).backgroundColor"); before = paper(p); switch.click()
    check("L’interrupteur passe en sombre", theme(p) == "dark" and switch.get_attribute("aria-checked") == "true" and paper(p) != before, paper(p)); dark = paper(p); p.reload(); switch.wait_for(); check("Choix gardé au rechargement", theme(p) == "dark" and paper(p) == dark)
    early = p.context.new_page(); early.route("**/app/main.js", lambda r: r.abort()); early.goto(url); check("Sombre avant même le premier affichage", theme(early) == "dark")
    early.close(); looks(p, "Accueil vide", check)
    p.get_by_label("Nom de la formation").fill("Cours"); p.get_by_role("button", name="Créer une formation préconfigurée").click(); p.get_by_role("button", name="Créer la formation").wait_for(); looks(p, "Préparation", check)
    p.get_by_role("button", name="Créer la formation").click(); p.locator(".nb-head h2").wait_for(); p.wait_for_timeout(400); looks(p, "Formation créée", check)
    create_session(p, url, "Essai"); open_file(p, "Couleurs.ipynb", NOTEBOOK); p.get_by_role("button", name="Tout exécuter").first.click()
    cell(p, 4).locator(".prompt input").wait_for(timeout=90_000); p.locator("iframe").nth(1).wait_for(); p.wait_for_timeout(300); looks(p, "Notebook", check)
    frames = p.evaluate("[...document.querySelectorAll('iframe')].map(f => f.contentDocument.documentElement.style.colorScheme)"); check("Tableau simple en sombre, tableau colorié intact", frames == ["dark", "light"], frames)
    kept = lambda: p.evaluate("[getComputedStyle(document.querySelector('.image-output')).backgroundColor, getComputedStyle(document.querySelector('.markdown .sheet')).color]"); check("Figure sur fond blanc", kept()[0] == "rgb(255, 255, 255)", kept())
    cell(p, 3).scroll_into_view_if_needed(); looks(p, "Sorties", check); cell(p, 4).locator(".prompt input").fill("x"); cell(p, 4).locator(".prompt input").press("Enter")
    expect(cell(p, 5).locator(".error-output")).to_be_visible(timeout=20_000); cell(p, 5).scroll_into_view_if_needed(); looks(p, "Erreur", check)
    # Editing: selection, search panel, completion
    cell(p, 1).locator(".cm-line").nth(3).click(); p.keyboard.press("Control+F"); p.locator(".cm-search input").first.fill("radius"); p.wait_for_timeout(200); looks(p, "Recherche", check); p.keyboard.press("Escape")
    cell(p, 1).locator(".cm-content").click(); p.keyboard.press("Control+A"); looks(p, "Sélection", check)
    write(p, 5, "pd.read_cs"); labels(p); p.wait_for_timeout(600); looks(p, "Complétion", check); p.keyboard.press("Escape"); p.keyboard.press("Escape"); looks(p, "Mode commande", check)
    def opened(name, where, wait=None):
        name(); (wait or p.locator("dialog[open], .menu").last).wait_for(); p.wait_for_timeout(150); looks(p, where, check)
        if not wait: p.keyboard.press("Escape"); expect(p.locator("dialog[open], .menu")).to_have_count(0)
    b = lambda name, **k: p.get_by_role("button", name=name, **k)
    add = lambda item: (b("Ajouter", exact=True).click(), p.get_by_role("menuitem", name=item).click())
    opened(lambda: b("Ajouter", exact=True).click(), "Menu Ajouter"); opened(lambda: add("Nouveau fichier Python…"), "Nouveau fichier"); opened(lambda: b(re.compile("^Distribuer, ")).click(), "Distribuer"); opened(lambda: b(re.compile("^En direct, ")).click(), "En direct")
    opened(lambda: b("Actions : Couleurs").click(), "Menu du fichier"); opened(lambda: b(re.compile("^Raccourcis")).click(), "Raccourcis")
    # The other types of file
    def file(name, data):
        with p.expect_file_chooser() as fc: add("Importer des fichiers…")
        fc.value.set_files({"name": name, "mimeType": "text/plain", "buffer": data}); p.locator(".nb-head h2", has_text=name).wait_for(); p.wait_for_timeout(300)
    file("villes.csv", b"a,b,c,d,e,f,g\n1,2,3,4,5,6,7\n" * 5); looks(p, "Fichier csv", check); file("note.txt", "Un texte simple\n".encode()); looks(p, "Fichier texte", check)
    file("essai.py", b"import sys\nprint('hello')\nprint('bad', file=sys.stderr)\n1 / 0\n"); shell_ready(p); play(p); command(p, "ls"); command(p, "python"); command(p, "x = [n for n in range(3) if n]"); command(p, "x"); looks(p, "Python et terminal", check)
    b(re.compile("^Masquer la barre")).click(); looks(p, "Barre masquée", check); b(re.compile("^Afficher la barre")).click()
    p.set_viewport_size({"width": 1060, "height": 760}); looks(p, "Fenêtre étroite", check); check("La barre de titre tient sur une ligne", p.locator(".top").bounding_box()["height"] < 70, p.locator(".top").bounding_box()); p.set_viewport_size({"width": 1360, "height": 850})
    # Another tab follows, and the home page lists the course
    other = p.context.new_page(); other.goto(url); other.locator(".sessions a").first.wait_for(); looks(other, "Accueil", check)
    other.locator(".sessions li").first.hover(); other.get_by_role("switch").click(); p.wait_for_timeout(200); check("Les autres onglets suivent", theme(p) == theme(other) == "light" and p.get_by_role("switch").get_attribute("aria-checked") == "false", theme(p))
    step("fin")
check("Aucune erreur de page", not problems, problems)
raise SystemExit(not all(check_list))
