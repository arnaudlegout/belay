// « Voir chez tous » : un onglet par apprenant, au-dessus de son notebook, affiché et modifiable comme d'habitude.
import {h} from './dom.js'

export class EveryoneBar {
  constructor(onLearner) {
    this.onLearner = onLearner
    this.tabs = new Map() // uid -> bouton, gardé d'un affichage à l'autre : un clic n'est jamais perdu
    this.el = h('div', {className: 'everyone', role: 'group', ariaLabel: 'Apprenant affiché'})
    // Le titre du notebook reste visible sous les onglets, quelle que soit leur hauteur.
    new ResizeObserver(() => this.el.parentElement?.style.setProperty('--bar', this.el.offsetHeight + 'px')).observe(this.el)
  }

  /** @param uid apprenant affiché
   *  @param people [{uid, name, online, hand, error, ready}] ; ready : il a reçu ce notebook */
  update(uid, people) {
    for (const [id, tab] of this.tabs) if (!people.some(p => p.uid === id)) tab.remove(), this.tabs.delete(id)
    people.forEach((p, k) => {
      let tab = this.tabs.get(p.uid)
      if (!tab) {
        tab = h('button', {onclick: () => this.onLearner(p.uid)}, h('i', {className: 'dot'}), h('span', {className: 'label'}), h('i', {className: 'alert-dot'}))
        this.tabs.set(p.uid, tab)
      }
      if (this.el.children[k] !== tab) this.el.insertBefore(tab, this.el.children[k] ?? null)
      tab.querySelector('.label').textContent = p.name
      tab.ariaPressed = String(p.uid === uid)
      tab.disabled = !p.ready
      Object.assign(tab.dataset, {online: p.online, hand: Boolean(p.hand), error: Boolean(p.error)})
      tab.title = [p.name, !p.ready ? 'n’a pas encore reçu ce notebook' : !p.online && 'hors ligne', p.hand && 'demande de l’aide', p.error && 'a une erreur dans ce notebook'].filter(Boolean).join(', ')
    })
  }
}
