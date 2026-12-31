// Vue d'un notebook, identique pour son propriétaire et pour un observateur distant.
import {Y, yCollab, yUndoManagerKeymap, basicSetup, EditorState, Prec, EditorView, keymap, indentWithTab, indentUnit, python} from '../vendor/belay-vendor.js'
import {cellsOf, makeCell} from './notebook.js'
import {h} from './dom.js'
import {markdown, renderOutput} from './outputs.js'

export class NotebookView {
  /** @param run(cellId) exécute la cellule dans le noyau du propriétaire */
  constructor(doc, {awareness, readOnly = false, run, onFocus}) {
    Object.assign(this, {doc, awareness, readOnly, run})
    this.cells = cellsOf(doc)
    this.views = new Map() // Y.Map -> CellView
    this.el = h('div', {className: 'cells'})
    this.el.addEventListener('focusin', e => onFocus?.(e.target.closest('.cell')?.dataset.cell))
    this.onEvents = events => {
      if (events.some(e => e.target === this.cells)) this.reconcile()
      const touched = new Set(events.map(e => e.path[0]).filter(i => i !== undefined))
      for (const i of touched) this.views.get(this.cells.get(i))?.update()
    }
    this.cells.observeDeep(this.onEvents)
    this.reconcile()
  }

  reconcile() {
    const wanted = this.cells.toArray()
    for (const [cell, view] of this.views) if (!wanted.includes(cell)) view.destroy(), this.views.delete(cell)
    wanted.forEach((cell, i) => {
      let view = this.views.get(cell)
      if (!view) this.views.set(cell, (view = new CellView(cell, this)))
      if (this.el.children[i] !== view.el) this.el.insertBefore(view.el, this.el.children[i] ?? null)
    })
  }

  index(cell) {
    return this.cells.toArray().indexOf(cell)
  }

  insertAfter(cell, type = 'code') {
    const at = this.index(cell) + 1
    this.cells.insert(at, [makeCell({type})])
    this.views.get(this.cells.get(at))?.focus()
  }

  remove(cell) {
    this.doc.transact(() => {
      this.cells.delete(this.index(cell), 1)
      if (!this.cells.length) this.cells.insert(0, [makeCell()])
    })
  }

  runCell(cell, advance) {
    if (this.readOnly) return
    const view = this.views.get(cell)
    if (cell.get('type') === 'code') this.run(cell.get('id'))
    else view.preview()
    if (!advance) return
    const next = this.cells.get(this.index(cell) + 1)
    if (next) this.views.get(next)?.focus()
    else this.insertAfter(cell)
  }

  runAll() {
    for (const c of this.cells) if (c.get('type') === 'code') this.run(c.get('id'))
  }

  destroy() {
    this.cells.unobserveDeep(this.onEvents)
    for (const v of this.views.values()) v.destroy()
    this.el.remove()
  }
}

class CellView {
  constructor(cell, notebook) {
    this.cell = cell
    this.nb = notebook
    this.rendered = []
    const ro = notebook.readOnly
    this.count = h('span', {className: 'count'})
    this.runButton = h('button', {className: 'run', title: 'Exécuter (Maj+Entrée)', ariaLabel: 'Exécuter la cellule', textContent: '▶', onclick: () => notebook.runCell(cell, false)})
    this.typeButton = h('button', {onclick: () => cell.set('type', cell.get('type') === 'code' ? 'markdown' : 'code')})
    this.main = h('div', {className: 'editor'})
    this.outputs = h('div', {className: 'outputs'})
    this.el = h('section', {className: 'cell'},
      h('div', {className: 'gutter'}, !ro && this.runButton, this.count),
      h('div', {className: 'body'}, this.main, this.outputs),
      !ro && h('div', {className: 'cell-tools'},
        this.typeButton,
        h('button', {textContent: '+ Cellule', title: 'Ajouter une cellule dessous', onclick: () => notebook.insertAfter(cell)}),
        h('button', {textContent: 'Supprimer', onclick: () => notebook.remove(cell)})))
    this.el.dataset.cell = cell.get('id')
    this.update()
  }

  update() {
    const type = this.cell.get('type')
    if (type !== this.type) {
      this.type = type
      this.el.dataset.type = type
      this.typeButton.textContent = type === 'code' ? 'Passer en texte' : 'Passer en code'
      if (type === 'markdown' && this.cell.get('source').length) this.preview()
      else this.edit()
    } else if (this.previewing) this.preview()
    const state = this.cell.get('state')
    this.el.dataset.state = state ?? ''
    const count = this.cell.get('count')
    this.count.textContent = type !== 'code' ? '' : state === 'running' ? '[*]' : state === 'queued' ? '[…]' : `[${count ?? ' '}]`
    this.renderOutputs()
  }

  // Yjs rend les mêmes objets tant qu'une sortie n'a pas changé : on ne redessine que le reste.
  renderOutputs() {
    const items = this.type === 'code' ? this.cell.get('outputs').toArray() : []
    let same = 0
    while (same < items.length && this.rendered[same] === items[same]) same++
    while (this.outputs.children.length > same) this.outputs.lastChild.remove()
    for (const o of items.slice(same)) this.outputs.append(renderOutput(o))
    this.rendered = items
    this.el.dataset.error = items.some(o => o.output_type === 'error') ? 'true' : ''
  }

  preview() {
    this.closeEditor()
    this.previewing = true
    const el = markdown(this.cell.get('source').toString(), this.cell.get('attachments'))
    if (!this.nb.readOnly) {
      el.title = 'Double-cliquer pour modifier'
      el.addEventListener('dblclick', () => (this.edit(), this.focus()))
    }
    this.main.replaceChildren(el)
  }

  edit() {
    this.closeEditor()
    this.previewing = false
    const text = this.cell.get('source')
    const ro = this.nb.readOnly
    const run = advance => () => (this.nb.runCell(this.cell, advance), true)
    this.main.replaceChildren()
    this.editor = new EditorView({
      parent: this.main,
      state: EditorState.create({
        doc: text.toString(),
        extensions: [
          Prec.highest(keymap.of([
            {key: 'Shift-Enter', run: run(true)},
            {key: 'Mod-Enter', run: run(false)},
            ...yUndoManagerKeymap
          ])),
          basicSetup,
          keymap.of([indentWithTab]),
          indentUnit.of('    '),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({'aria-label': this.type === 'code' ? 'Code Python' : 'Texte Markdown'}),
          this.type === 'code' ? python() : [],
          EditorState.readOnly.of(ro),
          EditorView.editable.of(!ro),
          yCollab(text, this.nb.awareness ?? null, {undoManager: new Y.UndoManager(text)})
        ]
      })
    })
  }

  focus() {
    this.editor?.focus()
    this.el.scrollIntoView({block: 'nearest'})
  }

  closeEditor() {
    this.editor?.destroy()
    this.editor = null
  }

  destroy() {
    this.closeEditor()
    this.el.remove()
  }
}
