// Menus, dialogs and file selection. They live outside the sidebar, which is redrawn often.
import {h, download} from './dom.js'
import {sizeText} from './files.js'
import {keepExtension, withExtension} from './notebook.js'
import {Words, both, put, switchLanguage, t} from './lang.js'
import {themeSwitch} from './theme.js'

/** Belay's rope knot; the same drawing is the tab icon in index.html. */
export const logo = () => h('span', {className: 'logo', ariaHidden: 'true', innerHTML: '<svg viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#3550e0"/><g fill="none" stroke-width="3.400" stroke-linecap="round"><path d="M10 26c0-8 12-8 12-15a6 6 0 0 0-12 0" stroke="#fff"/><path d="M10 11c0 7 12 7 12 15" stroke="#3550e0" stroke-width="7"/><path d="M10 11c0 7 12 7 12 15" stroke="#ff9a6e"/></g></svg>'})

const LOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
export const lock = () => h('span', {className: 'lock', role: 'img', ariaLabel: t('Lecture seule', 'Read only'), title: t('Lecture seule', 'Read only'), innerHTML: LOCK})

/**
 * Context menu under a button. items: [label, action, danger, explanation, {mark, tag}]; falsy values are ignored.
 * A lone text is a heading, an empty text a separator. mark: pictogram from MARKS; tag: word shown on the right.
 */
export function menu(button, items) {
  const el = h('div', {className: 'menu', popover: 'auto', role: 'menu'},
    items.filter(i => i || i === '').map(item => {
      if (item === '') return h('hr')
      if (typeof item === 'string' || item instanceof Words) return h('p', {role: 'presentation'}, item)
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

/** Content of the "Add" menu, the same for the trainer and the learner. add: {create(kind), folder(), files(), directory()}; here: from the menu of a folder. */
export function addItems(add, here = false) {
  const end = here ? t(' ici…', ' here…') : '…'
  const item = (label, action, mark, tag) => [both(() => `${label}${end}`), action, false, null, {mark, tag}]
  return [
    t('Créer', 'Create'),
    item(t('Nouveau notebook', 'New notebook'), () => add.create('notebook'), 'notebook', '.ipynb'),
    item(t('Nouveau fichier Python', 'New Python file'), () => add.create('script'), 'script', '.py'),
    item(t('Nouveau fichier texte', 'New text file'), () => add.create('text'), 'text', '.txt'),
    item(t('Nouveau répertoire', 'New folder'), add.folder, 'directory'),
    t('Importer', 'Import'),
    item(t('Importer des fichiers', 'Import files'), add.files, 'import-files'),
    item(t('Importer un répertoire', 'Import a folder'), add.directory, 'import-directory')
  ]
}
export const addButton = (onclick, title) => h('button', {className: 'add', onclick, title}, t('Ajouter', 'Add'))

const KINDS = {
  notebook: {question: t('Nom du notebook', 'Name of the notebook'), proposal: k => `Notebook ${k}`, extension: '.ipynb'},
  script: {question: t('Nom du fichier Python', 'Name of the Python file'), proposal: k => `script${k > 1 ? k : ''}.py`, extension: '.py', content: {text: '', script: true}},
  text: {question: t('Nom du fichier texte', 'Name of the text file'), proposal: k => `notes${k > 1 ? k : ''}.txt`, extension: '.txt', content: {text: ''}}
}
/**
 * Asks where to store a file or a folder, and its name if `suggest` is given; returns {name, place}, or null if cancelled.
 * places: [{id, name}], name being null for the root; if there is only one, it is not asked. suggest(place): suggested name, which follows the chosen folder until something is typed.
 */
export function askWhere(title, submit, places, initial, suggest) {
  let place = places.find(p => p.id === initial) ?? places[0]
  const input = suggest && h('input', {value: suggest(place), required: true, maxLength: 120, pattern: '.*\\S.*', ariaLabel: title, autofocus: true})
  let proposed = input?.value
  const choose = p => () => {
    place = p
    if (input && input.value === proposed) input.value = proposed = suggest(p)
  }
  const answer = dialog(title, submit, [input, places.length > 1 && h('fieldset', {className: 'places'}, h('legend', {}, t('Répertoire', 'Folder')),
    h('div', {className: 'checklist'}, places.map(p => h('label', {}, h('input', {type: 'radio', name: 'place', checked: p === place, onchange: choose(p)}),
      p.name !== null && icon('folder'), h('span', {className: 'label', title: p.name}, p.name ?? t('Racine', 'Root')), p.name === null && h('small', {}, t('hors des répertoires', 'outside the folders'))))))], () => ({name: input?.value.trim(), place}))
  input?.select()
  document.querySelector('.places :checked')?.scrollIntoView({block: 'nearest'})
  return answer
}

/** Asks for the name of a new document, unique in its folder, and for this folder; returns {title, content, place}, or null if cancelled. */
export async function askNew(kind, tree, places, initial) {
  const {question, proposal, extension, content} = KINDS[kind]
  const file = name => (kind === 'text' ? keepExtension(name.replaceAll('/', '-'), extension) : withExtension(name.replaceAll('/', '-'), extension)) // "sales.csv" is a text file too
  const asked = await askWhere(question, t('Créer', 'Create'), places, initial, ({name}) => {
    let k = 1
    while (tree.freeName(name, file(proposal(k))) !== file(proposal(k))) k++
    return proposal(k)
  })
  if (!asked) return null
  const free = tree.freeName(asked.place.name, file(asked.name))
  return {title: kind === 'notebook' ? free.slice(0, -extension.length) : free, content, place: asked.place}
}

/** Chooses files, then the folder to store them in; null if cancelled. */
export async function askFiles(places, initial) {
  const files = await pickFiles()
  if (!files.length) return null
  const asked = places.length > 1 ? await askWhere(files.length > 1 ? t(`Importer ${files.length} fichiers`, `Import ${files.length} files`) : t(`Importer « ${files[0].name} »`, `Import “${files[0].name}”`), t('Importer', 'Import'), places, initial) : {place: places[0]}
  return asked && {files, place: asked.place}
}

function dialog(title, submit, content, read) {
  return new Promise(resolve => {
    let result = null
    const el = h('dialog', {className: 'dialog', ariaLabel: title},
      h('form', {method: 'dialog', onsubmit: () => (result = read())},
        h('h2', {}, title), ...[content].flat(),
        h('div', {className: 'row dialog-actions'},
          h('button', {type: 'button', onclick: () => el.close()}, t('Annuler', 'Cancel')),
          submit instanceof Node ? submit : h('button', {className: 'primary'}, submit))))
    el.addEventListener('close', () => (el.remove(), resolve(result)))
    document.body.append(el)
    el.showModal()
  })
}

/** A large file: 'open', 'download', or null if cancelled. */
export function askLarge(name, size) {
  let answer = null
  const pick = value => () => (answer = value)
  const buttons = document.createDocumentFragment()
  buttons.append(h('button', {onclick: pick('download')}, t('Télécharger', 'Download')), h('button', {className: 'primary', autofocus: true, onclick: pick('open')}, t('Ouvrir dans l’éditeur', 'Open in the editor')))
  return dialog(t(`« ${name} » est un grand fichier`, `“${name}” is a large file`), buttons,
    h('p', {}, t(() => `Il fait ${sizeText(size)}. Vous pouvez l’ouvrir dans l’éditeur, mais cela risque d’être lent, ou le télécharger pour le regarder en dehors de Belay.`,
      () => `It is ${sizeText(size)}. You can open it in the editor, though it may be slow, or download it to look at it outside Belay.`)), () => answer)
}

/** Asks for a name; null if cancelled. */
export function askName(title, value = '', submit = t('Enregistrer', 'Save')) {
  const input = h('input', {value, required: true, maxLength: 120, pattern: '.*\\S.*', ariaLabel: title, autofocus: true})
  const answer = dialog(title, submit, input, () => input.value.trim())
  input.select()
  return answer
}

/** Replaces a button by an input field, in place. onDone(name) receives null if nothing changes. */
export function editInPlace(button, value, onDone, maxLength = 120) {
  const input = h('input', {className: 'rename', value, maxLength, ariaLabel: t('Nouveau nom', 'New name')})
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
  // Only the name becomes editable: the row keeps its place, its size and its icons.
  const row = h('div')
  for (const {name, value} of button.attributes) if (name !== 'title') row.setAttribute(name, value)
  row.append(...button.childNodes)
  row.querySelector('.label').replaceWith(input)
  button.replaceWith(row)
  input.focus()
  input.select()
}

/**
 * Renaming in the sidebar, by a double-click or F2 on an item that has data-rename.
 * Returns (id, action, undo) => click handler: the first click acts and redraws the bar, so we detect the double-click ourselves.
 */
export function renameOnClick(sidebar, rename) {
  let last = {}
  sidebar.addEventListener('keydown', e => {
    const id = e.key === 'F2' && e.target.closest('[data-rename]')?.dataset.rename
    if (id) e.preventDefault(), rename(id)
  })
  addEventListener('pointerdown', e => e.target.closest?.('[data-rename]')?.dataset.rename === last.id || (last = {}), true) // a click elsewhere in between: no longer a double-click
  return (id, action, undo) => e => {
    const double = e.detail > 0 && last.id === id && e.timeStamp - last.time < 450
    last = double ? {} : {id, time: e.timeStamp}
    if (double) undo?.(), rename(id)
    else action()
  }
}

/** List to tick. items: [{id, label, hint, checked, group}], those of the same group (folder) in a row; locked: ticked and fixed, for information, absent from the result; empty: text of a folder with nothing to tick; needed: something has to be ticked; returns the set of ticked ids, or null if cancelled. */
export function choose(title, submit, explanation, items, {needed = false} = {}) {
  const boxes = items.map(i => h('input', {type: 'checkbox', checked: i.checked || i.locked, disabled: i.locked, value: i.id}))
  const free = boxes.filter((_, k) => !items[k].locked && !items[k].empty)
  const send = h('button', {className: 'primary'}, submit)
  const count = h('small', {})
  const all = h('input', {type: 'checkbox', onchange: () => {
    for (const b of free) b.checked = all.checked
    refresh()
  }})
  // Ticking a folder also ticks its subfolders.
  const groups = new Map([...new Set(items.map(i => i.group ?? null))].filter(g => g !== null).map(g => {
    const inside = (_, k) => ((items[k].group ?? '') + '/').startsWith(g + '/')
    const members = boxes.filter(inside).filter(b => free.includes(b))
    const done = !members.length && items.filter(inside).every(i => i.locked)
    return [g, {members, box: h('input', {type: 'checkbox', checked: done, disabled: !members.length, ariaLabel: t(`Répertoire ${g}`, `Folder ${g}`), onchange: e => members.forEach(b => (b.checked = e.target.checked))})}]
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
    put(count, 'textContent', t(`${n} sur ${free.length}`, `${n} of ${free.length}`))
    send.disabled = needed && !n
  }
  refresh()
  return dialog(title, send, h('div', {},
    h('p', {}, explanation),
    free.length > 1 && h('label', {className: 'check-all'}, all, h('span', {className: 'label'}, t('Tout sélectionner', 'Select all')), count),
    h('div', {className: 'checklist', onchange: refresh}, items.flatMap((i, k) => [
      groups.has(i.group) && i.group !== items[k - 1]?.group && h('label', {className: 'group'}, groups.get(i.group).box, h('span', {className: 'label', title: i.group}, i.group)),
      i.empty ? h('p', {className: 'member'}, i.empty) : h('label', {className: groups.has(i.group) ? 'member' : ''}, boxes[k], h('span', {className: 'label', title: i.label}, i.label), i.hint && h('small', {}, i.hint))]))),
  () => new Set(free.filter(b => b.checked).map(b => b.value)))
}

/** Technical files and folders, never imported. */
export const HIDDEN = /^\.|^__pycache__$|^Thumbs\.db$|^desktop\.ini$/i
const MANY = 300 // files: beyond, probably a folder chosen by mistake

/** Chrome's picker: `id` makes it remember, for each use, the last place chosen. Returns null if cancelled. */
const picker = (open, options) => open(options).catch(e => (e.name === 'AbortError' ? null : Promise.reject(e)))

async function pickDirectory() {
  const root = await picker(o => showDirectoryPicker(o), {id: 'exercices', mode: 'read'})
  if (!root) return []
  const files = [], folders = files.folders = [] // folders met, even empty
  const walk = async (dir, path) => {
    folders.push(path.slice(0, -1))
    for await (const entry of dir.values()) {
      if (HIDDEN.test(entry.name)) continue
      if (entry.kind === 'directory') await walk(entry, `${path}${entry.name}/`)
      else {
        const file = await entry.getFile()
        // Same shape as the files returned by <input webkitdirectory>.
        files.push(Object.defineProperty(file, 'webkitRelativePath', {value: path + entry.name}))
      }
    }
  }
  try {
    await walk(root, root.name + '/')
  } catch (e) {
    console.warn('reading the folder', e)
    alert(t(`Le répertoire « ${root.name} » n’a pas pu être lu : ${e.message}`, `The folder “${root.name}” could not be read: ${e.message}`))
    return []
  }
  if (files.length > MANY && !confirm(t(`« ${root.name} » contient ${files.length} fichiers, sous-répertoires compris. Les importer tous ?`, `“${root.name}” contains ${files.length} files, subfolders included. Import them all?`))) return []
  return files
}

/** Asks for a single file, of any type without `extensions`; null if cancelled. */
export async function pickFile({id, description, extensions = []}) {
  if (!self.showOpenFilePicker) return (await pickFiles({accept: extensions.join(), multiple: false}))[0] ?? null
  const picked = await picker(o => showOpenFilePicker(o), {id, ...(extensions.length && {types: [{description, accept: {'text/plain': extensions}}]})})
  return picked ? picked[0].getFile() : null
}

/** Opens the system picker: several files, or a whole folder. */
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

const SHORTCUTS = [
  [t('Partout', 'Everywhere'), [
    [t('Maj+Entrée', 'Shift+Enter'), t('Exécuter et passer à la suivante', 'Run and go to the next one')],
    [t('Ctrl+Entrée', 'Ctrl+Enter'), t('Exécuter sur place', 'Run in place')],
    ['Ctrl+A', t('Sélectionner toute la cellule ou, après un clic dans une sortie, toute la sortie', 'Select the whole cell or, after a click in an output, the whole output')],
    [t('Alt+Entrée', 'Alt+Enter'), t('Exécuter et insérer dessous', 'Run and insert below')],
    ['Ctrl+B', t('Replier ou déplier la barre de gauche', 'Fold or unfold the sidebar')]]],
  [t('Mode édition', 'Edit mode'), [
    [t('Échap', 'Esc'), t('Passer en mode commande', 'Go to command mode')],
    ['Tab', t('Compléter le mot, ou indenter en début de ligne', 'Complete the word, or indent at the start of a line')],
    [t('Ctrl+Espace', 'Ctrl+Space'), t('Afficher les propositions', 'Show the suggestions')],
    [t('Ctrl+Maj+-', 'Ctrl+Shift+-'), t('Couper la cellule en deux au curseur', 'Split the cell in two at the cursor')]]],
  [t('Mode commande', 'Command mode'), [
    [t('Entrée', 'Enter'), t('Modifier la cellule', 'Edit the cell')],
    [t('↑ ↓ ou K J', '↑ ↓ or K J'), t('Changer de cellule', 'Move to another cell')],
    ['A / B', t('Insérer au-dessus / dessous', 'Insert above / below')],
    ['X / C / V', t('Couper / copier / coller dessous', 'Cut / copy / paste below')],
    [t('Maj+V', 'Shift+V'), t('Coller au-dessus', 'Paste above')],
    ['Z', t('Rétablir la cellule coupée', 'Bring back the cut cell')],
    ['M / Y / R', t('Markdown / code / texte brut', 'Markdown / code / raw text')],
    ['F', t('Mettre le code en forme', 'Format the code')],
    [t('1 à 6', '1 to 6'), t('Titre de niveau 1 à 6', 'Heading of level 1 to 6')],
    [t('Maj+M', 'Shift+M'), t('Fusionner avec la suivante', 'Merge with the next one')],
    ['H', t('Afficher cette aide', 'Show this help')]]],
  [t('Terminal d’un fichier Python', 'Terminal of a Python file'), [
    [t('Ctrl+Entrée', 'Ctrl+Enter'), t('Exécuter le fichier, depuis l’éditeur', 'Run the file, from the editor')],
    ['↑ ↓', t('Retrouver les commandes précédentes', 'Bring back the previous commands')],
    ['Tab', t('Compléter une commande ou un nom', 'Complete a command or a name')],
    ['Ctrl+C', t('Arrêter le programme, ou copier le texte sélectionné', 'Stop the program, or copy the selected text')],
    ['Ctrl+L', t('Effacer l’écran', 'Clear the screen')],
    ['Ctrl+D', t('Quitter python ou ipython', 'Leave python or ipython')]]]
]

export function showShortcuts() {
  const el = h('dialog', {className: 'dialog', ariaLabel: t('Raccourcis clavier du notebook', 'Notebook keyboard shortcuts')},
    h('form', {method: 'dialog'}, h('h2', {}, t('Raccourcis clavier du notebook', 'Notebook keyboard shortcuts')),
      h('div', {className: 'shortcuts'}, SHORTCUTS.map(([title, keys]) => [h('h3', {}, title),
        h('dl', {}, keys.map(([k, text]) => [h('dt', {}, k), h('dd', {}, text)]).flat())]).flat()),
      h('div', {className: 'row dialog-actions'}, h('button', {className: 'primary'}, t('Fermer', 'Close')))))
  el.addEventListener('close', () => el.remove())
  document.body.append(el)
  el.showModal()
}

const svg = (paths, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
// A drawing and a colour per file type. Neither green, nor orange, nor red: these colours have a meaning in Belay.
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
  done: svg('<path d="M5 12.500l4.500 4.500L19 7.500"/>', 17),
  link: svg('<path d="M10 14a4 4 0 0 0 5.700 0l3.100-3.100a4 4 0 0 0-5.700-5.700L12 6.300M14 10a4 4 0 0 0-5.700 0l-3.100 3.100a4 4 0 0 0 5.700 5.700L12 17.700"/>', 17),
  evaluation: svg('<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5a3 2 0 0 1 6 0M8.500 13l2.300 2.300 4.700-4.700"/>', 17),
  disk: svg('<path d="M4.500 4.500h12l3 3v12h-15zM8 4.500v5h7v-5M8 19.500v-6h8v6"/>', 16),
  keyboard: svg('<rect x="2.500" y="6" width="19" height="12.500" rx="2"/><path d="M6.500 10h.01M10.200 10h.01M13.800 10h.01M17.500 10h.01M6.500 14.500h.01M17.500 14.500h.01M10 14.500h4"/>', 20),
  runAll: svg('<path d="M5 6v12l7.500-6zM13 6v12l7.500-6z"/>', 15),
  play: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.500v13l10.500-6.500z"/></svg>',
  down: svg('<path d="M6 9.500l6 6 6-6"/>', 16),
  clear: svg('<path d="M5 6.500h14M5 11.500h6M5 16.500h4M14 12.500l5 5M19 12.500l-5 5"/>', 16),
  terminal: svg('<rect x="3" y="4.500" width="18" height="15" rx="2.500"/><path d="M7 9.500l3 2.500-3 2.500M12.500 15h4"/>', 17),
  stop: svg('<rect x="6.500" y="6.500" width="11" height="11" rx="1.500"/>', 15),
  restart: svg('<path d="M19 12a7 7 0 1 1-2.200-5.100M19 4v4.500h-4.500"/>', 15)
}
export const icon = name => h('span', {className: 'icon', innerHTML: ICONS[name]})
/** Button reduced to an icon, with its name as a tooltip. */
export const iconButton = (name, label, onclick, className = '') =>
  h('button', {className: ('icon-button ' + className).trim(), title: label, ariaLabel: label, onclick}, icon(name))
export const shortcutsButton = () => iconButton('keyboard', t('Raccourcis clavier du notebook (H)', 'Notebook keyboard shortcuts (H)'), showShortcuts)

const PANEL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M9.500 5v14"/></svg>'

/** Redrawing between mouse down and mouse up would lose the click. Returns a function: true if one must wait, and draw will then be called again. */
export function whilePressed(sidebar, draw) {
  let pressed = false, late = false
  const release = () => {
    if (!pressed) return
    pressed = false
    setTimeout(() => late && ((late = false), draw())) // after the click
  }
  sidebar.addEventListener('pointerdown', () => (pressed = true))
  for (const type of ['pointerup', 'pointercancel', 'dragend']) addEventListener(type, release, true)
  addEventListener('blur', release) // the window, not its elements
  return () => pressed && (late = true)
}

/**
 * Tabs of the sidebar and, below, alerts visible whatever the open tab.
 * Tabs and alerts are kept from one drawing to the next: a click is never lost.
 * tabs: [[id, name]].
 */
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
    /** Open tab and scroll position of each, to remember in order to restore the screen. */
    where: () => ({tab: current, scrolls: ids.map(id => (id === current ? parts.get(id).panel.scrollTop : parts.get(id).scroll))}),
    /** To be called once the tabs are filled. */
    goBack({tab, scrolls}) {
      select(tab)
      ids.forEach((id, k) => (parts.get(id).scroll = scrolls[k] ?? 0))
      parts.get(current).panel.scrollTop = parts.get(current).scroll
    },
    /** Marks shown on the tab, with their equivalent in words. */
    mark(id, text, ...nodes) {
      const {tab, marks, name} = parts.get(id)
      put(tab, 'ariaLabel', text ? both(() => `${name}, ${text}`) : name)
      put(tab, 'title', text)
      marks.replaceChildren(...nodes.filter(Boolean))
    },
    /** items: Map key -> function that draws the alert. The oldest stay on top. */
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
 * The screen as it was left, to bring it back on reload: noted when the page closes or goes to the background.
 * read() returns what to remember, or nothing until the screen is ready.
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

const NARROWEST = 304 // below this, the tabs would no longer fit on one line at equal size; same value in style.css

/** Edge of the sidebar, to drag to change its width; the choice is kept from one visit to the next. */
export function sidebarResizer(sidebar) {
  const root = document.documentElement
  const apply = width => root.style.setProperty('--side', Math.round(Math.max(NARROWEST, Math.min(width, innerWidth * .6))) + 'px')
  const keep = () => (localStorage[WIDTH] = parseInt(root.style.getPropertyValue('--side')))
  if (localStorage[WIDTH]) root.style.setProperty('--side', Number(localStorage[WIDTH]) + 'px')
  let from = null // gap between the pointer and the edge
  const stop = () => {
    if (from !== null) keep()
    from = null
  }
  return h('div', {
    className: 'resizer', role: 'separator', ariaOrientation: 'vertical', ariaLabel: t('Largeur de la barre de gauche', 'Width of the sidebar'), tabIndex: 0,
    title: t('Glisser pour changer la largeur, double-cliquer pour la rétablir', 'Drag to change the width, double-click to reset it'),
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

// Drawn, because Chrome shows no flag emoji on Windows.
const FLAGS = `<svg class="to-fr" viewBox="0 0 60 40"><path fill="#fff" d="M0 0h60v40H0z"/><path fill="#0055a4" d="M0 0h20v40H0z"/><path fill="#ef4135" d="M40 0h20v40H40z"/></svg>
<svg class="to-en" viewBox="0 0 60 40"><path fill="#012169" d="M0 0h60v40H0z"/><path d="m0 0 60 40M60 0 0 40" stroke="#fff" stroke-width="8"/><path d="m0 0 60 40M60 0 0 40" stroke="#c8102e" stroke-width="3"/><path d="M30 0v40M0 20h60" stroke="#fff" stroke-width="13"/><path d="M30 0v40M0 20h60" stroke="#c8102e" stroke-width="8"/></svg>`
/** Shows the flag of the other language (style.css picks it) and is named in that language, for those who do not read this one. */
function languageButton() {
  const name = t('Switch to English', 'Passer en français')
  return h('button', {className: 'language', title: name, ariaLabel: name, innerHTML: FLAGS, onclick: switchLanguage})
}

/** What each one chooses for themselves: the theme and the language. */
export const settings = (className = '') => h('span', {className: ('settings ' + className).trim()}, themeSwitch(), languageButton())

/** Button (and Ctrl+B) that folds the sidebar; the choice is kept from one visit to the next. */
export function sidebarToggle() {
  const button = h('button', {className: 'toggle', innerHTML: PANEL, onclick: () => apply(!closed)})
  let closed = localStorage['belay:sidebar'] === 'closed'
  const apply = value => {
    closed = value
    localStorage['belay:sidebar'] = closed ? 'closed' : 'open'
    document.documentElement.classList.toggle('no-sidebar', closed)
    const text = closed ? t('Afficher la barre de gauche (Ctrl+B)', 'Show the sidebar (Ctrl+B)') : t('Masquer la barre de gauche (Ctrl+B)', 'Hide the sidebar (Ctrl+B)')
    put(button, 'title', text)
    put(button, 'ariaLabel', text)
    button.ariaExpanded = String(!closed)
  }
  apply(closed)
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b') return
    e.preventDefault()
    apply(!closed)
  }, {capture: true})
  /** Number of events to report when the bar is folded. */
  button.notify = n => n ? (button.dataset.badge = n) : delete button.dataset.badge
  return button
}
