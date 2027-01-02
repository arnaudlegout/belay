"""Nothing typed may vanish, even for a moment, nor be replaced: the trainer and a learner write at the same time in the same cell.

    uv run --with playwright --with websockets --with psutil python tests/bench/sync.py

Two real pages, with LAG ms of network delay in each direction (150 by default: a bad connection), and ROUNDS rounds of each case.
The trainer types capitals, the learner small letters: each page checks its own letters after every key, then both are compared."""
from tools import *
LAG, ROUNDS, KEYS, PACE = int(os.environ.get("LAG", 150)), int(os.environ.get("ROUNDS", 5)), 120, 60
# The text of a cell as it is on screen, without the name shown next to the cursor of the other one.
READ = r"""cell => [...cell.querySelectorAll('.cm-line')].map(l => { const copy = l.cloneNode(true); copy.querySelectorAll('.cm-ySelectionCaret').forEach(e => e.remove()); return copy.textContent.replace(/[\u200b\u2060]/g, '') }).join('\n')"""
def text(page, i): return cell(page, i).evaluate(READ)
# "<" is a correction: Backspace. Goes through the real input of the editor. Returns how many times the letters typed here were not all there.
TYPE = """([keys, pace, mine]) => { const own = new RegExp(mine, 'g'), cell = document.activeElement.closest('.cell'), read = %s, text = () => read(cell)
  let wanted = '', wrong = 0, first = null
  const check = () => { const seen = (text().match(own) ?? []).join(''); if (seen !== wanted) (wrong++, first ??= [wanted.slice(-20), seen.slice(-20)]) }
  window.typing = (async () => { for (const k of keys) { check(); document.execCommand(k === '<' ? 'delete' : 'insertText', false, k); wanted = k === '<' ? wanted.slice(0, -1) : wanted + k; check()
    await new Promise(r => setTimeout(r, (.5 + Math.random()) * pace)) } check(); return [wrong, first] })() }""" % READ
def keys(letters, corrections): return "".join(random.choice(letters) + (random.choice(letters) + "<" if corrections and random.random() < .2 else "") for _ in range(KEYS))
def kept(k):
    out = ""
    for c in k: out = out[:-1] if c == "<" else out + c
    return out

with bench() as b:
    mine = b.browser(); scripts = [CONNECTIONS] + ([DELAY % LAG] if LAG else [])
    prof = b.page(mine, "trainer", *scripts); create_session(prof, b.url, "Banc")
    open_file(prof, "TP.ipynb", notebook(("code", ""), ("code", "1 + 1"))); act(prof, "TP", "Distribuer")
    eleve = b.page(mine, "learner", *scripts); eleve.goto(prof.locator("[data-invite]").get_attribute("data-invite"))
    eleve.get_by_label("Votre prénom").fill("Lina"); eleve.get_by_role("button", name="Entrer").click()
    prof.get_by_role("button", name="Accepter").click(timeout=60_000); eleve.locator(".nb-head h2", has_text="TP").wait_for(timeout=30_000)
    side(prof, "Apprenants"); prof.locator(".panel:visible .item", has_text="TP").first.click(); expect(prof.locator(".context")).to_contain_text("Lina")
    back = lambda: expect(prof.get_by_role("tab", name="Apprenants").locator(".present")).to_have_text("1/1", timeout=60_000)

    def place(page, line):
        """The cursor at the end of a line of the first cell."""
        cell(page, 0).locator(".cm-content").click(); page.keyboard.press("Control+Home")
        for _ in range(line): page.keyboard.press("ArrowDown")
        page.keyboard.press("End")
    def both(name, lines, corrections=False, meanwhile=None):
        wrong = lost = 0; settled = []
        for _ in range(ROUNDS):
            cell(eleve, 0).locator(".cm-content").click(); eleve.keyboard.press("Control+a"); eleve.keyboard.insert_text("#\n\n#"); expect(cell(prof, 0).locator(".cm-line")).to_have_count(3); prof.wait_for_timeout(2 * LAG + 100)
            work = [(prof, keys(string.ascii_uppercase, corrections), "[A-Z]", lines[0]), (eleve, keys(string.ascii_lowercase, corrections), "[a-z]", lines[1])]
            for page, _, _, line in work: place(page, line)
            for page, k, own, _ in work: page.evaluate(TYPE, [k, PACE, own])
            if meanwhile: meanwhile()
            for page, *_ in work:
                n, first = page.evaluate("window.typing")
                wrong += n
                if n: print("   ", name, page is prof and "trainer" or "learner", n, first)
            t = time.time(); done = until(lambda: text(prof, 0) == text(eleve, 0) and all("".join(re.findall(own, text(page, 0))) == kept(k) for page, k, own, _ in work), 20)
            settled.append(time.time() - t)
            if not done: lost += 1; print("   ", name, "differs:", [text(p, 0) for p in (prof, eleve)], [kept(k) for _, k, *_ in work])
        step(f"{name}: {wrong} wrong, {lost} lost"); return {"name": name, "keys": 2 * KEYS * ROUNDS, "wrong": wrong, "lost": lost, "settled": round(max(settled), 1)}
    def cut():
        prof.wait_for_timeout(2000); t = time.time(); prof.evaluate("pcs.forEach(p => p.close())"); eleve.evaluate("pcs.forEach(p => p.close())")
        expect(prof.get_by_role("tab", name="Apprenants").locator(".present")).to_have_text("0/1", timeout=20_000); back(); print(f"    connection cut, back {time.time() - t:.1f} s later")
    def run_meanwhile():
        for _ in range(4): eleve.wait_for_timeout(1200); eleve.evaluate("document.querySelectorAll('.cells .cell .run')[1].click()")
    def until(test, seconds):
        end = time.time() + seconds
        while time.time() < end:
            if test(): return True
            time.sleep(.1)
        return False

    rows = [both("two lines of one cell", (0, 2)), both("with corrections", (0, 2), True), both("same place", (1, 1))]
    run(eleve, 1); done(eleve, 1, 120_000); rows.append(both("while Python runs", (0, 2), True, run_meanwhile))
    rows.append(both("connection cut", (0, 2), True, cut)); back()
    for r in rows: r["name"] += f", {LAG} ms"
    report("sync", rows, {"keys": "keys typed", "wrong": "wrong on screen", "lost": "rounds lost", "settled": "equal after (s)"}, mine.version)
    print("JS errors:", b.problems)
