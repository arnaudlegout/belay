import {createUserIdentity, exportUserIdentity} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {startTeacher} from './teacher.js'
import {startLearner} from './learner.js'
import {newId} from './notebook.js'
import {forgetPending} from './store.js'
import {authorize, backup, backupBox, browserName, enable, eraseDocs, eraseSaved, forgetDate, lostNotebooks, modifiedAt, onBackup, pickBackup, ready, repair, restore, saved, savedAlone, supported} from './backup.js'
import {Blobs} from './files.js'
import {setupPage} from './setup.js'
import {SCREEN, languageButton, logo} from './ui.js'
import {FOLDERS} from './template.js'
import {countEn, countFr, put, setUsual, t} from './lang.js'

const app = document.getElementById('app')
document.body.append(languageButton('corner')) // for the pages without a title bar

async function isolate() {
  if (self.crossOriginIsolated || !navigator.serviceWorker) return
  try {
    await navigator.serviceWorker.register('sw.js')
    await navigator.serviceWorker.ready
    if (sessionStorage.getItem('belay:isolated')) return // the browser cannot do it: we go on without
    sessionStorage.setItem('belay:isolated', '1')
    location.reload()
    await new Promise(() => {})
  } catch (e) {
    console.warn('service worker unavailable', e)
  }
}

/** A single page open per session: two tabs would write into the same notebooks. */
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
const plain = text => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr')
const sameTitle = title => {
  return sessions().find(s => plain(s.title) === plain(title))
}

/** language: of the learners' pages, 'fr' unless chosen otherwise when preparing the course. */
async function newSession(title, language = 'fr') {
  const random = crypto.getRandomValues(new Uint8Array(18))
  const session = {
    id: newId() + newId(),
    title: title.trim().replace(/\s+/g, ' '),
    language,
    created: Date.now(),
    secret: btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_'),
    key: exportUserIdentity(await createUserIdentity()),
    notebooks: [],
    learners: {}
  }
  localStorage[PREFIX + session.id] = JSON.stringify(session)
  return session
}

/** Erases the course and the copy of the learners' work; returns false if it is open elsewhere. */
async function deleteSession(s) {
  return navigator.locks.request(PREFIX + s.id, {ifAvailable: true}, async lock => {
    if (!lock) return false
    await eraseSaved(s.id)
    // The same browser may also hold the learner space of this course: it is left alone.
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

const when = time => (format => t(format('fr'), format('en-GB')))(locale => new Date(time).toLocaleString(locale, {dateStyle: 'short', timeStyle: 'short'}))
const date = time => (time ? when(time) : t('date inconnue', 'unknown date'))
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>'

/** Outside Chrome: say first what to do, then why. A page cannot open another browser. */
function useChrome() {
  const copied = h('span', {role: 'status'})
  const copy = h('button', {className: 'primary', onclick: async () => {
    await navigator.clipboard.writeText(location.origin + location.pathname)
    put(copied, 'textContent', t('Adresse copiée : collez-la dans Chrome.', 'Address copied: paste it into Chrome.'))
  }}, t('Copier l’adresse pour l’ouvrir dans Chrome', 'Copy the address to open it in Chrome'))
  return h('section', {className: 'warning', role: 'alert'}, h('h2', {}, t('Formateur : utilisez Chrome', 'Trainer: use Chrome')),
    h('p', {}, t(() => `Seul Chrome sauvegarde vos formations. Belay ne fonctionne que partiellement dans ${browserName} : effacer les données du navigateur y supprime tout.`,
      () => `Only Chrome backs up your courses. Belay only partly works in ${browserName}: clearing the browser’s data there deletes everything.`)),
    h('div', {className: 'row'}, copy, h('a', {href: 'https://www.google.com/chrome/', target: '_blank', rel: 'noopener'}, t('Installer Chrome', 'Install Chrome')), copied),
    sessions().length > 0 && h('p', {className: 'hint'}, t(() => `Les formations déjà créées ici restent dans ${browserName}. Vos apprenants, eux, peuvent garder leur navigateur.`,
      () => `The courses already created here stay in ${browserName}. Your learners can keep their own browser.`)))
}

const to = (name, href) => h('a', {href, target: '_blank', rel: 'noopener'}, name)

/** The author and their activities, in one discreet line. */
const author = () => h('p', {className: 'author'}, t('Belay est créé par ', 'Belay is created by '), to('Arnaud Legout', 'https://arnaudlegout.fr/'),
  t(', avec l’aide de Claude Opus. Découvrez ses ', ', with the help of Claude Opus. Discover the '), to(t('formations Python et data science', 'Python and data science courses'), 'https://arnaudlegout.fr/formation/'),
  t(' et son activité de ', ' and the '), to(t('conseil en data science', 'data science consulting'), 'https://arnaudlegout.fr/consulting/'), '.')

/** The open source projects Belay is built on. */
function credits() {
  return h('footer', {className: 'credits'}, t('Belay repose sur ', 'Belay is built on '), to('Pyodide', 'https://pyodide.org'), t(', qui fait tourner Python dans le navigateur, ainsi que sur ', ', which runs Python in the browser, and on '),
    to('Yjs', 'https://yjs.dev'), t(' (collaboration en temps réel), ', ' (real-time collaboration), '), to('Trystero', 'https://github.com/dmotz/trystero'), t(' (liaison entre navigateurs), ', ' (link between browsers), '),
    to('CodeMirror', 'https://codemirror.net'), t(' (éditeur de code), ', ' (code editor), '), to('basedpyright', 'https://docs.basedpyright.com'), t(' (complétion), ', ' (completion), '),
    to('Ruff', 'https://docs.astral.sh/ruff'), t(' (mise en forme du code), ', ' (code formatting), '), to('marked', 'https://marked.js.org'), ', ', to('DOMPurify', 'https://github.com/cure53/DOMPurify'),
    t(' et ', ' and '), to('KaTeX', 'https://katex.org'), t(' (textes et formules).', ' (texts and formulas).'))
}

function home() {
  const title = h('input', {placeholder: t('Python pour la data, janvier 2027', 'Python for data, January 2027'), required: true, id: 'title', pattern: '.*\\S.*'})

  /** Creates the course, or opens the one that already has this name. */
  const create = fromTemplate => async e => {
    e.preventDefault()
    if (!title.reportValidity()) return
    const existing = sameTitle(title.value)
    if (existing) return (location.hash = 'prof=' + existing.id)
    const kept = entries.find(e => plain(e.index.session.title) === plain(title.value))
    if (kept) return reopen(kept)
    const name = title.value
    const start = async setup => {
      const session = await newSession(name, setup?.language)
      // Without reloading: the chosen files would be lost.
      history[setup ? 'replaceState' : 'pushState'](null, '', '#prof=' + session.id)
      await openTeacher(session.id, setup)
    }
    if (!fromTemplate) return start()
    history.pushState(null, '', '#preparer') // the "Back" button leads to the home page
    app.replaceChildren(setupPage(name.trim(), {onCreate: setup => start(setup).catch(failed), onCancel: () => history.back()}))
    scrollTo(0, 0)
  }

  /** Puts a saved course back into the browser, then opens it. */
  const bringBack = entry => {
    const {session, savedAt} = entry.index
    return restore(entry, sameTitle(session.title) ? String(t(() => `${session.title} (sauvegarde du ${when(savedAt)})`, () => `${session.title} (backup of ${when(savedAt)})`)) : session.title)
  }
  const reopen = async entry => {
    const {session} = entry.index
    app.replaceChildren(h('main', {className: 'home'}, h('h1', {}, session.title), h('p', {className: 'lead', role: 'status'}, t('Ouverture…', 'Opening…'))))
    const lost = await bringBack(entry)
    if (lost) alert(t(`${countFr(lost, 'fichier')} de la sauvegarde manque${lost > 1 ? 'nt' : ''}. Le reste a été repris.`, `${countEn(lost, 'file')} of the backup ${lost > 1 ? 'are' : 'is'} missing. The rest has been recovered.`))
    location.hash = 'prof=' + session.id
  }
  let entries = [] // saved courses

  const erase = async s => {
    // Without access to the folder, the backup would stay and the course would show up again.
    if (backup.enabled && !(await authorize())) return alert(t('Autorisez d’abord l’accès au répertoire de sauvegarde, pour que la sauvegarde soit supprimée elle aussi.', 'First allow access to the backup folder, so that the backup is deleted too.'))
    const people = Object.keys(s.learners).length
    if (!confirm(t(`Supprimer définitivement « ${s.title} » ?\n\nSes notebooks${people ? `, la copie du travail de ${countFr(people, 'apprenant')}, y compris les évaluations,` : ''} et son lien d’invitation seront perdus${backup.granted ? ', ainsi que sa sauvegarde automatique' : ''}. Vos autres fichiers et ce que les apprenants ont chez eux ne sont pas touchés.`,
      `Delete “${s.title}” for good?\n\nIts notebooks${people ? `, the copy of the work of ${countEn(people, 'learner')}, evaluations included,` : ''} and its invitation link will be lost${backup.granted ? ', as well as its automatic backup' : ''}. Your other files and what the learners have on their side are not touched.`))) return
    if (!(await deleteSession(s))) alert(t('Cette formation est ouverte dans un autre onglet. Fermez-le d’abord.', 'This course is open in another tab. Close it first.'))
    home()
  }

  /** A click opens the version in the browser or, if it is no longer there, the one in the backup. */
  const row = (s, here, entry) => h('li', {},
    h('a', here ? {href: '#prof=' + s.id} : {href: '#', onclick: e => (e.preventDefault(), reopen(entry).catch(e => message(t('Reprise impossible', 'Recovery failed'), String(e.message || e))))}, h('span', {className: 'name', title: s.title}, s.title),
      h('small', {}, ((notebooks, learners) => t(`${countFr(notebooks, 'notebook')}, ${countFr(learners, 'apprenant')}`, `${countEn(notebooks, 'notebook')}, ${countEn(learners, 'learner')}`))(s.notebooks.filter(n => !n.evaluation).length, Object.keys(s.learners).length)),
      h('small', {className: 'versions'},
        h('span', {}, t(() => `Navigateur : ${here ? date(modifiedAt(s.id)) : 'absente'}`, () => `Browser: ${here ? date(modifiedAt(s.id)) : 'missing'}`)),
        backup.enabled && backup.granted && h('span', {}, t(() => `Sauvegarde : ${entry ? date(entry.index.modified) : 'aucune'}`, () => `Backup: ${entry ? date(entry.index.modified) : 'none'}`)))),
    h('button', {className: 'trash', title: t('Supprimer', 'Delete'), ariaLabel: t(`Supprimer ${s.title}`, `Delete ${s.title}`), innerHTML: TRASH, onclick: () => erase(s)}))

  const mine = h('section'), autosave = h('section')
  const found = h('span', {role: 'status'})
  const RECOVER = t('Restaurer des formations perdues', 'Recover lost courses')
  let empty = false // the backup folder holds no course: no point in searching it
  let searched = false // fruitless search: the button then offers another folder
  const result = (text, again) => {
    put(found, 'textContent', text)
    searched = again
    put(recover, 'textContent', again ? t('Choisir un autre répertoire…', 'Choose another folder…') : RECOVER)
  }

  /** Looks for the lost courses in the backup folder or, if there is none, in the one pointed at: the one that gathers them all, or that of a single course. */
  async function search() {
    const known = backup.directory && backup.state !== 'gone' && !empty && !searched
    let root = backup.directory
    if (known) {
      if (!(await authorize()) && backup.directory) return result(t(`L’accès au répertoire « ${root.name} » n’a pas été autorisé.`, `Access to the folder “${root.name}” was not allowed.`), true)
    } else if (!(root = await pickBackup())) return
    result(t('Recherche…', 'Searching…'), searched)
    const alone = await savedAlone(root)
    const all = [alone, ...(await saved(root))].filter(Boolean).sort((a, b) => b.index.savedAt - a.index.savedAt)
      .filter((e, k, list) => list.findIndex(x => x.index.session.id === e.index.session.id) === k) // the most recent of each
    if (known && backup.state === 'gone') return result(t(`Le répertoire « ${root.name} » est introuvable.`, `The folder “${root.name}” cannot be found.`), true)
    // A folder without any course is not remembered: the next backups would go there by mistake.
    if (!all.length) return result(t(`Le répertoire « ${root.name} » ne contient aucune formation sauvegardée.`, `The folder “${root.name}” contains no backed-up course.`), true)
    if (!known && !alone) {
      // A backup already in use stays where it is.
      const inUse = backup.enabled && backup.state !== 'gone' && (!backup.granted || (await saved()).length > 0)
      if (!inUse) await enable({directory: root})
    }
    const lost = all.filter(e => !localStorage[PREFIX + e.index.session.id])
    for (const e of lost) {
      put(found, 'textContent', t(`Restauration de « ${e.index.session.title} »…`, `Recovering “${e.index.session.title}”…`))
      await bringBack(e)
    }
    if (root === backup.directory) entries = all
    const names = lost.map(e => e.index.session.title).join(', ')
    const restored = t(`${countFr(lost.length, 'formation')} restaurée${lost.length > 1 ? 's' : ''} : ${names}.`, `${countEn(lost.length, 'course')} recovered: ${names}.`)
    if (alone) result(t(() => `${lost.length ? restored : `« ${alone.index.session.title} » est déjà dans ce navigateur.`} Pour les autres, choisissez le répertoire qui les réunit.`,
      () => `${lost.length ? restored : `“${alone.index.session.title}” is already in this browser.`} For the others, choose the folder that gathers them.`), true)
    else if (lost.length) result(restored, false)
    else result(t(`Aucune formation perdue dans le répertoire « ${root.name} ».`, `No lost course in the folder “${root.name}”.`), true)
  }
  const recover = h('button', {title: t('Reprend dans le répertoire de sauvegarde les formations absentes de ce navigateur', 'Takes back from the backup folder the courses missing from this browser'), onclick: async () => {
    recover.disabled = true
    try {
      await search()
    } catch (e) {
      console.warn('recovery', e)
      result(t(`La restauration a échoué : ${e.message}`, `The recovery failed: ${e.message}`), true)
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
      h('div', {className: 'list-head'}, h('h2', {}, t('Mes formations', 'My courses'), list.length > 0 && h('small', {}, String(list.length))), supported && h('div', {className: 'recover'}, found, recover)),
      list.length > 0 ? h('ul', {className: 'sessions'}, list) : h('p', {className: 'hint'}, t('Aucune formation dans ce navigateur.', 'No course in this browser.'))
    ])
  }
  function drawBackup() {
    const {enabled, granted, directory} = backup
    autosave.className = enabled && granted ? '' : 'inactive'
    autosave.replaceChildren(h('div', {className: 'list-head'}, h('h2', {}, t('Sauvegarde', 'Backup')), enabled && h('div', {className: 'row'},
      !granted && h('button', {className: 'primary', onclick: () => enable()}, t('Autoriser l’accès', 'Allow access')), h('button', {onclick: () => enable({change: true})}, t('Changer de répertoire…', 'Change folder…')))), box,
      h('p', {className: 'hint'}, !enabled ? t('Pour l’instant, vos formations n’existent que dans ce navigateur : effacer ses données, par exemple en même temps que les cookies, les supprimerait entièrement. Activez la sauvegarde et choisissez un répertoire, par exemple « Belay » dans vos documents : une copie y sera tenue à jour, et vous pourrez toujours rouvrir vos formations.', 'For now, your courses only exist in this browser: clearing its data, for instance along with the cookies, would delete them entirely. Turn on backup and choose a folder, for instance “Belay” in your documents: a copy will be kept up to date there, and you will always be able to reopen your courses.')
        : !granted ? t(`Le navigateur demande votre accord pour ouvrir le répertoire « ${directory.name} ». Choisissez « Autoriser à chaque visite » pour qu’il ne le redemande plus.`, `The browser asks for your permission to open the folder “${directory.name}”. Choose “Allow on every visit” so that it does not ask again.`)
        : t(`Une copie de vos formations est tenue à jour en dehors du navigateur, dans le répertoire « ${directory.name} ». Même si les données du navigateur sont effacées, vous pourrez les rouvrir ici. Ce répertoire contient vos notebooks et votre accès de formateur : ne le partagez pas.`, `A copy of your courses is kept up to date outside the browser, in the folder “${directory.name}”. Even if the browser’s data is cleared, you will be able to reopen them here. This folder contains your notebooks and your trainer access: do not share it.`)))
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
    h('p', {className: 'tagline'}, t('Des notebooks collaboratifs en temps réel pour vos formations Python, data science et machine learning.', 'Real-time collaborative notebooks for your Python, data science and machine learning courses.')),
    h('p', {className: 'lead'}, t('Formateur et apprenants travaillent ensemble dans les mêmes notebooks, depuis un simple navigateur. C’est gratuit, sans rien à installer ni serveur à gérer.', 'Trainer and learners work together in the same notebooks, from a simple browser. It is free, with nothing to install and no server to manage.')),
    !supported && useChrome(),
    h('div', {className: 'cards'}, h('section', {}, h('h2', {}, t('Nouvelle formation', 'New course')),
      h('form', {onsubmit: create(true)},
        h('div', {className: 'row'}, h('label', {htmlFor: 'title'}, t('Nom de la formation', 'Name of the course')), title),
        h('div', {className: 'kinds'},
          h('div', {className: 'kind'}, h('button', {className: 'primary'}, t('Créer une formation préconfigurée', 'Create a preconfigured course')),
            h('p', {}, t(`Les répertoires ${FOLDERS.teacher}, ${FOLDERS.course} et ${FOLDERS.exercises} sont déjà prêts. L’étape suivante vous propose d’importer vos exercices, les exemples du cours et votre fichier d’évaluation.`, `The folders ${FOLDERS.teacher}, ${FOLDERS.course} and ${FOLDERS.exercises} are ready. The next step lets you import your exercises, the course examples and your evaluation file.`))),
          h('div', {className: 'kind'}, h('button', {type: 'button', onclick: create(false)}, t('Créer une formation vide', 'Create an empty course')),
            h('p', {}, t('La session démarre sans aucun répertoire ni notebook. Vous ajoutez tout vous-même.', 'The session starts without any folder or notebook. You add everything yourself.')))))), mine, supported && autosave),
    h('p', {className: 'note'}, t('Vous êtes apprenant ? Ouvrez le lien envoyé par votre formateur.', 'Are you a learner? Open the link sent by your trainer.')), author(), credits()))
}

async function openTeacher(id, setup) {
  const raw = localStorage[PREFIX + id]
  if (!raw) return message(t('Formation introuvable', 'Course not found'), t('Elle n’est pas dans ce navigateur. Si vous aviez activé la sauvegarde automatique, rouvrez-la depuis l’accueil.', 'It is not in this browser. If you had turned on automatic backup, reopen it from the home page.'))
  if (!(await onlyTab(PREFIX + id))) return message(t('Déjà ouverte', 'Already open'), t('Cette formation est ouverte dans un autre onglet.', 'This course is open in another tab.'))
  await ready
  const session = JSON.parse(raw)
  if (backup.enabled && (await lostNotebooks(session)).length) {
    // The browser has lost contents: take them back before the backup gets replaced by nothing.
    if (!backup.granted) await new Promise(resolve => {
      message(session.title, t('Ce navigateur a perdu une partie de cette formation. Belay peut la reprendre dans votre sauvegarde.', 'This browser has lost part of this course. Belay can take it back from your backup.'))
      app.firstChild.append(h('button', {className: 'primary', onclick: async () => (await authorize()) && resolve()}, t('Reprendre la sauvegarde', 'Take back the backup')))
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
  const [id, secret, teacher, language] = value.split('.')
  setUsual(language)
  if (!id || !secret || !teacher) return message(t('Lien incomplet', 'Incomplete link'), t('Demandez à votre formateur de vous renvoyer le lien.', 'Ask your trainer to send you the link again.'))
  if (!(await onlyTab('belay:learner:' + id))) return message(t('Déjà ouverte', 'Already open'), t('Cette formation est ouverte dans un autre onglet.', 'This course is open in another tab.'))
  return startLearner(app, {id, secret, teacher})
}

function failed(e) {
  console.error(e)
  message(t('Belay n’a pas pu démarrer', 'Belay could not start'), String(e.message || e))
}
main().catch(failed)

