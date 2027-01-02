"""Longer and longer notebooks, courses with more and more files, and very long outputs: does the page stay reactive?

    uv run --with playwright --with websockets --with psutil python tests/bench/notebooks.py [10 50 100 300 600]

SLOW=4 makes the processor of the page four times slower, like an old or entry-level computer."""
import struct, zlib
from tools import *
SIZES, SLOW = [int(a) for a in sys.argv[1:]] or [10, 50, 100, 300, 600], float(os.environ.get("SLOW", 1))
FILES = [10, 50, 200]

def image(seed, w=480, h=300):
    """A figure of a usual size (about 30 KB)."""
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = b"".join(b"\0" + bytes((x * y // (seed + 3) + random.randrange(2)) % 256 for x in range(w)) for y in range(h))
    return b64(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
IMAGES = [image(k) for k in range(5)]
TABLE = "<table border='1'><tr><th>a</th><th>b</th></tr>" + "".join(f"<tr><td>{i}</td><td>{i * i}</td></tr>" for i in range(10)) + "</table>"
CODE = "def f_{k}(x, y=2):\n    \"\"\"An ordinary function.\"\"\"\n    total = 0\n    for i in range(x):\n        total += i * y\n    return total\n\nvaleur_{k} = f_{k}({k})"

def big(size, figures=True):
    """One text cell out of four; outputs as in a real course: text, tables of pandas, figures."""
    cells = []
    for k in range(size):
        if k % 4 == 0 and k: cells.append({"cell_type": "markdown", "metadata": {}, "source": f"## Partie {k}\nDu texte, une formule $x^2 + {k}$ et une liste :\n\n- un\n- deux"}); continue
        outputs = [{"output_type": "stream", "name": "stdout", "text": f"{k}\n" * 3}] if k % 4 == 1 else []
        if k % 10 == 2: outputs = [{"output_type": "execute_result", "execution_count": k, "metadata": {}, "data": {"text/html": TABLE, "text/plain": "table"}}]
        if k % 10 == 3 and figures: outputs = [{"output_type": "display_data", "metadata": {}, "data": {"image/png": IMAGES[k % 5], "text/plain": "figure"}}]
        cells.append({"cell_type": "code", "metadata": {}, "source": "1 + 1" if k == 0 else CODE.replace("{k}", str(k)), "outputs": outputs, "execution_count": k})
    return json.dumps({"nbformat": 4, "nbformat_minor": 5, "metadata": {}, "cells": cells}).encode()

# From the click in the sidebar to the whole file on screen.
OPEN = """async ([name, count]) => { const from = performance.now(); [...document.querySelectorAll('.panel .item')].find(e => e.textContent.startsWith(name)).click()
  while (!document.querySelector('.nb-head h2')?.textContent.includes(name) || document.querySelectorAll('.cells .cell').length !== count) await new Promise(requestAnimationFrame)
  await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - from }"""
# From the click on the button of a cell to its new number.
RUN = """async k => { const cell = document.querySelectorAll('.cells .cell')[k], count = cell.querySelector('.count'), before = count.textContent, from = performance.now(); cell.querySelector('.run').click()
  while (count.textContent === before || !/\\d/.test(count.textContent)) await new Promise(r => setTimeout(r, 1)); return performance.now() - from }"""
SCROLL = """async () => { const all = [...document.querySelectorAll('*')].filter(e => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] ?? document.scrollingElement
  all.scrollTop = 0; const frames = [], steps = 180; let last = performance.now()
  for (let k = 0; k < steps; k++) { all.scrollTop += Math.max(20, all.scrollHeight / steps); const now = await new Promise(requestAnimationFrame); frames.push(now - last); last = now } return frames.slice(1) }"""

def median(values): return round(percentile(values, .5))
with bench() as b:
    rows = []
    for size in SIZES:
        mine = b.browser(); p = b.page(mine, "trainer", slow=SLOW); create_session(p, b.url, "Banc")
        open_file(p, "petit.ipynb", notebook(("code", "1"))); open_file(p, "grand.ipynb", big(size))
        row = {"name": f"{size} cells" + (f", CPU / {SLOW:g}" if SLOW > 1 else "")}
        opened = []
        for _ in range(3): p.evaluate(OPEN, ["petit", 1]); p.wait_for_timeout(300); opened.append(p.evaluate(OPEN, ["grand", size])); p.wait_for_timeout(300)
        row["open"] = median(opened)
        run(p, 0); done(p, 0, 120_000); p.wait_for_timeout(1000)
        row["run"] = median([(p.wait_for_timeout(150), p.evaluate(RUN, 0))[1] for _ in range(7)])
        frames = p.evaluate(SCROLL); row["scroll"], row["scrollmax"] = round(percentile(frames, .95)), round(max(frames))
        target = size - 1 if (size - 1) % 4 else size - 2
        cell(p, target).locator(".cm-content").click(); p.keyboard.press("Control+End"); p.keyboard.press("Enter"); p.keyboard.type("x"); p.wait_for_timeout(8000)  # completion is loading
        with Window(mine, p) as w: p.keyboard.type(" = [valeur for valeur in range(10) if valeur > 2]", delay=90)
        row.update({k: w.found[k] for k in ("key50", "key95", "freeze", "busy")})
        p.keyboard.press("Escape"); p.keyboard.press("Escape"); p.wait_for_timeout(300)
        with Window(mine, p) as w:
            for k in "bxbxbx": p.keyboard.press(k); p.wait_for_timeout(200)
        row["add"] = median(w.keys)
        p.wait_for_timeout(1000); row["memory"] = round(mine.memory())
        p.reload(); start = time.time(); expect(p.locator(".cells .cell")).to_have_count(size, timeout=120_000); row["reload"] = round(time.time() - start, 1)
        rows.append(row); step(row); mine.chrome.close()
    report("notebook size", rows, {"open": "open ms", "scroll": "scroll 95%", "scrollmax": "max", "key50": "key ms", "key95": "key 95%", "freeze": "freeze", "busy": "busy %", "add": "add ms", "run": "run ms", "reload": "reload s", "memory": "MB"}, mine.version)

    rows = []
    for count in FILES:
        mine = b.browser(); p = b.page(mine, "trainer", slow=SLOW); create_session(p, b.url, "Banc")
        with p.expect_file_chooser() as fc: p.get_by_role("button", name="Ajouter", exact=True).click(); p.get_by_role("menuitem", name="Importer des fichiers…").click()
        start = time.time(); content = big(30, figures=False); fc.value.set_files([{"name": f"TP {k:03}.ipynb", "mimeType": "application/json", "buffer": content} for k in range(count)])
        expect(p.locator(".panel:visible .item")).to_have_count(count, timeout=180_000); row = {"name": f"{count} notebooks of 30 cells" + (f", CPU / {SLOW:g}" if SLOW > 1 else ""), "import": round(time.time() - start, 1)}
        p.wait_for_timeout(1000); row["open"] = median([p.evaluate(OPEN, [f"TP {k:03}", 30]) for k in (1, 5, 3, 7, 2)])
        cell(p, 1).locator(".cm-content").click(); p.keyboard.press("Control+End"); p.keyboard.press("Enter")
        with Window(mine, p) as w: p.keyboard.type("x = [valeur for valeur in range(10)]", delay=90)
        row.update({k: w.found[k] for k in ("key50", "key95", "freeze")}); row["memory"] = round(mine.memory())
        p.reload(); start = time.time(); expect(p.locator(".cells .cell")).to_have_count(30, timeout=120_000); row["reload"] = round(time.time() - start, 1)
        rows.append(row); step(row); mine.chrome.close()
    report("files in the course", rows, {"import": "import s", "open": "open ms", "key50": "key ms", "key95": "key 95%", "freeze": "freeze", "reload": "reload s", "memory": "MB"}, mine.version)

    rows = []
    mine = b.browser(); p = b.page(mine, "trainer", slow=SLOW); create_session(p, b.url, "Banc")
    cases = {"a loop of 10 s": "import time\nt = time.time()\nwhile time.time() - t < 10: pass", "20 000 lines printed": "for i in range(20_000): print('ligne', i)", "a line every 10 ms": "import time\nfor i in range(800):\n    print('ligne', i); time.sleep(.01)", "a million characters": "print('x' * 1_000_000)"}
    open_file(p, "sorties.ipynb", notebook(("code", ""), *[("code", c) for c in cases.values()], ("code", "import pandas, matplotlib.pyplot, sklearn"))); run(p, 5); done(p, 5, 180_000)
    memory = round(mine.memory())
    for k, name in enumerate(cases, 1):
        cell(p, 0).locator(".cm-content").click(); start = time.time(); p.evaluate("k => document.querySelectorAll('.cells .cell .run')[k].click()", k); cell(p, 0).locator(".cm-content").click()
        with Window(mine, p) as w: p.keyboard.type("abcdefghij" * 6, delay=90)
        done(p, k, 120_000); rows.append({"name": name + (f", CPU / {SLOW:g}" if SLOW > 1 else ""), "total": round(time.time() - start, 1), **{x: w.found[x] for x in ("key50", "key95", "keymax", "freeze", "busy")}, "memory": memory}); step(rows[-1])
        p.evaluate("document.activeElement.blur()")
    report("typing while Python runs", rows, {"total": "total s", "key50": "key ms", "key95": "key 95%", "keymax": "max", "freeze": "freeze", "busy": "busy %", "memory": "MB, Python"}, mine.version)
    print("JS errors:", b.problems)
