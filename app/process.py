# Un Python neuf pour le terminal : « python programme.py », ou l'interpréteur « >>> ». Suite de base.py, sans IPython.
import ast, atexit, codeop, io, linecache, traceback, types

_host = sys.modules["__main__"]  # ce fichier-ci ; le programme a son propre __main__, vide
_main = types.ModuleType("__main__")
_main.__builtins__ = builtins
sys.modules["__main__"] = _main
_shell = types.SimpleNamespace(user_ns=_main.__dict__)  # pour complete.py
_version = f"Python {sys.version.split()[0]}"

# plt.show() affiche les figures dans le terminal, faute de fenêtre.
os.environ["MPLBACKEND"] = "module://belay_figures"
class _Figures:
    """Rend le module belay_figures quand matplotlib le demande."""
    def find_spec(self, name, path=None, target=None):
        return importlib.util.spec_from_loader(name, self) if name == "belay_figures" else None
    def create_module(self, spec): return None
    def exec_module(self, module):
        import base64
        from matplotlib.backend_bases import Gcf, FigureManagerBase
        from matplotlib.backends.backend_agg import FigureCanvasAgg
        class FigureManager(FigureManagerBase):
            @classmethod
            def pyplot_show(cls, *, block=None):
                for manager in Gcf.get_all_fig_managers():
                    out = io.BytesIO()
                    manager.canvas.figure.savefig(out, format="png", bbox_inches="tight")
                    _flush()
                    _emit("display_data", data={"image/png": base64.b64encode(out.getvalue()).decode()})
                Gcf.destroy_all()
        class FigureCanvas(FigureCanvasAgg):
            manager_class = FigureManager
        module.FigureManager, module.FigureCanvas = FigureManager, FigureCanvas
sys.meta_path.append(_Figures())

def _report(error, *, where=True):
    """Comme Python : l'erreur, sans nos propres lignes ; sans aucune si where est faux."""
    tb = _trim(error.__traceback__) if where else None
    _flush()
    sys.stderr.write("".join(traceback.format_exception(type(error), error, tb, colorize=True)))

def _guard(action):
    """Exécute le code de l'utilisateur ; rend (terminé, code de sortie)."""
    try:
        action()
        return False, 0
    except SystemExit as e:
        if e.code is not None and not isinstance(e.code, int):
            print(e.code, file=sys.stderr)
            return True, 1
        return True, int(e.code or 0)
    except KeyboardInterrupt as e:
        _report(e)
        return False, 130
    except BaseException as e:
        _report(e)
        return False, 1
    finally:
        _flush()

def _end():
    """Ce que fait Python en se fermant."""
    def close():
        atexit._run_exitfuncs()
        for value in list(vars(_main).values()):
            if isinstance(value, io.IOBase) and not value.closed:
                value.flush()
    _guard(close)

async def _program(path, argv, cwd, interactive):
    """python programme.py arguments…"""
    os.makedirs(cwd, exist_ok=True)
    os.chdir(cwd)
    _network()
    sys.argv = json.loads(argv)
    sys.path.insert(0, os.path.dirname(path))
    _main.__file__ = path
    with open(path, "rb") as f:
        source = f.read()
    try:
        code = compile(source, path, "exec", dont_inherit=True)
    except (SyntaxError, ValueError) as e:
        _report(e, where=False)
        status = 1
    else:
        _, status = _guard(lambda: exec(code, vars(_main)))
    if interactive:
        sys.path.insert(0, "")
    else:
        _end()
    _flush()
    return status

def _open():
    """python, seul."""
    sys.path.insert(0, "")
    print(f'Python {_full_version} on {sys.platform}\nType "help", "copyright", "credits" or "license" for more information.')
    _flush()

_BLOCKS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.If, ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith, ast.Try, ast.TryStar, ast.Match)

def _check(code):
    """Entrée : faut-il exécuter, ou aller à la ligne ? Une ligne vide termine un bloc."""
    last = code.split("\n")[-1]
    indent = len(last) - len(last.lstrip())
    try:
        complete = codeop.compile_command(code, "<stdin>", "exec")
    except (SyntaxError, ValueError, OverflowError):
        return ["invalid", 0]
    if complete is None:
        return ["incomplete", indent + 4 * last.rstrip().endswith(":")]
    body = ast.parse(code).body
    return ["incomplete", indent] if body and isinstance(body[-1], _BLOCKS) and last.strip() else ["complete", 0]

_typed = 0
async def _run(code):
    """Une entrée de l'interpréteur. Rend le code de sortie si elle le ferme, -1 en cas d'erreur, sinon None."""
    global _typed
    name = f"<python-input-{_typed}>"
    _typed += 1
    _network()
    linecache.cache[name] = (len(code), None, code.splitlines(True), name)  # pour montrer les lignes en cause
    try:
        body = ast.parse(code, name).body
        parts = [compile(ast.Interactive([node]) if k == len(body) - 1 else ast.Module([node], []), name, "single" if k == len(body) - 1 else "exec", dont_inherit=True) for k, node in enumerate(body)]
    except (SyntaxError, ValueError) as e:
        _report(e, where=False)
        return -1
    for part in parts:
        closed, status = _guard(lambda: exec(part, vars(_main)))
        if closed:
            _end()
            return status
        if status:
            return -1

async def _pip_install(names):
    """Rend 0 si tout est installé."""
    import micropip
    before = {name: p.version for name, p in micropip.list().items()}
    try:
        await micropip.install(names.to_py())
    except Exception as e:
        print("ERROR:", e, file=sys.stderr)
        _flush()
        return 1
    added = [f"{name}-{p.version}" for name, p in micropip.list().items() if before.get(name) != p.version]
    print("Successfully installed " + " ".join(added) if added else "Requirement already satisfied: " + ", ".join(names.to_py()))
    _flush()
    return 0
