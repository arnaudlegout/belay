"""Noyau Python : librairies, affichages, erreurs, interruption."""
import os
from common import *

CELLS = [
    ("markdown", "# Titre\n\nDu **texte** <img src=x onerror=\"window.pwned=1\">"),
    ("code", "import sys\nprint('bonjour', sys.version_info[:2])\n6*7"),
    ("code", "import numpy as np, pandas as pd\ndf = pd.DataFrame({'x': np.arange(4), 'y': list('abab')})\ndf"),
    ("code", "import matplotlib.pyplot as plt\nplt.plot([1,3,2]); plt.show()"),
    ("code", "import seaborn as sns\nsns.boxplot(df, x='y', y='x'); sns.__version__"),
    ("code", "from sklearn.linear_model import LinearRegression\nimport sklearn; print(sklearn.__version__)\nLinearRegression().fit([[0],[1]],[0,2]).coef_"),
    ("code", "import polars as pl\npl.DataFrame({'a':[1,2]}).select(pl.col('a').sum())"),
    ("code", "import pandas as pd, seaborn as sns\nprint(pd.read_csv('https://raw.githubusercontent.com/mwaskom/seaborn-data/master/tips.csv').shape, sns.load_dataset('iris').shape)"),
    ("code", "import requests; print(requests.get('https://raw.githubusercontent.com/mwaskom/seaborn-data/master/tips.csv').status_code)"),
    ("code", "%timeit -n10 -r2 sum(range(100))"),
    ("code", "1/0"),
    ("code", "garde = 123\nwhile True: pass"),
    ("code", "garde"),
    ("code", "from IPython.display import HTML\nHTML('<script>parent.pwned=1</script><b onclick=\"x\">ok</b><img src=x onerror=\"parent.pwned=1\">')"),
]
problems = []
with site() as (browser, url):
    page = new_page(browser, "prof", problems)
    create_session(page, url)
    step(f"session créée, crossOriginIsolated={page.evaluate('crossOriginIsolated')}")
    open_file(page, "Noyau.ipynb", notebook(*CELLS))
    failures = []
    for i, (kind, src) in enumerate(CELLS):
        if kind != "code": continue
        run(page, i)
        if "while True" in src:
            expect(cell(page, i)).to_have_attribute("data-state", "running")
            page.wait_for_timeout(800)
            page.get_by_role("button", name="Arrêter le calcul").click()
        try:
            done(page, i, 45_000)
        except AssertionError:
            failures.append(i)
        out = cell(page, i).locator(".outputs")
        kinds = out.evaluate("e => [...e.children].map(c => c.className || c.tagName)")
        step(f"{i}: {src.splitlines()[0][:45]!r} -> {kinds} {out.inner_text()[-230:]!r}")
    page.wait_for_timeout(500)
    step(f"script injecté exécuté : {page.evaluate('window.pwned ?? null')}")
    shot = os.environ.get("SHOTS")
    if shot: page.locator(".workspace").evaluate("e => e.scrollTop = 0"); page.screenshot(path=f"{shot}/kernel.png")
    print("cellules sans fin :", failures, "| erreurs JS :", problems)
