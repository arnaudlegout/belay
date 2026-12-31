// Zone principale commune aux deux rôles : barre d'outils et notebook sélectionné.
import {h, download} from './dom.js'
import {NotebookView} from './view.js'
import {toIpynb} from './notebook.js'
import {showShortcuts} from './ui.js'

const STATUS = {off: 'Python arrêté', loading: 'Démarrage de Python…', idle: 'Python prêt', busy: 'Calcul en cours'}

export class Workspace {
  constructor() {
    this.el = h('main', {className: 'workspace'})
    this.empty('')
  }

  empty(...content) {
    this.close()
    this.el.replaceChildren(h('div', {className: 'empty'}, ...content))
  }

  /** Affiche autre chose qu'un notebook ; `content` fournit el et destroy(). */
  custom(key, content) {
    this.close()
    this.key = key
    this.content = content
    this.el.replaceChildren(content.el)
    this.el.scrollTop = 0
  }

  close() {
    this.view?.destroy()
    this.content?.destroy()
    this.view = this.content = this.statusEl = null
    this.key = null
  }

  /** @param nb {key, title, context, doc, awareness, readOnly, controls: {run, interrupt, restart}, status} */
  open(nb) {
    if (this.key === nb.key) return
    this.close()
    this.key = nb.key
    this.view = new NotebookView(nb.doc, {awareness: nb.awareness, readOnly: nb.readOnly, controls: nb.controls, onFocus: nb.onFocus, onHelp: showShortcuts})
    this.statusEl = h('span', {className: 'kernel', role: 'status'})
    const c = nb.controls
    this.el.replaceChildren(
      h('header', {className: 'nb-head'},
        h('div', {}, h('h2', {}, nb.title), h('p', {className: 'context'}, nb.context)),
        h('div', {className: 'nb-tools'},
          this.statusEl,
          c && h('button', {onclick: () => this.view.runAll()}, 'Tout exécuter'),
          c && h('button', {onclick: c.interrupt}, 'Arrêter le calcul'),
          c && h('button', {onclick: () => confirm('Redémarrer Python ? Les variables seront perdues, pas le code.') && c.restart()}, 'Redémarrer Python'),
          h('button', {onclick: showShortcuts}, 'Raccourcis'),
          nb.exportable && h('button', {onclick: () => download(nb.title + '.ipynb', JSON.stringify(toIpynb(nb.doc), null, 1))}, 'Télécharger'))),
      this.view.el)
    this.el.scrollTop = 0
    if (nb.status) this.setStatus(nb.key, nb.status)
  }

  rename(key, title) {
    if (key === this.key) this.el.querySelector('.nb-head h2').textContent = title
  }

  setStatus(key, {status, detail}) {
    if (key !== this.key || !this.statusEl) return
    this.statusEl.dataset.status = status
    this.statusEl.textContent = detail || STATUS[status]
  }
}
