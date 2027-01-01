"""Completion with the live variables, during a computation, and in a learner's notebook."""
import os
from common import *
problems = []
def check(label, ok, seen=""):
    print("ok " if ok else "KO ", label, "" if ok else seen)
    if not ok: problems.append(label)

SETUP = """import pandas as pd, seaborn as sns
df = pd.DataFrame({'age': [31, 42], 'nom complet': ['a', 'b'], 'ville': ['Nice', 'Metz']})
infos = dict(cle_un=1, cle_deux={'interne': 2}); globals()['cachee'] = 5
class Piege:
    @property
    def prix(self): print('PROPRIÉTÉ LUE'); return 1
piege = Piege(); globals()['autre'] = piege
open('mesures.csv', 'w').close()"""
CASES = [("df.", ["age", "ville"], ["nom complet"]), ("df['", ["age", "nom complet"], []), ("df[['age', 'v", ["ville"], []), ("df[df.age > 3].head()['", ["ville"], []), ("df.loc[:, '", ["ville"], []), ("df.groupby('", ["ville"], []),
    ("infos['", ["cle_un", "cle_deux"], []), ("infos['cle_deux']['", ["interne"], []), ("sns.boxplot(df, x='", ["ville"], []), ("pd.read_csv('m", ["mesures.csv"], []), ("cach", ["cachee"], []), ("autre.", ["prix"], [])]
with site() as (browser, url):
    p = new_page(browser, "prof", problems); create_session(p, url)
    open_file(p, "C.ipynb", notebook(("code", SETUP), ("code", ""), ("code", "import time; time.sleep(5)")))
    act(p, "C", "Distribuer")
    alice = new_page(browser, "Alice", problems); alice.goto(p.locator("[data-invite]").get_attribute("data-invite"))
    alice.get_by_label("Votre prénom").fill("Alice"); alice.get_by_role("button", name="Entrer").click()
    run(p, 0); p.get_by_role("button", name="Accepter").click(timeout=45_000); alice.locator(".nb-head h2", has_text="C").wait_for(timeout=15_000); step("Alice est là")
    done(p, 0); completes(p, 1, CASES, check); step("variables vivantes")
    check("Aucune propriété exécutée", p.locator(".cells .outputs", has_text="PROPRIÉTÉ LUE").count() == 0)
    run(p, 2); expect(cell(p, 2)).to_have_attribute("data-state", "running")
    completes(p, 1, [("df.gro", ["groupby"], [])], check); check("Python calculait encore", cell(p, 2).get_attribute("data-state") == "running")
    run(alice, 0); done(alice, 0)
    p.get_by_role("button", name="C", exact=False).last.scroll_into_view_if_needed()
    act(p, "C", "Voir chez tous"); p.locator(".everyone button", has_text="Alice").wait_for(); expect(cell(p, 0).locator(".count")).to_have_text("[1]", timeout=15_000)
    completes(p, 1, [("df['", ["ville"], []), ("df.", ["age", "head"], [])], check); step("dans le notebook d'Alice")
    completes(alice, 1, [("df['", ["ville"], [])], check)
    print("problèmes :", problems); raise SystemExit(bool(problems))
