// Noyau Python : Pyodide + IPython dans un Web Worker, un worker par notebook.
import {PYODIDE, WHEELS} from './config.js'

const BOOTSTRAP = `
import os, sys, json, time, base64
os.environ["MPLBACKEND"] = "module://matplotlib_inline.backend_inline"

from traitlets.config import Config
from IPython.core.interactiveshell import InteractiveShell
from IPython.core.displaypub import DisplayPublisher
from IPython.core.displayhook import DisplayHook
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

class _Shell(InteractiveShell):
    def _showtraceback(self, etype, evalue, stb):
        _flush()
        _emit("error", ename=getattr(etype, "__name__", str(etype)), evalue=str(evalue), traceback=list(stb))
    def enable_gui(self, gui=None): pass

_cfg = Config()
_cfg.HistoryManager.enabled = False
_shell = _Shell.instance(config=_cfg, display_pub_class=_Publisher, displayhook_class=_Hook)

def _no_input(prompt=""):
    raise RuntimeError("input() n'est pas encore disponible dans Belay")
import builtins
builtins.input = _no_input

def _prepare(code):
    """Modules importés par la cellule (les magics IPython sont converties d'abord)."""
    try:
        return find_imports(_shell.transform_cell(code))
    except Exception:
        return []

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
`

let pyodide, run, prepare, current = null
const installed = new Set()

self.belayEmit = (kind, json) => postMessage({kind, cell: current, ...JSON.parse(json)})

async function boot(interruptBuffer) {
  const {loadPyodide} = await import(PYODIDE + 'pyodide.mjs')
  pyodide = await loadPyodide({indexURL: PYODIDE})
  await pyodide.loadPackage(['ipython', 'micropip'], {messageCallback() {}})
  await pyodide.runPythonAsync(BOOTSTRAP)
  if (interruptBuffer) pyodide.setInterruptBuffer(interruptBuffer)
  run = pyodide.globals.get('_run')
  prepare = pyodide.globals.get('_prepare')
  postMessage({kind: 'ready'})
}

async function loadImports(code) {
  const proxy = prepare(code)
  const names = proxy.toJs()
  proxy.destroy?.()
  if (!names.length) return
  await pyodide.loadPackagesFromImports(names.map(n => 'import ' + n).join('\n'), {
    messageCallback: message => postMessage({kind: 'loading', cell: current, message}),
    errorCallback() {}
  })
  for (const name of names) {
    const spec = WHEELS[name.split('.')[0]]
    if (!spec || installed.has(spec)) continue
    postMessage({kind: 'loading', cell: current, message: 'Installation de ' + name})
    await pyodide.pyimport('micropip').install(spec)
    installed.add(spec)
  }
}

let chain = Promise.resolve()
onmessage = ({data}) => {
  chain = chain.then(async () => {
    try {
      if (data.kind === 'boot') return await boot(data.interruptBuffer)
      current = data.cell
      try {
        await loadImports(data.code)
      } catch (e) {
        postMessage({kind: 'stream', cell: current, name: 'stderr', text: `Chargement des librairies : ${e.message}\n`})
      }
      const count = await run(data.code)
      postMessage({kind: 'done', cell: current, count})
    } catch (e) {
      if (data.kind === 'boot') postMessage({kind: 'fatal', message: String(e.message || e)})
      else {
        // Interruption arrivée en dehors du code utilisateur, ou panne du noyau.
        postMessage({kind: 'error', cell: current, ename: e.type || 'KernelError', evalue: '', traceback: [String(e.message || e)]})
        postMessage({kind: 'done', cell: current, count: null})
      }
    }
  })
}
