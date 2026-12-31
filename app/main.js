import {createUserIdentity, exportUserIdentity} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {startTeacher} from './teacher.js'
import {startLearner} from './learner.js'
import {newId} from './notebook.js'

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

const sessions = () => Object.keys(localStorage).filter(k => k.startsWith('belay:prof:')).map(k => JSON.parse(localStorage[k]))

function home() {
  const title = h('input', {placeholder: 'Python pour la data, janvier 2027', required: true, id: 'title'})
  const create = async e => {
    e.preventDefault()
    const identity = await createUserIdentity()
    const random = crypto.getRandomValues(new Uint8Array(18))
    const session = {
      id: newId() + newId(),
      title: title.value.trim(),
      secret: btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_'),
      key: exportUserIdentity(identity),
      notebooks: [],
      learners: {}
    }
    localStorage['belay:prof:' + session.id] = JSON.stringify(session)
    location.hash = 'prof=' + session.id
  }
  const restore = async e => {
    const [file] = e.target.files
    if (!file) return
    try {
      const s = JSON.parse(await file.text())
      if (!/^[\w-]+$/.test(s.id) || !s.key || !s.secret) throw new Error()
      if (localStorage['belay:prof:' + s.id] && !confirm('Cette formation existe déjà ici. Remplacer sa configuration ?')) return
      localStorage['belay:prof:' + s.id] = JSON.stringify({...s, notebooks: [], folders: []})
      location.hash = 'prof=' + s.id
    } catch {
      alert('Ce fichier n’est pas une clé de formation Belay.')
    }
  }
  const list = sessions()
  app.replaceChildren(h('main', {className: 'home'},
    h('h1', {}, 'Belay'),
    h('p', {className: 'lead'}, 'Des notebooks Python qui tournent dans le navigateur de chacun, reliés à celui du formateur.'),
    list.length > 0 && h('section', {}, h('h2', {}, 'Mes formations'),
      h('ul', {className: 'sessions'}, list.map(s => h('li', {}, h('a', {href: '#prof=' + s.id}, s.title))))),
    h('section', {}, h('h2', {}, 'Nouvelle formation'),
      h('form', {onsubmit: create, className: 'row'},
        h('label', {htmlFor: 'title'}, 'Nom de la formation'), title, h('button', {className: 'primary'}, 'Créer'))),
    h('section', {}, h('h2', {}, 'Reprendre sur un autre ordinateur'),
      h('label', {className: 'file-label'}, 'Choisir une clé de formation sauvegardée', h('input', {type: 'file', accept: '.json', onchange: restore}))),
    h('p', {className: 'note'}, 'Vous êtes apprenant ? Ouvrez le lien envoyé par votre formateur.')))
}

function message(title, text) {
  app.replaceChildren(h('main', {className: 'home'}, h('h1', {}, title), h('p', {className: 'lead'}, text)))
}

async function main() {
  addEventListener('hashchange', () => location.reload())
  await isolate()
  const [, role, value] = /^#(prof|j)=(.+)$/.exec(location.hash) ?? []
  if (!role) return home()
  navigator.storage?.persist?.()
  if (role === 'prof') {
    const raw = localStorage['belay:prof:' + value]
    if (!raw) return message('Formation introuvable', 'Elle n’existe pas dans ce navigateur. Reprenez-la depuis l’accueil avec sa clé sauvegardée.')
    if (!(await onlyTab('belay:prof:' + value))) return message('Déjà ouverte', 'Cette formation est ouverte dans un autre onglet.')
    return startTeacher(app, JSON.parse(raw))
  }
  const [id, secret, teacher] = value.split('.')
  if (!id || !secret || !teacher) return message('Lien incomplet', 'Demandez à votre formateur de vous renvoyer le lien.')
  if (!(await onlyTab('belay:learner:' + id))) return message('Déjà ouverte', 'Cette formation est ouverte dans un autre onglet.')
  return startLearner(app, {id, secret, teacher})
}

main().catch(e => {
  console.error(e)
  message('Belay n’a pas pu démarrer', String(e.message || e))
})

