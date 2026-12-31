// Vue d'ensemble : le même notebook chez tous les apprenants, côte à côte.
import {h} from './dom.js'
import {cellsOf, isText, textOf} from './notebook.js'
import {renderOutput} from './outputs.js'

/** Rendu léger (sans éditeur) d'un notebook d'apprenant : code et résultats. */
class Card {
  constructor(uid, r, onOpen) {
    this.r = r
    this.name = h('strong', {className: 'label'})
    this.badges = h('span', {className: 'badges'})
    this.body = h('div', {className: 'card-body'})
    this.el = h('article', {className: 'card'},
      h('header', {}, h('i', {className: 'dot'}), this.name, this.badges, h('button', {onclick: onOpen}, 'Ouvrir')), this.body)
    this.el.dataset.uid = uid
    this.cells = cellsOf(r.doc)
    this.onChange = () => (this.timer ??= setTimeout(() => ((this.timer = null), this.render()), 200))
    this.cells.observeDeep(this.onChange)
    textOf(r.doc).observe(this.onChange)
    this.render()
  }

  render() {
    if (isText(this.r.doc)) return this.body.replaceChildren(h('pre', {className: 'mini-text'}, textOf(this.r.doc).toString()))
    const top = this.body.scrollTop
    this.body.replaceChildren(...this.cells.toArray().filter(c => c.get('type') === 'code').map(c => {
      const outputs = c.get('outputs').toArray()
      const el = h('div', {className: 'mini'}, h('pre', {className: 'mini-code'}, c.get('source').toString() || ' '),
        outputs.map(o => {
          // Un tableau HTML s'affiche ici dans sa version texte, bien plus légère.
          const {'text/html': html, ...data} = o.data ?? {}
          return renderOutput(o.data && data['text/plain'] ? {...o, data} : o)
        }))
      el.dataset.cell = c.get('id')
      el.dataset.state = c.get('state') ?? ''
      el.dataset.error = String(outputs.some(o => o.output_type === 'error'))
      return el
    }))
    this.body.scrollTop = top
    this.highlight()
  }

  highlight() {
    let target
    for (const el of this.body.children) {
      el.dataset.here = String(el.dataset.cell === this.here)
      if (el.dataset.cell === this.here) target = el
    }
    return target
  }

  /** Suit l'apprenant : la carte défile quand il change de cellule. */
  setHere(cell) {
    if (cell === this.here) return
    this.here = cell
    const el = this.highlight()
    if (el) this.body.scrollTop = el.offsetTop - this.body.offsetTop - 12
  }

  destroy() {
    clearTimeout(this.timer)
    this.cells.unobserveDeep(this.onChange)
    textOf(this.r.doc).unobserve(this.onChange)
    this.el.remove()
  }
}

export class Overview {
  constructor({onSwitch, onOpen, onBring}) {
    Object.assign(this, {onSwitch, onOpen})
    this.cards = new Map()
    this.tabs = h('div', {className: 'tabs', role: 'group', ariaLabel: 'Notebook affiché'})
    this.folders = h('select', {ariaLabel: 'Répertoire', onchange: e => this.onSwitch(e.target.value)})
    this.missing = h('p', {className: 'hint'})
    this.grid = h('div', {className: 'grid'})
    this.el = h('div', {className: 'overview'},
      h('header', {className: 'nb-head'}, this.folders, this.tabs,
        h('button', {className: 'primary', onclick: () => onBring(this.source)}, 'Ouvrir sur l’écran de tous')),
      this.missing, this.grid)
  }

  /** @param groups [{name, notebooks}] ; notebooks distribués, par répertoire
   *  @param learners [{uid, name, online, hand, elsewhere, cell, key, r}] ; r absent si le notebook n'est pas encore reçu */
  update(source, groups, learners) {
    this.source = source
    const group = groups.find(g => g.notebooks.some(n => n.id === source))
    const notebooks = group?.notebooks ?? []
    // Changer de répertoire ouvre son premier notebook.
    this.folders.replaceChildren(...groups.map(g => h('option', {value: g.notebooks[0].id, selected: g === group}, g.name)))
    this.folders.hidden = groups.length < 2
    this.tabs.replaceChildren(...notebooks.map(n =>
      h('button', {ariaPressed: String(n.id === source), onclick: () => this.onSwitch(n.id)}, n.title)))
    const wanted = new Set()
    for (const l of learners.filter(l => l.r)) {
      wanted.add(l.key)
      let card = this.cards.get(l.key)
      if (!card) {
        card = new Card(l.uid, l.r, () => this.onOpen(l))
        this.cards.set(l.key, card)
        this.grid.append(card.el)
      }
      card.name.textContent = l.name
      card.el.dataset.online = String(l.online)
      card.badges.replaceChildren(...[
        l.hand && h('strong', {className: 'hand'}, 'Demande de l’aide'),
        !l.online ? h('small', {}, 'hors ligne') : l.elsewhere && h('small', {}, `sur ${l.elsewhere}`)
      ].filter(Boolean))
      card.setHere(l.cell)
    }
    for (const [key, card] of this.cards) if (!wanted.has(key)) card.destroy(), this.cards.delete(key)
    const without = learners.filter(l => !l.r).map(l => l.name)
    this.missing.textContent = !learners.length ? 'Aucun apprenant pour l’instant.'
      : without.length ? 'Pas encore reçu : ' + without.join(', ') : ''
    this.missing.hidden = !this.missing.textContent
  }

  destroy() {
    for (const c of this.cards.values()) c.destroy()
    this.el.remove()
  }
}
