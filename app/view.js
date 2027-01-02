// View of a notebook, identical for its owner and for a remote observer.
import {Y, yCollab, yUndoManagerKeymap, EditorState, Prec, EditorView, keymap, indentWithTab, indentUnit, python, completionStatus} from '../vendor/belay-vendor.js'
import {cellsOf, makeCell, textOf} from './notebook.js'
import {h} from './dom.js'
import {put, t} from './lang.js'
import {markdown} from './markdown.js'
import {renderOutput} from './outputs.js'
import {icon} from './ui.js'
import {editorSetup} from './highlight.js'
import {codeAssistant} from './complete.js'
import * as formatter from './format.js'
import {csvColumns, isCsv} from './csv.js'
import {RUN_FILE} from './terminal.js'
import {TerminalView} from './terminal-view.js'

/** CodeMirror's own texts, English from the start: the search panel (Ctrl+F) and folding. Read when shown, in the current language. */
const PHRASES = {
  'Find': 'Rechercher', 'Replace': 'Remplacer', 'next': 'suivant', 'previous': 'précédent', 'all': 'tous', 'match case': 'respecter la casse', 'regexp': 'expression régulière', 'by word': 'mot entier',
  'replace': 'remplacer', 'replace all': 'tout remplacer', 'close': 'fermer', 'current match': 'résultat actuel', 'on line': 'à la ligne',
  'replaced match on line $': 'résultat remplacé à la ligne $', 'replaced $ matches': '$ résultats remplacés', 'Go to line': 'Aller à la ligne', 'go': 'aller',
  'Completions': 'Propositions', 'Control character': 'Caractère de contrôle', 'Selection deleted': 'Sélection supprimée',
  'Folded lines': 'Lignes repliées', 'Unfolded lines': 'Lignes dépliées', 'to': 'à', 'folded code': 'code replié', 'unfold': 'déplier', 'Fold line': 'Replier la ligne', 'Unfold line': 'Déplier la ligne'
}
const editorLanguage = EditorState.phrases.of(Object.defineProperties({}, Object.fromEntries(Object.entries(PHRASES).map(([en, fr]) => [en, {enumerable: true, get: () => String(t(fr, en))}]))))

// Cell clipboard, shared by all the notebooks open in this page.
let clipboard = null
const snapshot = cell => ({
  type: cell.get('type'), source: cell.get('source').toString(), outputs: cell.get('outputs').toArray(),
  count: cell.get('count'), attachments: cell.get('attachments') ?? null
})

/** Where one is in a file: the selected cell and, if one was typing in it, the cursor. */
export function placeIn(el) {
  const cell = el.querySelector('.cell.selected'), active = document.activeElement
  if (active?.closest('.terminal-input')) return {terminal: true}
  if (!cell) return {}
  const main = cell.contains(active) && active.closest('.cm-content') && EditorView.findFromDOM(active)?.state.selection.main
  return {selected: true, cell: cell.dataset.cell, focused: active === cell, cursor: main && {anchor: main.anchor, head: main.head}}
}

/** Goes back there, after a reload. view: one of the views below. */
export function returnTo(view, {selected, cell, focused, cursor, terminal}) {
  if (terminal) return view.terminal?.focus()
  const found = selected && view.find?.(cell, Boolean(cursor))
  if (!found) return
  found.el.classList.add('selected')
  if (focused) found.el.focus({preventScroll: true})
  if (!cursor || !found.editor) return
  const end = found.editor.state.doc.length // the text may have changed in the meantime
  found.editor.dispatch({selection: {anchor: Math.min(cursor.anchor, end), head: Math.min(cursor.head, end)}})
  found.editor.focus()
}

export class NotebookView {
  /** @param controls {run(cellId), answer(cellId, text), ask(question)}: act on the owner's kernel */
  constructor(doc, {awareness, readOnly = false, controls, onFocus, onHelp}) {
    Object.assign(this, {doc, awareness, readOnly, controls, onHelp})
    this.deleted = []
    this.cells = cellsOf(doc)
    this.views = new Map() // Y.Map -> CellView
    this.el = h('div', {className: 'cells'})
    this.el.addEventListener('focusin', e => {
      const id = e.target.closest('.cell')?.dataset.cell
      const cell = this.cells.toArray().find(c => c.get('id') === id)
      if (cell) this.mark(cell)
      onFocus?.(id)
    })
    this.el.addEventListener('keydown', e => this.onCommand(e))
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

  /** Code of the cells above, for completion. */
  codeBefore(cell) {
    return this.cells.toArray().slice(0, this.index(cell)).filter(c => c.get('type') === 'code').map(c => c.get('source').toString())
  }

  mark(cell) {
    this.views.get(this.selected)?.el.classList.remove('selected')
    this.selected = cell
    this.views.get(cell)?.el.classList.add('selected')
  }

  /** edit: to type in it, even if it is displayed formatted. */
  find(id, edit) {
    const cell = this.cells.toArray().find(c => c.get('id') === id), view = this.views.get(cell)
    if (!view) return
    this.mark(cell)
    if (edit && !view.editor) view.edit()
    return view
  }

  /** Command mode: the cell itself has the focus, not its editor. */
  select(cell) {
    const view = cell && this.views.get(cell)
    if (!view) return
    view.el.focus({preventScroll: true})
    view.el.scrollIntoView({block: 'nearest'})
  }

  insertAt(at, content = {}, {edit = false} = {}) {
    this.cells.insert(at, [makeCell(content)])
    const cell = this.cells.get(at)
    if (edit) this.views.get(cell).focus()
    else this.select(cell)
  }

  insertAfter(cell, type = 'code') {
    this.insertAt(this.index(cell) + 1, {type}, {edit: true})
  }

  remove(cell) {
    const at = this.index(cell)
    this.deleted.push({at, content: snapshot(cell)})
    this.doc.transact(() => {
      this.cells.delete(at, 1)
      if (!this.cells.length) this.cells.insert(0, [makeCell()])
    })
    this.select(this.cells.get(Math.min(at, this.cells.length - 1)))
  }

  setType(cell, type) {
    if (cell.get('type') === type) return
    cell.set('type', type)
    this.views.get(cell).edit() // like Jupyter: the text is displayed formatted after running
    this.select(cell)
  }

  /** "# Title" at the top of the cell, like keys 1 to 6 in Jupyter. */
  setHeading(cell, level) {
    this.setType(cell, 'markdown')
    const text = cell.get('source')
    const old = /^#*\s*/.exec(text.toString())[0].length
    this.doc.transact(() => {
      text.delete(0, old)
      text.insert(0, '#'.repeat(level) + ' ')
    })
    this.views.get(cell).update()
  }

  merge(cell) {
    const next = this.cells.get(this.index(cell) + 1)
    if (!next) return
    this.doc.transact(() => {
      const text = cell.get('source')
      text.insert(text.length, (text.length ? '\n' : '') + next.get('source').toString())
      this.cells.delete(this.index(next), 1)
    })
    this.views.get(cell).update()
  }

  split(cell, position) {
    this.doc.transact(() => {
      const text = cell.get('source')
      const tail = text.toString().slice(position).replace(/^\n/, '')
      text.delete(position, text.length - position)
      this.cells.insert(this.index(cell) + 1, [makeCell({type: cell.get('type'), source: tail})])
    })
    this.views.get(this.cells.get(this.index(cell) + 1)).focus()
  }

  onCommand(e) {
    const inOutputs = e.target.classList.contains('outputs')
    if (!inOutputs && !e.target.classList.contains('cell') || e.altKey && e.key !== 'Enter') return
    const cell = this.selected
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'a') {
      // Select all, without going beyond the output or the cell.
      const view = this.views.get(cell)
      e.preventDefault()
      return getSelection().selectAllChildren(inOutputs ? view.outputs : view.main)
    }
    const at = this.index(cell)
    const accelerator = e.ctrlKey || e.metaKey
    const key = e.key.length === 1 && !e.shiftKey ? e.key.toLowerCase() : e.key
    const move = step => this.select(this.cells.get(Math.max(0, Math.min(this.cells.length - 1, at + step))))
    const reading = {
      ArrowUp: () => move(-1), k: () => move(-1), ArrowDown: () => move(1), j: () => move(1),
      c: () => (clipboard = snapshot(cell)), h: () => this.onHelp?.()
    }
    const editing = {
      Enter: () => e.altKey ? (this.runCell(cell), this.insertAt(at + 1, {}, {edit: true}))
        : e.shiftKey ? this.runCell(cell, true) : accelerator ? this.runCell(cell) : this.views.get(cell).focus(),
      a: () => this.insertAt(at), b: () => this.insertAt(at + 1),
      x: () => ((clipboard = snapshot(cell)), this.remove(cell)),
      v: () => clipboard && this.insertAt(at + 1, clipboard), V: () => clipboard && this.insertAt(at, clipboard),
      z: () => {
        const last = this.deleted.pop()
        if (last) this.insertAt(Math.min(last.at, this.cells.length), last.content)
      },
      f: () => this.format(cell), // in command mode only: Firefox takes Shift+Alt+F and Ctrl+Shift+F
      m: () => this.setType(cell, 'markdown'), y: () => this.setType(cell, 'code'), r: () => this.setType(cell, 'raw'), M: () => this.merge(cell)
    }
    for (let level = 1; level <= 6; level++) editing[level] = () => this.setHeading(cell, level)
    if (accelerator && key !== 'Enter') return // Ctrl+C, Ctrl+R… are left to the browser
    const action = reading[key] ?? (this.readOnly ? null : editing[key])
    if (!action) return
    e.preventDefault()
    action()
  }

  /** Formats a cell, only on request: never when running. */
  format(cell) {
    formatter.load().then(() => this.views.get(cell)?.format())
  }

  runCell(cell, advance) {
    if (this.readOnly) return
    const view = this.views.get(cell)
    if (cell.get('type') === 'code') {
      this.ranHere = cell // if it calls input(), the field will get the focus
      this.controls.run(cell.get('id'))
    } else if (cell.get('type') === 'markdown') view.preview()
    if (!advance) return this.select(cell)
    const next = this.cells.get(this.index(cell) + 1)
    if (next) this.select(next)
    else this.insertAfter(cell)
  }

  runAll() {
    for (const c of this.cells) if (c.get('type') === 'code') this.controls.run(c.get('id'))
  }

  destroy() {
    this.cells.unobserveDeep(this.onEvents)
    for (const v of this.views.values()) v.destroy()
    this.el.remove()
  }
}

/** A click in the line number gutter puts the cursor on this line, except on the folding arrows. */
const clickableMargin = (el, editorOf) => el.addEventListener('mousedown', e => {
  const editor = editorOf()
  if (!editor || editor.state.readOnly || e.button || !e.target.closest('.cm-gutters') || e.target.closest('.cm-foldGutter span')) return
  e.preventDefault()
  editor.dispatch({selection: {anchor: editor.lineBlockAtHeight(e.clientY - editor.documentTop).from}})
  editor.focus()
})

/** Python file: a single editor, and its terminal below. */
export class ScriptView {
  constructor(doc, {awareness, readOnly = false, controls, onFocus}) {
    Object.assign(this, {awareness, readOnly, controls, script: true})
    this.cells = cellsOf(doc)
    this.cell = this.cells.get(0)
    this.view = new CellView(this.cell, this)
    this.terminal = new TerminalView(doc, {readOnly, controls})
    this.el = h('div', {className: 'program'}, h('div', {className: 'script file-view'}, this.view.el), this.terminal.el)
    this.view.el.addEventListener('focusin', () => (this.view.el.classList.add('selected'), onFocus?.(this.cell.get('id'))))
    this.el.addEventListener('keydown', e => this.onCommand(e))
    clickableMargin(this.el, () => this.view.editor)
    this.onEvents = () => this.view.update()
    this.cells.observeDeep(this.onEvents)
  }

  codeBefore = () => []
  find = () => this.view
  /** What scrolls: the editor, not the page. */
  get scroller() {
    return this.view.editor.scrollDOM
  }

  /** Escape leaves the editor; F, Enter and Ctrl+Enter then act as in a notebook. */
  select() {
    this.view.el.focus({preventScroll: true})
  }

  onCommand(e) {
    if (e.target !== this.view.el || e.altKey || this.readOnly) return
    const accelerator = e.ctrlKey || e.metaKey
    const action = e.key === 'Enter' ? () => (accelerator || e.shiftKey ? this.runAll() : this.view.focus())
      : e.key.toLowerCase() === 'f' && !accelerator ? () => this.format() : null
    if (!action) return
    e.preventDefault()
    action()
  }

  format() {
    formatter.load().then(() => this.view.format())
  }

  runCell() {
    if (!this.readOnly) this.terminal.send(RUN_FILE)
  }

  runAll = () => this.runCell()

  destroy() {
    this.cells.unobserveDeep(this.onEvents)
    this.terminal.destroy()
    this.view.destroy()
    this.el.remove()
  }
}

/** Plain text file, shared and saved as it is typed. Same look as code cells and Python files. */
export class TextView {
  constructor(doc, {title, awareness, readOnly = false, onFocus}) {
    const text = textOf(doc), csv = isCsv(title)
    const main = h('div', {className: 'editor'}), cell = h('section', {className: 'cell'}, main)
    cell.dataset.type = 'text'
    this.el = h('div', {className: 'text-file file-view'}, cell)
    this.editor = new EditorView({
      parent: main,
      state: EditorState.create({
        doc: text.toString(),
        extensions: [
          Prec.highest(keymap.of(yUndoManagerKeymap)), editorSetup, csv ? csvColumns : EditorView.lineWrapping, // a table row does not wrap
          editorLanguage, EditorView.contentAttributes.of(() => ({'aria-label': String(t('Contenu du fichier', 'File content')), spellcheck: String(!csv)})),
          EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
          yCollab(text, awareness ?? null, {undoManager: new Y.UndoManager(text)})
        ]
      })
    })
    this.el.addEventListener('focusin', () => (cell.classList.add('selected'), onFocus?.(null)))
    clickableMargin(this.el, () => this.editor)
    this.find = () => ({el: cell, editor: this.editor})
  }

  /** As for a Python file: the editor scrolls, and the title stays above its scrollbar. */
  get scroller() {
    return this.editor.scrollDOM
  }

  destroy() {
    this.editor.destroy()
    this.el.remove()
  }
}

class CellView {
  constructor(cell, notebook) {
    this.cell = cell
    this.nb = notebook
    this.rendered = []
    const ro = notebook.readOnly, {script} = notebook // a Python file has its buttons at the top of the page
    this.count = h('span', {className: 'count'})
    this.runButton = h('button', {className: 'run', title: t('Exécuter (Maj+Entrée)', 'Run (Shift+Enter)'), ariaLabel: t('Exécuter la cellule', 'Run the cell'), onclick: () => notebook.runCell(cell, false)}, icon('play'))
    this.typeButton = h('button', {className: 'turn', onclick: () => notebook.setType(cell, cell.get('type') === 'code' ? 'markdown' : 'code')})
    this.main = h('div', {className: 'editor'})
    this.outputs = h('div', {className: 'outputs', tabIndex: -1})
    this.prompt = h('div', {className: 'prompt', hidden: true})
    this.el = h('section', {className: 'cell'},
      !script && h('div', {className: 'gutter'}, !ro && this.runButton, this.count),
      h('div', {className: 'body'}, this.main, !script && [this.outputs, this.prompt]),
      !ro && !script && h('div', {className: 'cell-tools'},
        this.typeButton,
        h('button', {className: 'format', textContent: t('Mettre en forme', 'Format'), title: t('Remettre le code au propre (F en mode commande)', 'Tidy up the code (F in command mode)'), onclick: () => notebook.format(cell)}),
        h('button', {textContent: t('+ Cellule', '+ Cell'), title: t('Ajouter une cellule dessous', 'Add a cell below'), onclick: () => notebook.insertAfter(cell)}),
        h('button', {textContent: t('Supprimer', 'Delete'), onclick: () => notebook.remove(cell)})))
    this.el.dataset.cell = cell.get('id')
    this.el.tabIndex = -1
    // Clicking beside the code selects the cell without entering the editor.
    this.el.addEventListener('mousedown', e => {
      if (!e.target.closest('.cm-editor, button, a, .outputs')) setTimeout(() => notebook.select(cell))
    })
    this.update()
  }

  update() {
    const type = this.cell.get('type')
    if (type !== this.type) {
      this.type = type
      this.el.dataset.type = type
      put(this.typeButton, 'textContent', type === 'code' ? t('Passer en texte', 'Turn into text') : t('Passer en code', 'Turn into code'))
      if (type === 'markdown' && this.cell.get('source').length) this.preview()
      else this.edit()
    } else if (this.previewing) this.preview()
    const state = this.cell.get('state')
    this.el.dataset.state = state ?? ''
    const count = this.cell.get('count')
    this.count.textContent = type !== 'code' ? '' : state === 'running' ? '[*]' : state === 'queued' ? '[…]' : `[${count ?? ' '}]`
    if (this.nb.script) return // its outputs are in the terminal
    this.renderOutputs()
    this.renderPrompt()
  }

  renderPrompt() {
    const asked = this.cell.get('prompt') ?? null
    if (asked === (this.asked ?? null)) return
    this.asked = asked
    this.prompt.hidden = !asked
    if (!asked) return this.prompt.replaceChildren()
    const input = !this.nb.readOnly && h('input', {type: asked.hidden ? 'password' : 'text', ariaLabel: asked.text || t('Réponse à input()', 'Answer to input()'), autocomplete: 'off', placeholder: t('Répondre, puis Entrée', 'Answer, then Enter'),
      onkeydown: e => {
        if (e.key === 'Escape') this.nb.select(this.cell)
        if (e.key !== 'Enter') return
        e.preventDefault()
        this.nb.controls.answer(this.cell.get('id'), input.value)
        this.nb.select(this.cell)
      }})
    this.prompt.replaceChildren(h('span', {}, asked.text), ...(input ? [input] : []))
    if (input && this.nb.ranHere === this.cell) input.focus()
  }

  // Yjs returns the same objects as long as an output has not changed: only the rest is redrawn.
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
      put(el, 'title', t('Double-cliquer pour modifier', 'Double-click to edit'))
      el.addEventListener('dblclick', () => (this.edit(), this.focus()))
    }
    this.main.replaceChildren(el)
  }

  edit() {
    this.closeEditor()
    this.previewing = false
    const text = this.cell.get('source')
    const ro = this.nb.readOnly
    this.undo = new Y.UndoManager(text)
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
            ...(this.nb.script ? [] : [
              {key: 'Alt-Enter', run: () => (this.nb.runCell(this.cell), this.nb.insertAfter(this.cell), true)},
              {key: 'Ctrl-Shift--', run: v => (this.nb.split(this.cell, v.state.selection.main.head), true)}
            ]),
            // Escape first closes the completion list, then switches to command mode.
            {key: 'Escape', run: v => completionStatus(v.state) === 'active' ? false : (this.nb.select(this.cell), true)},
            ...yUndoManagerKeymap
          ])),
          this.type === 'code' && !ro ? codeAssistant({before: () => this.nb.codeBefore(this.cell), ask: q => this.nb.controls.ask(q), files: () => this.nb.controls.files?.()}) : [],
          editorSetup,
          keymap.of([indentWithTab]),
          indentUnit.of('    '),
          EditorView.lineWrapping,
          editorLanguage, EditorView.contentAttributes.of(() => ({'aria-label': String(this.type === 'code' ? t('Code Python', 'Python code') : t('Texte Markdown', 'Markdown text'))})),
          this.type === 'code' ? python() : [],
          EditorState.readOnly.of(ro),
          EditorView.editable.of(!ro),
          yCollab(text, this.nb.awareness ?? null, {undoManager: this.undo})
        ]
      })
    })
  }

  /** Formats the code, if Ruff is loaded and the code valid. */
  format() {
    if (!this.editor || this.type !== 'code') return
    const {state} = this.editor
    const before = state.doc.toString()
    const after = formatter.format(before)
    if (after === null) return
    this.undo.stopCapturing() // Ctrl+Z first undoes the formatting alone
    this.editor.dispatch({changes: formatter.changes(before, after), selection: {anchor: formatter.follow(before, after, state.selection.main.head)}})
    this.undo.stopCapturing()
  }

  focus() {
    if (!this.editor) this.edit()
    this.editor.focus()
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
