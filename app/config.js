// Réglages du déploiement. `null` : valeurs par défaut (relais Nostr publics, STUN seul).
export const relays = null // ex. ['wss://relais.exemple.fr']
export const turn = null // ex. [{urls: 'turns:formation.exemple.fr:443?transport=tcp', username: '…', credential: '…'}]

export const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/'
// Paquets purs Python absents de la distribution Pyodide : wheel PyPI figé, installé au démarrage.
export const WHEELS = {
  seaborn: 'https://files.pythonhosted.org/packages/83/11/00d3c3dfc25ad54e731d91449895a79e4bf2384dc3ac01809010ba88f6d5/seaborn-0.13.2-py3-none-any.whl'
}
// Téléchargés à la première connexion et installés au démarrage de Python, avec leurs dépendances.
// Le reste (polars…) l'est au premier import.
export const PRELOAD = ['ipython', 'micropip', 'pyodide-http', 'numpy', 'pandas', 'matplotlib', 'scikit-learn']
