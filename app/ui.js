// Menus, dialogues et sélection de fichiers. Ils vivent hors de la barre latérale, qui est redessinée souvent.
import {h, download} from './dom.js'
import {sizeText} from './files.js'
import {keepExtension, withExtension} from './notebook.js'

/** Le nœud de corde de Belay ; le même dessin sert d'icône d'onglet dans index.html. */
export const logo = () => h('span', {className: 'logo', ariaHidden: 'true', innerHTML: '<svg viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#3550e0"/><g fill="none" stroke-width="3.400" stroke-linecap="round"><path d="M10 26c0-8 12-8 12-15a6 6 0 0 0-12 0" stroke="#fff"/><path d="M10 11c0 7 12 7 12 15" stroke="#3550e0" stroke-width="7"/><path d="M10 11c0 7 12 7 12 15" stroke="#ff9a6e"/></g></svg>'})

const LOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
export const lock = () => h('span', {className: 'lock', role: 'img', ariaLabel: 'Lecture seule', title: 'Lecture seule', innerHTML: LOCK})

/**
 * Menu contextuel sous un bouton. items : [libellé, action, danger, explication, {mark, tag}] ; les valeurs fausses sont ignorées.
 * Un texte seul sert de titre, un texte vide de séparation. mark : pictogramme de MARKS ; tag : mot affiché à droite.
 */
export function menu(button, items) {
  const el = h('div', {className: 'menu', popover: 'auto', role: 'menu'},
    items.filter(i => i || i === '').map(item => {
      if (item === '') return h('hr')
      if (typeof item === 'string') return h('p', {role: 'presentation'}, item)
      const [label, action, danger, hint, {mark, tag} = {}] = item
      return h('button', {role: 'menuitem', className: [danger && 'danger', mark && 'marked'].filter(Boolean).join(' '), ariaLabel: label, ariaDescription: hint, onclick: () => (el.hidePopover(), action())},
        mark && h('span', {className: 'mark ' + mark, ariaHidden: 'true', innerHTML: MARKS[mark]}), mark ? h('span', {}, label) : label, tag && h('code', {}, tag), hint && h('small', {}, hint))
    }))
  el.addEventListener('toggle', e => e.newState === 'closed' && el.remove())
  el.addEventListener('keydown', e => {
    const step = {ArrowDown: 1, ArrowUp: -1}[e.key]
    if (!step) return
    e.preventDefault()
    const all = [...el.querySelectorAll('button')]
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus()
  })
  document.body.append(el)
  el.showPopover()
  const b = button.getBoundingClientRect(), m = el.getBoundingClientRect()
  el.style.left = Math.max(8, Math.min(b.left, innerWidth - m.width - 8)) + 'px'
  el.style.top = Math.max(8, b.bottom + m.height + 12 > innerHeight ? b.top - m.height - 4 : b.bottom + 4) + 'px'
  el.querySelector('button')?.focus()
}

/** Contenu du menu « Ajouter », le même pour le formateur et l'apprenant. add : {create(genre), folder(), files(), directory()} ; here : depuis le menu d'un répertoire. */
export function addItems(add, here = false) {
  const end = here ? ' ici…' : '…'
  const item = (label, action, mark, tag) => [label + end, action, false, null, {mark, tag}]
  return [
    'Créer',
    item('Nouveau notebook', () => add.create('notebook'), 'notebook', '.ipynb'),
    item('Nouveau fichier Python', () => add.create('script'), 'script', '.py'),
    item('Nouveau fichier texte', () => add.create('text'), 'text', '.txt'),
    item('Nouveau répertoire', add.folder, 'directory'),
    'Importer',
    item('Importer des fichiers', add.files, 'import-files'),
    item('Importer un répertoire', add.directory, 'import-directory')
  ]
}
export const addButton = (onclick, title) => h('button', {className: 'add', onclick, title}, 'Ajouter')

const KINDS = {
  notebook: {question: 'Nom du notebook', proposal: k => `Notebook ${k}`, extension: '.ipynb'},
  script: {question: 'Nom du fichier Python', proposal: k => `script${k > 1 ? k : ''}.py`, extension: '.py', content: {text: '', script: true}},
  text: {question: 'Nom du fichier texte', proposal: k => `notes${k > 1 ? k : ''}.txt`, extension: '.txt', content: {text: ''}}
}
/**
 * Demande où ranger un fichier ou un répertoire, et son nom si `suggest` est donnée ; rend {name, place}, ou null si annulé.
 * places : [{id, name}], name à null pour la racine ; s'il n'y en a qu'une, elle n'est pas demandée. suggest(place) : nom proposé, qui suit le répertoire coché tant qu'on n'a rien écrit.
 */
export function askWhere(title, submit, places, initial, suggest) {
  let place = places.find(p => p.id === initial) ?? places[0]
  const input = suggest && h('input', {value: suggest(place), required: true, maxLength: 120, pattern: '.*\\S.*', ariaLabel: title, autofocus: true})
  let proposed = input?.value
  const choose = p => () => {
    place = p
    if (input && input.value === proposed) input.value = proposed = suggest(p)
  }
  const answer = dialog(title, submit, [input, places.length > 1 && h('fieldset', {className: 'places'}, h('legend', {}, 'Répertoire'),
    h('div', {className: 'checklist'}, places.map(p => h('label', {}, h('input', {type: 'radio', name: 'place', checked: p === place, onchange: choose(p)}),
      p.name !== null && icon('folder'), h('span', {className: 'label', title: p.name}, p.name ?? 'Racine'), p.name === null && h('small', {}, 'hors des répertoires')))))], () => ({name: input?.value.trim(), place}))
  input?.select()
  document.querySelector('.places :checked')?.scrollIntoView({block: 'nearest'})
  return answer
}

/** Demande le nom d'un nouveau document, unique dans son répertoire, et ce répertoire ; rend {title, content, place}, ou null si annulé. */
export async function askNew(kind, tree, places, initial) {
  const {question, proposal, extension, content} = KINDS[kind]
  const file = name => (kind === 'text' ? keepExtension(name.replaceAll('/', '-'), extension) : withExtension(name.replaceAll('/', '-'), extension)) // « ventes.csv » est aussi un fichier texte
  const asked = await askWhere(question, 'Créer', places, initial, ({name}) => {
    let k = 1
    while (tree.freeName(name, file(proposal(k))) !== file(proposal(k))) k++
    return proposal(k)
  })
  if (!asked) return null
  const free = tree.freeName(asked.place.name, file(asked.name))
  return {title: kind === 'notebook' ? free.slice(0, -extension.length) : free, content, place: asked.place}
}

/** Choisit des fichiers, puis le répertoire où les ranger ; null si annulé. */
export async function askFiles(places, initial) {
  const files = await pickFiles()
  if (!files.length) return null
  const asked = places.length > 1 ? await askWhere(files.length > 1 ? `Importer ${files.length} fichiers` : `Importer « ${files[0].name} »`, 'Importer', places, initial) : {place: places[0]}
  return asked && {files, place: asked.place}
}

function dialog(title, submit, content, read) {
  return new Promise(resolve => {
    let result = null
    const el = h('dialog', {className: 'dialog', ariaLabel: title},
      h('form', {method: 'dialog', onsubmit: () => (result = read())},
        h('h2', {}, title), ...[content].flat(),
        h('div', {className: 'row dialog-actions'},
          h('button', {type: 'button', onclick: () => el.close()}, 'Annuler'),
          submit instanceof Node ? submit : h('button', {className: 'primary'}, submit))))
    el.addEventListener('close', () => (el.remove(), resolve(result)))
    document.body.append(el)
    el.showModal()
  })
}

/** Un gros fichier : 'open', 'download', ou null si annulé. */
export function askLarge(name, size) {
  let answer = null
  const pick = value => () => (answer = value)
  const buttons = document.createDocumentFragment()
  buttons.append(h('button', {onclick: pick('download')}, 'Télécharger'), h('button', {className: 'primary', autofocus: true, onclick: pick('open')}, 'Ouvrir dans l’éditeur'))
  return dialog(`« ${name} » est un grand fichier`, buttons,
    h('p', {}, `Il fait ${sizeText(size)}. Vous pouvez l’ouvrir dans l’éditeur, mais cela risque d’être lent, ou le télécharger pour le regarder en dehors de Belay.`), () => answer)
}

/** Demande un nom ; null si annulé. */
export function askName(title, value = '', submit = 'Enregistrer') {
  const input = h('input', {value, required: true, maxLength: 120, pattern: '.*\\S.*', ariaLabel: title, autofocus: true})
  const answer = dialog(title, submit, input, () => input.value.trim())
  input.select()
  return answer
}

/** Remplace un bouton par un champ de saisie, sur place. onDone(nom) reçoit null si rien ne change. */
export function editInPlace(button, value, onDone, maxLength = 120) {
  const input = h('input', {className: 'rename', value, maxLength, ariaLabel: 'Nouveau nom'})
  let open = true
  const finish = name => {
    if (!open) return
    open = false
    onDone(name && name !== value ? name : null)
  }
  input.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.key === 'Enter') finish(input.value.trim())
    if (e.key === 'Escape') finish(null)
  })
  input.addEventListener('blur', () => finish(input.value.trim()))
  // Seul le nom devient modifiable : la ligne garde sa place, sa taille et ses icônes.
  const row = h('div')
  for (const {name, value} of button.attributes) if (name !== 'title') row.setAttribute(name, value)
  row.append(...button.childNodes)
  row.querySelector('.label').replaceWith(input)
  button.replaceWith(row)
  input.focus()
  input.select()
}

/**
 * Renommage dans la barre de gauche, par un double-clic ou F2 sur un élément qui porte data-rename.
 * Rend (id, action, undo) => gestionnaire de clic : le premier clic agit et redessine la barre, on reconnaît donc le double-clic nous-mêmes.
 */
export function renameOnClick(sidebar, rename) {
  let last = {}
  sidebar.addEventListener('keydown', e => {
    const id = e.key === 'F2' && e.target.closest('[data-rename]')?.dataset.rename
    if (id) e.preventDefault(), rename(id)
  })
  return (id, action, undo) => e => {
    const double = e.detail > 0 && last.id === id && e.timeStamp - last.time < 450
    last = double ? {} : {id, time: e.timeStamp}
    if (double) undo?.(), rename(id)
    else action()
  }
}

/** Liste à cocher. items : [{id, label, hint, checked, group}], ceux d'un même group (répertoire) à la suite ; locked : coché et figé, pour information, absent du résultat ; empty : texte d'un répertoire sans rien à cocher ; needed : il faut cocher quelque chose ; rend l'ensemble des id cochés, ou null si annulé. */
export function choose(title, submit, explanation, items, {needed = false} = {}) {
  const boxes = items.map(i => h('input', {type: 'checkbox', checked: i.checked || i.locked, disabled: i.locked, value: i.id}))
  const free = boxes.filter((_, k) => !items[k].locked && !items[k].empty)
  const send = h('button', {className: 'primary'}, submit)
  const count = h('small', {})
  const all = h('input', {type: 'checkbox', onchange: () => {
    for (const b of free) b.checked = all.checked
    refresh()
  }})
  // Cocher un répertoire coche aussi ses sous-répertoires.
  const groups = new Map([...new Set(items.map(i => i.group ?? null))].filter(g => g !== null).map(g => {
    const inside = (_, k) => ((items[k].group ?? '') + '/').startsWith(g + '/')
    const members = boxes.filter(inside).filter(b => free.includes(b))
    const done = !members.length && items.filter(inside).every(i => i.locked)
    return [g, {members, box: h('input', {type: 'checkbox', checked: done, disabled: !members.length, ariaLabel: `Répertoire ${g}`, onchange: e => members.forEach(b => (b.checked = e.target.checked))})}]
  }))
  const refresh = () => {
    for (const {members, box} of groups.values()) {
      if (!members.length) continue
      const on = members.filter(b => b.checked).length
      box.checked = on === members.length
      box.indeterminate = on > 0 && on < members.length
    }
    const n = free.filter(b => b.checked).length
    all.checked = n === free.length
    all.indeterminate = n > 0 && n < free.length
    count.textContent = `${n} sur ${free.length}`
    send.disabled = needed && !n
  }
  refresh()
  return dialog(title, send, h('div', {},
    h('p', {}, explanation),
    free.length > 1 && h('label', {className: 'check-all'}, all, h('span', {className: 'label'}, 'Tout sélectionner'), count),
    h('div', {className: 'checklist', onchange: refresh}, items.flatMap((i, k) => [
      groups.has(i.group) && i.group !== items[k - 1]?.group && h('label', {className: 'group'}, groups.get(i.group).box, h('span', {className: 'label', title: i.group}, i.group)),
      i.empty ? h('p', {className: 'member'}, i.empty) : h('label', {className: groups.has(i.group) ? 'member' : ''}, boxes[k], h('span', {className: 'label', title: i.label}, i.label), i.hint && h('small', {}, i.hint))]))),
  () => new Set(free.filter(b => b.checked).map(b => b.value)))
}

/** Fichiers et répertoires techniques, jamais importés. */
export const HIDDEN = /^\.|^__pycache__$|^Thumbs\.db$|^desktop\.ini$/i
const MANY = 300 // fichiers : au-delà, sans doute un répertoire choisi par erreur

/** Sélecteur de Chrome : `id` lui fait retenir, pour chaque usage, le dernier emplacement choisi. Rend null si annulé. */
const picker = (open, options) => open(options).catch(e => (e.name === 'AbortError' ? null : Promise.reject(e)))

async function pickDirectory() {
  const root = await picker(o => showDirectoryPicker(o), {id: 'exercices', mode: 'read'})
  if (!root) return []
  const files = [], folders = files.folders = [] // répertoires rencontrés, même vides
  const walk = async (dir, path) => {
    folders.push(path.slice(0, -1))
    for await (const entry of dir.values()) {
      if (HIDDEN.test(entry.name)) continue
      if (entry.kind === 'directory') await walk(entry, `${path}${entry.name}/`)
      else {
        const file = await entry.getFile()
        // Même forme que les fichiers rendus par <input webkitdirectory>.
        files.push(Object.defineProperty(file, 'webkitRelativePath', {value: path + entry.name}))
      }
    }
  }
  try {
    await walk(root, root.name + '/')
  } catch (e) {
    console.warn('lecture du répertoire', e)
    alert(`Le répertoire « ${root.name} » n’a pas pu être lu : ${e.message}`)
    return []
  }
  if (files.length > MANY && !confirm(`« ${root.name} » contient ${files.length} fichiers, sous-répertoires compris. Les importer tous ?`)) return []
  return files
}

/** Fait choisir un seul fichier, de n'importe quel type sans `extensions` ; null si annulé. */
export async function pickFile({id, description, extensions = []}) {
  if (!self.showOpenFilePicker) return (await pickFiles({accept: extensions.join(), multiple: false}))[0] ?? null
  const picked = await picker(o => showOpenFilePicker(o), {id, ...(extensions.length && {types: [{description, accept: {'text/plain': extensions}}]})})
  return picked ? picked[0].getFile() : null
}

/** Ouvre le sélecteur du système : plusieurs fichiers, ou un répertoire entier. */
export function pickFiles({directory = false, accept = '', multiple = true} = {}) {
  if (directory && self.showDirectoryPicker) return pickDirectory()
  return new Promise(resolve => {
    const input = h('input', {type: 'file', multiple, accept, hidden: true})
    if (directory) input.webkitdirectory = true
    const finish = files => (input.remove(), resolve(files))
    input.addEventListener('change', () => finish([...input.files]))
    input.addEventListener('cancel', () => finish([]))
    document.body.append(input)
    input.click()
  })
}

const SHORTCUTS = {
  'Partout': [['Maj+Entrée', 'Exécuter et passer à la suivante'], ['Ctrl+Entrée', 'Exécuter sur place'], ['Ctrl+A', 'Sélectionner toute la cellule ou, après un clic dans une sortie, toute la sortie'], ['Alt+Entrée', 'Exécuter et insérer dessous'],
    ['Ctrl+B', 'Replier ou déplier la barre de gauche']],
  'Mode édition': [['Échap', 'Passer en mode commande'], ['Tab', 'Compléter le mot, ou indenter en début de ligne'], ['Ctrl+Espace', 'Afficher les propositions'], ['Ctrl+Maj+-', 'Couper la cellule en deux au curseur']],
  'Mode commande': [['Entrée', 'Modifier la cellule'], ['↑ ↓ ou K J', 'Changer de cellule'], ['A / B', 'Insérer au-dessus / dessous'],
    ['X / C / V', 'Couper / copier / coller dessous'], ['Maj+V', 'Coller au-dessus'], ['Z', 'Rétablir la cellule coupée'],
    ['M / Y / R', 'Markdown / code / texte brut'], ['F', 'Mettre le code en forme'], ['1 à 6', 'Titre de niveau 1 à 6'], ['Maj+M', 'Fusionner avec la suivante'],
    ['H', 'Afficher cette aide']],
  'Terminal d’un fichier Python': [['Ctrl+Entrée', 'Exécuter le fichier, depuis l’éditeur'], ['↑ ↓', 'Retrouver les commandes précédentes'], ['Tab', 'Compléter une commande ou un nom'], ['Ctrl+C', 'Arrêter le programme, ou copier le texte sélectionné'],
    ['Ctrl+L', 'Effacer l’écran'], ['Ctrl+D', 'Quitter python ou ipython']]
}

export function showShortcuts() {
  const el = h('dialog', {className: 'dialog', ariaLabel: 'Raccourcis clavier du notebook'},
    h('form', {method: 'dialog'}, h('h2', {}, 'Raccourcis clavier du notebook'),
      h('div', {className: 'shortcuts'}, Object.entries(SHORTCUTS).map(([title, keys]) => [h('h3', {}, title),
        h('dl', {}, keys.map(([k, text]) => [h('dt', {}, k), h('dd', {}, text)]).flat())]).flat()),
      h('div', {className: 'row dialog-actions'}, h('button', {className: 'primary'}, 'Fermer'))))
  el.addEventListener('close', () => el.remove())
  document.body.append(el)
  el.showModal()
}

const svg = (paths, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
// Un dessin et une couleur par type de fichier. Ni vert, ni orange, ni rouge : ces couleurs ont un sens dans Belay.
const MARKS = {
  notebook: svg('<rect x="5" y="3.500" width="15" height="17" rx="2"/><path d="M9 3.500v17M3 8h3M3 12h3M3 16h3M12.500 8.500h4M12.500 12h4"/>', 18),
  script: '<b>Py</b>',
  text: svg('<path d="M6 3.500h8l4.500 4.500v12.500H6zM14 3.500V8h4.500M9 12h6M9 15.500h6"/>', 18),
  directory: svg('<path d="M3.500 7.500a2 2 0 0 1 2-2h3.700l2.300 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM12 11v5M9.500 13.500h5"/>', 18),
  'import-files': svg('<path d="M12 15.500V4M7.500 8.500 12 4l4.500 4.500M5 15v4.500h14V15"/>', 18),
  'import-directory': svg('<path d="M3.500 7.500a2 2 0 0 1 2-2h3.700l2.300 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM12 16.500v-5M9.700 13.500l2.300-2.300 2.300 2.300"/>', 18)
}
const ICONS = {
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>', 16),
  download: svg('<path d="M12 4v11M7.500 10.500 12 15l4.500-4.500M5 19.500h14"/>'),
  folder: svg('<path d="M3.500 7.500a2 2 0 0 1 2-2h3.700l2.300 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>', 16),
  hand: svg('<path d="M8 13V6.500a1.500 1.500 0 0 1 3 0V11M11 11V4.500a1.500 1.500 0 0 1 3 0V11M14 11V6a1.500 1.500 0 0 1 3 0v6M17 10.500a1.500 1.500 0 0 1 3 0V15c0 3.600-2.600 6-6 6h-1c-2.500 0-4.100-1.100-5.400-3l-2.800-4.200c-.9-1.500 1-2.900 2.200-1.700L8 13.500"/>', 16),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  keyboard: svg('<rect x="2.500" y="6" width="19" height="12.500" rx="2"/><path d="M6.500 10h.01M10.200 10h.01M13.800 10h.01M17.500 10h.01M6.500 14.500h.01M17.500 14.500h.01M10 14.500h4"/>', 20),
  runAll: svg('<path d="M5 6v12l7.500-6zM13 6v12l7.500-6z"/>', 15),
  play: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.500v13l10.500-6.500z"/></svg>',
  down: svg('<path d="M6 9.500l6 6 6-6"/>', 16),
  clear: svg('<path d="M5 6.500h14M5 11.500h6M5 16.500h4M14 12.500l5 5M19 12.500l-5 5"/>', 16),
  stop: svg('<rect x="6.500" y="6.500" width="11" height="11" rx="1.500"/>', 15),
  restart: svg('<path d="M19 12a7 7 0 1 1-2.200-5.100M19 4v4.500h-4.500"/>', 15)
}
export const icon = name => h('span', {className: 'icon', innerHTML: ICONS[name]})
/** Bouton réduit à une icône, avec son nom en infobulle. */
export const iconButton = (name, label, onclick, className = '') =>
  h('button', {className: ('icon-button ' + className).trim(), title: label, ariaLabel: label, onclick}, icon(name))
export const shortcutsButton = () => iconButton('keyboard', 'Raccourcis clavier du notebook (H)', showShortcuts)

const PANEL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M9.500 5v14"/></svg>'

/**
 * Onglets de la barre latérale et, dessous, des alertes visibles quel que soit l'onglet ouvert.
 * Les onglets et les alertes sont gardés d'un affichage à l'autre : un clic n'est jamais perdu.
 * tabs : [[id, nom]].
 */
/** Redessiner entre l'appui et le relâchement de la souris ferait perdre le clic. Rend une fonction : vrai s'il faut attendre, et draw sera alors rappelée. */
export function whilePressed(sidebar, draw) {
  let pressed = false, late = false
  const release = () => {
    if (!pressed) return
    pressed = false
    setTimeout(() => late && ((late = false), draw())) // après le clic
  }
  sidebar.addEventListener('pointerdown', () => (pressed = true))
  for (const type of ['pointerup', 'pointercancel', 'dragend']) addEventListener(type, release, true)
  addEventListener('blur', release) // la fenêtre, pas ses éléments
  return () => pressed && (late = true)
}

export function sideTabs(sidebar, label, tabs, onSelect) {
  const parts = new Map(tabs.map(([id, name]) => {
    const marks = h('span', {className: 'marks'})
    return [id, {
      name, marks, scroll: 0,
      tab: h('button', {role: 'tab', id: 'tab-' + id, 'aria-controls': 'panel-' + id, onclick: () => select(id)}, h('span', {}, name), marks),
      panel: h('div', {className: 'panel', role: 'tabpanel', id: 'panel-' + id, 'aria-labelledby': 'tab-' + id})
    }]
  }))
  const ids = [...parts.keys()]
  let current = null
  function select(id) {
    if (id === current || !parts.has(id)) return
    if (current) parts.get(current).scroll = parts.get(current).panel.scrollTop
    current = id
    for (const [key, {tab, panel}] of parts) {
      tab.ariaSelected = String(key === id)
      tab.tabIndex = key === id ? 0 : -1
      panel.hidden = key !== id
    }
    parts.get(id).panel.scrollTop = parts.get(id).scroll
    onSelect?.(id)
  }
  const list = h('div', {className: 'side-tabs', role: 'tablist', ariaLabel: label, onkeydown: e => {
    const step = {ArrowLeft: -1, ArrowRight: 1}[e.key]
    if (!step) return
    e.preventDefault()
    select(ids[(ids.indexOf(current) + step + ids.length) % ids.length])
    parts.get(current).tab.focus()
  }}, [...parts.values()].map(p => p.tab))
  const alerts = h('div', {className: 'alerts', role: 'status', hidden: true}), rows = new Map()
  sidebar.append(list, alerts, ...[...parts.values()].map(p => p.panel))
  return {
    select,
    get current() { return current },
    panel: id => parts.get(id).panel,
    /** Onglet ouvert et défilement de chacun, à retenir pour retrouver l'écran. */
    where: () => ({tab: current, scrolls: ids.map(id => (id === current ? parts.get(id).panel.scrollTop : parts.get(id).scroll))}),
    /** À appeler une fois les onglets remplis. */
    goBack({tab, scrolls}) {
      select(tab)
      ids.forEach((id, k) => (parts.get(id).scroll = scrolls[k] ?? 0))
      parts.get(current).panel.scrollTop = parts.get(current).scroll
    },
    /** Repères affichés sur l'onglet, avec leur équivalent en toutes lettres. */
    mark(id, text, ...nodes) {
      const {tab, marks, name} = parts.get(id)
      tab.ariaLabel = [name, text].filter(Boolean).join(', ')
      tab.title = text
      marks.replaceChildren(...nodes.filter(Boolean))
    },
    /** items : Map clé -> fonction qui dessine l'alerte. Les plus anciennes restent en tête. */
    setAlerts(items) {
      for (const [key, row] of rows) if (!items.has(key)) row.remove(), rows.delete(key)
      for (const [key, draw] of items) if (!rows.has(key)) {
        rows.set(key, draw())
        alerts.append(rows.get(key))
      }
      alerts.hidden = !rows.size
    }
  }
}

export const SCREEN = 'belay:screen:'

/**
 * L'écran tel qu'on l'a laissé, pour le retrouver au rechargement : noté quand la page se ferme ou passe à l'arrière-plan.
 * read() rend ce qu'il faut retenir, ou rien tant que l'écran n'est pas prêt.
 */
export function screenMemory(scope, read) {
  const keep = () => {
    const screen = read()
    if (screen) localStorage[SCREEN + scope] = JSON.stringify(screen)
  }
  addEventListener('pagehide', keep)
  document.addEventListener('visibilitychange', () => document.hidden && keep())
  return {keep, last: () => JSON.parse(localStorage[SCREEN + scope] ?? 'null')}
}

const WIDTH = 'belay:sidebar-width'

const NARROWEST = 304 // en dessous, les onglets ne tiendraient plus sur une ligne à taille égale ; même valeur dans style.css

/** Bord de la barre latérale, à glisser pour changer sa largeur ; le choix est gardé d'une visite à l'autre. */
export function sidebarResizer(sidebar) {
  const root = document.documentElement
  const apply = width => root.style.setProperty('--side', Math.round(Math.max(NARROWEST, Math.min(width, innerWidth * .6))) + 'px')
  const keep = () => (localStorage[WIDTH] = parseInt(root.style.getPropertyValue('--side')))
  if (localStorage[WIDTH]) root.style.setProperty('--side', Number(localStorage[WIDTH]) + 'px')
  let from = null // écart entre le pointeur et le bord
  const stop = () => {
    if (from !== null) keep()
    from = null
  }
  return h('div', {
    className: 'resizer', role: 'separator', ariaOrientation: 'vertical', ariaLabel: 'Largeur de la barre de gauche', tabIndex: 0,
    title: 'Glisser pour changer la largeur, double-cliquer pour la rétablir',
    onpointerdown: e => {
      if (e.button) return
      e.currentTarget.setPointerCapture(e.pointerId)
      from = sidebar.offsetWidth - e.clientX
    },
    onpointermove: e => from !== null && apply(from + e.clientX),
    onpointerup: stop,
    onpointercancel: stop,
    ondblclick: () => {
      root.style.removeProperty('--side')
      localStorage.removeItem(WIDTH)
    },
    onkeydown: e => {
      const step = {ArrowLeft: -20, ArrowRight: 20}[e.key]
      if (!step) return
      e.preventDefault()
      apply(sidebar.offsetWidth + step)
      keep()
    }
  })
}

/** Bouton (et Ctrl+B) qui replie la barre latérale ; le choix est gardé d'une visite à l'autre. */
/** Barre de titre en trois parties ; celle du milieu est centrée dans la page. */
export const topBar = (className, start, middle, end) => h('header', {className: ('top ' + className).trim()},
  h('div', {className: 'top-start'}, start), h('div', {className: 'top-middle'}, middle), h('div', {className: 'top-end'}, end))

export function sidebarToggle() {
  const button = h('button', {className: 'toggle', innerHTML: PANEL, onclick: () => apply(!closed)})
  let closed = localStorage['belay:sidebar'] === 'closed'
  const apply = value => {
    closed = value
    localStorage['belay:sidebar'] = closed ? 'closed' : 'open'
    document.documentElement.classList.toggle('no-sidebar', closed)
    button.title = (closed ? 'Afficher' : 'Masquer') + ' la barre de gauche (Ctrl+B)'
    button.ariaLabel = button.title
    button.ariaExpanded = String(!closed)
  }
  apply(closed)
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b') return
    e.preventDefault()
    apply(!closed)
  }, {capture: true})
  /** Nombre d'événements à signaler quand la barre est repliée. */
  button.notify = n => n ? (button.dataset.badge = n) : delete button.dataset.badge
  return button
}
