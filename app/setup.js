// Preparation of a preconfigured course, before it is created: exercises, course examples and evaluation file, all optional.
import {h} from './dom.js'
import {pickFile, pickFiles} from './ui.js'
import {FOLDERS} from './template.js'
import {MAX_FILE, sizeText} from './files.js'
import {countEn, countFr, put, t} from './lang.js'

/** Asks for the evaluation file; returns {name, text}, or null if cancelled or unreadable. */
export async function pickEvaluation() {
  const file = await pickFile({id: 'evaluation', description: String(t('Fichier texte', 'Text file')), extensions: ['.txt', '.md']})
  if (!file) return null
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length > 1e6 || bytes.includes(0)) {
    alert(t(`« ${file.name} » n’est pas un fichier texte simple. Enregistrez votre évaluation au format .txt, puis importez-la à nouveau.`, `“${file.name}” is not a plain text file. Save your evaluation in the .txt format, then import it again.`))
    return null
  }
  let text
  try {
    text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes) // old Windows files
  }
  return {name: file.name, text: text.replace(/\r\n?/g, '\n')} // the editor counts a single character per line ending
}

/** Asks for the examples file, checked right away; null if cancelled or unreadable. */
async function pickExamples() {
  const file = await pickFile({id: 'exemples'})
  if (!file) return null
  const problem = file.size > MAX_FILE ? t(() => `dépasse ${sizeText(MAX_FILE)}`, () => `is larger than ${sizeText(MAX_FILE)}`)
    : /\.ipynb$/i.test(file.name) && !(await file.text().then(JSON.parse).then(nb => Array.isArray(nb?.cells), () => false)) ? t('n’est pas un notebook lisible (format 4 attendu)', 'is not a readable notebook (format 4 expected)') : ''
  if (problem) alert(t(() => `« ${file.name} » ${problem}.`, () => `“${file.name}” ${problem}.`))
  return problem ? null : file
}

/** Page shown after "Create a preconfigured course". onCreate receives {files, examples, evaluation, language}. */
export function setupPage(title, {onCreate, onCancel}) {
  let files = [], examples = null, evaluation = null, language = 'fr'

  const step = (name, explanation, action, choose) => {
    const chosen = h('p', {className: 'chosen', role: 'status'}, t('Rien de choisi pour l’instant.', 'Nothing chosen yet.'))
    const button = h('button', {onclick: async () => {
      const text = await choose()
      if (!text) return
      put(chosen, 'textContent', text)
      chosen.dataset.done = 'true'
      put(button, 'textContent', t('Changer…', 'Change…'))
      put(button, 'ariaLabel', t(() => `Changer : ${name}`, () => `Change: ${name}`))
    }}, action)
    return h('section', {className: 'step'}, h('h2', {}, name), h('p', {}, explanation), h('div', {className: 'row'}, button, chosen))
  }

  const speaks = (value, name) => h('label', {}, h('input', {type: 'radio', name: 'language', checked: value === language, onchange: () => (language = value)}), name)
  const learnersLanguage = t('Langue des apprenants', 'Language of the learners')

  const create = h('button', {className: 'primary', onclick: () => {
    create.disabled = true
    onCreate({files, examples, evaluation, language})
  }}, t('Créer la formation', 'Create the course'))

  return h('main', {className: 'home'},
    h('h1', {}, title),
    h('p', {className: 'lead'}, t('Choisissez ce que contiendra la formation. Tous les fichiers sont facultatifs et pourront être ajoutés plus tard.', 'Choose what the course will contain. All the files are optional and can be added later.')),
    step(t('Répertoire d’exercices', 'Exercise folder'), t(`Ses fichiers iront dans ${FOLDERS.exercises}. Belay vous demandera ensuite lesquels distribuer.`, `Its files will go into ${FOLDERS.exercises}. Belay will then ask you which ones to distribute.`),
      t('Importer le répertoire d’exercices…', 'Import the exercise folder…'), async () => {
        const picked = await pickFiles({directory: true})
        if (!picked.length) return
        files = picked
        const notebooks = files.filter(f => /\.ipynb$/i.test(f.name)).length, others = files.length - notebooks
        const name = files[0].webkitRelativePath.split('/')[0]
        return t(`${name} : ${countFr(notebooks, 'notebook')}${others ? `, ${countFr(others, 'autre')} fichier${others > 1 ? 's' : ''}` : ''}`,
          `${name}: ${countEn(notebooks, 'notebook')}${others ? `, ${others} other file${others > 1 ? 's' : ''}` : ''}`)
      }),
    step(t('Exemples du cours', 'Course examples'), t(`Un seul fichier, en général un notebook. Il ira dans ${FOLDERS.course} et chaque apprenant en recevra une copie modifiable.`, `A single file, usually a notebook. It will go into ${FOLDERS.course} and each learner will receive a copy they can edit.`),
      t('Importer les exemples du cours…', 'Import the course examples…'), async () => {
        const picked = await pickExamples()
        if (picked) examples = picked
        return picked?.name
      }),
    step(t('Fichier d’évaluation', 'Evaluation file'), t('Un fichier texte (.txt) avec vos questions. Chaque apprenant le remplira en cliquant sur « Évaluer la formation ».', 'A text file (.txt) with your questions. Each learner will fill it in by clicking “Evaluate the course”.'),
      t('Importer le fichier d’évaluation…', 'Import the evaluation file…'), async () => {
        const picked = await pickEvaluation()
        if (picked) evaluation = picked
        return picked?.name
      }),
    h('section', {className: 'step'}, h('h2', {}, learnersLanguage),
      h('p', {}, t('La page de tous les apprenants s’ouvrira dans cette langue. Chacun pourra en changer avec le drapeau, et son navigateur s’en souviendra. Ce choix se fait seulement maintenant.',
        'The page of all the learners will open in this language. Each one can change it with the flag, and their browser will remember it. This choice is only made now.')),
      h('div', {className: 'row languages', role: 'radiogroup', ariaLabel: learnersLanguage}, speaks('fr', t('Français', 'French')), speaks('en', t('Anglais', 'English')))),
    h('p', {className: 'hint'}, t('Vos fichiers restent sur votre machine, même si le navigateur parle de les « importer » ou demande votre accord pour les lire.', 'Your files stay on your computer, even if the browser talks about “uploading” them or asks for your permission to read them.')),
    h('div', {className: 'row setup-actions'}, create, h('button', {onclick: onCancel}, t('Annuler', 'Cancel'))))
}
