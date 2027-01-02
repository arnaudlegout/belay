import base64, contextlib, functools, json, os, pathlib, sys, threading, time, http.server
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
from serve import Handler
from playwright.sync_api import sync_playwright, expect
if sys.platform == "win32" and "chrome_profile.cjs" not in os.environ.get("NODE_OPTIONS", ""):  # otherwise each Chrome launch counts as a wrong Windows password
    os.environ["BELAY_NODE_OPTIONS"] = os.environ.get("NODE_OPTIONS", "")
    os.environ["NODE_OPTIONS"] = f'{os.environ["BELAY_NODE_OPTIONS"]} --require "{(ROOT / "tests/chrome_profile.cjs").as_posix()}"'.strip()

@contextlib.contextmanager
def site():
    http.server.ThreadingHTTPServer.request_queue_size = 128  # 5 by default: Windows then refuses files when the machine is busy
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.firefox.launch() if os.environ.get("BROWSER") == "firefox" else p.chromium.launch(channel="chrome")
        try:
            yield browser, os.environ.get("BELAY_URL") or f"http://localhost:{srv.server_port}/"
        finally:
            browser.close(); srv.shutdown()

T0 = time.time()
def step(msg): print(f"[{time.time()-T0:5.1f}s] {msg}")

# Chrome's pickers cannot be driven: here they return a browser folder (OPFS), which has the same interface.
# window.picks notes the requested identifiers. choose_dir and choose_text prepare what the user is going to choose.
PICKERS = """(() => {
  const dir = async name => (await navigator.storage.getDirectory()).getDirectoryHandle(name, {create: true})
  const first = async (id, name) => { (window.picks ??= []).push(id); for await (const e of (await dir(name)).values()) return e; throw new DOMException('', 'AbortError') }
  window.showDirectoryPicker = async ({id}) => id === 'belay' ? ((window.picks ??= []).push(id), dir(window.backupDir ?? 'Belay')) : first(id, 'disque')
  window.showOpenFilePicker = async ({id}) => [await first(id, 'texte')]
})()"""
FILL = """async ([where, files]) => { const top = await navigator.storage.getDirectory(); await top.removeEntry(where, {recursive: true}).catch(() => {})
  const base = await top.getDirectoryHandle(where, {create: true})
  for (const [path, data] of Object.entries(files)) { const parts = path.split('/'), name = parts.pop(); let d = base
    for (const p of parts) d = await d.getDirectoryHandle(p, {create: true})
    const w = await (await d.getFileHandle(name, {create: true})).createWritable(); await w.write(Uint8Array.from(atob(data), c => c.charCodeAt(0))); await w.close() } }"""
b64 = lambda data: base64.b64encode(data).decode()
EMPTY = """async paths => { const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('disque', {create: true})
  for (const path of paths) { let d = top; for (const p of path.split('/')) d = await d.getDirectoryHandle(p, {create: true}) } }"""
def choose_dir(page, root):
    page.evaluate(FILL, ["disque", {f.relative_to(root.parent).as_posix(): b64(f.read_bytes()) for f in root.rglob("*") if f.is_file()}])
    page.evaluate(EMPTY, [d.relative_to(root.parent).as_posix() for d in root.rglob("*") if d.is_dir()])
def choose_text(page, name=None, data=b""): page.evaluate(FILL, ["texte", {name: b64(data)} if name else {}])

def new_page(browser, name, problems):
    page = browser.new_context(viewport={"width": 1360, "height": 850}, locale="fr-FR").new_page()
    page.on("pageerror", lambda e: problems.append(f"{name}: {e}"))
    page.on("console", lambda m: m.type in ("error", "warning") and "WebSocket" not in m.text and print(f"   ({name} console) {m.text[:300]}"))
    page.on("dialog", lambda d: d.accept())
    page.add_init_script(PICKERS)
    return page

def notebook(*cells):
    return json.dumps({"nbformat": 4, "nbformat_minor": 5, "metadata": {}, "cells": [
        {"cell_type": t, "metadata": {}, "source": s, **({"outputs": [], "execution_count": None} if t == "code" else {})} for t, s in cells]}).encode()

def create_session(page, url, title="Formation test"):
    page.goto(url)
    page.get_by_label("Nom de la formation").fill(title)
    page.get_by_role("button", name="Créer une formation vide").click()
    page.locator("[data-invite]").wait_for()

def open_file(page, name, content):
    with page.expect_file_chooser() as fc:
        page.get_by_role("button", name="Ajouter", exact=True).click(); page.get_by_role("menuitem", name="Importer des fichiers…").click()
    fc.value.set_files({"name": name, "mimeType": "application/json", "buffer": content})
    page.locator(".nb-head h2", has_text=name.removesuffix(".ipynb")).wait_for()

def act(page, title, action):
    """⋯ menu of a notebook or a folder."""
    page.get_by_role("button", name=f"Actions : {title}", exact=True).click()
    page.get_by_role("menuitem", name=action, exact=True).click()

def side(page, name):
    """Sidebar tab: Notebooks, Apprenants, Mes notebooks, Formateur."""
    page.get_by_role("tab", name=__import__("re").compile(f"^{name}")).click()

def arrived(page, name):
    """The file is in the sidebar, and its content has arrived."""
    expect(page.locator(".panel:visible .item", has_text=name).filter(has_not_text="en route")).to_have_count(1, timeout=20_000)
def save_open(page):
    """Downloads the open file, with the button next to its title."""
    with page.expect_download() as dl: page.locator(".nb-head").get_by_role("button", name=__import__("re").compile(r"^Télécharger \(")).click()
    return dl.value.suggested_filename, pathlib.Path(dl.value.path()).read_bytes()
def fetch_file(page, item):
    """A click on a file without an editor downloads it: (name, content)."""
    with page.expect_download(timeout=15_000) as dl: item.click()
    return dl.value.suggested_filename, pathlib.Path(dl.value.path()).read_bytes()
def cell(page, i): return page.locator(".cells .cell").nth(i)
def run(page, i): cell(page, i).locator(".run").click()
def done(page, i, timeout=60_000):
    expect(cell(page, i).locator(".count")).to_have_text(__import__("re").compile(r"\[\d+\]"), timeout=timeout)

# --- terminal of a Python file ---
PLAY = "Exécuter le fichier Python"
def printed(page): return page.locator(".terminal-entry").last.locator(".terminal-out")
def shell_ready(page, timeout=90_000): expect(page.locator(".terminal-line")).to_have_attribute("data-state", "", timeout=timeout)
def play(page, press=None):
    """Runs the open file, with the ▷ button or press(); returns what it displays."""
    before = page.locator(".terminal-entry").count()
    press() if press else page.get_by_role("button", name=PLAY).click()
    expect(page.locator(".terminal-entry")).to_have_count(before + 1); shell_ready(page); return printed(page).inner_text().strip()
def command(page, line, wait=True, timeout=90_000):
    """Types a line in the terminal; returns what it displays."""
    page.locator(".terminal-input .cm-content").click(); page.keyboard.insert_text(line); page.wait_for_timeout(30); page.keyboard.press("Enter")
    if wait: page.wait_for_timeout(120); shell_ready(page, timeout); return printed(page).inner_text().strip()

# --- completion ---
def labels(page, timeout=6_000):
    """Suggestions on screen, in order."""
    try: page.locator(".cm-tooltip-autocomplete li").first.wait_for(timeout=timeout)
    except Exception: return []
    return page.locator(".cm-tooltip-autocomplete .cm-completionLabel").all_inner_texts()
def write(page, i, code):
    """Replaces the code of a cell in one go, except the last character, which is typed."""
    kb = page.keyboard
    cell(page, i).locator(".cm-content").click(); kb.press("Control+a"); kb.press("Delete")
    if code[:-1]: kb.insert_text(code[:-1])
    page.wait_for_timeout(120); kb.type(code[-1])
def text(page, i): return "\n".join(cell(page, i).locator(".cm-line").all_inner_texts()).replace("\u200b", "").replace("\xa0", " ")
def completes(page, i, cases, check):
    """cases: (code, expected suggestions, forbidden suggestions)"""
    for code, wanted, banned in cases:
        write(page, i, code)
        got = labels(page, 6_000 if wanted else 900)
        for _ in range(20):  # first the plain words, then the full answer
            if all(w in got for w in wanted) or not wanted: break
            page.wait_for_timeout(100); got = labels(page)
        check(repr(code[-60:]), all(w in got for w in wanted) and not any(b in got for b in banned), got[:14])
