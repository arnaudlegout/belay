// Deployment settings. `null`: default values (public Nostr relays, STUN only).
export const relays = null // e.g. ['wss://relay.example.com']
export const turn = null // e.g. [{urls: 'turns:course.example.com:443?transport=tcp', username: '…', credential: '…'}]

export const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/'
// Pure Python packages missing from the Pyodide distribution: pinned PyPI wheel, installed at startup.
export const WHEELS = {
  seaborn: 'https://files.pythonhosted.org/packages/83/11/00d3c3dfc25ad54e731d91449895a79e4bf2384dc3ac01809010ba88f6d5/seaborn-0.13.2-py3-none-any.whl'
}
// Also downloaded at the first connection, to read and write parquet offline, but only installed if the code mentions it.
export const ON_DEMAND = ['pyarrow']
// Downloaded at the first connection and installed when Python starts, with their dependencies.
// The rest (polars…) is installed at the first import.
export const PRELOAD = ['ipython', 'micropip', 'pyodide-http', 'numpy', 'pandas', 'matplotlib', 'scikit-learn']
// Code analysis for completion: Pyright (basedpyright edition), and the packages whose types it reads.
export const PYRIGHT = 'https://cdn.jsdelivr.net/npm/browser-basedpyright@1.40.3/dist/pyright.worker.js'
export const TYPED = ['numpy', 'pandas', 'matplotlib', 'scikit-learn']
export const STUBS = ['https://files.pythonhosted.org/packages/bd/b7/dd19b78bd7425b317571f01b3beb154dfbe492b92b41dfac17863c989a34/pandas_stubs-3.1.2.261202-py3-none-any.whl'] // more precise than pandas itself
// Code formatting
export const RUFF = 'https://cdn.jsdelivr.net/npm/@astral-sh/ruff-wasm-web@0.17.8/'
