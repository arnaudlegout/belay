# Belay : contexte pour Claude

Un CoCalc très simplifié, sans serveur : des notebooks Python pour des formations à distance (12 apprenants au plus). Le code tourne dans le navigateur de chacun, relié en pair-à-pair à celui du formateur. L'utilisateur du projet est le formateur.

Le `README.md` décrit le fonctionnement, les fichiers, les tests et la reconstruction de `vendor/`. Ne pas le répéter ici : le lire d'abord.

## Travailler avec l'utilisateur

- Répondre en français, en le vouvoyant. Phrases simples, sans jargon interne : expliquer ce que cela change pour lui.
- **Demander avant chaque commit et chaque push.** Un accord vaut pour ce lot seulement. Pousser sur `main` met à jour le site public.
- Il dicte souvent ses messages : un nom de fichier ou un mot étrange peut être mal transcrit (« underscore prof » voulait dire `notebook_prof`).
- Il utilise Chrome et Firefox, jamais Edge.

## Décisions à respecter

- **Tout est statique** : hébergement sur GitHub Pages, aucun serveur à nous. `serve.py` ne sert qu'aux essais locaux.
- **Les notebooks ne sont jamais publics** : ce dépôt l'est. N'y mettre ni notebook, ni sauvegarde, ni clé, ni donnée personnelle.
- **Topologie en étoile** : les apprenants ne se voient jamais entre eux et ne se connectent jamais entre eux.
- **Rien avant « Accepter »** : un lien partagé par erreur ne doit rien révéler, pas même le nom de la formation. L'apprenant voit une page d'attente, et rien n'est téléchargé, Python compris. Tout envoi passe par le filtre `allowed` de `app/link.js` ; `tests/test_access.py` le vérifie.
- **Le formateur décide de tout envoi** : rien n'est distribué, mis à jour ou retiré sans son action.
- **Deux façons de partager**, à ne pas mélanger :
  - « Montrer en direct » : le notebook du formateur, suivi en lecture seule. Chaque apprenant en garde une copie, consultable sans le formateur. Arrêter le direct laisse les copies ; seul « Retirer » les efface.
  - « Distribuer » : un exemplaire par apprenant, que lui et le formateur peuvent modifier et exécuter.
- **Ne jamais perdre de travail** : un notebook modifié par un apprenant va aux archives au lieu d'être écrasé. Une copie n'est effacée que sur une liste explicite (`withdrawn`, `unshown`), jamais parce qu'elle manque dans un message.
- **Formation préconfigurée** (pour les formations Elara, nom à ne pas afficher dans l'interface) : `EspaceProf/notebook_prof` (en direct), `EspaceFormation` (`mon_notebook` et, en option, un seul fichier d'exemples du cours, distribués d'office), `Exos`. Le bouton de création mène à une page où l'on importe les exercices, les exemples et le fichier d'évaluation : aucun sélecteur ne s'ouvre sans un clic sur un bouton qui le nomme.
- **Évaluation** : pas de répertoire, et rien dans la barre de gauche. Un bouton « Évaluer la formation » chez l'apprenant. Chez le formateur, tout est dans la barre du haut : « Ajouter une évaluation… » puis, réunis dans un même cadre, le bouton « Voir les évaluations », le nombre d'évaluations remplies (non cliquable) et le menu « ⋯ ». Les réponses y arrivent toutes seules au fil de la frappe : ne jamais dépendre d'un clic du formateur, ni de la présence de l'apprenant.
- **Bouton « Ajouter » identique** chez le formateur et l'apprenant : même place, même menu, un pictogramme par type de fichier. La fenêtre demande le nom et le répertoire (boutons radio, « Racine » en dernier pour le formateur). Ce qui est à la racine s'affiche sous les répertoires, sans titre au-dessus.
- **L'apprenant ajoute ses fichiers où il veut**, `Exos` et racine compris : exactement le même choix que le formateur (demandé le 1er janvier 2027 ; avant, seulement dans `EspaceFormation`).
- **Le formateur voit tout ce que l'apprenant ajoute**, importé ou créé par Python, et peut l'ouvrir ou le télécharger.
- **Fichiers d'un apprenant chez le formateur** : par répertoire, toujours ouverts (pas de repli, demandé ainsi), par ordre alphabétique, la racine en dernier.
- **Tous les fichiers se comportent de la même manière** (demandé avec insistance le 1er janvier 2027) : notebook, `.py`, texte, image, Parquet, Excel ; importés, ajoutés ou créés par Python. Tous se déplacent, se renomment, se distribuent, se montrent en direct, s'archivent et s'effacent de la même façon, et un seul code le fait : tout fichier est un document (`app/notebook.js`). N'ajouter aucune règle, aucun texte ni aucun seuil selon le type, et ne pas parler de « données ».
- **La seule différence est l'ouverture** (`app/open.js`) : un clic affiche le fichier si Belay a un éditeur pour lui, image comprise, sinon le télécharge. Le menu « ⋯ » de chaque fichier, des deux côtés, commence par « Ouvrir » (absent si Belay ne sait pas l'afficher) et « Télécharger ». Un `.csv` s'ouvre dans le même éditeur qu'un `.txt`, avec ses colonnes en couleurs. Au-delà de 20 Mo, une fenêtre laisse le choix entre ouvrir un texte (lent) et télécharger.
- **Un fichier créé par Python** est rangé là où `open` l'écrit, jamais dans une section à part.
- **Tout sous-répertoire importé est un répertoire**, quel que soit son contenu, même vide. Dans un répertoire, tout est par ordre alphabétique.
- **L'apprenant gère ce qu'il a créé** : « Renommer », « Déplacer vers… », « Supprimer… », comme dans le menu du formateur, sans « Distribuer » ni « Montrer en direct ». Jamais sur ce que le formateur lui a donné.
- **Barre de gauche en onglets** : « Notebooks » et « Apprenants » chez le formateur, « Mes notebooks » et « Formateur » chez l'apprenant. Toujours de même taille, sur une seule ligne, avec le compteur collé au nom : la largeur minimale de la barre en découle. Ce qui demande une action (aide, entrée) s'affiche sous les onglets, toujours visible. Une demande d'aide porte sur le notebook ouvert au moment du clic. La clore l'efface des deux côtés : toujours en deux clics, loin de « Voir ». Un départ se voit au compteur et en tête de liste, sans alerte : une page rechargée en déclencherait une.
- **Nom d'un apprenant** : il le choisit à son entrée, puis seul le formateur peut le changer (double-clic ou F2 dans l'onglet « Apprenants »). Une seule source, donc aucun conflit à résoudre.
- **Retirer un apprenant** : poubelle à côté de son nom, toujours avec confirmation. Sa page se ferme, mais rien n'est effacé dans son navigateur : la pastille rouge « Redemander l'accès » en haut de sa page, ou un rechargement, renvoie une demande et, une fois accepté, il retrouve tout dans le même état.
- **Trois boutons en haut des notebooks** : « Ajouter », « Distribuer » et « En direct », pour toute la formation, avec dans chaque bouton le nombre de fichiers actuellement distribués ou en direct (à garder), et avec des cases à cocher par répertoire. Pas de boutons répétés dans chaque répertoire : l'utilisateur les trouvait lourds. « Distribuer » montre toujours toute la formation, ce qui est déjà distribué étant grisé et les répertoires vides signalés ; il ne coche rien d'avance, et cocher un fichier n'en coche jamais un autre (demandé le 1er janvier 2027) ; « En direct » coche ce qui est déjà montré.
- **« Voir chez tous »** (menu « ⋯ » d'un fichier, onglet « Notebooks ») montre ce même fichier chez chacun ; **« Voir tous »** (onglet « Apprenants ») montre le fichier que chaque apprenant a ouvert (demandé le 2 janvier 2027). Dans les deux cas : chaque onglet retrouve l'endroit où on l'avait laissé, quel que soit le type de fichier ; un onglet par apprenant et son vrai notebook, interactif. Pas d'aperçu réduit : l'utilisateur n'en veut pas. Le formateur ne change jamais ce qu'affiche l'écran d'un apprenant.
- **Noms de formation uniques** : recréer un nom existant ouvre la formation existante.
- **Sauvegarde automatique** : transparente et sans blocage, effacée seulement avec la formation. Hors de Chrome, avertir sans interdire, en commençant par l'action (« utilisez Chrome ») et un bouton. L'argument à mettre en avant : garder une copie *en dehors du navigateur*, car effacer ses données fait tout perdre.
- **Raccourcis** : ceux de Jupyter, mais aucun à double lettre (`D D`, `I I`, `0 0`). Pour une nouvelle action, une lettre en mode commande et un bouton : Firefox garde pour lui Maj+Alt+F et Ctrl+Maj+F. Ctrl+A se limite à la cellule ou à sa sortie.
- **Terminal des fichiers `.py`** (demandé le 1er janvier 2027, pour montrer comment on lance un programme en ligne de commande) : aspect de VS Code, éditeur au-dessus et terminal en dessous : deux tuiles de même largeur, le terminal avec sa barre de titre et ses boutons à droite, sans trait de séparation (demandé le 2 janvier 2027). Un terminal par fichier `.py`, ouvert dans son répertoire ; **jamais sous un notebook**. Un seul bouton pour exécuter, qui écrit la commande dans le terminal. Chaque `python a.py` part d'un Python neuf : aucun effet de bord d'un programme à l'autre. Un petit shell à nous, avec la liste de commandes validée par l'utilisateur (voir le README) : pas de tubes, de redirections ni de variables, et un message clair pour tout ce qui n'existe pas. **`rm` demande confirmation, `rm -f` jamais.** **Tout est en anglais, jamais en français** (demandé avec insistance) : messages du shell et de Python, état, boutons et questions du terminal, et tout texte que Belay ajoute aux sorties d'un notebook ; s'inspirer des messages de Linux. `python` et `ipython` s'ouvrent sur leur vraie ligne d'accueil.
- **Langues** (demandé le 1er janvier 2027, à respecter toujours) :
  1. Tout ce qui s'affiche dans Python, IPython et le terminal est en anglais, exactement comme dans les vrais.
  2. Tous les commentaires du code source sont en anglais, docstrings comprises. Jamais de français. Les documents (`README.md`, ce fichier) restent en français.
  3. L'interface existe en français et en anglais, et les deux disent toujours exactement la même chose : modifier un texte dans une langue, c'est modifier l'autre dans la même édition. Le drapeau de l'autre langue, à droite dans la barre de titre (en haut à droite des pages sans barre), fait passer de l'une à l'autre sur place, sans recharger. Première visite : toujours en français, même si le navigateur est en anglais ; ensuite, le choix est retenu par le navigateur. Seule exception : en créant une formation préconfigurée, et à ce moment-là uniquement, le formateur peut choisir l'anglais pour tous les apprenants (« Français » coché d'avance) ; ce choix est dans le lien d'invitation, pour que la page d'attente soit déjà dans la bonne langue sans rien envoyer avant « Accepter ».
- **Mise en forme du code** : seulement par le bouton ou la touche F en mode commande, jamais à l'exécution (l'utilisateur trouve cela perturbant).
- **Mode clair et mode sombre** (demandé le 2 janvier 2027) : un petit interrupteur soleil/lune, juste avant le drapeau. Clair à la première visite, puis choix retenu par le navigateur ; chacun le sien. Le sombre s'inspire de Dark+ de VS Code. Tout doit se lire dans les deux modes, sur toutes les pages : `tests/test_theme.py` et `tests/test_theme_live.py` mesurent le contraste de chaque texte en mode sombre ; y ajouter toute nouvelle page ou fenêtre.
- **Style** : moderne, clair et sobre. Fond clair par défaut, accent bleu, police Figtree hébergée ici. Le vert veut dire en ligne, en direct ou en édition, l'orange une aide demandée ou une attente, le rouge une erreur ; ne pas s'en servir pour décorer. Couleurs et arrondis en variables au début de `app/style.css`, chaque couleur avec ses deux valeurs, `light-dark(claire, sombre)` : ne jamais écrire une couleur ailleurs, ni une seule des deux.
- **Des tuiles sur un fond teinté, comme dans VS Code** (demandé le 2 janvier 2027) : une tuile par zone, blanche en mode clair (barre de gauche, fichier ouvert avec son titre, terminal), un bord fin, des coins arrondis, le même espace partout (`--ground`, `--gap`, `--edge`), et cet espace sert de poignée. Le fichier ouvert a le même aspect quel que soit son type : ne jamais donner à l'un un fond ou un cadre à lui.
- **Éditeurs tous pareils** : cellule de code, fichier Python et fichier texte (évaluation comprise) ont le même cadre, le même fond, la même police et la même largeur ; seul change ce qui se passe quand on écrit. Un clic n'importe où dans le cadre place le curseur.
- **Barre de titre** : la page du formateur doit se reconnaître d'un coup d'œil par sa barre teintée en bleu ciel (bleu nuit en mode sombre) ; celle de l'apprenant est blanche (gris foncé). L'étiquette « Formateur » reste discrète, après le nom de la formation, qui est au même endroit sur les deux pages. Au milieu, centré dans la page : l'évaluation chez le formateur, le nom et l'état de la connexion chez l'apprenant. Les boutons sont à droite, puis l'interrupteur clair/sombre et le drapeau (`topBar` et `settings` dans `app/ui.js`).
- **Recharger ne change rien à l'écran** (demandé le 1er janvier 2027) : même onglet, même fichier, même endroit, mêmes répertoires repliés, des deux côtés. Tout nouvel état d'affichage doit être ajouté à `screenMemory` (`app/teacher.js`, `app/learner.js`). Rouvrir ne doit jamais poser de question ni télécharger (`holds`, `app/workspace.js`).
- **Présentation** : rien ne doit se décaler quand un texte d'état change. Les commandes de Python restent groupées, à part du reste.

## Pièges déjà rencontrés

- **Textes dans deux langues** (`app/lang.js`) : `t('Ouvrir', 'Open')` rend un objet, pas une chaîne. Le donner tel quel à `h()` ou à `put(élément, 'title', …)` : affecté directement (`el.title = …`) ou passé à `append`, il ne suivrait plus le drapeau. Un texte qui en contient un autre s'écrit avec des fonctions, `t(() => …, () => …)`, ou `both(() => …)`. Pour l'enregistrer, `String(…)` ; pour l'envoyer à l'autre page, `pack` et `unpack`. Anglais : « trainer », « learner », « course », « folder », « live », « distribute ». `tests/language.py` refuse un texte sans traduction et un commentaire en français, sans navigateur, en une seconde : le lancer après toute modification d'un texte.
- **Contenus faits pour une page blanche** : figures, tableaux HTML coloriés, couleurs écrites dans une cellule de texte. La classe `.sheet` leur rend toute la palette claire (`color-scheme: light`), et `adapt` (`app/theme.js`) éclaircit les textes coloriés. Une sortie HTML est une page à part, dans une iframe : `follow` lui transmet le mode.
- **Trystero abandonne des messages** quand plus de 64 attendent chez un pair, sans rien dire à l'expéditeur : `app/link.js` en garde 16 en route au plus et ne lui fait jamais attendre la fin d'un traitement.
- **Contenu des fichiers sans éditeur** : il n'est pas dans le Y.Doc mais dans `Blobs`, cité par son empreinte (`fileOf`). Il arrive donc après le document : `blobs.awaits(doc)`. `tidyFiles` efface ce qui n'est plus cité : ne jamais l'appeler avant que tous les documents soient ouverts.
- **IndexedDB écrit en différé** : une page fermée aussitôt perd les dernières frappes. Tout document persistant passe par `openStore` (`app/store.js`), qui tient un journal synchrone. Ne pas utiliser `IndexeddbPersistence` directement.
- **`link.share({peers})`** filtre aussi la réception : avec une liste vide, les mises à jour reçues sont ignorées.
- **Clics perdus** : la barre de gauche est redessinée en entier ; entre l'appui et le relâchement de la souris, le clic disparaîtrait. `whilePressed` (`app/ui.js`) fait attendre le dessin.
- **Interruption de Python** : le signal se perd parfois dans CPython/WASM. `app/kernel.js` le renvoie jusqu'à l'accusé de réception ; ne pas simplifier.
- **`time.sleep`** : celui de Pyodide ne voit un arrêt qu'à la fin de l'attente ; `app/base.py` le remplace. Un `KeyboardInterrupt` qui sort de notre code asynchrone n'achève jamais l'appel : `interruptible` (`app/kernel-worker.js`) le rattrape.
- **Service worker** : il fournit les en-têtes COOP/COEP nécessaires à `input()` et à l'arrêt du calcul, et recharge la page une fois à la première visite. Un fichier ajouté dans `app/` et chargé à la demande doit être connu de `app/preload.js` pour marcher hors ligne.
- **Fichiers `.py`** : Python garde en mémoire les modules importés ; `_forget_modules` (`app/kernel.py`) les oublie quand un `.py` change, et `__pycache__` est désactivé (deux versions écrites dans la même seconde se confondraient). Pour la complétion entre fichiers, `app/analyzer.js` les envoie à Pyright par `pyright/createFile`, un message propre à cette version.
- **Complétion** : Pylance (l'IntelliSense Python de VS Code) n'est pas libre ; on utilise Pyright, son moteur, par `browser-basedpyright`. Ses fichiers se donnent dans `initializationOptions.files`. Il demande un second worker, qu'on ignore exprès pour la mémoire (environ 700 Mo pour l'onglet avec un seul).
- **Accès au disque** (`app/backup.js`) : l'autorisation et le sélecteur exigent un clic récent. Une page ne peut ni ouvrir un répertoire par son chemin, même écrit dans le code, ni connaître le chemin complet d'un répertoire choisi, ni remonter au répertoire qui le contient (d'où la restauration directe d'une formation dont on choisit le répertoire) ; seul l'`id` donné au sélecteur fait retenir à Chrome le dernier emplacement. Si les données du site sont effacées, il faut le choisir à nouveau.
- **Chrome et Firefox sur la même machine** : la connexion peut échouer (adresses mDNS, voir le README). Ce n'est pas un défaut de Belay.
- **Versions** : Pyodide 314 (Python 3.14). La 315 n'était qu'une alpha sans pandas. Numba n'existe pas dans Pyodide.

## Tester

- Lancer une suite : `uv run --quiet --with playwright python tests/test_X.py`. Code de sortie 0 : tout va bien. Chaque suite prend de 20 à 60 secondes environ ; en lancer 3 ou 4 en parallèle.
- Ne pas modifier `app/` pendant que des tests tournent : ils servent les fichiers du dépôt.
- `SHOTS=<répertoire>` enregistre des captures : les regarder après tout changement d'affichage.
- `BELAY_URL=https://arnaudlegout.github.io/belay/` teste le site publié : le faire après chaque push, une fois la construction de GitHub Pages terminée (`gh api repos/arnaudlegout/belay/pages/builds/latest`).
- Node n'est pas installé sur cette machine. Au besoin : `uvx --from nodejs-wheel npm …`.
- `tests/common.py` remplace les sélecteurs de Chrome par des répertoires simulés : les vraies fenêtres ne se testent qu'à la main.

## Où on en est (2 janvier 2027)

Tout ce qui a été demandé est fait. Derniers ajouts : le mode sombre, « Voir tous » sur le fichier ouvert par chacun, la position gardée par onglet, et le terminal en tuile. L'utilisateur a vérifié à la main, dans Chrome, la sauvegarde automatique avec un vrai répertoire et l'import des exercices et de l'évaluation avec les vrais sélecteurs.

Reste à vérifier à la main : une connexion entre deux réseaux différents, avant une vraie formation.

Idées évoquées, à ne pas commencer sans demande :

- relais TURN sur le port 443, si le réseau d'un apprenant bloque la connexion directe (prévu dans `app/config.js`, demande un nom de domaine et un certificat) ;
- connexion à un LLM pour l'assistance au codage (deuxième étape voulue par l'utilisateur, après la complétion) ;
- aide par Maj+Tab ;
- choix des librairies par formation.

Mettre cette section à jour quand l'état du projet change.
