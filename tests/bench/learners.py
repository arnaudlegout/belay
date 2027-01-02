"""The trainer's page with more and more learners who all type at once, without a pause: load, reactivity, delays, and nothing lost.

    uv run --with playwright --with websockets --with psutil python tests/bench/learners.py [12 20 50 100]

SLOW=4 makes the processor of the trainer's page four times slower, like an old or entry-level computer. The learners are simulated (learner.js), but
their link, their documents and the trainer's page are the real ones. Nobody types like this for long: it is the worst case."""
from tools import *
SIZES = [int(a) for a in sys.argv[1:]] or [12, 20, 50, 100]
SLOW, SPEED, SECONDS, PER_PAGE = float(os.environ.get("SLOW", 1)), 5, 12, 10  # 5 characters a second: a fast typist
ADMIT = "() => [...document.querySelectorAll('.request button')].filter(b => b.textContent === 'Accepter').slice(0, 1).map(b => b.click()).length"
FOLLOW = """async () => { const {opened} = await import('/app/store.js'), {cellsOf} = await import('/app/notebook.js'); window.seen ??= {}
  for (const [name, doc] of opened) { const key = name.split('/').slice(2).join('/'); if (!/^(u|prof)\\//.test(key) || seen[key]) continue
    const log = seen[key] = []; doc.on('update', () => { const cells = cellsOf(doc), one = [cells.get(cells.length - 1)?.get('source').length ?? 0, Date.now()]; log.push(one)
      requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => { one[2] = Date.now() }; c.port2.postMessage(0) }) }) }  // the screen has been drawn, as in PROBE
  return Object.keys(seen).filter(k => k.startsWith('u/')).length }"""
CONTENTS = """async () => { const {opened} = await import('/app/store.js'), {contentOf} = await import('/app/notebook.js')
  return Object.fromEntries([...opened].map(([name, doc]) => [name.split('/').slice(2).join('/').replace(/^prof/, 'live'), contentOf(doc)])) }"""
# From the click on the tab of a learner to their notebook on screen.
SWITCH = """async k => { const tab = document.querySelectorAll('.everyone button')[k], name = tab.querySelector('.label').textContent, from = performance.now(); tab.click()
  while (!document.querySelector('.context')?.textContent.includes(name) || !document.querySelector('.cells .cell .cm-content')) await new Promise(requestAnimationFrame)
  await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - from }"""
ALL = lambda do: f"async ([a, b]) => Promise.all(learners.map(me => ({do})(me, a, b)))"

def delays(typed, seen, when=1):
    """Time from each character to its arrival, or to its display with when=2, found by the length of the text; None for what never came."""
    found, k = [], 0
    for size, at, *_ in typed:
        while k < len(seen) and seen[k][0] < size: k += 1
        found.append(seen[k][when] - at if k < len(seen) else None)
    return found

def until(test, seconds=90, every=.2):
    end = time.time() + seconds
    while time.time() < end:
        if test(): return True
        time.sleep(every)
    return False

with bench() as b:
    mine, theirs = b.browser(), b.browser()
    prof = b.page(mine, "trainer", slow=SLOW); create_session(prof, b.url, "Banc")
    cells = [c for k in range(10) for c in (("markdown", f"## Exercice {k}\nUne consigne de quelques mots."), ("code", "\n".join(f"valeur_{k}_{i} = {i} * 2  # une ligne" for i in range(6))))]
    open_file(prof, "Direct.ipynb", notebook(*cells)); open_file(prof, "Exercice.ipynb", notebook(*cells))
    act(prof, "Exercice", "Distribuer"); act(prof, "Direct", "Montrer en direct")
    invite = prof.locator("[data-invite]").get_attribute("data-invite").split("#")[1]
    pages, rows, count = [], [], 0
    each = lambda do, a=None, b=None: [x for p in pages for x in p.evaluate(ALL(do), [a, b])]
    for size in SIZES:
        start, admitted = time.time(), 0; prof.evaluate("probe.frames.length = 0")
        while count < size:
            n = min(PER_PAGE, size - count); p = theirs.chrome.new_context().new_page(); p.on("pageerror", lambda e: b.problems.append(f"learners: {e}"))
            p.goto(f"{b.url}tests/bench/learner.html?first={count}&count={n}#{invite}"); pages.append(p); count += n
        missing = size - (rows[-1]["size"] if rows else 0)
        assert until(lambda: (globals().__setitem__("admitted", admitted + prof.evaluate(ADMIT)), admitted)[1] >= missing, 120, .02), f"{admitted} of {missing} learners arrived"
        assert until(lambda: sum(p.evaluate("learners.filter(me => me.own.size && me.live.size).length") for p in pages) == size), "a learner has received nothing"
        joined = time.time() - start
        assert until(lambda: prof.evaluate(FOLLOW) == size), "the trainer does not follow everyone"
        row = {"name": f"{size} learners" + (f", CPU / {SLOW:g}" if SLOW > 1 else ""), "size": size, "join": round(joined, 1), "joinfreeze": round(max(prof.evaluate("probe.frames")))}

        side(prof, "Apprenants"); side(prof, "Notebooks")
        prof.locator(".sidebar").get_by_text("Direct", exact=True).first.click(); prof.locator(".nb-head h2", has_text="Direct").wait_for()
        time.sleep(2)
        with Window(mine, prof) as w: time.sleep(4)
        row["idle"] = w.found["busy"]

        # Everyone types; the trainer types in the notebook shown live, then in the one of a learner who is typing there too.
        for p in pages: p.evaluate("([speed, seconds]) => { window.typing = Promise.all(learners.map(me => me.type(speed, seconds))) }", [SPEED, 2 * SECONDS + 9])
        time.sleep(1); load = theirs.cpu(); t = time.time(); sent = {}
        def type_for(seconds):
            end = time.time() + seconds
            while time.time() < end: prof.keyboard.type(random.choice(string.ascii_letters)); time.sleep(.1)
        last = prof.locator(".cells .cell").last; last.locator(".cm-content").click(); prof.keyboard.press("Control+End"); prof.keyboard.press("Enter")
        with Window(mine, prof) as w: type_for(SECONDS)
        row.update(w.found, others=round(100 * (theirs.cpu() - load) / (time.time() - t)))
        act(prof, "Exercice", "Voir chez tous"); prof.locator(".everyone button").first.wait_for()
        shown = [prof.evaluate(SWITCH, k) for k in random.sample(range(size), min(size, 8))]; row["open"] = round(percentile(shown, .5)); row["openmax"] = round(max(shown))
        prof.evaluate(SWITCH, size - 1); cell(prof, 1).locator(".cm-content").focus(); prof.keyboard.press("Control+Home")  # not a click: a hundred tabs may cover the cell
        if os.environ.get("SHOTS"): prof.screenshot(path=f"{os.environ['SHOTS']}/learners{size}.png")
        mark = "FORMATEUR" + "".join(random.choices(string.ascii_uppercase, k=40))
        with Window(mine, prof) as w: prof.keyboard.type(mark, delay=100)
        row["theirs95"] = w.found["key95"]
        for p in pages: p.evaluate("typing")
        row["memory"] = round(mine.memory())

        # Delays, and the same text on both sides once everything has arrived.
        typed = {id: log for id, log in each("me => ['u/' + me.id + '/' + [...me.own.keys()][0], me.typed]")}
        same = lambda: (lambda a: all(a.get(k) == v for one in each("me => me.contents()") for k, v in one.items()))(prof.evaluate(CONTENTS))
        settled = time.time(); row["equal"] = "yes" if until(same, 30, .3) else "NO"; row["settled"] = round(time.time() - settled, 1)
        time.sleep(.3); seen = prof.evaluate("seen"); up = [d for k, log in typed.items() for d in delays(log, seen[k])]
        row.update(spread("shown", [d for k, log in typed.items() for d in delays(log, seen[k], 2) if d is not None]))
        mine_typed = next(log for k, log in seen.items() if k.startswith("prof/") and len(log) > 20)
        down = [d for log in each("me => [...me.live.values()][0].sizes") for d in delays(mine_typed, log)]
        row["lost"] = sum(d is None for d in up + down) + (0 if any(mark in v for v in prof.evaluate(CONTENTS).values()) else 1)
        row.update(spread("up", [d for d in up if d is not None])); row.update(spread("down", [d for d in down if d is not None]))
        for p in pages: p.evaluate("learners.forEach(me => { me.typed.length = 0; [...me.live.values()][0].sizes.length = 0 })")
        prof.evaluate("Object.values(seen).forEach(log => { log.length = 0 })")
        rows.append(row); step(row)

    # The trainer reloads their page: how long until everyone is back?
    for p in pages: p.evaluate("learners.forEach(me => { me.joined = null })")
    t = time.time(); prof.reload(); ok = until(lambda: sum(p.evaluate("learners.filter(me => me.joined).length") for p in pages) == count, 120)
    rows[-1]["back"] = round(time.time() - t, 1) if ok else "NO"; time.sleep(2); rows[-1]["backfreeze"] = round(max(prof.evaluate("probe.frames")))
    report("learners", rows, {"join": "all in (s)", "joinfreeze": "freeze", "idle": "idle %", "busy": "busy %", "cpu": "CPU %", "key50": "key ms", "key95": "key 95%", "freeze": "freeze", "theirs95": "at one's", "open": "open ms", "openmax": "max",
        "up50": "to trainer", "up95": "95%", "upmax": "max", "shown50": "shown there", "shown95": "95%", "shownmax": "max", "down50": "to learner", "down95": "95%", "downmax": "max", "memory": "MB", "equal": "same", "lost": "lost", "back": "back (s)", "backfreeze": "freeze", "others": "their CPU"}, mine.version)
    print("JS errors:", b.problems)
