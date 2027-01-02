// Main area, common to both roles: toolbar and selected notebook.
import {h} from './dom.js'
import {put, t} from './lang.js'
import {NotebookView, ScriptView, TextView, placeIn, returnTo} from './view.js'
import {extensionOf, fileOf, isFile, isPlain, isScript, isText} from './notebook.js'
import {ImageView, canOpen, opensDirectly, save} from './open.js'
import {icon, iconButton, lock, shortcutsButton, showShortcuts} from './ui.js'

const STATUS = {off: t('Python arrêté', 'Python stopped'), loading: t('Démarrage de Python…', 'Starting Python…'), idle: t('Python prêt', 'Python ready'), busy: t('Calcul en cours', 'Running')}
const TERMINAL = {off: '', loading: 'Starting Python…', idle: 'Interpreter open', busy: 'Running'} // in English, like the whole terminal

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

  // --- page reload: this.resume says where we were in the expected file, {key, scroll, cell, focused, cursor, auto} ---
  get scroller() {
    return this.view?.scroller ?? this.el
  }
  /** To remember in order to restore the screen; null if nothing is open. */
  where() {
    return this.key ? {key: this.key, scroll: this.scroller.scrollTop, ...placeIn(this.el)} : this.resume
  }

  /** Message in place of a file that is not here yet: it remains the one that was asked for. */
  wait(key, ...content) {
    const resume = this.resume?.key === key ? this.resume : {key}
    this.empty(...content)
    this.resume = resume
  }

  /** True if Belay is reopening on its own a file that would ask a question or get downloaded: it then waits for a click. */
  holds(key, title, doc, open) {
    if (this.resume?.key !== key || !this.resume.auto || opensDirectly(title, doc)) return false
    this.resume.auto = false
    const large = canOpen(title, doc)
    this.wait(key, h('p', {}, large ? t(`« ${title} » est un grand fichier : il ne se rouvre pas tout seul.`, `“${title}” is a large file: it does not reopen on its own.`) : t(`« ${title} » s’ouvre en dehors de Belay.`, `“${title}” opens outside Belay.`)),
      h('button', {className: 'primary', onclick: open}, large ? t('Ouvrir…', 'Open…') : t('Télécharger', 'Download')))
    return true
  }

  /** Goes back to the same place, and stays there while the editors and images take their size, unless the user acts before. */
  goBack(place) {
    this.settle?.()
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

  /** Bar kept above the content when it changes; null to remove it. */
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
    this.el.dataset.view = ''
  }

  /**
   * @param nb {key, title, context, doc, source, load, awareness, readOnly, controls: {run, interrupt, restart, answer, ask, files}, status}
   * source: the document being followed, when doc is only a copy to read; load(doc) promises the bytes of what is not a notebook
   */
  open(nb) {
    if (this.key === nb.key && !nb.source) return
    this.close()
    const resume = this.resume?.key === nb.key && this.resume
    this.resume = null
    this.key = nb.key
    const text = isText(nb.doc), script = isScript(nb.doc), plain = isPlain(nb.doc), image = isFile(nb.doc)
    // Python, or the other side, may replace the content by another type of file: the editor changes with it.
    const followed = nb.source ?? nb.doc, meta = followed.getMap('meta')
    const onMeta = ({keysChanged}) => {
      if (!keysChanged.has('kind') && !(nb.source && keysChanged.has('file'))) return
      setTimeout(() => {
        if (this.forget !== forget || isFile(followed) && !fileOf(followed)) return
        const title = this.el.querySelector('.nb-head h2').textContent
        if (!canOpen(title, followed) || fileOf(followed)?.text && isFile(followed)) return this.empty(h('p', {}, t('Ce fichier a été remplacé. Cliquez sur son nom pour voir le nouveau.', 'This file has been replaced. Click its name to see the new one.')))
        this.close()
        this.open({...nb, title, doc: followed, source: undefined})
      })
    }
    meta.observe(onMeta)
    const forget = (this.forget = () => (meta.unobserve(onMeta), (this.forget = null)))
    this.view = new (image ? ImageView : text ? TextView : script ? ScriptView : NotebookView)(nb.doc, {title: nb.title, load: nb.load, awareness: nb.awareness, readOnly: nb.readOnly, controls: nb.controls, onFocus: nb.onFocus, onHelp: showShortcuts})
    this.el.dataset.view = script ? 'script' : text ? 'text' : '' // for style.css: a :has() there would look through the whole notebook at each key
    this.statusEl = script ? this.view.terminal.status : h('span', {className: 'kernel', role: 'status'})
    const c = !text && !image && nb.controls
    const tool = (name, label, onclick) => h('button', {title: label, onclick}, icon(name), label) // only the icon if the file has little room
    this.fill(
      h('header', {className: 'nb-head'},
        h('div', {className: 'nb-title'}, h('div', {className: 'row'}, h('h2', {}, nb.title), nb.readOnly && lock(),
          nb.exportable && iconButton('download', t(`Télécharger (${extensionOf(nb.doc, nb.title) || 'texte'})`, `Download (${extensionOf(nb.doc, nb.title) || 'text'})`), () => save(this.el.querySelector('.nb-head h2').textContent, nb.doc, nb.load)),
          !plain && shortcutsButton()), h('p', {className: 'context'})),
        // The status has its own line, always there: its text changes without moving anything.
        c && script && !nb.readOnly && h('div', {className: 'nb-tools'},
          h('button', {onclick: () => this.view.format(), title: t('Remettre le code au propre (Échap, puis F)', 'Tidy up the code (Esc, then F)')}, t('Mettre en forme', 'Format')), this.runButton()),
        c && !script && h('div', {className: 'nb-side'}, h('div', {className: 'nb-tools'},
          h('div', {className: 'kernel-tools', role: 'group', ariaLabel: 'Python'},
            tool('runAll', t('Tout exécuter', 'Run all'), () => this.view.runAll()),
            tool('stop', t('Arrêter le calcul', 'Stop running'), c.interrupt),
            tool('restart', t('Redémarrer Python', 'Restart Python'), () => confirm(t('Redémarrer Python ? Les variables seront perdues, pas le code.', 'Restart Python? The variables will be lost, not the code.')) && c.restart()))),
          this.statusEl),
        text && !nb.readOnly && h('span', {className: 'kernel'}, t('Enregistré automatiquement', 'Saved automatically'))),
      this.view.el)
    this.plain = plain
    this.setContext(nb.key, nb.context)
    this.el.scrollTop = 0
    if (resume) this.goBack(resume)
    if (nb.status && c) this.setStatus(nb.key, nb.status)
  }

  /** ▷: runs the file in its terminal. */
  runButton() {
    const button = h('button', {className: 'run-file', ariaLabel: t('Exécuter le fichier Python', 'Run the Python file'), onclick: () => this.view.runAll()}, icon('play'))
    const show = (this.view.terminal.onState = running => {
      button.disabled = running
      put(button, 'title', running ? t('Un programme est en cours dans le terminal : Ctrl+C l’arrête.', 'A program is running in the terminal: Ctrl+C stops it.')
        : t('Exécuter le fichier Python dans le terminal (Ctrl+Entrée)', 'Run the Python file in the terminal (Ctrl+Enter)'))
    })
    show(Boolean(this.view.terminal.running))
    return button
  }

  rename(key, title) {
    if (key === this.key) this.el.querySelector('.nb-head h2').textContent = title
  }

  /** Says under the title who sees this notebook and who can edit it. */
  setContext(key, context) {
    if (key !== this.key) return
    const named = (text, file) => String(text).replace(/notebook/i, m => (m[0] === 'N' ? file[0].toUpperCase() + file.slice(1) : file))
    put(this.el.querySelector('.context'), 'textContent', this.plain ? t(() => named(context, 'fichier'), () => named(context, 'file')) : context)
  }

  setStatus(key, {status, detail}) {
    if (key !== this.key || !this.statusEl) return
    this.statusEl.dataset.status = status
    const text = detail || (this.view.terminal ? TERMINAL : STATUS)[status]
    for (const key of ['textContent', 'title']) put(this.statusEl, key, text)
  }
}
