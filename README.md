# Belay

Des notebooks Python pour la formation à distance. Le code s'exécute dans le navigateur de chaque apprenant, relié directement à celui du formateur. Rien à installer, aucun serveur applicatif.

## Lancer en local

    python serve.py

Ouvrez http://localhost:8000 et créez une formation. Pour jouer un apprenant sur la même machine, ouvrez le lien d'invitation dans une fenêtre de navigation privée **du même navigateur**.

`serve.py` ne sert qu'aux essais locaux : une fois l'application publiée sur un hébergement statique en HTTPS, il n'y a rien à lancer.

### Deux navigateurs derrière la même box

Entre Chrome et Firefox sur une même machine, la connexion peut échouer. Les navigateurs masquent leur adresse locale (nom en `.local`), et beaucoup de box ne renvoient pas vers l'intérieur le trafic adressé à leur propre adresse publique. Pour un essai, passez `media.peerconnection.ice.obfuscate_host_addresses` à `false` dans `about:config` de Firefox.

## Fonctionnement

- **Python** : Pyodide et IPython dans un Web Worker, un par notebook (`app/kernel-worker.js`, `app/kernel.js`).
- **Notebooks** : un document Yjs par notebook, enregistré dans IndexedDB, importé et exporté en `.ipynb` (`app/notebook.js`).
- **Répertoires** : l'arborescence d'un répertoire importé est conservée. Renommé ou non dans Belay, un notebook reste relié à son fichier d'origine : réimporter le même répertoire propose de remplacer les notebooks modifiés sur le disque.
- **Éditeur** : interface propre à Belay, avec les raccourcis usuels de Jupyter (`app/view.js`, touche H pour la liste) et le LaTeX par KaTeX (`app/markdown.js`).
- **Liaison** : WebRTC avec Trystero (`app/link.js`). Le formateur est actif et les apprenants passifs, donc ils ne se connectent jamais entre eux. Les relais publics Nostr servent seulement à la mise en relation, avec des messages chiffrés.
- **Cache** : le service worker (`sw.js`) garde l'application et l'environnement Python pour les visites suivantes.

## Confidentialité

- Ce dépôt et le site publié ne contiennent que l'application. `.gitignore` exclut les `.ipynb` et les clés de formation.
- Un notebook ne part que vers les apprenants acceptés par le formateur, et seulement s'il est montré en direct ou distribué.
- Le lien d'invitation contient l'identité publique du formateur : un apprenant ignore tout autre pair.
- La clé de formation sauvegardée (`cle-*.json`) permet de se faire passer pour le formateur. Ne la partagez pas. Elle ne contient pas les notebooks.
- Les sorties HTML sont affichées sans exécuter de script.

## Réglages

`app/config.js` : relais, serveur TURN, version de Pyodide, librairies préchargées. Les identifiants TURN écrits dans ce fichier sont publics si le site l'est.

## Différences avec Jupyter

Un noyau IPython dans le navigateur, donc pas de `input()`, de commandes système (`!ls`), de threads, de `ipywidgets` ni d'accès au disque. `%pip list`, `%pip install` et la plupart des autres commandes magiques fonctionnent. `pd.read_csv("https://…")` fonctionne si le site l'autorise (CORS), ce qui est le cas de GitHub.

## Tests

Ils pilotent Chrome et passent par les vrais relais publics :

    uv run --with playwright python tests/test_kernel.py
    uv run --with playwright python tests/test_editor.py
    uv run --with playwright python tests/test_folders.py
    uv run --with playwright python tests/test_p2p.py
    uv run --with playwright python tests/test_group.py
    uv run --with playwright python tests/test_offline.py

Pour tester le site publié plutôt que la copie locale, donnez son adresse dans la variable `BELAY_URL`.

## Dépendances

`vendor/belay-vendor.js` regroupe les librairies JavaScript, aux versions figées dans `vendor/build/package-lock.json`. Pour le régénérer, avec Node :

    cd vendor/build
    npm ci
    npx esbuild entry.js --bundle --format=esm --minify --target=es2022 --legal-comments=linked --outfile=../belay-vendor.js
