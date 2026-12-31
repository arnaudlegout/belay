// Préparation d'une formation Elara, avant sa création : exercices et fichier d'évaluation, tous deux facultatifs.
import {h} from './dom.js'
import {pickFile, pickFiles} from './ui.js'
import {FOLDERS} from './template.js'

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`

/** Fait choisir le fichier d'évaluation ; rend {name, text}, ou null si annulé ou illisible. */
export async function pickEvaluation() {
  const file = await pickFile({id: 'evaluation', description: 'Fichier texte', extensions: ['.txt', '.md']})
  if (!file) return null
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length > 1e6 || bytes.includes(0)) {
    alert(`« ${file.name} » n’est pas un fichier texte simple. Enregistrez votre évaluation au format .txt, puis importez-la à nouveau.`)
    return null
  }
  let text
  try {
    text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes) // anciens fichiers de Windows
  }
  return {name: file.name, text: text.replace(/\r\n?/g, '\n')} // l'éditeur compte un seul caractère par fin de ligne
}

/** Page affichée après « Créer une formation Elara ». onCreate reçoit {files, evaluation}. */
export function setupPage(title, {onCreate, onCancel}) {
  let files = [], evaluation = null

  const step = (name, explanation, action, choose) => {
    const chosen = h('p', {className: 'chosen', role: 'status'}, 'Rien de choisi pour l’instant.')
    const button = h('button', {onclick: async () => {
      const text = await choose()
      if (!text) return
      chosen.textContent = text
      chosen.dataset.done = 'true'
      button.textContent = 'Changer…'
      button.ariaLabel = `Changer : ${name}`
    }}, action)
    return h('section', {className: 'step'}, h('h2', {}, name), h('p', {}, explanation), h('div', {className: 'row'}, button, chosen))
  }

  const create = h('button', {className: 'primary', onclick: () => {
    create.disabled = true
    onCreate({files, evaluation})
  }}, 'Créer la formation')

  return h('main', {className: 'home'},
    h('h1', {}, title),
    h('p', {className: 'lead'}, 'Choisissez ce que contiendra la formation. Tout est facultatif et pourra être ajouté plus tard.'),
    step('Répertoire d’exercices', `Ses notebooks et ses données iront dans ${FOLDERS.exercises}. Belay vous demandera ensuite lesquels distribuer.`,
      'Importer le répertoire d’exercices…', async () => {
        const picked = await pickFiles({directory: true})
        if (!picked.length) return
        files = picked
        const notebooks = files.filter(f => /\.ipynb$/i.test(f.name)).length, others = files.length - notebooks
        return `${files[0].webkitRelativePath.split('/')[0]} : ${plural(notebooks, 'notebook')}${others ? `, ${plural(others, 'autre')} fichier${others > 1 ? 's' : ''}` : ''}`
      }),
    step('Fichier d’évaluation', 'Un fichier texte (.txt) avec vos questions. Chaque apprenant le remplira en cliquant sur « Évaluer la formation ».',
      'Importer le fichier d’évaluation…', async () => {
        const picked = await pickEvaluation()
        if (picked) evaluation = picked
        return picked?.name
      }),
    h('p', {className: 'hint'}, 'Vos fichiers restent sur votre machine, même si le navigateur parle de les « importer » ou demande votre accord pour les lire.'),
    h('div', {className: 'row setup-actions'}, create, h('button', {onclick: onCancel}, 'Annuler')))
}
