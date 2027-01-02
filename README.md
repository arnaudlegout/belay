# Belay

Des notebooks Python pour la formation à distance. Le code s'exécute dans le navigateur de chaque apprenant, relié directement à celui du formateur. Rien à installer, aucun serveur applicatif.

Belay est créé par [Arnaud Legout](https://arnaudlegout.fr/), avec l'aide de Claude Opus. Découvrez ses [formations Python et data science](https://arnaudlegout.fr/formation/) et son activité de [conseil en data science](https://arnaudlegout.fr/consulting/).

## Lancer en local

    python serve.py

Ouvrez http://localhost:8000 et créez une formation. Pour jouer un apprenant sur la même machine, ouvrez le lien d'invitation dans une fenêtre de navigation privée **du même navigateur**.

`serve.py` ne sert qu'aux essais locaux : une fois l'application publiée sur un hébergement statique en HTTPS, il n'y a rien à lancer.

### Deux navigateurs derrière la même box

Entre Chrome et Firefox sur une même machine, la connexion peut échouer. Les navigateurs masquent leur adresse locale (nom en `.local`), et beaucoup de box ne renvoient pas vers l'intérieur le trafic adressé à leur propre adresse publique. Pour un essai, passez `media.peerconnection.ice.obfuscate_host_addresses` à `false` dans `about:config` de Firefox.

## Fonctionnement

- **Python** : Pyodide dans un Web Worker (`app/kernel-worker.js`, vu de la page par `app/process.js`) : un IPython par notebook (`app/kernel.js`, `app/kernel.py`), et ceux que lance le terminal des fichiers `.py` (`app/terminal.js`, `app/process.py`). Le code Python commun aux deux est dans `app/base.py`.
- **Notebooks** : un document Yjs par notebook, enregistré dans IndexedDB, importé et exporté en `.ipynb` (`app/notebook.js`). Les toutes dernières frappes sont aussi notées quand la page se ferme, pour ne rien perdre (`app/store.js`).
- **Modèle de formation** : « Créer une formation préconfigurée » prépare `EspaceProf` (`notebook_prof.ipynb`, montré en direct aux apprenants, en lecture seule), `EspaceFormation` et `Exos` (contenu dans `app/template.js`). Une page intermédiaire (`app/setup.js`) propose d'importer le répertoire d'exercices, un fichier d'exemples du cours (distribué dans `EspaceFormation`) et le fichier d'évaluation, tous facultatifs.
- **Barre de gauche** : deux onglets, « Notebooks » et « Apprenants » chez le formateur, « Mes notebooks » et « Formateur » chez l'apprenant (`sideTabs` dans `app/ui.js`). Les demandes d'aide et d'entrée s'affichent sous les onglets, quel que soit celui qui est ouvert. L'onglet « Apprenants » montre le nombre de connectés et d'appels ; un apprenant qui vient de partir passe en tête de liste. Le formateur, et lui seul, peut changer le nom d'un apprenant, par un double-clic ou F2 ; la page de l'apprenant le reprend tout de suite, ou à sa prochaine connexion. La poubelle à côté du nom retire un apprenant, après confirmation.
- **Barre de titre** : toujours sur une seule ligne (`app/bar.js`). Quand la fenêtre est trop étroite pour tout montrer, le thème et la langue passent dans un menu « ⋯ », puis les textes raccourcissent, puis deviennent des icônes avec une infobulle. De la sauvegarde automatique, il reste l'heure de la dernière, ou un bouton rouge si elle ne se fait pas. Les évaluations restent visibles chez le formateur à toutes les largeurs. Une page web ne peut pas empêcher sa fenêtre de rétrécir : sous 600 pixels, elle garde cette largeur et défile de côté.
- **Langues** : l'interface existe en français et en anglais. Le drapeau, à droite dans la barre de titre, passe à l'autre langue sans recharger la page : Python garde ses variables. Au premier passage, Belay est en français, quelle que soit la langue du navigateur ; le choix fait ensuite avec le drapeau est retenu dans ce navigateur. En préparant une formation préconfigurée, le formateur peut choisir l'anglais pour tous ses apprenants : le lien d'invitation finit alors par `.en`, et leur page s'ouvre en anglais dès la demande d'entrée, sauf pour qui a déjà choisi avec le drapeau. Formateur et apprenants choisissent chacun la leur. Dans le code, les deux textes sont écrits côte à côte, `t('Ouvrir', 'Open')` (`app/lang.js`), et se modifient toujours ensemble. Le terminal, Python et les commentaires du code sont toujours en anglais.
- **Mode clair et mode sombre** : l'interrupteur à droite dans la barre de titre, à côté du drapeau (en haut à droite des pages sans barre), passe de l'un à l'autre sans recharger. Clair à la première visite ; le choix est ensuite retenu dans ce navigateur, et chacun a le sien. Les couleurs du mode sombre s'inspirent du thème Dark+ de VS Code. Toutes sont au début de `app/style.css`, chacune avec ses deux valeurs, `light-dark(claire, sombre)` ; l'interrupteur est dans `app/theme.js`, la coloration du code dans `app/highlight.js`. Ce qui a été fait pour une page blanche le reste : une figure garde son fond blanc, un tableau HTML colorié garde ses couleurs, et un texte colorié dans une cellule de texte est éclairci s'il le faut.
- **Rechargement** : chacun retrouve sa page comme il l'a laissée : onglet, fichier ouvert (« Voir chez tous » et « Voir tous » compris), endroit dans le fichier, curseur, répertoires repliés (`screenMemory` dans `app/ui.js`, `goBack` dans `app/workspace.js`). C'est noté dans ce navigateur quand la page se ferme, donc aussi valable d'un jour à l'autre. Un grand fichier attend un clic pour se rouvrir. Python, lui, repart à neuf.
- **Choisir quoi partager** : « Distribuer » et « En direct », en haut des notebooks, affichent combien de fichiers le sont en ce moment et ouvrent une liste à cocher de toute la formation, par répertoire. Dans « Distribuer », ce que les apprenants ont déjà, à jour, est grisé. Seul ce qui est coché est envoyé : un notebook part sans les autres fichiers de son répertoire si on ne les coche pas aussi.
- **Voir chez tous et Voir tous** : un onglet par apprenant, avec son fichier que le formateur peut modifier et exécuter (`app/everyone.js`). « Voir chez tous », dans le menu « ⋯ » d'un fichier de l'onglet « Notebooks », montre ce même fichier chez chacun. « Voir tous », dans l'onglet « Apprenants », montre le fichier que chacun a ouvert, et suit l'apprenant quand il en ouvre un autre, sauf pendant que le formateur écrit dans celui qui est affiché : il suffit alors de cliquer à nouveau sur l'onglet de l'apprenant. Pour un apprenant déconnecté, c'est le dernier fichier connu. Dans les deux vues, chaque onglet retrouve l'endroit du fichier où on l'avait laissé, même après un rechargement. Un onglet signale une demande d'aide ou une erreur.
- **Deux façons de partager** : « Montrer en direct » fait suivre un fichier du formateur en lecture seule, et chaque apprenant en garde une copie synchronisée, consultable sans le formateur. « Distribuer » donne à chacun son exemplaire, que lui et le formateur peuvent modifier. Arrêter le direct laisse les copies en place ; « Retirer chez les apprenants » les efface.
- **Évaluation** : un fichier texte importé par le formateur, à la création ou par « Ajouter une évaluation… » dans la barre du haut. Il est distribué comme un notebook, mais chaque apprenant l'ouvre par le bouton « Évaluer la formation ». Les réponses arrivent chez le formateur au fil de la frappe et y restent, même si l'apprenant s'en va. Un même cadre de la barre du haut réunit « Voir les évaluations », qui les rassemble dans un zip (`<apprenant>_évaluation.txt`), le nombre d'évaluations remplies (au survol, qui l'a remplie et qui ne l'a pas encore fait) et le menu « ⋯ » pour ouvrir, remplacer ou supprimer le fichier. Seule limite, faute de serveur : ce qui est écrit pendant que le formateur n'est pas connecté n'arrive que si l'apprenant rouvre la page en sa présence.
- **Sélecteurs de fichiers** : dans Chrome, le dernier emplacement choisi est retenu séparément pour les exercices, les exemples, l'évaluation et la sauvegarde (`app/ui.js`).
- **Ajouter** : le même bouton et le même menu chez le formateur et l'apprenant (`addItems` dans `app/ui.js`), pour créer un notebook, un fichier Python, un fichier texte ou un répertoire, ou pour importer. Le nom et le répertoire se choisissent dans la même fenêtre ; celui du fichier ouvert est proposé d'abord. Un répertoire importé garde son propre nom.
- **Fichiers Python** : un `.py` s'ouvre comme dans VS Code : l'éditeur, avec coloration, complétion et mise en forme, et un terminal en dessous. « Exécuter » (Ctrl+Entrée) écrit `python a.py` dans ce terminal. Un fichier ou un notebook peut importer les autres `.py` de son répertoire ; un module modifié est relu à l'exécution suivante ou, dans un notebook, quand on réexécute son `import`. Il se distribue et se montre en direct comme un notebook. Dans les données, c'est un document d'une seule cellule (`app/notebook.js`).
- **Terminal** : un par fichier `.py`, ouvert dans le répertoire du fichier ; aucun sous les notebooks. C'est un petit shell propre à Belay (`app/shell.js`), pas un Linux :
  - Python : `python a.py [arguments]`, `python -i a.py`, `python`, `ipython` (avec `%run`), `python --version`, `pip install`, `pip list` ;
  - fichiers : `cd`, `pwd`, `ls`, `tree`, `cat`, `head`, `tail`, `wc`, `grep`, `mkdir`, `touch`, `cp`, `mv`, `rm`, `echo` ;
  - terminal : `clear`, `history`, `help`, `exit`, Ctrl+C, Ctrl+D, Ctrl+L, ↑ ↓ et Tab.

  Tout ce qu'il affiche est en anglais, comme ses boutons, et `python` et `ipython` s'ouvrent sur leur vraie ligne d'accueil. Les jokers (`*.csv`) et les guillemets sont acceptés ; les tubes, les redirections, les variables et l'enchaînement de commandes ne le sont pas, et le terminal le dit. Ces commandes agissent sur les fichiers de la formation, avec les mêmes protections que les menus. `rm` demande confirmation, `rm -f` non. Chaque `python a.py` part d'un Python neuf, dont un exemplaire est préparé d'avance ; les interpréteurs `python` et `ipython` gardent leurs variables jusqu'à `exit`. Une figure s'affiche avec `plt.show()`. Le texte du terminal est dans le document du fichier, à part de son contenu : il survit au rechargement (pas Python), le formateur voit celui d'un apprenant et peut y écrire, et un fichier montré en direct montre aussi le sien, en lecture seule (`app/terminal-view.js`).
- **Ajouts de l'apprenant** : il les range où il veut, dans un répertoire du formateur, dans l'un des siens ou à la racine. Ils restent chez lui et suivent un répertoire que le formateur renomme ; s'il supprime `EspaceFormation`, ils passent à la racine. Il peut renommer, déplacer et supprimer ce qu'il a créé ou importé, jamais ce que le formateur lui a donné ; la suppression est définitive, après confirmation. Tant qu'il est connecté, le formateur voit tout dans l'onglet « Apprenants », rangé par répertoire comme chez l'apprenant, et peut tout ouvrir ou télécharger. Un import ne remplace jamais rien : à nom égal et contenu différent, le nouveau fichier reçoit « (2) ». L'icône de téléchargement de chaque onglet liste les fichiers par répertoire, tous cochés, et réunit la sélection dans un zip, sorties comprises.
- **Répertoires** : l'arborescence d'un répertoire importé est conservée, répertoires vides compris (sauf dans Firefox, qui ne les signale pas). Renommé ou non dans Belay, un notebook reste relié à son fichier d'origine : réimporter le même répertoire propose de remplacer les notebooks modifiés sur le disque.
- **Fichiers** : tous suivent les mêmes règles, quel que soit leur type, qu'ils soient importés, ajoutés ou écrits par Python : mêmes répertoires, même menu, même distribution, même direct, mêmes archives (100 Mo par fichier au plus). Seule l'ouverture change (`app/open.js`) : un clic affiche le fichier dans son éditeur, notebook, `.py`, texte ou image, et télécharge ce que Belay ne sait pas afficher, un `.parquet` ou un `.xlsx` par exemple. Le menu « ⋯ » de chaque fichier propose aussi « Ouvrir », quand c'est possible, et « Télécharger ». Un `.csv` a une couleur par colonne (`app/csv.js`). Au-delà de 20 Mo, Belay demande s'il faut ouvrir un texte ou le télécharger. L'encodage d'un texte (Windows-1252 d'Excel par exemple) et ses fins de ligne sont gardés.
- **Python et les fichiers** : Python voit la formation sous `/formation`, un répertoire par répertoire de Belay, et démarre dans celui du notebook (`app/files.js`). Ce qu'il écrit est rangé là où il l'écrit : à côté du notebook ou du script, ou au chemin donné à `open`. S'il réécrit un fichier, l'éditeur montre le nouveau contenu ; s'il l'efface, le fichier disparaît, sauf s'il est distribué, montré en direct ou s'il vient du formateur. Pour le parquet, `pyarrow` est installé dès que le code en parle.
- **Éditeur** : interface propre à Belay, avec les raccourcis usuels de Jupyter (`app/view.js`, touche H pour la liste) et le LaTeX par KaTeX (`app/markdown.js`).
- **Complétion** : propositions pendant la frappe, documentation et signature des fonctions (`app/complete.js`). L'analyse du code vient de Pyright, le moteur libre sur lequel repose Pylance, l'IntelliSense Python de VS Code (Pylance lui-même est réservé aux produits Microsoft). Belay emploie sa version navigateur, basedpyright, dans un worker commun à toute la page (`app/analyzer.js`, `app/analyzer-worker.js`) : elle fonctionne avant que Python ait démarré et pendant un calcul. Elle lit les types dans les paquets de numpy, pandas, matplotlib, seaborn et scikit-learn. Quand Python est libre, il ajoute ce que lui seul connaît : colonnes d'un DataFrame, clés, variables et fichiers (`app/complete.py`), sans rien exécuter. Dans le notebook d'un apprenant, c'est son Python qui répond au formateur.
- **Mise en forme** : Ruff, compilé pour le navigateur, remet le code d'une cellule au propre par le bouton « Mettre en forme » ou avec F en mode commande (`app/format.js`). Exécuter une cellule ne change jamais son texte. Un code non valide reste tel quel ; les commandes `%` et `!` et le `;` final sont conservés.
- **Liaison** : WebRTC avec Trystero (`app/link.js`). Le formateur est actif et les apprenants passifs, donc ils ne se connectent jamais entre eux. Les relais publics Nostr servent seulement à la mise en relation, avec des messages chiffrés.
- **Sauvegarde automatique** : dans Chrome et Edge (Firefox ne le permet pas : Belay y fonctionne, avec un avertissement), un interrupteur écrit les formations dans un répertoire du disque choisi une fois pour toutes (`app/backup.js`). Toutes les 10 secondes, seuls les notebooks modifiés sont réécrits. Le bandeau rouge « pas de sauvegarde » se ferme définitivement par sa croix ; une sauvegarde activée mais en panne reste toujours signalée. Une formation effacée du navigateur réapparaît à l'accueil, et « Restaurer des formations perdues » reprend d'un coup toutes celles qui manquent, au besoin dans un autre répertoire (un répertoire sans formation n'est jamais retenu). On peut aussi lui montrer le répertoire d'une seule formation : elle est restaurée, mais la sauvegarde automatique demande le répertoire qui les réunit toutes ; la supprimer dans Belay supprime sa sauvegarde.
- **Cache** : le service worker (`sw.js`) garde l'application et l'environnement Python pour les visites suivantes.

## Taille d'écran

Belay est fait pour un ordinateur, pas pour un smartphone. Largeur de la fenêtre du navigateur, en pixels, avec le zoom à 100 % :

| Largeur | Ce que l'on obtient |
|---|---|
| **1366 et plus** | Idéal : tout est visible dans la barre de titre, sans menu, et une ligne de code montre au moins 106 caractères, barre de gauche ouverte. |
| **1200** | Confortable : 86 caractères par ligne de code, barre de gauche ouverte. Le thème et la langue passent dans le menu « ⋯ ». |
| **800 à 1200** | Correct en repliant la barre de gauche (Ctrl+B) une fois le fichier choisi : de 76 à 125 caractères. Barre ouverte, il n'en reste que 37 à 86. |
| **600 à 800** | Minimum : barre de gauche repliée, de 57 à 76 caractères. Barre ouverte, il y a juste la place de choisir un fichier. |
| **Moins de 600** | Non prévu : la page garde 600 pixels de large et défile de côté. |

Ces largeurs sont celles que voit le navigateur, après la mise à l'échelle de Windows ou de macOS : un écran de 1920 pixels réglé à 125 % en offre 1536, et à 150 %, 1280. Un zoom du navigateur les réduit de la même façon. Un nom de formation ou d'apprenant plus long fait apparaître le menu un peu plus tôt. Mesures faites avec « Python pour la data science » et un prénom de 15 lettres ; à refaire si la mise en page change.

## Confidentialité

- Ce dépôt et le site publié ne contiennent que l'application. `.gitignore` exclut les `.ipynb`.
- Le lien d'invitation seul ne donne rien. Tant que le formateur n'a pas cliqué sur « Accepter », l'apprenant ne voit qu'une page d'attente : ni nom de formation, ni liste, ni fichier, et rien n'est téléchargé. Le verrou est dans `app/link.js`, à chaque envoi.
- Un apprenant retiré ne reçoit plus rien et sa page se ferme, tout de suite ou à sa prochaine connexion. Rien n'est effacé dans son navigateur : par la pastille rouge « Redemander l'accès », ou en rechargeant la page, il envoie une nouvelle demande et, s'il est accepté, retrouve tout dans le même état.
- Un apprenant déjà accepté retrouve la formation sans nouvelle demande, depuis le même navigateur.
- Un fichier ne part que vers les apprenants acceptés par le formateur, et seulement s'il est montré en direct ou distribué.
- Le lien d'invitation contient l'identité publique du formateur : un apprenant ignore tout autre pair.
- Le répertoire de sauvegarde contient les notebooks, le travail des apprenants et de quoi se faire passer pour le formateur. Ne le partagez pas.
- Les sorties HTML sont affichées sans exécuter de script.

## Réglages

`app/config.js` : relais, serveur TURN, versions de Pyodide, de Pyright et de Ruff, librairies préchargées. Les identifiants TURN écrits dans ce fichier sont publics si le site l'est.

## Différences avec Jupyter

Un noyau IPython dans le navigateur, donc pas de threads, de `ipywidgets`, de programmes externes ni d'accès au disque de la machine. `input()` fonctionne, et le formateur peut y répondre à distance. `!ls`, `!cat`, `!head`, `!grep`, `!cp`… sont réécrits en Python (`app/kernel.py`), sans tubes ni redirections. `%pip list`, `%pip install` et la plupart des autres commandes magiques fonctionnent. Avec polars, le parquet demande `use_pyarrow=True` : la version fournie avec Pyodide ne le lit pas elle-même. `pd.read_csv("https://…")` fonctionne si le site l'autorise (CORS), ce qui est le cas de GitHub.

## Tests

Ils pilotent Chrome et passent par les vrais relais publics :

    uv run --with playwright python tests/test_kernel.py
    uv run --with playwright python tests/test_interrupt.py
    uv run --with playwright python tests/test_editor.py
    uv run --with playwright python tests/test_complete.py
    uv run --with playwright python tests/test_complete_live.py
    uv run --with playwright python tests/test_format.py
    uv run --with playwright python tests/test_setup.py
    uv run --with playwright python tests/test_backup.py
    uv run --with playwright python tests/test_folders.py
    uv run --with playwright python tests/test_files.py
    uv run --with playwright python tests/test_scripts.py
    uv run --with playwright python tests/test_terminal.py
    uv run --with playwright python tests/test_terminal_live.py
    uv run --with playwright python tests/test_add.py
    uv run --with playwright python tests/test_mine.py
    uv run --with playwright python tests/test_created.py
    uv run --with playwright python tests/test_open.py
    uv run --with playwright python tests/test_large.py
    uv run --with playwright python tests/test_access.py
    uv run --with playwright python tests/test_p2p.py
    uv run --with playwright python tests/test_copy.py
    uv run --with playwright python tests/test_learner.py
    uv run --with playwright python tests/test_group.py
    uv run --with playwright python tests/test_offline.py
    uv run --with playwright python tests/test_reload.py
    uv run --with playwright python tests/test_tabs.py
    uv run --with playwright python tests/test_language.py
    uv run --with playwright python tests/test_bar.py
    uv run --with playwright python tests/test_theme.py
    uv run --with playwright python tests/test_theme_live.py

Pour tester le site publié plutôt que la copie locale, donnez son adresse dans la variable `BELAY_URL`.

## Dépendances

`vendor/belay-vendor.js` regroupe les librairies JavaScript, aux versions figées dans `vendor/build/package-lock.json`. Pour le régénérer, avec Node :

    cd vendor/build
    npm ci
    npx esbuild entry.js --bundle --format=esm --minify --target=es2022 --legal-comments=linked --outfile=../belay-vendor.js

La police Figtree (`vendor/figtree`, licence OFL) est servie avec le site : rien n'est demandé à Google Fonts.
