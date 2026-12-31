import {createUserIdentity, exportUserIdentity} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {startTeacher} from './teacher.js'
import {startLearner} from './learner.js'
import {newId} from './notebook.js'
import {forgetPending} from './store.js'
import {Blobs} from './files.js'
import {pickFiles} from './ui.js'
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
const sameTitle = title => {
  const plain = t => t.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr')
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
    for (const {name} of await indexedDB.databases()) {
      // Un même navigateur peut aussi contenir l'espace apprenant de cette formation : on n'y touche pas.
      if (['prof/', 'sent/', 'u/'].some(part => name.startsWith(`belay/${s.id}/${part}`))) indexedDB.deleteDatabase(name)
    }
    for (const part of ['prof/', 'sent/', 'u/']) forgetPending(`belay/${s.id}/${part}`)
    await Blobs.removeAll('prof/' + s.id)
    localStorage.removeItem('belay:files:prof/' + s.id)
    localStorage.removeItem(PREFIX + s.id)
    return true
  })
}

const count = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>'

function home() {
  const title = h('input', {placeholder: 'Python pour la data, janvier 2027', required: true, id: 'title', pattern: '.*\\S.*'})

  /** Crée la formation, ou ouvre celle qui porte déjà ce nom. */
  const create = fromTemplate => async e => {
    e.preventDefault()
    if (!title.reportValidity()) return
    const existing = sameTitle(title.value)
    if (existing) return (location.hash = 'prof=' + existing.id)
    // Le sélecteur doit s'ouvrir dans la foulée du clic, avant toute attente.
    const exercises = fromTemplate ? await pickFiles({directory: true}) : undefined
    const session = await newSession(title.value)
    history.pushState(null, '', '#prof=' + session.id) // sans recharger : les fichiers choisis seraient perdus
    await openTeacher(session.id, exercises)
  }

  const restore = async e => {
    const [file] = e.target.files
    if (!file) return
    try {
      const s = JSON.parse(await file.text())
      if (!/^[\w-]+$/.test(s.id) || !s.key || !s.secret) throw new Error()
      if (localStorage[PREFIX + s.id] && !confirm('Cette formation existe déjà ici. Remplacer sa configuration ?')) return
      const homonym = sameTitle(s.title)
      if (homonym && homonym.id !== s.id) return alert(`Une autre formation s’appelle déjà « ${s.title} ». Supprimez-la avant de reprendre celle-ci.`)
      localStorage[PREFIX + s.id] = JSON.stringify({...s, notebooks: [], folders: [], files: []})
      location.hash = 'prof=' + s.id
    } catch {
      alert('Ce fichier n’est pas une clé de formation Belay.')
    }
  }

  const erase = async s => {
    const people = Object.keys(s.learners).length
    if (!confirm(`Supprimer définitivement « ${s.title} » ?\n\nSes notebooks${people ? `, la copie du travail de ${count(people, 'apprenant')}, y compris les évaluations,` : ''} et son lien d’invitation seront perdus. Les fichiers de votre disque et ce que les apprenants ont chez eux ne sont pas touchés.`)) return
    if (!(await deleteSession(s))) alert('Cette formation est ouverte dans un autre onglet. Fermez-le d’abord.')
    home()
  }

  const row = s => h('li', {},
    h('a', {href: '#prof=' + s.id}, s.title,
      h('small', {}, [s.created && 'créée le ' + new Date(s.created).toLocaleDateString('fr'), count(s.notebooks.length, 'notebook'), count(Object.keys(s.learners).length, 'apprenant')].filter(Boolean).join(', '))),
    h('button', {className: 'trash', title: 'Supprimer', ariaLabel: 'Supprimer ' + s.title, innerHTML: TRASH, onclick: () => erase(s)}))

  const list = sessions()
  app.replaceChildren(h('main', {className: 'home'},
    h('h1', {}, 'Belay'),
    h('p', {className: 'lead'}, 'Des notebooks Python qui tournent dans le navigateur de chacun, reliés à celui du formateur.'),
    list.length > 0 && h('section', {}, h('h2', {}, 'Mes formations'), h('ul', {className: 'sessions'}, list.map(row))),
    h('section', {}, h('h2', {}, 'Nouvelle formation'),
      h('form', {onsubmit: create(true), className: 'row'},
        h('label', {htmlFor: 'title'}, 'Nom de la formation'), title,
        h('button', {className: 'primary'}, 'Créer et choisir les exercices'),
        h('button', {type: 'button', onclick: create(false)}, 'Créer vide')),
      h('p', {className: 'hint'}, `Belay prépare ${FOLDERS.teacher}, ${FOLDERS.course}, ${FOLDERS.evaluation} et ${FOLDERS.exercises}, puis vous demande le répertoire de vos exercices. Le navigateur peut parler d’« importer » ces fichiers sur le site : ils restent sur votre machine.`)),
    h('section', {}, h('h2', {}, 'Reprendre sur un autre ordinateur'),
      h('label', {className: 'file-label'}, 'Choisir une clé de formation sauvegardée', h('input', {type: 'file', accept: '.json', onchange: restore}))),
    h('p', {className: 'note'}, 'Vous êtes apprenant ? Ouvrez le lien envoyé par votre formateur.')))
}

async function openTeacher(id, exercises) {
  const raw = localStorage[PREFIX + id]
  if (!raw) return message('Formation introuvable', 'Elle n’existe pas dans ce navigateur. Reprenez-la depuis l’accueil avec sa clé sauvegardée.')
  if (!(await onlyTab(PREFIX + id))) return message('Déjà ouverte', 'Cette formation est ouverte dans un autre onglet.')
  return startTeacher(app, JSON.parse(raw), exercises)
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

main().catch(e => {
  console.error(e)
  message('Belay n’a pas pu démarrer', String(e.message || e))
})

