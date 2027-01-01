// Réglages du déploiement. `null` : valeurs par défaut (relais Nostr publics, STUN seul).
export const relays = null // ex. ['wss://relais.exemple.fr']
export const turn = null // ex. [{urls: 'turns:formation.exemple.fr:443?transport=tcp', username: '…', credential: '…'}]

export const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/'
// Paquets purs Python absents de la distribution Pyodide : wheel PyPI figé, installé au démarrage.
export const WHEELS = {
  seaborn: 'https://files.pythonhosted.org/packages/83/11/00d3c3dfc25ad54e731d91449895a79e4bf2384dc3ac01809010ba88f6d5/seaborn-0.13.2-py3-none-any.whl'
}
// Téléchargé aussi à la première connexion, pour lire et écrire du parquet hors ligne, mais installé seulement si le code en parle.
export const ON_DEMAND = ['pyarrow']
// Téléchargés à la première connexion et installés au démarrage de Python, avec leurs dépendances.
// Le reste (polars…) l'est au premier import.
export const PRELOAD = ['ipython', 'micropip', 'pyodide-http', 'numpy', 'pandas', 'matplotlib', 'scikit-learn']
// Analyse du code pour la complétion : Pyright (édition basedpyright), et les paquets dont il lit les types.
export const PYRIGHT = 'https://cdn.jsdelivr.net/npm/browser-basedpyright@1.40.3/dist/pyright.worker.js'
export const TYPED = ['numpy', 'pandas', 'matplotlib', 'scikit-learn']
export const STUBS = ['https://files.pythonhosted.org/packages/bd/b7/dd19b78bd7425b317571f01b3beb154dfbe492b92b41dfac17863c989a34/pandas_stubs-3.1.2.261202-py3-none-any.whl'] // plus précis que pandas lui-même
// Mise en forme du code
export const RUFF = 'https://cdn.jsdelivr.net/npm/@astral-sh/ruff-wasm-web@0.17.8/'
