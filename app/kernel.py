# Noyau de Belay : IPython relié à la page, commandes de fichiers usuelles.
import base64, glob, importlib, io, json, linecache, os, re, shlex, shutil, signal, sys, time
os.environ["MPLBACKEND"] = "module://matplotlib_inline.backend_inline"

from traitlets.config import Config
from IPython.core.interactiveshell import InteractiveShell
from IPython.core.displaypub import DisplayPublisher
from IPython.core.displayhook import DisplayHook
from IPython.utils.text import SList
import js
import pyodide_http
from pyodide.code import find_imports

# urllib (donc pd.read_csv(url), sns.load_dataset) passe par le navigateur.
pyodide_http.patch_all()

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

def _bundle(data):
    return {k: base64.b64encode(v).decode() if isinstance(v, bytes) else v for k, v in data.items()}

class _Publisher(DisplayPublisher):
    def publish(self, data, metadata=None, **kwargs):
        _flush()
        _emit("display_data", data=_bundle(data))
    def clear_output(self, wait=False):
        _flush()
        _emit("clear_output", wait=bool(wait))

class _Hook(DisplayHook):
    def write_output_prompt(self): pass
    def write_format_data(self, format_dict, md_dict=None):
        _flush()
        _emit("execute_result", data=_bundle(format_dict))
    def finish_displayhook(self): pass

# --- commandes « ! » : le navigateur n'a pas de shell, on fournit les plus courantes ---
def _mode(path):
    import stat
    return stat.filemode(os.stat(path).st_mode)

def _ls(args, flags, out):
    def show(folder, names):
        if "l" in flags:
            for n in names:
                s = os.stat(os.path.join(folder, n))
                print(f"{_mode(os.path.join(folder, n))} {s.st_size:>10} {time.strftime('%d/%m/%Y %H:%M', time.localtime(s.st_mtime))} {n}", file=out)
        elif names:
            print("\n".join(names), file=out)
    paths = args or ["."]
    files = [p for p in paths if not os.path.isdir(p)]
    for p in files:
        os.stat(p)
    show("", files)
    for p in (p for p in paths if os.path.isdir(p)):
        if len(paths) > 1:
            print(f"{p}:", file=out)
        names = sorted((n for n in os.listdir(p) if "a" in flags or not n.startswith(".")), key=str.lower)
        show(p, [n + "/" if os.path.isdir(os.path.join(p, n)) else n for n in names])

def _lines(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.readlines()

def _slice(args, count, out, last):
    for path in args:
        lines = _lines(path)
        out.write("".join(lines[-count:] if last else lines[:count]))

def _wc(args, flags, out):
    for path in args:
        with open(path, "rb") as f:
            data = f.read()
        counts = {"l": data.count(b"\n"), "w": len(data.split()), "c": len(data)}
        print(*[f"{v:>7}" for k, v in counts.items() if not flags & set("lwc") or k in flags], path, file=out)

def _grep(args, flags, out):
    import re
    pattern = re.compile(args[0], re.I if "i" in flags else 0)
    for path in args[1:]:
        for number, line in enumerate(_lines(path), 1):
            if bool(pattern.search(line)) != ("v" in flags):
                prefix = (f"{path}:" if len(args) > 2 else "") + (f"{number}:" if "n" in flags else "")
                print(prefix + line.rstrip("\n"), file=out)

def _tree(args, flags, out):
    for base in args or ["."]:
        print(base, file=out)
        for folder, folders, files in os.walk(base):
            folders.sort()
            depth = os.path.relpath(folder, base).count(os.sep) + (folder != base)
            if folder != base:
                print("  " * depth + os.path.basename(folder) + "/", file=out)
            for n in sorted(files):
                print("  " * (depth + 1) + n, file=out)

def _rm(args, flags, out):
    for path in args:
        if os.path.isdir(path):
            if not flags & set("rR"):
                raise IsADirectoryError(f"{path} est un répertoire (utilisez rm -r)")
            shutil.rmtree(path)
        elif "f" not in flags or os.path.exists(path):
            os.remove(path)

def _cp(args, flags, out):
    *sources, target = args
    for s in sources:
        if os.path.isdir(s) and flags & set("rRa"):
            shutil.copytree(s, os.path.join(target, os.path.basename(s)) if os.path.isdir(target) else target)
        else:
            shutil.copy(s, target)

def _touch(args, flags, out):
    for p in args:
        open(p, "a").close()

_COMMANDS = {
    "ls": _ls, "dir": _ls, "tree": _tree, "grep": _grep, "wc": _wc, "rm": _rm, "cp": _cp, "touch": _touch,
    "pwd": lambda a, f, out: print(os.getcwd(), file=out),
    "cat": lambda a, f, out: [out.write("".join(_lines(p))) for p in a],
    "echo": lambda a, f, out: print(*a, file=out),
    "mkdir": lambda a, f, out: [os.makedirs(p, exist_ok="p" in f) for p in a],
    "mv": lambda a, f, out: [shutil.move(s, a[-1]) for s in a[:-1]],
}

def _command(line, out):
    """Exécute une commande simple ; rend le code de sortie."""
    try:
        words = shlex.split(line)
        if not words:
            return 0
        name, *rest = words
        if any(w in ("|", ">", ">>", "<", "&&", "||", ";", "&") for w in words):
            raise ValueError("les tubes et redirections (|, >, &&) ne sont pas gérés")
        if name not in _COMMANDS and name not in ("head", "tail"):
            raise ValueError(f"commande indisponible dans le navigateur. Commandes possibles : {', '.join(sorted([*_COMMANDS, 'head', 'tail']))}")
        count, flags, args = 10, set(), []
        i = 0
        while i < len(rest):
            w = rest[i]
            if name in ("head", "tail") and w == "-n" and i + 1 < len(rest):
                i += 1
                count = int(rest[i])
            elif name in ("head", "tail") and w[0:1] == "-" and w.lstrip("-n").isdigit():
                count = int(w.lstrip("-n"))
            elif w.startswith("--") and name != "echo":
                pass
            elif len(w) > 1 and w[0] == "-" and name != "echo":
                flags |= set(w[1:])
            else:
                # Le motif de grep n'est pas un nom de fichier.
                matches = sorted(glob.glob(w)) if any(c in w for c in "*?[") and not (name == "grep" and not args) else []
                args += matches or [os.path.expanduser(w)]
            i += 1
        if name in ("head", "tail"):
            _slice(args, count, out, name == "tail")
        else:
            _COMMANDS[name](args, flags, out)
        return 0
    except Exception as e:
        text = f"{e.strerror} : {e.filename}" if isinstance(e, OSError) and e.strerror else str(e)
        print(f"{line.split()[0]} : {text}", file=sys.stderr)
        return 1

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

class _Shell(InteractiveShell):
    def _showtraceback(self, etype, evalue, stb):
        _flush()
        _emit("error", ename=getattr(etype, "__name__", str(etype)), evalue=str(evalue), traceback=list(stb))
    def enable_gui(self, gui=None): pass
    def system(self, cmd):
        self.user_ns["_exit_code"] = _command(self.var_expand(cmd, depth=1), sys.stdout)
    def getoutput(self, cmd, split=True, depth=0):
        out = io.StringIO()
        _command(self.var_expand(cmd, depth=depth + 1), out)
        return SList(out.getvalue().splitlines()) if split else out.getvalue()

_cfg = Config()
_cfg.HistoryManager.enabled = False
_shell = _Shell.instance(config=_cfg, display_pub_class=_Publisher, displayhook_class=_Hook)

import builtins, getpass

def _ask(prompt, hidden):
    _flush()
    answer = js.belayInput(str(prompt), hidden)
    if answer is None or type(answer).__name__ == "JsNull":
        raise KeyboardInterrupt
    return answer

builtins.input = lambda prompt="", /: _ask(prompt, False)
getpass.getpass = lambda prompt="Mot de passe : ", stream=None, **_: _ask(prompt, True)

async def _pip(line):
    import shlex, micropip
    from importlib.metadata import distributions
    command, *args = shlex.split(line) or [""]
    if command == "list":
        found = sorted({d.name: d.version for d in distributions()}.items(), key=lambda x: x[0].lower())
        width = max(len(name) for name, _ in found)
        print(f"{'Package':<{width}} Version")
        print("\n".join(f"{name:<{width}} {version}" for name, version in found))
    elif command == "install" and args and not any(a.startswith("-") for a in args if a not in ("-q", "-U", "--quiet", "--upgrade")):
        await micropip.install([a for a in args if not a.startswith("-")])
        print("Installé :", ", ".join(a for a in args if not a.startswith("-")))
    else:
        raise ValueError("Belay accepte seulement %pip list et %pip install <paquets>")
builtins._belay_pip = _pip

def _pip_lines(lines):
    import re
    return [re.sub(r"^[%!]pip\s+(.*?)\s*$", lambda m: f"await _belay_pip({m[1]!r})\n", line) for line in lines]
_shell.input_transformers_cleanup.append(_pip_lines)

def _interrupted(number, frame):
    js.belayInterrupted()  # accusé de réception : la page cesse de renvoyer le signal
    raise KeyboardInterrupt
signal.signal(signal.SIGINT, _interrupted)

def _source(path):
    with open(path, encoding="utf-8", errors="replace") as f:
        return f.read()

def _prepare(code, script):
    """Modules importés par la cellule (les magics IPython sont converties d'abord) ou le fichier, et par les fichiers .py de la formation qu'ils importent."""
    found, seen = set(), set()
    folder = os.path.dirname(script) or os.getcwd()
    def visit(source):
        if re.search(r"parquet|feather", source):
            found.add("pyarrow")  # pandas en a besoin sans que le code l'importe
        try:
            names = find_imports(source)
        except Exception:
            return
        for name in {n.partition(".")[0] for n in names} - found:
            found.add(name)
            for base in {folder, *(os.path.abspath(p) for p in sys.path)}:
                if (base + "/").startswith(_ROOT + "/"):
                    for path in [f"{base}/{name}.py", *glob.glob(f"{glob.escape(base)}/{name}/**/*.py", recursive=True)]:
                        if path not in seen and os.path.isfile(path):
                            seen.add(path)
                            visit(_source(path))
    try:
        visit(code if script else _shell.transform_cell(code))
    except Exception:
        pass
    return list(found)

def _show(error):
    """Affiche l'erreur à partir du fichier de l'utilisateur, sans la ligne d'ici qui l'a lancé."""
    _shell.showtraceback((type(error), error, error.__traceback__.tb_next or error.__traceback__))

_runs = 0
async def _run_script(code, path):
    """Exécute un fichier comme « python a.py » : variables neuves, modules de la formation relus, pas d'affichage de la dernière valeur."""
    global _runs
    _runs += 1
    _forget_modules()
    os.chdir(os.path.dirname(path))
    _shell.reset(new_session=False)
    _shell.user_ns.update(__name__="__main__", __file__=path)
    sys.argv = [path]
    linecache.cache[path] = (len(code), None, code.splitlines(True), path)  # pour montrer les lignes en cause
    try:
        exec(compile(code, path, "exec"), _shell.user_ns)
    except SystemExit as e:
        if e.code not in (None, 0):
            print(e.code if isinstance(e.code, str) else f"sys.exit({e.code})", file=sys.stderr)
    except SyntaxError as e:
        # La faute peut aussi être dans un fichier importé.
        _shell.showsyntaxerror(path) if e.filename == path else _show(e)
    except BaseException as e:
        _show(e)
    finally:
        _shell.events.trigger("post_execute")
        _flush()
    return _runs

async def _run(code):
    transformed, failure = code, None
    try:
        transformed = _shell.transform_cell(code)
    except Exception:
        failure = sys.exc_info()
    try:
        await _shell.run_cell_async(code, store_history=True, transformed_cell=transformed, preprocessing_exc_tuple=failure)
    finally:
        _shell.events.trigger("post_execute")
        _flush()
    return _shell.execution_count - 1
