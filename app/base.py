# What all the Pythons of Belay have in common, notebook (kernel.py) or terminal program (process.py): outputs, files, input() and stop.
import builtins, getpass, glob, importlib, importlib.util, json, os, re, signal, sys, time
import js
from pyodide.code import find_imports

def _emit(kind, **payload):
    js.belayEmit(kind, json.dumps(payload, default=str))

class _Stream:
    encoding = "utf-8"
    errors = "replace"
    def __init__(self, name):
        self.name, self._buf, self._size, self._last = name, [], 0, 0.0
    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str")
        self._buf.append(text)
        self._size += len(text)
        if self._size > 8192 or time.monotonic() - self._last > 0.1:
            self.flush()
        return len(text)
    def writelines(self, lines):
        for line in lines:
            self.write(line)
    def flush(self):
        if self._buf:
            text = "".join(self._buf)
            self._buf, self._size, self._last = [], 0, time.monotonic()
            _emit("stream", name=self.name, text=text)
    def isatty(self): return False
    def writable(self): return True
    def readable(self): return False
    def fileno(self): raise OSError("no fileno")

sys.stdout, sys.stderr = _Stream("stdout"), _Stream("stderr")

def _flush():
    sys.stdout.flush(); sys.stderr.flush()

# --- course files ---
_ROOT = "/formation"
_known = {}
_provided = set()

def _scan():
    found = {}
    for folder, folders, files in os.walk(_ROOT):
        folders[:] = [d for d in folders if not d.startswith(".") and d != "__pycache__"]
        for n in files:
            path = os.path.join(folder, n)
            if path not in _provided and not n.startswith("."):
                s = os.stat(path)
                found[path] = (s.st_mtime_ns, s.st_size)
    return found

def _enter(cwd):
    os.makedirs(cwd, exist_ok=True)
    os.chdir(cwd)
    if "" not in sys.path:
        sys.path.insert(0, "")

# Two versions of a file written within the same second would be mixed up in __pycache__.
sys.dont_write_bytecode = True

def _forget_modules():
    """The course .py files will be read again at the next import, instead of keeping their old version."""
    importlib.invalidate_caches()
    for name, module in list(sys.modules.items()):
        places = [getattr(module, "__file__", None), *(getattr(module, "__path__", None) or [])]
        if name != "__main__" and any(os.path.abspath(p).startswith(_ROOT + "/") for p in places if isinstance(p, str)):
            del sys.modules[name]

def _received(text):
    """Called each time the page hands over files: they do not count as created ones."""
    notebooks, paths = json.loads(text)
    _provided.update(notebooks)
    if any(p.endswith(".py") for p in paths):
        _forget_modules()
    _known.clear()
    _known.update(_scan())

def _changes():
    now = _scan()
    changed = [p for p, v in now.items() if _known.get(p) != v]
    removed = [p for p in _known if p not in now]
    if any(p.endswith(".py") for p in changed + removed):
        _forget_modules()
    _known.clear()
    _known.update(now)
    return json.dumps([changed, removed])

# --- input() and stop ---
def _ask(prompt, hidden):
    _flush()
    answer = js.belayInput(str(prompt), hidden)
    if answer is None or type(answer).__name__ == "JsNull":
        raise KeyboardInterrupt
    return answer

builtins.input = lambda prompt="", /: _ask(prompt, False)
getpass.getpass = lambda prompt="Password: ", stream=None, **_: _ask(prompt, True)

def _interrupted(number, frame):
    js.belayInterrupted()  # acknowledgement: the page stops sending the signal again
    raise KeyboardInterrupt
signal.signal(signal.SIGINT, _interrupted)

_sleep = time.sleep
def _interruptible_sleep(seconds, /):
    """Pyodide's time.sleep only notices a stop at the end of the wait."""
    _flush()
    if seconds < 0:
        raise ValueError("sleep length must be non-negative")
    end = js.belaySleep(float(seconds))
    if end == "stopped":
        raise KeyboardInterrupt
    if end != "done":
        _sleep(seconds)
time.sleep = _interruptible_sleep

_OURS = {"base.py", "process.py", "kernel.py"}
def _trim(tb):
    """Removes Belay's own lines from the start and the end of an error: they would mean nothing to the learner."""
    while tb and tb.tb_frame.f_code.co_filename in _OURS:
        tb = tb.tb_next
    last = at = tb
    while at:
        if at.tb_frame.f_code.co_filename not in _OURS:
            last = at
        at = at.tb_next
    if last:
        last.tb_next = None
    return tb

def _source(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()

# Like the welcome line of the real Python: version, build date, compiler. Pyodide's ends with a long address, cut in the middle.
_full_version = re.sub(r" \(https?:[^\]]*$", "]", sys.version)

_plain = str  # kernel.py puts here what translates the % and ! commands

def _prepare(code, script=""):
    """Modules imported by the code or the program, and by the course .py files it imports or runs with %run."""
    found, seen = set(), set()
    folders = {os.path.dirname(script) or os.getcwd()}
    def visit(source):
        if re.search(r"parquet|feather", source):
            found.add("pyarrow")  # pandas needs it without the code importing it
        if re.search(r"https?:|urllib|requests", source):
            found.add("pyodide_http")
        try:
            names = find_imports(source)
        except Exception:
            return
        for name in {n.partition(".")[0] for n in names} - found:
            found.add(name)
            for base in {*folders, *(os.path.abspath(p) for p in sys.path)}:
                if (base + "/").startswith(_ROOT + "/"):
                    for path in [f"{base}/{name}.py", *glob.glob(f"{glob.escape(base)}/{name}/**/*.py", recursive=True)]:
                        read(path)
    def read(path):
        if path not in seen and os.path.isfile(path):
            seen.add(path)
            visit(_source(path))
    for name in [] if script else re.findall(r"""^\s*%run\s+(?:-\w+\s+)*("[^"]+"|'[^']+'|\S+)""", code, re.M):
        path = os.path.abspath(name.strip("\"'"))
        folders.add(os.path.dirname(path))
        read(path if os.path.isfile(path) else path + ".py")
    try:
        visit(code if script else _plain(code))
    except Exception:
        pass
    return list(found)

def _network():
    """urllib (hence pd.read_csv(url), sns.load_dataset) goes through the browser."""
    if "pyodide_http" not in sys.modules and importlib.util.find_spec("pyodide_http"):
        import pyodide_http
        pyodide_http.patch_all()
