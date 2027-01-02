# Belay

**[Try Belay online](https://arnaudlegout.github.io/belay/)**: nothing to install, no account to create.

Belay provides live Python notebooks for remote training. A trainer shares notebooks with learners, sees what each of them is doing, and helps them directly in their own notebook. The code runs in each learner's browser, which is connected directly to the trainer's: there is no application server, nothing to administer, and the notebooks never go through a third party.

- **Show live**: the learners follow the trainer's notebook, read only, and keep a copy of it.
- **Distribute**: each learner gets their own copy, which both they and the trainer can edit and run.
- **Help**: learners raise their hand, and the trainer opens their notebook with one click.
- **Real Python**: IPython, NumPy, pandas, Matplotlib, seaborn and scikit-learn, with completion, formatting, and a terminal for `.py` files.
- The interface is in French and in English, in a light and a dark theme.

Belay is created by [Arnaud Legout](https://arnaudlegout.fr/), with the help of Claude Opus. Discover the [Python and data science courses](https://arnaudlegout.fr/formation/) and the [data science consulting](https://arnaudlegout.fr/consulting/).

**For users**: [Try it](#try-it) · [What you need](#what-you-need) · [Performance](#performance) · [Using Belay](#using-belay) · [Privacy](#privacy) · [Differences from Jupyter](#differences-from-jupyter) · [Projects Belay is built on](#projects-belay-is-built-on) · [Licence](#licence)

**For developers**: [Run it locally](#run-it-locally) · [Architecture](#architecture) · [Folders and files](#folders-and-files) · [Settings](#settings) · [Tests](#tests)

## Try it

1. Open [Belay](https://arnaudlegout.github.io/belay/), preferably in Chrome, on a computer, and create a course: you are its trainer. The page opens in French; the flag at the top right switches to English.
2. Click "Copy the invitation link".
3. To play a learner, open this link in a private window of the same browser, give a first name, then accept the request on the trainer's page.

The first notebook you open downloads Python and its libraries; after that, it starts quickly. Your notebooks stay in your browser and in those of the learners you send them to: the site receives none of them.

## What you need

A computer with a recent browser: Belay is not made for smartphones. Trainers should use Chrome: Firefox does not let Belay back up the courses to the disk. Learners can use either.

| | Trainer | Learner |
|---|---|---|
| **Processor** | Any recent computer. A slow one is fine up to 50 learners | Any computer, even a slow one |
| **Memory** | 8 GB, 16 GB to be at ease | 8 GB |
| **Browser** | Chrome | Chrome or Firefox |

Memory is what matters most. The page takes 0.6 to 1 GB with 12 to 100 learners, and 1.3 to 2 GB once Python and completion have started. Each other notebook that runs adds its own Python. 8 GB is a recommendation deduced from these figures, not a limit that was tested.

Belay suits courses of **up to 50 learners** very well, and up to 100 if the trainer has a recent computer. Beyond about 300 cells, it is better to split a notebook. The [Performance](#performance) section gives the measurements.

### Screen size

Width of the browser window, in pixels, at 100% zoom:

| Width | What you get |
|---|---|
| **1366 and more** | Ideal: everything is visible in the title bar, without a menu, and a line of code shows at least 106 characters with the sidebar open. |
| **1200** | Comfortable: 86 characters per line of code with the sidebar open. The theme and the language move into the "⋯" menu. |
| **800 to 1200** | Fine if you fold the sidebar (Ctrl+B) once the file is chosen: 76 to 125 characters. With the sidebar open, only 37 to 86 are left. |
| **600 to 800** | Minimum: 57 to 76 characters with the sidebar folded. With it open, there is just enough room to choose a file. |
| **Less than 600** | Not supported: the page stays 600 pixels wide and scrolls sideways. |

These widths are those the browser sees, after the scaling of Windows or macOS: a 1920-pixel screen set to 125% offers 1536 of them, and 1280 at 150%. Zooming in the browser reduces them in the same way. A longer course or learner name makes the menu appear a little earlier. Measured with the course name "Python pour la data science" and a 15-letter first name; to be measured again whenever the layout changes.

## Performance

Measured on 2 January 2027 with Chrome 159, on a computer with an Intel Core Ultra 7 165H processor and 63 GB of memory. The "slow computer" columns come from the same one, with the processor of the trainer's page slowed down four times by Chrome. The learners are simulated on the same computer, so these figures do not include the limits of a real network. [Performance tests](#performance-tests) explains how to run them again.

### Number of learners

All the learners type at the same time, 5 characters a second, without ever stopping, while the trainer types in a notebook shown live to all of them. The trainer's page follows the notebook of every learner. It is the worst case: a real course asks much less.

Both times below end when the character is visible on the trainer's screen:

- **The trainer types**: from the moment the trainer presses a key to the moment the character appears on their own screen. No network is involved.
- **A learner types**: from the moment the character is in the learner's notebook to the moment it appears on the trainer's screen. The browsers are on the same computer here, so **the time of the network comes on top**: a few milliseconds on a local network, often 20 to 50 over the Internet.

| Learners | The trainer types | The same, slow computer | A learner types | The same, slow computer |
|---|---|---|---|---|
| 12 | 13 ms | 28 ms | 10 ms | 17 ms |
| 20 | 11 ms | 30 ms | 14 ms | 18 ms |
| 50 | 12 ms | 36 ms | 11 ms | 21 ms |
| 100 | 13 ms | 49 ms | 11 ms | 72 ms |

These are medians. Most of the time is not computation: a screen is redrawn 60 times a second, so a character waits up to 17 ms for the next time. Below 50 ms, typing feels immediate.

On a slow computer, 100 learners who all type are too many: the trainer's page is busy almost all the time, and delays become irregular. One of the trainer's keys in twenty takes more than 0.2 seconds, one of the learners' more than 0.5, and an earlier run was slower still, with a median of 0.24 seconds for the trainer. It is late, but nothing is lost.

- **Going from one learner to another** in "See everyone's" takes 0.05 seconds with 100 learners (0.5 on a slow computer).
- **Learners** do not feel how many they are: each page only talks to the trainer's, and Python runs on their own computer.
- **Coming in**: when 50 learners join 50 others, they are all there with their files within 6 seconds (16 to 19 on a slow computer). If the trainer reloads the page, all 100 are back in 3 seconds (13 on a slow computer).
- **The first connection** freezes the trainer's page for 1.3 to 2.3 seconds, once: this is the time Chrome takes to start WebRTC.
- **The trainer's network** is what these tests do not measure. Each file is sent separately to each learner: distributing 10 MB to 50 learners means sending 500 MB. For large files, count on a good upload speed.

### Performance of a notebook

- **Opening**: from the click on the name of the notebook to its cells on screen. The notebook is already in the browser.
- **Typing**: from the moment a key is pressed in a cell to the moment the character appears on the same screen. No network is involved.

| Cells in the notebook | Opening | Typing | Opening, slow computer | Typing, slow computer |
|---|---|---|---|---|
| 10 | 0.03 s | 11 ms | 0.1 s | 24 ms |
| 50 | 0.06 s | 12 ms | 0.4 s | 32 ms |
| 100 | 0.1 s | 12 ms | 0.7 s | 39 ms |
| 300 | 0.3 s | 20 ms | 2.1 s | 68 ms |
| 600 | 0.7 s | 31 ms | 3.7 s | over 3 s: unusable |

- **The number of notebooks** hardly matters: with 200 notebooks of 30 cells in the course, a notebook still opens in 0.06 s and a key takes 15 ms.
- **Typing while Python runs** is not slowed down, even when it prints 20,000 lines or a million characters: 10 to 12 ms per key.

### Is anything ever lost?

The test makes the trainer and a learner type at the same time in the same cell, with a network delay of 150 ms in each direction, 1,200 keys in each of these five situations: on two different lines, with corrections, at the same place, while Python runs, and while the connection is cut. After each key, each page checks that what it has typed is still there.

Out of 6,000 keys, no character vanished or was replaced, and both pages were identical 0.2 seconds at most after the last key. After a cut, the connection came back in less than a second. In the tests with 12 to 100 learners, all the copies were identical at the end too.

### Python speed

In Belay, Python is compiled to WebAssembly ([Pyodide](https://pyodide.org)) and always uses **a single core**. Here is how many times slower it is than ordinary Python on the same computer, with the same code and the same versions of the libraries. 1 means the same speed, and less than 1 that Belay is faster.

| Operation | Ordinary Python on Linux, 1 core | On Windows, 1 core |
|---|---|---|
| **Pure Python**, 10 programs: loops, functions, objects, strings, dictionaries, exceptions, JSON, regular expressions… | 1.6 to 2.3 | 1.3 to 2.0 |
| **NumPy**, calculations on each element of an array | 0.9 to 2.2 | 0.6 to 1.7 |
| NumPy, random numbers | 2.3 | 2.0 |
| NumPy, sorting 3 million numbers | 12 | 10 |
| NumPy, product of two 900 × 900 matrices | 20 | 18 |
| NumPy, system of 900 linear equations | 11 | 10 |
| **pandas**, up to a million rows: filter, group, merge, sort, read a CSV, text columns, `apply` | 0.9 to 2.9 | 0.5 to 4.9 |
| **scikit-learn**, random forest, gradient boosting | 1.2 to 1.5 | 1.2 to 1.4 |
| scikit-learn, logistic regression, SVM | 1.9 to 3.4 | 2.6 to 3.4 |
| scikit-learn, PCA | 11 | 15 |

- **Pure Python** is about twice as slow as on Linux. Pyodide's documentation announces 3 to 5 times; this is what we measure with Python 3.14 in Chrome 159.
- **Why Belay is sometimes as fast, or faster**: operations on large arrays mostly wait for the memory, not for the processor. On Windows, ordinary Python also gives the memory back to the system after each large calculation, and asks for it again: the same NumPy calculation takes 20 ms, and 7 ms if it reuses its memory. Belay keeps its memory.
- **Why some operations are 10 to 20 times slower**: ordinary NumPy has sorting and linear algebra routines written for the vector instructions of the processor, which WebAssembly cannot use as well.

**With all the cores**, ordinary Python only goes faster where the library knows how to share the work, which is rarer than one may think. On this computer with 16 cores (22 threads), out of the 30 operations measured, three gain from it:

| Operation | Cores used by ordinary Python | Gain over 1 core | Belay slower than all the cores by |
|---|---|---|---|
| Random forest (`n_jobs=-1`) | 12 to 15 | 6 to 8 times | 9 to 10 times |
| Matrix product | 15 to 21 | 2 to 3 times | 45 to 50 times |
| Gradient boosting | 10 to 15 | 1.3 to 1.4 times | 1.5 to 2 times |

The gain stays below the number of cores because only 6 of them are fast ones, and because sharing the work has a cost. Everything else, pure Python, pandas, logistic regression, SVM or PCA, runs at about the same speed on one core as on all of them, and the linear system even gets slower.

For the exercises of a course, the difference is rarely noticeable. Belay is not made for long computations.

## Using Belay

### Sharing

- **Two ways of sharing.** "Show live" lets the learners follow a file of the trainer, read only, and each of them keeps a synchronised copy, which can be read without the trainer. "Distribute" gives each one their own copy, which they and the trainer can edit. Stopping the live view leaves the copies in place; "Withdraw from the learners" erases them.
- **Choosing what to share.** "Distribute" and "Live", above the notebooks, show how many files are shared that way right now, and open a checklist of the whole course, folder by folder. In "Distribute", what the learners already have, up to date, is greyed out. Only what is ticked is sent: a notebook leaves without the other files of its folder unless they are ticked too.
- **Following the learners.** "See everyone's", in the "⋯" menu of a file in the "Notebooks" tab, shows that same file for each learner, one tab each, which the trainer can edit and run. "See all", in the "Learners" tab, shows the file each one has open, and follows the learner when they open another, except while the trainer is typing in the one on screen: clicking the learner's tab again is then enough. For a learner who is away, it is the last known file. Each tab comes back to the place in the file where it was left. A tab signals a request for help or an error.
- **Requests.** Requests for help and requests to come in show up under the tabs of the sidebar, whichever one is open. The "Learners" tab shows how many are connected and how many are calling; a learner who has just left moves to the top of the list. The trainer, and only the trainer, can change a learner's name, with a double-click or F2. The bin next to the name removes a learner, after confirmation.
- **Evaluation.** A text file imported by the trainer, when creating the course or with "Add an evaluation…" in the top bar. Each learner opens it with the "Evaluate the course" button. The answers reach the trainer as they are typed and stay there, even if the learner leaves. "See the evaluations" gathers them in a zip; next to it are the number of evaluations filled in (hover to see who has filled it in and who has not) and the "⋯" menu to open, replace or delete the file. Only limit, for lack of a server: what is written while the trainer is not connected only arrives if the learner reopens the page while the trainer is there.

### Files

- **Preconfigured course.** "Create a preconfigured course" prepares `EspaceProf` (`notebook_prof.ipynb`, shown live to the learners), `EspaceFormation` and `Exos`. A page then offers to import the exercise folder, a file of course examples (distributed in `EspaceFormation`) and the evaluation file, all optional.
- **Add.** The same button and the same menu for the trainer and the learner, to create a notebook, a Python file, a text file or a folder, or to import. The name and the folder are chosen in the same window.
- **All files follow the same rules**, whatever their type, whether imported, added or written by Python: same folders, same menu, same distribution, same live view, same archives (100 MB per file at most). Only opening differs: a click shows the file in its editor (notebook, `.py`, text or image) and downloads what Belay cannot display, a `.parquet` or an `.xlsx` for instance. A `.csv` has one colour per column. Beyond 20 MB, Belay asks whether to open a text or to download it. The encoding of a text (Excel's Windows-1252 for instance) and its line endings are kept.
- **Folders.** The tree of an imported folder is kept, empty folders included (except in Firefox, which does not report them). Renamed in Belay or not, a notebook stays linked to its original file: importing the same folder again offers to replace the notebooks that have changed on the disk.
- **What learners add** stays with them: they store it where they like, and can rename, move and delete what they have created or imported, never what the trainer has given them. Deleting is final, after confirmation. While they are connected, the trainer sees all of it in the "Learners" tab and can open or download it. An import never replaces anything: with the same name and a different content, the new file gets "(2)".
- **Downloading.** The download icon of each tab lists the files by folder, all ticked, and puts the selection in a zip, outputs included.

### Python

- **Notebooks** have the usual Jupyter shortcuts (press H for the list) and LaTeX. Each one has its own IPython, which starts at the first run.
- **Completion** suggests names, documentation and signatures while you type, before Python has started and during a computation too. When Python is free, it adds what only it knows: columns of a DataFrame, keys, variables and files.
- **Formatting** tidies up the code of a cell with the "Format" button or with F in command mode. Running a cell never changes its text. Invalid code is left as it is; `%` and `!` commands and the final `;` are kept.
- **Files of the course.** Python sees them under `/formation`, and starts in the folder of the notebook. What it writes is stored where it writes it: next to the notebook or the script, or at the path given to `open`. If it rewrites a file, the editor shows the new content; if it deletes it, the file disappears, unless it is distributed, shown live or comes from the trainer.
- **Python files.** A `.py` opens as in VS Code: the editor, and a terminal below. Running it (Ctrl+Enter) writes `python a.py` in that terminal. A file or a notebook can import the other `.py` files of its folder; a module that has changed is read again at the next run or, in a notebook, when its `import` is run again.
- **Terminal.** One per `.py` file, opened in the folder of the file; none under the notebooks. It is a small shell of Belay's own, not a Linux:
  - Python: `python a.py [arguments]`, `python -i a.py`, `python`, `ipython` (with `%run`), `python --version`, `pip install`, `pip list`;
  - files: `cd`, `pwd`, `ls`, `tree`, `cat`, `head`, `tail`, `wc`, `grep`, `mkdir`, `touch`, `cp`, `mv`, `rm`, `echo`;
  - terminal: `clear`, `history`, `help`, `exit`, Ctrl+C, Ctrl+D, Ctrl+L, ↑ ↓ and Tab.

  Wildcards (`*.csv`) and quotes are accepted; pipes, redirections, variables and command chaining are not, and the terminal says so. These commands act on the files of the course, with the same protections as the menus. `rm` asks for confirmation, `rm -f` does not. Each `python a.py` starts from a fresh Python; the `python` and `ipython` interpreters keep their variables until `exit`. A figure is displayed with `plt.show()`. The trainer sees a learner's terminal and can type in it, and a file shown live also shows its own, read only.

### The page

- **Reloading** changes nothing on screen: tab, open file, position in the file, cursor and folded folders are found again, even from one day to the next. A large file waits for a click before reopening. Python itself starts afresh.
- **Language.** The flag, at the right of the title bar, switches between French and English without reloading the page: Python keeps its variables. Belay is in French on the first visit; the choice is then remembered in that browser. When preparing a preconfigured course, the trainer can choose English for all the learners. Python and the terminal are always in English.
- **Theme.** The switch next to the flag goes from light to dark. Everyone has their own, remembered in their browser. A figure keeps its white background.
- **Title bar.** Always on a single line: when the window is too narrow to show everything, the theme and the language move into a "⋯" menu, then the texts get shorter, then they become icons with a tooltip.
- **Automatic backup.** In Chrome (Firefox does not allow it: Belay works there, with a warning), a switch writes the courses to a folder on the disk, chosen once and for all. Every 10 seconds, only what has changed is written again. A course erased from the browser reappears on the home page, and "Recover lost courses" brings back all the missing ones at once, from another folder if need be. Deleting a course in Belay deletes its backup.
- **Offline.** The application and the Python environment are kept in the browser for the next visits.

## Privacy

- The published site contains only the application. Your notebooks are in your browser and in those of the learners you send them to.
- The invitation link alone gives nothing. Until the trainer has clicked "Accept", the learner only sees a waiting page: no course name, no list, no file, and nothing is downloaded.
- A file only goes to the learners accepted by the trainer, and only if it is shown live or distributed.
- Learners never connect to one another, and cannot see one another.
- A learner who has been removed receives nothing more and their page closes, right away or at their next connection. Nothing is erased in their browser: with the red "Ask for access again" pill, or by reloading the page, they send a new request and, if accepted, find everything as it was.
- A learner who has already been accepted comes back to the course without a new request, from the same browser.
- The invitation link contains the public identity of the trainer: a learner ignores any other peer.
- The backup folder contains the notebooks, the work of the learners, and what it takes to pass for the trainer. Do not share it.
- HTML outputs are displayed without running any script.

## Differences from Jupyter

An IPython kernel in the browser, so no threads, no `ipywidgets`, no external programs and no access to the computer's disk. `input()` works, and the trainer can answer it remotely. `!ls`, `!cat`, `!head`, `!grep`, `!cp`… are rewritten in Python, without pipes or redirections. `%pip list`, `%pip install` and most other magic commands work. With polars, Parquet requires `use_pyarrow=True`: the version shipped with Pyodide cannot read it on its own. `pd.read_csv("https://…")` works if the site allows it (CORS), which GitHub does.

## Projects Belay is built on

Belay would not exist without these open source projects.

| Project | Role in Belay | Licence |
|---|---|---|
| [Pyodide](https://pyodide.org) | Python in the browser | MPL 2.0 |
| [IPython](https://ipython.org) | Running the notebooks | BSD |
| [NumPy](https://numpy.org), [pandas](https://pandas.pydata.org), [scikit-learn](https://scikit-learn.org), [seaborn](https://seaborn.pydata.org) | Python libraries provided from the start | BSD |
| [Matplotlib](https://matplotlib.org) | Figures | Matplotlib licence (PSF type) |
| [Apache Arrow](https://arrow.apache.org) | Parquet files | Apache 2.0 |
| [micropip](https://github.com/pyodide/micropip), [pyodide-http](https://github.com/koenvo/pyodide-http) | Installing libraries, access to the web from Python | MPL 2.0, MIT |
| [Yjs](https://yjs.dev) | Real-time collaboration | MIT |
| [Trystero](https://github.com/dmotz/trystero) | Direct link between browsers | MIT |
| [CodeMirror](https://codemirror.net) | Code editor | MIT |
| [basedpyright](https://docs.basedpyright.com), based on [Pyright](https://github.com/microsoft/pyright) | Completion | MIT |
| [pandas-stubs](https://github.com/pandas-dev/pandas-stubs) | Completion for pandas | BSD |
| [Ruff](https://docs.astral.sh/ruff) | Code formatting | MIT |
| [KaTeX](https://katex.org) | Mathematical formulas | MIT |
| [marked](https://marked.js.org) | Markdown texts | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Protection against dangerous HTML | Apache 2.0 or MPL 2.0 |
| [Figtree](https://github.com/erikdkennedy/figtree) | Font of the interface | OFL 1.1 |

The JavaScript libraries and the font are copied into `vendor/`, with their licences (`vendor/LICENSES.txt`); `vendor/build/README.md` explains how to rebuild them. Python, its libraries, basedpyright and Ruff are downloaded by the browser from jsDelivr and PyPI.

## Licence

Belay is distributed under the [MIT licence](LICENSE): you can use it, modify it and redistribute it, including commercially, as long as you keep the copyright notice. The projects above keep their own licences.

---

# For developers

Belay is plain JavaScript, without a framework and without a build step: the browser loads the files of this repository as they are. Only the third-party libraries are bundled, in `vendor/`. Publishing it means copying the repository to a static HTTPS host: GitHub Pages serves the `main` branch.

## Run it locally

To change Belay, or to try it from a copy of this repository:

    python serve.py

Open http://localhost:8000 and create a course. To play a learner on the same computer, open the invitation link in a private window **of the same browser**.

`serve.py` is only for local trials: once Belay is published on a static HTTPS host, there is nothing to run.

### Two browsers behind the same router

Between Chrome and Firefox on the same computer, the connection may fail. Browsers hide their local address (a name in `.local`), and many routers do not send back inside the traffic addressed to their own public address. For a trial, set `media.peerconnection.ice.obfuscate_host_addresses` to `false` in Firefox's `about:config`.

## Architecture

```mermaid
flowchart LR
  subgraph T["Trainer's browser"]
    TP["Page<br>teacher.js"] <--> TW["Python<br>Web Workers"]
    TP <--> TS[("IndexedDB")]
    TP --> TD["Backup folder<br>on the disk"]
  end
  subgraph L1["Learner's browser"]
    LP["Page<br>learner.js"] <--> LW["Python<br>Web Workers"]
    LP <--> LS[("IndexedDB")]
  end
  subgraph L2["Another learner"]
    LQ["Page<br>learner.js"]
  end
  TP <== "WebRTC" ==> LP
  TP <== "WebRTC" ==> LQ
  R(["Public Nostr relays"]) -. "introduce the browsers" .- TP
  R -.- LP
  R -.- LQ
```

There is no server of our own. Each browser stores its own files and runs its own Python, and the trainer's page is the centre of a star. Five ideas explain most of the code.

### 1. One page, two roles

`index.html` loads `app/main.js`, which reads the address:

| Address | Page |
|---|---|
| no `#` | Home page: list of the courses, creation, backup |
| `#prof=<course>` | Trainer's page: `startTeacher` in `app/teacher.js` |
| `#j=<course>.<secret>.<trainer>[.en]` | Learner's page: `startLearner` in `app/learner.js`. This is the invitation link; `.en` opens it in English |

At the first visit, `main.js` also registers the service worker (`sw.js`) and reloads the page once. The service worker adds the isolation headers (COOP and COEP) that GitHub Pages cannot send. Without them, the browser refuses `SharedArrayBuffer`, which Belay needs to stop a computation and to answer `input()`. A lock prevents the same course from being open in two tabs.

### 2. Every file is a document

Each file of a course, whatever its type, is a [Yjs](https://yjs.dev) document, described in `app/notebook.js`: cells for a notebook, a text, a text with a terminal for a `.py`. Yjs merges simultaneous edits without a conflict, which is why two people can type in the same cell. Everything else (image, Parquet, Excel…) is a document that only holds the hash and the size of its content; the bytes are kept apart, by hash, in `Blobs` (`app/files.js`).

The screen never changes a file directly: an editor or Python changes the document, and the document updates the screen, the disk and the other browser. Outputs, the state of a cell and the text of a terminal are in the document too: this is how the trainer sees them on a learner's side.

Each document has a name, used for storage and for synchronisation:

| Stored by | Name in IndexedDB | Content | Shared as |
|---|---|---|---|
| Trainer | `belay/<course>/prof/<file>` | The trainer's own file | `live/<file>` if shown live, read only |
| Trainer | `belay/<course>/sent/<file>` | The version that was distributed, frozen | not shared; sent in a `give` message |
| Trainer | `belay/<course>/u/<learner>/<file>` | Copy of a learner's file | `u/<learner>/<file>`, both can write |
| Learner | `belay/<course>/own/<file>` | The learner's own file | `u/<learner>/<file>`, both can write |
| Learner | `belay/<course>/live/<file>` | Copy of a file shown live | `live/<file>`, read only |

`app/store.js` opens and saves these documents. IndexedDB writes with a delay, and a page that closes would lose the last keystrokes: they are also noted in `localStorage`, which writes at once, and replayed at the next opening. The rest of a course (title, folders, list of files, learners) is a single object in `localStorage`, `belay:prof:<course>` or `belay:learner:<course>`.

### 3. The link between the browsers

`app/link.js` is the only way to the network. It uses [Trystero](https://github.com/dmotz/trystero): public Nostr relays introduce the browsers to one another, with encrypted messages, then everything goes through a direct WebRTC connection. The trainer is an active peer and the learners are passive ones: two passive peers never connect to each other.

Every message goes through the `allowed` filter: nothing leaves for someone who has not been accepted, except a refusal. Three channels share the connection:

- `sync`: changes to the documents and positions of the cursors. On connecting, each side asks for what it is missing (`pull`), then only the changes travel.
- `file`: the bytes of a content, requested by its hash.
- `ctl`: small messages, `{t: 'name', …}`, handled by `onControl` in `teacher.js` and `learner.js`:

| Learner → trainer | | Trainer → learner | |
|---|---|---|---|
| `hello` | I am here, this is my name | `welcome`, `refused` | accepted, with the course title; or not |
| `notebooks` | list of my files | `manifest` | what is distributed, folders, what is withdrawn |
| `want` | send me this distributed file | `give` | its content |
| `want-file`, `no-file` | send me this content; I do not have it | `want-file`, `no-file` | the same, the other way round |
| `status` | state of the Python of a file | `live` | files shown live, and those withdrawn |
| `where` | file and cell on screen | `pull` | synchronise this file |
| `hand` | request for help | `helped` | request closed |
| `answered` | answer of Python for the completion | `ask` | question for the completion |
| | | `run`, `interrupt`, `restart`, `answer` | commands for the learner's Python; answer to `input()` |
| | | `name` | new name of the learner |

The learner asks for a distributed file only if theirs is missing or older than the one in the manifest. If they had changed it, their version goes to the archives rather than being overwritten.

### 4. Python runs in workers

The Python of a learner's notebook always runs at the learner's: when the trainer runs a cell in it, the page sends a `run` message and the outputs come back with the document.

From a cell to its result:

1. `app/view.js` calls `run` on the kernel of the notebook (`app/kernel.js`), which queues the cells.
2. At the first run, `app/process.js` starts a Web Worker (`app/kernel-worker.js`), which loads [Pyodide](https://pyodide.org), then `app/base.py` and `app/kernel.py`. There is one worker per notebook that has been run.
3. `FileTree` (`app/files.js`) gives the worker the files of the course that have changed, and the cell runs.
4. The outputs arrive in messages, and are written to the document at most every 120 ms. `app/outputs.js` displays them.
5. At the end, the files that Python has written or deleted go back to the page, which stores them as documents.

The terminal of a `.py` (`app/terminal.js`) uses the same `Process` class, with a fresh Python for each `python a.py`; one is prepared in advance so that it starts at once. The shell commands (`app/shell.js`) do not use Python at all.

A stop request and the answer to `input()` go through shared memory, because a worker that is computing does not read its messages. The signal is sent again until Python acknowledges it, as it is sometimes lost.

Completion has two sources: the analysis of the text, by Pyright in its own worker (`app/analyzer.js`), which works even when Python is busy, and the live variables, asked of Python when it is free (`app/complete.py`), without running anything.

### 5. What is on screen

Both roles share the same pieces: `Workspace` (`app/workspace.js`) shows the open file, with an editor from `app/view.js` or an image from `app/open.js`, and `app/ui.js` provides the sidebar tabs, menus and windows. `teacher.js` and `learner.js` hold the state of their page and redraw the sidebar, as a whole, with their `draw` function. Elements are created with `h('button', {…}, …)` (`app/dom.js`).

Three rules for changing the interface:

- **Texts** are written in both languages, side by side: `t('Ouvrir', 'Open')` (`app/lang.js`). Always change both together.
- **Colours** are all at the top of `app/style.css`, each with its two values, `light-dark(light, dark)`.
- **What is remembered on reload** goes through `screenMemory` (`app/ui.js`).

## Folders and files

```text
index.html      the only page: loads the styles and app/main.js
sw.js           service worker: isolation headers, cache, offline use
serve.py        small web server for local trials, never used online
app/            the application
tests/          the tests, which drive a real browser
tests/bench/    the performance tests
vendor/         third-party libraries and fonts, ready to use
vendor/build/   what it takes to rebuild them
CLAUDE.md       design decisions and pitfalls, in French, for working with Claude Code
.nojekyll       tells GitHub Pages to publish the files as they are
```

### `app/`: the application

**Start and roles**

| File | Role |
|---|---|
| `main.js` | Entry point: reads the address, shows the home page, creates, deletes and opens the courses |
| `teacher.js` | The trainer's page: files, distribution, live view, learners, requests, evaluations |
| `learner.js` | The learner's page: entrance, waiting page, received files, files shown live, archives, request for help |
| `setup.js` | Preparation of a preconfigured course: exercises, examples, evaluation, language |
| `template.js` | Folders and first notebooks of a preconfigured course |
| `config.js` | Deployment settings: relays, TURN server, versions of what is downloaded |

**Files, storage and network**

| File | Role |
|---|---|
| `notebook.js` | What a document holds for each type of file; import and export of `.ipynb`, encodings |
| `store.js` | Saves the documents in IndexedDB without losing the last keystrokes |
| `files.js` | `Blobs`, the contents stored by hash, and `FileTree`, the folders as Python sees them |
| `link.js` | Link between the browsers: who may receive what, synchronisation of the documents |
| `backup.js` | Automatic backup to a folder on the disk, and recovery of lost courses |
| `zip.js` | Creates the zip archives; file names that are valid and unique |

**Python**

| File | Role |
|---|---|
| `kernel.js` | The Python of a notebook: queue of cells, outputs written to the document |
| `terminal.js` | The terminal of a `.py`: reads the line, starts the Pythons, writes the outputs to the document |
| `shell.js` | The commands of the terminal (`ls`, `cp`, `grep`…), on the files of the course |
| `process.js` | A Python worker seen from the page: files, stop, `input()`, questions |
| `kernel-worker.js` | The worker itself: loads Pyodide and the libraries, runs the code |
| `base.py` | Common to all the Pythons: outputs, files, `input()`, stop, `time.sleep` |
| `kernel.py` | IPython for the notebooks and the `ipython` command; `!ls`, `%pip`… |
| `process.py` | Plain Python for the terminal: `python a.py` and the `>>>` interpreter |
| `preload.js` | Downloads the Python environment in advance, for later and for offline use; `pip list` |

**Editors and display**

| File | Role |
|---|---|
| `workspace.js` | Main area: title, buttons and state of the open file, whatever its type |
| `view.js` | The editors: notebook and its cells, Python file, text file; keyboard shortcuts |
| `terminal-view.js` | The terminal on screen |
| `open.js` | What a click on a file does: show it or download it; images |
| `outputs.js` | Display of the outputs: text, errors, figures, HTML tables, without running any script |
| `markdown.js` | Text cells: Markdown and LaTeX formulas, cleaned of anything dangerous |
| `highlight.js`, `csv.js` | Settings of the code editor and its colours; coloured columns of a `.csv` |
| `complete.js`, `complete.py` | Completion, documentation and signatures; what only Python knows |
| `analyzer.js`, `analyzer-worker.js` | Talks to Pyright, the code analysis; the worker that runs it |
| `format.js` | Formatting of the code with Ruff |

**Interface**

| File | Role |
|---|---|
| `ui.js` | Menus, windows, file pickers, icons, sidebar tabs, memory of the screen |
| `bar.js` | Title bar: measures the room left and shortens its items step by step |
| `everyone.js` | The learners' tabs in "See everyone's" and "See all" |
| `lang.js` | The two languages: `t`, and the flag that switches the page on the spot |
| `theme.js` | Light and dark themes |
| `dom.js` | Small tools: create an element, download, group frequent calls |
| `style.css` | All the styles, with the colours at the top |

### `vendor/`: the libraries

| File | Role |
|---|---|
| `belay-vendor.js` | Yjs, Trystero, CodeMirror, KaTeX, marked and DOMPurify, bundled in one file. Generated: never edit it |
| `LICENSES.txt`, `belay-vendor.js.LEGAL.txt` | Their licences |
| `katex/`, `figtree/` | Styles and fonts of the formulas; font of the interface |
| `build/entry.js` | List of what Belay takes from these libraries |
| `build/package.json`, `package-lock.json` | Their versions |

[`vendor/build/README.md`](vendor/build/README.md) explains how to rebuild the bundle. Pyodide, the Python libraries, Pyright and Ruff are not here: the browser downloads them, at the versions given in `app/config.js`.

### `tests/`: the tests

| File | Role |
|---|---|
| `test_*.py` | One suite per subject; the first line of each says what it checks |
| `common.py` | What they share: local server, browser, simulated file pickers, usual actions |
| `contrast.py` | Measures the contrast of every text on the page, for the themes |
| `language.py` | Checks the texts and the comments in the code, without a browser |
| `chrome_profile.cjs` | On Windows, prevents the tests from locking the account ([see below](#tests)) |
| `bench/` | [Performance tests](#performance-tests) |

## Settings

`app/config.js`: relays, TURN server, versions of Pyodide, Pyright and Ruff, preloaded libraries. TURN credentials written in this file are public if the site is.

## Tests

They drive Chrome and go through the real public relays. To run one, or all of them:

    uv run --with playwright python tests/test_kernel.py
    for t in tests/test_*.py; do uv run --with playwright python $t || echo "FAILED $t"; done

To test the published site rather than the local copy, give its address in the `BELAY_URL` variable. `python tests/language.py` checks, without a browser, that every text of the interface exists in both languages and that the comments are in English.

On Windows, each new Chrome profile checks once whether the Windows account has an empty password. Windows counts this as a failed sign-in, and enough of them in a few minutes can lock the account. Every test starts from a new profile, so `tests/chrome_profile.cjs` notes in these temporary profiles that the check is already done. It touches neither your usual Chrome profile nor anything the tests measure.

### Performance tests

To be run again after each significant change, on a computer that is doing nothing else. The first three print their results under those of the previous run on the same computer, and add them to `tests/bench/results.jsonl`.

    uv run --with playwright --with websockets --with psutil python tests/bench/learners.py
    uv run --with playwright --with websockets --with psutil python tests/bench/notebooks.py
    uv run --with playwright --with websockets --with psutil python tests/bench/sync.py
    uv run --with playwright python tests/bench/speed.py

- `learners.py`: 12, 20, 50, then 100 learners who all type at once; load and reactivity of the trainer's page, delays in both directions, comparison of all the copies at the end.
- `notebooks.py`: notebooks of 10 to 600 cells, courses of 10 to 200 notebooks, and typing while Python computes or prints a lot.
- `sync.py`: the trainer and a learner typing in the same cell, with a slow network and connection cuts; each page checks after every key that nothing it typed has vanished.
- `speed.py`: the same Python code in Belay and in ordinary Python, on one core then on all of them, with the number of cores really used. `speed_code.py` holds the operations, and also runs alone: this is how the Linux column was measured, in WSL on the same computer.

`SLOW=4` slows down the processor four times for the trainer's page (Chrome's own throttling), to imitate an old or entry-level computer; Python, which runs in a worker, is not slowed down. `SAVE=0` leaves the results file alone. The learners are simulated (`tests/bench/learner.js`), but their link and their documents are the real ones. They find the trainer through a local relay, so as not to load the public ones.
