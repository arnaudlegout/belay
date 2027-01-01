# Ce que tout Python de Belay a en commun, notebook (kernel.py) ou programme du terminal (process.py) : sorties, fichiers, input() et arrêt.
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

# --- fichiers de la formation ---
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

# Deux versions d'un fichier écrites dans la même seconde se confondraient dans __pycache__.
sys.dont_write_bytecode = True

def _forget_modules():
    """Les fichiers .py de la formation seront relus au prochain import, au lieu de garder leur ancienne version."""
    importlib.invalidate_caches()
    for name, module in list(sys.modules.items()):
        places = [getattr(module, "__file__", None), *(getattr(module, "__path__", None) or [])]
        if name != "__main__" and any(os.path.abspath(p).startswith(_ROOT + "/") for p in places if isinstance(p, str)):
            del sys.modules[name]

def _received(text):
    """Appelée après chaque dépôt de fichiers par la page : ils ne comptent pas comme des créations."""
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

# --- input() et arrêt ---
def _ask(prompt, hidden):
    _flush()
    answer = js.belayInput(str(prompt), hidden)
    if answer is None or type(answer).__name__ == "JsNull":
        raise KeyboardInterrupt
    return answer

builtins.input = lambda prompt="", /: _ask(prompt, False)
getpass.getpass = lambda prompt="Password: ", stream=None, **_: _ask(prompt, True)

def _interrupted(number, frame):
    js.belayInterrupted()  # accusé de réception : la page cesse de renvoyer le signal
    raise KeyboardInterrupt
signal.signal(signal.SIGINT, _interrupted)

_sleep = time.sleep
def _interruptible_sleep(seconds, /):
    """time.sleep de Pyodide ne voit un arrêt qu'à la fin de l'attente."""
    _flush()
    if seconds < 0:
        raise ValueError("sleep length must be non-negative")
    end = js.belaySleep(float(seconds))
    if end == "arrêt":
        raise KeyboardInterrupt
    if end != "fini":
        _sleep(seconds)
time.sleep = _interruptible_sleep

_OURS = {"base.py", "process.py", "kernel.py"}
def _trim(tb):
    """Retire du début et de la fin d'une erreur les lignes de Belay, qui ne diraient rien à l'apprenant."""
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

# Comme la ligne d'accueil du vrai Python : version, date de compilation, compilateur. Celle de Pyodide finit par une longue adresse, coupée en plein milieu.
_full_version = re.sub(r" \(https?:[^\]]*$", "]", sys.version)

_plain = str  # kernel.py y met de quoi traduire les commandes % et !

def _prepare(code, script=""):
    """Modules importés par le code ou le programme, et par les fichiers .py de la formation qu'il importe ou lance avec %run."""
    found, seen = set(), set()
    folders = {os.path.dirname(script) or os.getcwd()}
    def visit(source):
        if re.search(r"parquet|feather", source):
            found.add("pyarrow")  # pandas en a besoin sans que le code l'importe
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
    """urllib (donc pd.read_csv(url), sns.load_dataset) passe par le navigateur."""
    if "pyodide_http" not in sys.modules and importlib.util.find_spec("pyodide_http"):
        import pyodide_http
        pyodide_http.patch_all()
