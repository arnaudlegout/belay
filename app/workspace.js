// Zone principale commune aux deux rôles : barre d'outils et notebook sélectionné.
import {h} from './dom.js'
import {NotebookView, ScriptView, TextView} from './view.js'
import {extensionOf, fileOf, isFile, isPlain, isScript, isText} from './notebook.js'
import {ImageView, canOpen, save} from './open.js'
import {icon, iconButton, lock, shortcutsButton, showShortcuts} from './ui.js'

const STATUS = {off: 'Python arrêté', loading: 'Démarrage de Python…', idle: 'Python prêt', busy: 'Calcul en cours'}

export class Workspace {
  constructor() {
    this.el = h('main', {className: 'workspace'})
    this.empty('')
  }

  empty(...content) {
    this.close()
    this.fill(h('div', {className: 'empty'}, ...content))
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
    this.statusEl = h('span', {className: 'kernel', role: 'status'})
    const c = !text && !image && nb.controls
    this.fill(
      h('header', {className: 'nb-head'},
        h('div', {className: 'nb-title'}, h('div', {className: 'row'}, h('h2', {}, nb.title), nb.readOnly && lock(),
          nb.exportable && iconButton('download', `Télécharger (${extensionOf(nb.doc, nb.title) || 'texte'})`, () => save(this.el.querySelector('.nb-head h2').textContent, nb.doc, nb.load)),
          !plain && shortcutsButton()), h('p', {className: 'context'})),
        // L'état a sa propre ligne, toujours présente : son texte change sans rien déplacer.
        c && h('div', {className: 'nb-side'}, h('div', {className: 'nb-tools'},
          script && !nb.readOnly && h('button', {onclick: () => this.view.format(), title: 'Remettre le code au propre (Échap, puis F)'}, 'Mettre en forme'),
          h('div', {className: 'kernel-tools', role: 'group', ariaLabel: 'Python'},
            script ? h('button', {onclick: () => this.view.runAll(), title: 'Exécuter tout le fichier, avec des variables neuves (Ctrl+Entrée)'}, icon('play'), 'Exécuter')
              : h('button', {onclick: () => this.view.runAll()}, icon('runAll'), 'Tout exécuter'),
            h('button', {onclick: c.interrupt}, icon('stop'), 'Arrêter le calcul'),
            h('button', {onclick: () => confirm('Redémarrer Python ? Les variables seront perdues, pas le code.') && c.restart()}, icon('restart'), 'Redémarrer Python'))),
          this.statusEl),
        text && !nb.readOnly && h('span', {className: 'kernel'}, 'Enregistré automatiquement')),
      this.view.el)
    this.plain = plain
    this.setContext(nb.key, nb.context)
    this.el.scrollTop = 0
    if (nb.status && c) this.setStatus(nb.key, nb.status)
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
    this.statusEl.textContent = this.statusEl.title = detail || STATUS[status]
  }
}
