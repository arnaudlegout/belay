// Zone principale commune aux deux rôles : barre d'outils et notebook sélectionné.
import {h, download} from './dom.js'
import {NotebookView, ScriptView, TextView} from './view.js'
import {extensionOf, fileName, isPlain, isScript, isText, textOf, toIpynb} from './notebook.js'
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
    this.view = this.statusEl = null
    this.key = null
  }

  /** @param nb {key, title, context, doc, awareness, readOnly, controls: {run, interrupt, restart, answer, ask, files}, status} */
  open(nb) {
    if (this.key === nb.key) return
    this.close()
    this.key = nb.key
    const text = isText(nb.doc), script = isScript(nb.doc), plain = isPlain(nb.doc)
    this.view = new (text ? TextView : script ? ScriptView : NotebookView)(nb.doc, {awareness: nb.awareness, readOnly: nb.readOnly, controls: nb.controls, onFocus: nb.onFocus, onHelp: showShortcuts})
    this.statusEl = h('span', {className: 'kernel', role: 'status'})
    const c = !text && nb.controls
    this.fill(
      h('header', {className: 'nb-head'},
        h('div', {className: 'nb-title'}, h('div', {className: 'row'}, h('h2', {}, nb.title), nb.readOnly && lock(),
          nb.exportable && iconButton('download', `Télécharger (${extensionOf(nb.doc, nb.title) || 'texte'})`, () => plain ? download(text ? nb.title : fileName(nb.title, nb.doc), textOf(nb.doc).toString(), 'text/plain') : download(nb.title + '.ipynb', JSON.stringify(toIpynb(nb.doc), null, 1))),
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
    if (nb.status && !text) this.setStatus(nb.key, nb.status)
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
