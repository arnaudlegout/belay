// Menus, dialogues et sélection de fichiers. Ils vivent hors de la barre latérale, qui est redessinée souvent.
import {h} from './dom.js'

/** Menu contextuel sous un bouton. items : [libellé, action] ; les valeurs fausses sont ignorées. */
export function menu(button, items) {
  const el = h('div', {className: 'menu', popover: 'auto', role: 'menu'},
    items.filter(Boolean).map(([label, action, danger]) =>
      h('button', {role: 'menuitem', className: danger ? 'danger' : '', onclick: () => (el.hidePopover(), action())}, label)))
  el.addEventListener('toggle', e => e.newState === 'closed' && el.remove())
  el.addEventListener('keydown', e => {
    const step = {ArrowDown: 1, ArrowUp: -1}[e.key]
    if (!step) return
    e.preventDefault()
    const all = [...el.children]
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus()
  })
  document.body.append(el)
  el.showPopover()
  const b = button.getBoundingClientRect(), m = el.getBoundingClientRect()
  el.style.left = Math.max(8, Math.min(b.left, innerWidth - m.width - 8)) + 'px'
  el.style.top = Math.max(8, b.bottom + m.height + 12 > innerHeight ? b.top - m.height - 4 : b.bottom + 4) + 'px'
  el.firstChild?.focus()
}

function dialog(title, submit, content, read) {
  return new Promise(resolve => {
    let result = null
    const el = h('dialog', {className: 'dialog', ariaLabel: title},
      h('form', {method: 'dialog', onsubmit: () => (result = read())},
        h('h2', {}, title), content,
        h('div', {className: 'row dialog-actions'},
          h('button', {type: 'button', onclick: () => el.close()}, 'Annuler'),
          h('button', {className: 'primary'}, submit))))
    el.addEventListener('close', () => (el.remove(), resolve(result)))
    document.body.append(el)
    el.showModal()
  })
}

/** Demande un nom ; null si annulé. */
export function askName(title, value = '', submit = 'Enregistrer') {
  const input = h('input', {value, required: true, maxLength: 120, pattern: '.*\\S.*', ariaLabel: title, autofocus: true})
  const answer = dialog(title, submit, input, () => input.value.trim())
  input.select()
  return answer
}

/** Remplace un bouton par un champ de saisie, sur place. onDone(nom) reçoit null si rien ne change. */
export function editInPlace(button, value, onDone) {
  const input = h('input', {className: 'rename', value, maxLength: 120, ariaLabel: 'Nouveau nom'})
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
  button.replaceWith(input)
  input.focus()
  input.select()
}

/** Liste à cocher. items : [{id, label, hint, checked}] ; rend l'ensemble des id cochés, ou null si annulé. */
export function choose(title, submit, explanation, items) {
  const boxes = items.map(i => h('input', {type: 'checkbox', checked: i.checked, value: i.id}))
  return dialog(title, submit, h('div', {},
    h('p', {}, explanation),
    h('div', {className: 'checklist'}, items.map((i, k) =>
      h('label', {}, boxes[k], h('span', {className: 'label'}, i.label), i.hint && h('small', {}, i.hint))))),
  () => new Set(boxes.filter(b => b.checked).map(b => b.value)))
}

/** Ouvre le sélecteur du système : plusieurs fichiers, ou un répertoire entier. */
export function pickFiles({directory = false} = {}) {
  return new Promise(resolve => {
    const input = h('input', {type: 'file', multiple: true, hidden: true, accept: directory ? null : '.ipynb'})
    if (directory) input.webkitdirectory = true
    const finish = files => (input.remove(), resolve(files))
    input.addEventListener('change', () => finish([...input.files]))
    input.addEventListener('cancel', () => finish([]))
    document.body.append(input)
    input.click()
  })
}

const SHORTCUTS = {
  'Partout': [['Maj+Entrée', 'Exécuter et passer à la suivante'], ['Ctrl+Entrée', 'Exécuter sur place'], ['Alt+Entrée', 'Exécuter et insérer dessous']],
  'Mode édition': [['Échap', 'Passer en mode commande'], ['Tab', 'Indenter'], ['Ctrl+Maj+-', 'Couper la cellule en deux au curseur']],
  'Mode commande': [['Entrée', 'Modifier la cellule'], ['↑ ↓ ou K J', 'Changer de cellule'], ['A / B', 'Insérer au-dessus / dessous'],
    ['X / C / V', 'Couper / copier / coller dessous'], ['Maj+V', 'Coller au-dessus'], ['D D', 'Supprimer'], ['Z', 'Annuler la suppression'],
    ['M / Y / R', 'Markdown / code / texte brut'], ['1 à 6', 'Titre de niveau 1 à 6'], ['Maj+M', 'Fusionner avec la suivante'],
    ['I I', 'Arrêter le calcul'], ['0 0', 'Redémarrer Python'], ['H', 'Afficher cette aide']]
}

export function showShortcuts() {
  const el = h('dialog', {className: 'dialog', ariaLabel: 'Raccourcis clavier'},
    h('form', {method: 'dialog'}, h('h2', {}, 'Raccourcis clavier'),
      h('div', {className: 'shortcuts'}, Object.entries(SHORTCUTS).map(([title, keys]) => [h('h3', {}, title),
        h('dl', {}, keys.map(([k, text]) => [h('dt', {}, k), h('dd', {}, text)]).flat())]).flat()),
      h('div', {className: 'row dialog-actions'}, h('button', {className: 'primary'}, 'Fermer'))))
  el.addEventListener('close', () => el.remove())
  document.body.append(el)
  el.showModal()
}
