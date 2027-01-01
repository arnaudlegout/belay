import {createUserIdentity, exportUserIdentity} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {startTeacher} from './teacher.js'
import {startLearner} from './learner.js'
import {newId} from './notebook.js'
import {forgetPending} from './store.js'
import {authorize, backup, backupBox, browserName, enable, eraseDocs, eraseSaved, forgetDate, lostNotebooks, modifiedAt, onBackup, pickBackup, ready, repair, restore, saved, savedAlone, supported} from './backup.js'
import {Blobs} from './files.js'
import {setupPage} from './setup.js'
import {SCREEN, logo} from './ui.js'
import {FOLDERS} from './template.js'

const app = document.getElementById('app')

async function isolate() {
  if (self.crossOriginIsolated || !navigator.serviceWorker) return
  try {
    await navigator.serviceWorker.register('sw.js')
    await navigator.serviceWorker.ready
    if (sessionStorage.getItem('belay:isolated')) return // le navigateur ne sait pas faire : on continue sans
    sessionStorage.setItem('belay:isolated', '1')
    location.reload()
    await new Promise(() => {})
  } catch (e) {
    console.warn('service worker indisponible', e)
  }
}

/** Une seule page ouverte par session : deux onglets écriraient dans les mêmes notebooks. */
function onlyTab(name) {
  return new Promise(resolve => {
    navigator.locks.request(name, {ifAvailable: true}, lock => {
      resolve(Boolean(lock))
      return lock ? new Promise(() => {}) : undefined
    })
  })
}

const PREFIX = 'belay:prof:'
const sessions = () => Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).map(k => JSON.parse(localStorage[k]))
  .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
const plain = t => t.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr')
const sameTitle = title => {
  return sessions().find(s => plain(s.title) === plain(title))
}

async function newSession(title) {
  const random = crypto.getRandomValues(new Uint8Array(18))
  const session = {
    id: newId() + newId(),
    title: title.trim().replace(/\s+/g, ' '),
    created: Date.now(),
    secret: btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_'),
    key: exportUserIdentity(await createUserIdentity()),
    notebooks: [],
    learners: {}
  }
  localStorage[PREFIX + session.id] = JSON.stringify(session)
  return session
}

/** Efface la formation et la copie du travail des apprenants ; rend false si elle est ouverte ailleurs. */
async function deleteSession(s) {
  return navigator.locks.request(PREFIX + s.id, {ifAvailable: true}, async lock => {
    if (!lock) return false
    await eraseSaved(s.id)
    // Un même navigateur peut aussi contenir l'espace apprenant de cette formation : on n'y touche pas.
    await eraseDocs(s.id)
    for (const part of ['prof/', 'sent/', 'u/']) forgetPending(`belay/${s.id}/${part}`)
    await Blobs.removeAll('prof/' + s.id)
    localStorage.removeItem('belay:files:prof/' + s.id)
    localStorage.removeItem(SCREEN + 'prof/' + s.id)
    localStorage.removeItem(PREFIX + s.id)
    forgetDate(s.id)
    return true
  })
}

const count = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
const when = t => new Date(t).toLocaleString('fr', {dateStyle: 'short', timeStyle: 'short'})
const date = t => (t ? when(t) : 'date inconnue')
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>'

/** Hors de Chrome : dire d'abord quoi faire, puis pourquoi. Une page ne peut pas ouvrir un autre navigateur. */
function useChrome() {
  const copied = h('span', {role: 'status'})
  const copy = h('button', {className: 'primary', onclick: async () => {
    await navigator.clipboard.writeText(location.origin + location.pathname)
    copied.textContent = 'Adresse copiée : collez-la dans Chrome.'
  }}, 'Copier l’adresse pour l’ouvrir dans Chrome')
  return h('section', {className: 'warning', role: 'alert'}, h('h2', {}, 'Formateur : utilisez Chrome'),
    h('p', {}, `Seul Chrome sauvegarde vos formations. Belay ne fonctionne que partiellement dans ${browserName} : effacer les données du navigateur y supprime tout.`),
    h('div', {className: 'row'}, copy, h('a', {href: 'https://www.google.com/chrome/', target: '_blank', rel: 'noopener'}, 'Installer Chrome'), copied),
    sessions().length > 0 && h('p', {className: 'hint'}, `Les formations déjà créées ici restent dans ${browserName}. Vos apprenants, eux, peuvent garder leur navigateur.`))
}

const to = (name, href) => h('a', {href, target: '_blank', rel: 'noopener'}, name)

/** L'auteur et ses activités, en une ligne discrète. */
const author = () => h('p', {className: 'author'}, 'Belay est créé par ', to('Arnaud Legout', 'https://arnaudlegout.fr/'), ', avec l’aide de Claude Opus. Découvrez ses ',
  to('formations Python et data science', 'https://arnaudlegout.fr/formation/'), ' et son activité de ', to('conseil en data science', 'https://arnaudlegout.fr/consulting/'), '.')

/** Les projets libres sur lesquels Belay est construit. */
function credits() {
  return h('footer', {className: 'credits'}, 'Belay repose sur ', to('Pyodide', 'https://pyodide.org'), ', qui fait tourner Python dans le navigateur, ainsi que sur ',
    to('Yjs', 'https://yjs.dev'), ' (collaboration en temps réel), ', to('Trystero', 'https://github.com/dmotz/trystero'), ' (liaison entre navigateurs), ',
    to('CodeMirror', 'https://codemirror.net'), ' (éditeur de code), ', to('basedpyright', 'https://docs.basedpyright.com'), ' (complétion), ', to('Ruff', 'https://docs.astral.sh/ruff'), ' (mise en forme du code), ', to('marked', 'https://marked.js.org'), ', ', to('DOMPurify', 'https://github.com/cure53/DOMPurify'),
    ' et ', to('KaTeX', 'https://katex.org'), ' (textes et formules).')
}

function home() {
  const title = h('input', {placeholder: 'Python pour la data, janvier 2027', required: true, id: 'title', pattern: '.*\\S.*'})

  /** Crée la formation, ou ouvre celle qui porte déjà ce nom. */
  const create = fromTemplate => async e => {
    e.preventDefault()
    if (!title.reportValidity()) return
    const existing = sameTitle(title.value)
    if (existing) return (location.hash = 'prof=' + existing.id)
    const kept = entries.find(e => plain(e.index.session.title) === plain(title.value))
    if (kept) return reopen(kept)
    const name = title.value
    const start = async setup => {
      const session = await newSession(name)
      // Sans recharger : les fichiers choisis seraient perdus.
      history[setup ? 'replaceState' : 'pushState'](null, '', '#prof=' + session.id)
      await openTeacher(session.id, setup)
    }
    if (!fromTemplate) return start()
    history.pushState(null, '', '#preparer') // le bouton « Précédent » ramène à l'accueil
    app.replaceChildren(setupPage(name.trim(), {onCreate: setup => start(setup).catch(failed), onCancel: () => history.back()}))
    scrollTo(0, 0)
  }

  /** Remet une formation sauvegardée dans le navigateur, puis l'ouvre. */
  const bringBack = entry => {
    const {session, savedAt} = entry.index
    return restore(entry, sameTitle(session.title) ? `${session.title} (sauvegarde du ${when(savedAt)})` : session.title)
  }
  const reopen = async entry => {
    const {session} = entry.index
    app.replaceChildren(h('main', {className: 'home'}, h('h1', {}, session.title), h('p', {className: 'lead', role: 'status'}, 'Ouverture…')))
    const lost = await bringBack(entry)
    if (lost) alert(`${count(lost, 'fichier')} de la sauvegarde manque${lost > 1 ? 'nt' : ''}. Le reste a été repris.`)
    location.hash = 'prof=' + session.id
  }
  let entries = [] // formations sauvegardées

  const erase = async s => {
    // Sans accès au répertoire, la sauvegarde resterait et la formation réapparaîtrait.
    if (backup.enabled && !(await authorize())) return alert('Autorisez d’abord l’accès au répertoire de sauvegarde, pour que la sauvegarde soit supprimée elle aussi.')
    const people = Object.keys(s.learners).length
    if (!confirm(`Supprimer définitivement « ${s.title} » ?\n\nSes notebooks${people ? `, la copie du travail de ${count(people, 'apprenant')}, y compris les évaluations,` : ''} et son lien d’invitation seront perdus${backup.granted ? ', ainsi que sa sauvegarde automatique' : ''}. Vos autres fichiers et ce que les apprenants ont chez eux ne sont pas touchés.`)) return
    if (!(await deleteSession(s))) alert('Cette formation est ouverte dans un autre onglet. Fermez-le d’abord.')
    home()
  }

  /** Un clic ouvre la version du navigateur ou, si elle n'y est plus, celle de la sauvegarde. */
  const row = (s, here, entry) => h('li', {},
    h('a', here ? {href: '#prof=' + s.id} : {href: '#', onclick: e => (e.preventDefault(), reopen(entry).catch(e => message('Reprise impossible', String(e.message || e))))}, h('span', {className: 'name', title: s.title}, s.title),
      h('small', {}, `${count(s.notebooks.filter(n => !n.evaluation).length, 'notebook')}, ${count(Object.keys(s.learners).length, 'apprenant')}`),
      h('small', {className: 'versions'},
        h('span', {}, 'Navigateur : ' + (here ? date(modifiedAt(s.id)) : 'absente')),
        backup.enabled && backup.granted && h('span', {}, 'Sauvegarde : ' + (entry ? date(entry.index.modified) : 'aucune')))),
    h('button', {className: 'trash', title: 'Supprimer', ariaLabel: 'Supprimer ' + s.title, innerHTML: TRASH, onclick: () => erase(s)}))

  const mine = h('section'), autosave = h('section')
  const found = h('span', {role: 'status'})
  const RECOVER = 'Restaurer des formations perdues'
  let empty = false // le répertoire de sauvegarde ne contient aucune formation : inutile d'y chercher
  let searched = false // recherche sans résultat : le bouton propose alors un autre répertoire
  const result = (text, again) => {
    found.textContent = text
    searched = again
    recover.textContent = again ? 'Choisir un autre répertoire…' : RECOVER
  }

  /** Cherche les formations perdues dans le répertoire de sauvegarde ou, s'il n'y en a pas, dans celui que l'on montre : celui qui les réunit toutes, ou celui d'une seule formation. */
  async function search() {
    const known = backup.directory && backup.state !== 'gone' && !empty && !searched
    let root = backup.directory
    if (known) {
      if (!(await authorize()) && backup.directory) return result(`L’accès au répertoire « ${root.name} » n’a pas été autorisé.`, true)
    } else if (!(root = await pickBackup())) return
    result('Recherche…', searched)
    const alone = await savedAlone(root)
    const all = [alone, ...(await saved(root))].filter(Boolean).sort((a, b) => b.index.savedAt - a.index.savedAt)
      .filter((e, k, list) => list.findIndex(x => x.index.session.id === e.index.session.id) === k) // la plus récente de chacune
    if (known && backup.state === 'gone') return result(`Le répertoire « ${root.name} » est introuvable.`, true)
    // Un répertoire sans formation n'est pas retenu : ce serait y envoyer les prochaines sauvegardes par erreur.
    if (!all.length) return result(`Le répertoire « ${root.name} » ne contient aucune formation sauvegardée.`, true)
    if (!known && !alone) {
      // Une sauvegarde qui sert déjà reste où elle est.
      const inUse = backup.enabled && backup.state !== 'gone' && (!backup.granted || (await saved()).length > 0)
      if (!inUse) await enable({directory: root})
    }
    const lost = all.filter(e => !localStorage[PREFIX + e.index.session.id])
    for (const e of lost) {
      found.textContent = `Restauration de « ${e.index.session.title} »…`
      await bringBack(e)
    }
    if (root === backup.directory) entries = all
    const restored = `${count(lost.length, 'formation')} restaurée${lost.length > 1 ? 's' : ''} : ${lost.map(e => e.index.session.title).join(', ')}.`
    if (alone) result(`${lost.length ? restored : `« ${alone.index.session.title} » est déjà dans ce navigateur.`} Pour les autres, choisissez le répertoire qui les réunit.`, true)
    else if (lost.length) result(restored, false)
    else result(`Aucune formation perdue dans le répertoire « ${root.name} ».`, true)
  }
  const recover = h('button', {title: 'Reprend dans le répertoire de sauvegarde les formations absentes de ce navigateur', onclick: async () => {
    recover.disabled = true
    try {
      await search()
    } catch (e) {
      console.warn('restauration', e)
      result(`La restauration a échoué : ${e.message}`, true)
    } finally {
      recover.disabled = false
      drawSessions()
    }
  }}, RECOVER)
  function drawSessions() {
    const local = sessions()
    const list = [...local.map(s => row(s, true, entries.find(e => e.index.session.id === s.id))),
      ...entries.filter(e => !local.some(s => s.id === e.index.session.id)).map(e => row(e.index.session, false, e))]
    mine.replaceChildren(...[
      h('div', {className: 'list-head'}, h('h2', {}, 'Mes formations', list.length > 0 && h('small', {}, String(list.length))), supported && h('div', {className: 'recover'}, found, recover)),
      list.length > 0 ? h('ul', {className: 'sessions'}, list) : h('p', {className: 'hint'}, 'Aucune formation dans ce navigateur.')
    ])
  }
  function drawBackup() {
    const {enabled, granted, directory} = backup
    autosave.className = enabled && granted ? '' : 'inactive'
    autosave.replaceChildren(h('div', {className: 'list-head'}, h('h2', {}, 'Sauvegarde'), enabled && h('div', {className: 'row'},
      !granted && h('button', {className: 'primary', onclick: () => enable()}, 'Autoriser l’accès'), h('button', {onclick: () => enable({change: true})}, 'Changer de répertoire…'))), box,
      h('p', {className: 'hint'}, !enabled ? 'Pour l’instant, vos formations n’existent que dans ce navigateur : effacer ses données, par exemple en même temps que les cookies, les supprimerait entièrement. Activez la sauvegarde et choisissez un répertoire, par exemple « Belay » dans vos documents : une copie y sera tenue à jour, et vous pourrez toujours rouvrir vos formations. '
        : !granted ? `Le navigateur demande votre accord pour ouvrir le répertoire « ${directory.name} ». Choisissez « Autoriser à chaque visite » pour qu’il ne le redemande plus.`
        : `Une copie de vos formations est tenue à jour en dehors du navigateur, dans le répertoire « ${directory.name} ». Même si les données du navigateur sont effacées, vous pourrez les rouvrir ici. Ce répertoire contient vos notebooks et votre accès de formateur : ne le partagez pas.`))
  }
  const box = backupBox()
  let known = null
  async function refresh() {
    drawBackup()
    const key = backup.enabled && backup.granted ? backup.directory : null
    if (key === known) return
    known = key
    const found = key ? await saved() : []
    if (known !== key) return
    entries = found
    empty = Boolean(key) && !found.length
    drawSessions()
  }
  drawSessions()
  onBackup(refresh)
  ready.then(refresh)
  app.replaceChildren(h('main', {className: 'home start'},
    h('div', {className: 'title'}, logo(), h('h1', {}, 'Belay')),
    h('p', {className: 'tagline'}, 'Des notebooks collaboratifs en temps réel pour vos formations Python, data science et machine learning.'),
    h('p', {className: 'lead'}, 'Formateur et apprenants travaillent ensemble dans les mêmes notebooks, depuis un simple navigateur. C’est gratuit, sans rien à installer ni serveur à gérer.'),
    !supported && useChrome(),
    h('div', {className: 'cards'}, h('section', {}, h('h2', {}, 'Nouvelle formation'),
      h('form', {onsubmit: create(true)},
        h('div', {className: 'row'}, h('label', {htmlFor: 'title'}, 'Nom de la formation'), title),
        h('div', {className: 'kinds'},
          h('div', {className: 'kind'}, h('button', {className: 'primary'}, 'Créer une formation préconfigurée'),
            h('p', {}, `Les répertoires ${FOLDERS.teacher}, ${FOLDERS.course} et ${FOLDERS.exercises} sont déjà prêts. L’étape suivante vous propose d’importer vos exercices, les exemples du cours et votre fichier d’évaluation.`)),
          h('div', {className: 'kind'}, h('button', {type: 'button', onclick: create(false)}, 'Créer une formation vide'),
            h('p', {}, 'La session démarre sans aucun répertoire ni notebook. Vous ajoutez tout vous-même.'))))), mine, supported && autosave),
    h('p', {className: 'note'}, 'Vous êtes apprenant ? Ouvrez le lien envoyé par votre formateur.'), author(), credits()))
}

async function openTeacher(id, setup) {
  const raw = localStorage[PREFIX + id]
  if (!raw) return message('Formation introuvable', 'Elle n’est pas dans ce navigateur. Si vous aviez activé la sauvegarde automatique, rouvrez-la depuis l’accueil.')
  if (!(await onlyTab(PREFIX + id))) return message('Déjà ouverte', 'Cette formation est ouverte dans un autre onglet.')
  await ready
  const session = JSON.parse(raw)
  if (backup.enabled && (await lostNotebooks(session)).length) {
    // Le navigateur a perdu des contenus : les reprendre avant que la sauvegarde ne soit remplacée par du vide.
    if (!backup.granted) await new Promise(resolve => {
      message(session.title, 'Ce navigateur a perdu une partie de cette formation. Belay peut la reprendre dans votre sauvegarde.')
      app.firstChild.append(h('button', {className: 'primary', onclick: async () => (await authorize()) && resolve()}, 'Reprendre la sauvegarde'))
    })
    await repair(session)
  }
  return startTeacher(app, session, setup)
}

function message(title, text) {
  app.replaceChildren(h('main', {className: 'home'}, h('h1', {}, title), h('p', {className: 'lead'}, text)))
}

async function main() {
  addEventListener('hashchange', () => location.reload())
  addEventListener('popstate', () => location.reload())
  await isolate()
  const [, role, value] = /^#(prof|j)=(.+)$/.exec(location.hash) ?? []
  if (!role) return home()
  navigator.storage?.persist?.()
  if (role === 'prof') return openTeacher(value)
  const [id, secret, teacher] = value.split('.')
  if (!id || !secret || !teacher) return message('Lien incomplet', 'Demandez à votre formateur de vous renvoyer le lien.')
  if (!(await onlyTab('belay:learner:' + id))) return message('Déjà ouverte', 'Cette formation est ouverte dans un autre onglet.')
  return startLearner(app, {id, secret, teacher})
}

function failed(e) {
  console.error(e)
  message('Belay n’a pas pu démarrer', String(e.message || e))
}
main().catch(failed)

