// Zone principale commune aux deux rôles : barre d'outils et notebook sélectionné.
import {h} from './dom.js'
import {NotebookView, ScriptView, TextView, placeIn, returnTo} from './view.js'
import {extensionOf, fileOf, isFile, isPlain, isScript, isText} from './notebook.js'
import {ImageView, canOpen, opensDirectly, save} from './open.js'
import {icon, iconButton, lock, shortcutsButton, showShortcuts} from './ui.js'

const STATUS = {off: 'Python arrêté', loading: 'Démarrage de Python…', idle: 'Python prêt', busy: 'Calcul en cours'}
const TERMINAL = {off: '', loading: 'Starting Python…', idle: 'Interpreter open', busy: 'Running'} // en anglais, comme tout le terminal

export class Workspace {
  constructor() {
    this.el = h('main', {className: 'workspace'})
    this.empty('')
  }

  empty(...content) {
    this.close()
    this.resume = null
    this.fill(h('div', {className: 'empty'}, ...content))
  }

  // --- rechargement de la page : this.resume dit où l'on en était dans le fichier attendu, {key, scroll, cell, focused, cursor, auto} ---
  get scroller() {
    return this.view?.scroller ?? this.el
  }
  /** À retenir pour retrouver l'écran ; null si rien n'est ouvert. */
  where() {
    return this.key ? {key: this.key, scroll: this.scroller.scrollTop, ...placeIn(this.el)} : this.resume
  }

  /** Message à la place d'un fichier qui n'est pas encore là : il reste celui qu'on a demandé. */
  wait(key, ...content) {
    const resume = this.resume?.key === key ? this.resume : {key}
    this.empty(...content)
    this.resume = resume
  }

  /** Vrai si Belay rouvre de lui-même un fichier qui poserait une question ou se téléchargerait : il attend alors un clic. */
  holds(key, title, doc, open) {
    if (this.resume?.key !== key || !this.resume.auto || opensDirectly(title, doc)) return false
    this.resume.auto = false
    const large = canOpen(title, doc)
    this.wait(key, h('p', {}, large ? `« ${title} » est un grand fichier : il ne se rouvre pas tout seul.` : `« ${title} » s’ouvre en dehors de Belay.`),
      h('button', {className: 'primary', onclick: open}, large ? 'Ouvrir…' : 'Télécharger'))
    return true
  }

  /** Revient au même endroit, et y reste le temps que les éditeurs et les images prennent leur taille, sauf si l'on agit avant. */
  goBack(place) {
    returnTo(this.view, place)
    const put = () => (this.scroller.scrollTop = place.scroll ?? 0), sizes = new ResizeObserver(put), acted = new AbortController()
    const settle = (this.settle = () => {
      sizes.disconnect()
      acted.abort()
      clearTimeout(timer)
      this.settle = null
    })
    const timer = setTimeout(settle, 3000)
    for (const type of ['wheel', 'pointerdown', 'keydown']) addEventListener(type, settle, {capture: true, passive: true, signal: acted.signal})
    put()
    sizes.observe(this.view.el)
  }

  /** Barre gardée au-dessus du contenu quand il change ; null pour l'enlever. */
  setBar(el) {
    if (this.bar !== el) this.bar?.remove()
    this.bar = el
    if (!el) this.el.style.removeProperty('--bar')
    else if (el.parentElement !== this.el) this.el.prepend(el)
  }

  fill(...content) {
    for (const child of [...this.el.children]) if (child !== this.bar) child.remove()
    this.el.append(...content)
  }

  close() {
    this.settle?.()
    this.view?.destroy()
    this.forget?.()
    this.view = this.statusEl = null
    this.key = null
  }

  /**
   * @param nb {key, title, context, doc, source, load, awareness, readOnly, controls: {run, interrupt, restart, answer, ask, files}, status}
   * source : le document suivi, quand doc n'en est qu'une copie à lire ; load(doc) promet les octets de ce qui n'est pas un notebook
   */
  open(nb) {
    if (this.key === nb.key && !nb.source) return
    this.close()
    const resume = this.resume?.key === nb.key && this.resume
    this.resume = null
    this.key = nb.key
    const text = isText(nb.doc), script = isScript(nb.doc), plain = isPlain(nb.doc), image = isFile(nb.doc)
    // Python, ou l'autre côté, peut remplacer le contenu par un autre type de fichier : l'éditeur change avec lui.
    const followed = nb.source ?? nb.doc, meta = followed.getMap('meta')
    const onMeta = ({keysChanged}) => {
      if (!keysChanged.has('kind') && !(nb.source && keysChanged.has('file'))) return
      setTimeout(() => {
        if (this.forget !== forget || isFile(followed) && !fileOf(followed)) return
        const title = this.el.querySelector('.nb-head h2').textContent
        if (!canOpen(title, followed) || fileOf(followed)?.text && isFile(followed)) return this.empty(h('p', {}, 'Ce fichier a été remplacé. Cliquez sur son nom pour voir le nouveau.'))
        this.close()
        this.open({...nb, title, doc: followed, source: undefined})
      })
    }
    meta.observe(onMeta)
    const forget = (this.forget = () => (meta.unobserve(onMeta), (this.forget = null)))
    this.view = new (image ? ImageView : text ? TextView : script ? ScriptView : NotebookView)(nb.doc, {title: nb.title, load: nb.load, awareness: nb.awareness, readOnly: nb.readOnly, controls: nb.controls, onFocus: nb.onFocus, onHelp: showShortcuts})
    this.statusEl = script ? this.view.terminal.status : h('span', {className: 'kernel', role: 'status'})
    const c = !text && !image && nb.controls
    this.fill(
      h('header', {className: 'nb-head'},
        h('div', {className: 'nb-title'}, h('div', {className: 'row'}, h('h2', {}, nb.title), nb.readOnly && lock(),
          nb.exportable && iconButton('download', `Télécharger (${extensionOf(nb.doc, nb.title) || 'texte'})`, () => save(this.el.querySelector('.nb-head h2').textContent, nb.doc, nb.load)),
          !plain && shortcutsButton()), h('p', {className: 'context'})),
        // L'état a sa propre ligne, toujours présente : son texte change sans rien déplacer.
        c && script && !nb.readOnly && h('div', {className: 'nb-tools'},
          h('button', {onclick: () => this.view.format(), title: 'Remettre le code au propre (Échap, puis F)'}, 'Mettre en forme'), this.runButton()),
        c && !script && h('div', {className: 'nb-side'}, h('div', {className: 'nb-tools'},
          h('div', {className: 'kernel-tools', role: 'group', ariaLabel: 'Python'},
            h('button', {onclick: () => this.view.runAll()}, icon('runAll'), 'Tout exécuter'),
            h('button', {onclick: c.interrupt}, icon('stop'), 'Arrêter le calcul'),
            h('button', {onclick: () => confirm('Redémarrer Python ? Les variables seront perdues, pas le code.') && c.restart()}, icon('restart'), 'Redémarrer Python'))),
          this.statusEl),
        text && !nb.readOnly && h('span', {className: 'kernel'}, 'Enregistré automatiquement')),
      this.view.el)
    this.plain = plain
    this.setContext(nb.key, nb.context)
    this.el.scrollTop = 0
    if (resume) this.goBack(resume)
    if (nb.status && c) this.setStatus(nb.key, nb.status)
  }

  /** ▷ : lance le fichier dans son terminal. */
  runButton() {
    const button = h('button', {className: 'run-file', ariaLabel: 'Exécuter le fichier Python', onclick: () => this.view.runAll()}, icon('play'))
    const show = (this.view.terminal.onState = running => {
      button.disabled = running
      button.title = running ? 'Un programme est en cours dans le terminal : Ctrl+C l’arrête.' : 'Exécuter le fichier Python dans le terminal (Ctrl+Entrée)'
    })
    show(Boolean(this.view.terminal.running))
    return button
  }

  rename(key, title) {
    if (key === this.key) this.el.querySelector('.nb-head h2').textContent = title
  }

  /** Dit sous le titre qui voit ce notebook et qui peut le modifier. */
  setContext(key, context) {
    if (key !== this.key) return
    this.el.querySelector('.context').textContent = this.plain ? context.replace(/notebook/i, m => (m[0] === 'N' ? 'Fichier' : 'fichier')) : context
  }

  setStatus(key, {status, detail}) {
    if (key !== this.key || !this.statusEl) return
    this.statusEl.dataset.status = status
    this.statusEl.textContent = this.statusEl.title = detail || (this.view.terminal ? TERMINAL : STATUS)[status]
  }
}
