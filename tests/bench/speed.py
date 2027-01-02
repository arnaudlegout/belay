"""Speed of Python in Belay, compared with an ordinary Python on the same machine: same code, same versions of the libraries.

    uv run --with playwright python tests/bench/speed.py

Nothing else should be running. The three runs follow one another; the README gives the results, in "Python speed"."""
import json, math, os, pathlib, subprocess, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from common import *
CODE = pathlib.Path(__file__).with_name("speed_code.py")
found = lambda text: json.loads(text.split("BENCH", 1)[1].splitlines()[0])

with site() as (browser, url):
    p = new_page(browser, "prof", []); create_session(p, url, "Speed"); open_file(p, "a.ipynb", notebook(("code", CODE.read_text(encoding="utf-8"))))
    run(p, 0); done(p, 0, timeout=300_000); belay = found(cell(p, 0).locator(".outputs").inner_text())
print("Belay", browser.browser_type.name, belay["versions"])
v = belay["versions"]
def ordinary(threads):
    env = {**os.environ, "BENCH_JOBS": str(threads), **({k: "1" for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS")} if threads == 1 else {})}
    command = ["uv", "run", "--quiet", "--no-project", "--python", ".".join(v["python"].split(".")[:2])] + [x for k in ("numpy", "pandas", "scikit-learn") for x in ("--with", f"{k}=={v[k]}")] + ["python", str(CODE)]
    r = subprocess.run(command, env=env, capture_output=True, text=True, encoding="utf-8")
    if r.returncode: sys.exit(r.stderr[-2000:])
    return found(r.stdout)
one, every = ordinary(1), ordinary(-1)
print("Python", one["versions"], "|", os.cpu_count(), "threads\n")
print(f"{'':38}{'Belay':>9}{'1 core':>9}{'all':>9}   slower than 1 core / all cores   cores at work")
families = {}
for name, t in belay["times"].items():
    a, b = t / one["times"][name], t / every["times"][name]; families.setdefault(name.split(" | ")[0], []).append((a, b))
    print(f"{name:38}{t*1000:7.0f}ms{one['times'][name]*1000:7.0f}ms{every['times'][name]*1000:7.0f}ms   {a:5.1f} / {b:5.1f}{every['cores'][name]:26.1f}")
mean = lambda l: math.exp(sum(map(math.log, l)) / len(l))
for name, l in families.items(): print(f"{name}: {mean([a for a, _ in l]):.1f} times slower than one core, {mean([b for _, b in l]):.1f} than all of them (geometric mean)")
