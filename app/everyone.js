// "See everyone's" and "See all": one tab per learner, above their file, shown and editable as usual.
import {h} from './dom.js'
import {both, put, t} from './lang.js'

export class EveryoneBar {
  constructor(onLearner) {
    this.onLearner = onLearner
    this.tabs = new Map() // uid -> button, kept from one drawing to the next: a click is never lost
    this.el = h('div', {className: 'everyone', role: 'group', ariaLabel: t('Apprenant affiché', 'Learner on screen')})
    // The notebook title stays visible under the tabs, whatever their height.
    new ResizeObserver(() => this.el.parentElement?.style.setProperty('--bar', this.el.offsetHeight + 'px')).observe(this.el)
  }

  /** @param uid learner on screen
   *  @param people [{uid, name, online, hand, error, ready}]; ready: there is something to show for them */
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
      put(tab, 'title', both(() => [p.name, !p.ready ? t('n’a pas encore reçu ce notebook', 'has not received this notebook yet') : !p.online && t('hors ligne', 'offline'),
        p.hand && t('demande de l’aide', 'is asking for help'), p.error && t('a une erreur dans ce notebook', 'has an error in this notebook')].filter(Boolean).join(', ')))
    })
  }
}
