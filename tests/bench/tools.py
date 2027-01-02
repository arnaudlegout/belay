"""What the performance tests share: local relay, browsers whose load can be measured, probes, results."""
import asyncio, contextlib, datetime, functools, http.server, json, math, os, pathlib, platform, random, re, string, subprocess, sys, threading, time
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import psutil, websockets
from common import *

def topics_of(event): return {t[1] for t in event["tags"] if t[0] == "x"}

# --- the relay: the public ones would refuse so many learners, and have better things to do ---
class Relay:
    """Just enough of a Nostr relay for browsers to find each other. Like most real ones (strfry), it repeats the events of the last
    five minutes to newcomers: the trainer's page only announces itself once a minute."""
    def __init__(self):
        self.loop, self.subscriptions, self.recent, ready = asyncio.new_event_loop(), {}, [], threading.Event()
        async def serve():
            server = await websockets.serve(self.client, "127.0.0.1", 0, max_queue=4096)
            self.url = f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}"; ready.set()
            await asyncio.Future()
        threading.Thread(target=lambda: self.loop.run_until_complete(serve()), daemon=True).start(); ready.wait()

    async def client(self, ws):
        mine = self.subscriptions[ws] = {}
        try:
            async for text in ws:
                kind, *rest = json.loads(text)
                if kind == "REQ":
                    wanted = mine[rest[0]] = {x for f in rest[1:] for x in f.get("#x", [])}; since = max(time.time() - 300, min((f.get("since", 0) for f in rest[1:]), default=0))
                    self.recent = [e for e in self.recent if e["created_at"] >= time.time() - 300]
                    for event in [e for e in self.recent if e["created_at"] >= since and wanted & topics_of(e)]: await self.forward(ws, json.dumps(["EVENT", rest[0], event]))
                    await ws.send(json.dumps(["EOSE", rest[0]]))
                elif kind == "CLOSE": mine.pop(rest[0], None)
                elif kind == "EVENT":
                    await ws.send(json.dumps(["OK", rest[0]["id"], True, ""]))
                    self.recent.append(rest[0]); topics = topics_of(rest[0])
                    for other, subs in list(self.subscriptions.items()):
                        for name, wanted in list(subs.items()):
                            if wanted & topics: await self.forward(other, json.dumps(["EVENT", name, rest[0]]))
        except websockets.ConnectionClosed: pass
        finally: del self.subscriptions[ws]

    async def forward(self, ws, text):
        with contextlib.suppress(websockets.ConnectionClosed): await ws.send(text)

# --- a browser, and what it costs ---
class Browser:
    """One Chrome of its own: the load of the trainer is not mixed with the one of the simulated learners."""
    def __init__(self, playwright):
        known = {p.pid for p in psutil.Process().children(recursive=True)}
        self.chrome = playwright.chromium.launch(channel="chrome")
        self.root = next(p for p in psutil.Process().children(recursive=True) if p.pid not in known and "chrome" in p.name().lower())
        self.version = self.chrome.version

    def processes(self): return [self.root, *self.root.children(recursive=True)]
    def cpu(self):
        total = 0
        for p in self.processes():
            with contextlib.suppress(psutil.Error): t = p.cpu_times(); total += t.user + t.system
        return total
    def memory(self):
        """MB used by this browser alone, all its processes together."""
        total = 0
        for p in self.processes():
            with contextlib.suppress(psutil.Error): total += p.memory_full_info().uss
        return total / 1e6

PROBE = """(() => {
  window.probe = {keys: [], frames: []}
  // From the key press, as dated by the browser, to the moment the screen has been drawn.
  addEventListener('keydown', e => { const from = e.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => probe.keys.push(performance.now() - from); c.port2.postMessage(0) }) }, true)
  let last = 0
  requestAnimationFrame(function tick(now) { if (last) probe.frames.push(now - last); last = now; requestAnimationFrame(tick) })
})()"""
# A network delay, in both directions once every page has it; the order of the messages is kept.
DELAY = """(() => { const send = RTCDataChannel.prototype.send
  RTCDataChannel.prototype.send = function (data) { const copy = typeof data === 'string' ? data : data.slice(0); setTimeout(() => this.readyState === 'open' && send.call(this, copy), %d) } })()"""
CONNECTIONS = "{ const R = RTCPeerConnection; window.pcs = []; window.RTCPeerConnection = class extends R { constructor(...a) { super(...a); pcs.push(this) } } }"

class Site(Handler):
    """The site as it is, with the local relay and the headers that the service worker usually adds."""
    relay = None
    def do_GET(self):
        if self.path.split("?")[0] != "/app/config.js": return super().do_GET()
        text = (ROOT / "app/config.js").read_text(encoding="utf-8"); body = text.replace("relays = null", f"relays = {json.dumps([self.relay])}")
        assert body != text, "app/config.js has changed: the local relay cannot be set"
        body = body.encode(); self.send_response(200); self.send_header("Content-Type", "text/javascript"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def end_headers(self):
        for name, value in (("Opener", "same-origin"), ("Embedder", "credentialless")): self.send_header(f"Cross-Origin-{name}-Policy", value)
        self.send_header("Cross-Origin-Resource-Policy", "same-origin"); super().end_headers()

class Bench:
    def __init__(self, playwright, url): self.playwright, self.url, self.problems = playwright, url, []
    def browser(self): return Browser(self.playwright)
    def page(self, browser, name, *scripts, slow=1):
        page = new_page(browser.chrome, name, self.problems)
        for s in ("Object.defineProperty(navigator, 'serviceWorker', {value: undefined})", PROBE, *scripts): page.add_init_script(s)
        page.cdp = page.context.new_cdp_session(page); page.cdp.send("Performance.enable")
        if slow > 1: page.cdp.send("Emulation.setCPUThrottlingRate", {"rate": slow})
        return page

@contextlib.contextmanager
def bench():
    Site.relay = Relay().url
    http.server.ThreadingHTTPServer.request_queue_size = 512
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Site, directory=ROOT))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p: yield Bench(p, f"http://localhost:{server.server_port}/")
    server.shutdown()

class Window:
    """What a page did between two moments: with Window(browser, page) as w: … ; w.found"""
    def __init__(self, browser, page): self.browser, self.page = browser, page
    def busy(self): return next(m["value"] for m in self.page.cdp.send("Performance.getMetrics")["metrics"] if m["name"] == "TaskDuration")
    def __enter__(self):
        self.page.evaluate("probe.keys.length = probe.frames.length = 0"); self.t, self.cpu, self.task = time.time(), self.browser.cpu(), self.busy(); return self
    def __exit__(self, *_):
        if _[0]: return
        wall = time.time() - self.t; task = self.busy() - self.task; cpu = self.browser.cpu() - self.cpu
        seen = self.page.evaluate("probe"); self.keys = seen["keys"]
        self.found = {"busy": round(100 * task / wall), "cpu": round(100 * cpu / wall), **spread("key", seen["keys"]), "freeze": round(max(seen["frames"], default=0))}

def percentile(values, share): return sorted(values)[min(len(values) - 1, int(share * len(values)))] if values else None
def spread(name, values): return {f"{name}50": round(percentile(values, .5)), f"{name}95": round(percentile(values, .95)), f"{name}max": round(max(values))} if values else {}

# --- results ---
RESULTS = HERE / "results.jsonl"
def machine():
    name = platform.processor()
    if sys.platform == "win32":
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as k: name = winreg.QueryValueEx(k, "ProcessorNameString")[0].strip()
    return f"{name}, {os.cpu_count()} threads, {round(psutil.virtual_memory().total / 2**30)} GB"

def report(test, rows, columns, chrome):
    """Prints the table, with the previous run of the same rows underneath, and notes it in results.jsonl. columns: {key: title}"""
    before = [json.loads(l) for l in RESULTS.read_text(encoding="utf-8").splitlines()] if RESULTS.exists() else []
    here, commit = machine(), subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=ROOT).stdout.strip()
    if subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "app"], cwd=ROOT).returncode: commit += "+"  # with changes not committed yet
    before = [r for r in before if r["test"] == test and r["machine"] == here]
    widths = {k: max(len(title), 7) for k, title in columns.items()}
    print(f"\n{test}, {here}, Chrome {chrome}\n{'':30}" + "  ".join(f"{t:>{widths[k]}}" for k, t in columns.items()))
    line = lambda name, row: print(f"{name:30}" + "  ".join(f"{'' if row.get(k) is None else row[k]:>{widths[k]}}" for k in columns))
    for row in rows:
        line(row["name"], row)
        old = next((x for r in reversed(before) for x in r["rows"] if x["name"] == row["name"]), None)
        if old: line("   previous run", old)
    if os.environ.get("SAVE", "1") == "1":
        with RESULTS.open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps({"test": test, "date": datetime.date.today().isoformat(), "commit": commit, "machine": here, "chrome": chrome, "rows": rows}) + "\n")
