// The terminal on screen, all in English: what was typed and displayed, then the input line, under the editor of a Python file.
import {EditorState, EditorView, Prec, autocompletion, completionStatus, indentUnit, keymap, python, startCompletion} from '../vendor/belay-vendor.js'
import {codeAssistant} from './complete.js'
import {h} from './dom.js'
import {editorSetup} from './highlight.js'
import {renderOutput} from './outputs.js'
import {entriesOf, shellOf} from './terminal.js'
import {icon, iconButton} from './ui.js'

const HEIGHT = 'belay:terminal-height', FOLDED = 'belay:terminal'
const LOWEST = 110
const DIRECTORY = /\/"?$/ // a folder suggested by Tab: the rest of the path is still to be typed

export class TerminalView {
  /** @param controls {run(line), interrupt(), restart(), answer(id, text), ask(question), files()}; without them, one can only watch */
  constructor(doc, {readOnly = false, controls}) {
    Object.assign(this, {entries: entriesOf(doc), shared: shellOf(doc), controls: readOnly ? null : controls})
    this.rows = new Map() // Y.Map -> {el, draw}
    this.log = h('div', {className: 'terminal-log', role: 'log', ariaLabel: 'Terminal output'})
    this.label = h('span', {className: 'ps'})
    this.input = h('div', {className: 'terminal-input'})
    this.line = h('div', {className: 'terminal-line'}, this.label, this.input)
    this.screen = h('div', {className: 'terminal-screen', onclick: () => getSelection().isCollapsed && this.focus()}, this.log, this.line)
    this.status = h('span', {className: 'kernel', role: 'status'})
    this.stopButton = h('button', {className: 'icon-button', title: 'Stop the program (Ctrl+C)', ariaLabel: 'Stop the program', onclick: () => (this.controls.interrupt(), this.focus())}, icon('stop'))
    this.foldButton = iconButton('down', '', () => this.fold(!this.folded))
    this.el = h('section', {className: 'terminal', ariaLabel: 'Terminal'}, this.resizer(),
      h('div', {className: 'terminal-head'}, h('h3', {}, icon('terminal'), 'Terminal'), this.status, h('span', {className: 'terminal-tools'},
        this.controls && [this.stopButton,
          iconButton('clear', 'Clear the screen (Ctrl+L)', () => this.erase()),
          iconButton('restart', 'Restart the terminal', () => confirm('Restart the terminal? The running program or interpreter stops, and the screen is cleared. Your files do not change.') && (this.controls.restart(), this.focus()))],
        this.foldButton)), this.screen)
    this.screen.addEventListener('keydown', e => this.onKey(e), true)
    this.fold(localStorage[FOLDED] === 'closed', false)
    this.onChange = () => this.draw()
    this.entries.observeDeep(this.onChange)
    this.shared.observe(this.onChange)
    this.draw()
    requestAnimationFrame(() => this.toEnd())
  }

  // --- height, folding ---
  resizer() {
    const root = document.documentElement
    const apply = height => root.style.setProperty('--terminal', Math.round(Math.max(LOWEST, Math.min(height, innerHeight * .7))) + 'px')
    const keep = () => (localStorage[HEIGHT] = parseInt(root.style.getPropertyValue('--terminal')))
    if (localStorage[HEIGHT]) apply(Number(localStorage[HEIGHT]))
    let from = null
    const stop = () => {
      if (from !== null) keep()
      from = null
    }
    return h('div', {
      className: 'terminal-resizer', role: 'separator', ariaOrientation: 'horizontal', ariaLabel: 'Terminal height', tabIndex: 0, title: 'Drag to resize, double-click to reset',
      onpointerdown: e => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        from = this.el.offsetHeight + e.clientY
      },
      onpointermove: e => from !== null && apply(from - e.clientY), onpointerup: stop, onpointercancel: stop,
      ondblclick: () => (root.style.removeProperty('--terminal'), localStorage.removeItem(HEIGHT)),
      onkeydown: e => {
        const step = {ArrowUp: 20, ArrowDown: -20}[e.key]
        if (!step) return
        e.preventDefault()
        apply(this.el.offsetHeight + step)
        keep()
      }
    })
  }

  fold(folded, chosen = true) {
    this.folded = folded
    this.el.dataset.folded = String(folded)
    this.foldButton.title = this.foldButton.ariaLabel = folded ? 'Show the terminal' : 'Hide the terminal'
    if (!chosen) return
    localStorage[FOLDED] = folded ? 'closed' : 'open'
    if (!folded) this.toEnd()
  }

  toEnd() {
    this.screen.scrollTop = this.screen.scrollHeight
  }

  // --- display ---
  draw() {
    const atEnd = this.screen.scrollHeight - this.screen.scrollTop - this.screen.clientHeight < 40
    const wanted = this.entries.toArray()
    for (const [entry, row] of this.rows) if (!wanted.includes(entry)) row.el.remove(), this.rows.delete(entry)
    wanted.forEach((entry, k) => {
      if (!this.rows.has(entry)) this.rows.set(entry, this.row(entry))
      const row = this.rows.get(entry)
      if (this.log.children[k] !== row.el) this.log.insertBefore(row.el, this.log.children[k] ?? null)
      row.draw()
    })
    const last = wanted.at(-1)
    this.running = last?.get('state') ? last : null
    this.asked = this.running?.get('ask') ?? null
    this.mode = this.shared.get('mode') ?? 'shell'
    this.label.textContent = this.running ? this.asked?.text ?? '' : this.shared.get('prompt') ?? '$ '
    this.line.dataset.state = this.asked ? 'asked' : this.running ? 'running' : ''
    this.line.dataset.hidden = String(Boolean(this.asked?.hidden))
    this.stopButton.disabled = !this.running
    this.onState?.(Boolean(this.running))
    this.edit(this.mode)
    if (this.asked && this.ranHere) this.focus()
    if (!this.running) this.ranHere = false
    if (atEnd || this.asked) this.toEnd()
  }

  row(entry) {
    const outputs = h('div', {className: 'terminal-out'}), prompt = entry.get('prompt')
    const next = entry.get('mode') === 'ipython' ? '...: '.padStart(prompt.length) : '... '
    const lines = entry.get('input').split('\n').map((text, k) => h('div', {}, h('span', {className: 'ps'}, k ? next : prompt), text))
    let shown = []
    // A real terminal only displays text: a table stays a text table. Figures are the only exception.
    const render = o => {
      const image = o.data && Object.keys(o.data).some(type => type.startsWith('image/'))
      const el = renderOutput(image || !o.data ? o.output_type === 'stream' ? {...o, text: o.text.replace(/[^\n]*\r(?=[^\n])/g, '')} : o : {...o, data: {'text/plain': o.data['text/plain']}})
      if (o.output_type === 'execute_result' && !image) el.prepend(h('span', {className: 'ps'}, prompt.replace('In ', 'Out')), /\n/.test(o.data['text/plain']) ? '\n' : '')
      el.addEventListener('load', () => this.toEnd()) // a figure gets its height later on
      return el
    }
    return {
      el: h('div', {className: 'terminal-entry'}, h('div', {className: 'typed'}, lines), outputs),
      draw() {
        const items = entry.get('outputs').toArray()
        let same = 0
        while (same < items.length && shown[same] === items[same]) same++
        while (outputs.children.length > same) outputs.lastChild.remove()
        for (const o of items.slice(same)) outputs.append(render(o))
        shown = items
      }
    }
  }

  // --- input ---
  /** An editor of one line, or more for a Python block; rebuilt when an interpreter opens or closes. */
  edit(mode) {
    if (!this.controls || this.editor && this.edited === mode) return
    const focused = this.editor?.hasFocus, code = mode !== 'shell'
    this.editor?.destroy()
    this.edited = mode
    this.offers = null
    this.editor = new EditorView({
      parent: this.input,
      state: EditorState.create({extensions: [
        Prec.highest(keymap.of([
          {key: 'Enter', run: v => this.enter(v)},
          {key: 'Shift-Enter', run: v => code && !this.running && (v.dispatch(v.state.replaceSelection('\n')), true)},
          {key: 'ArrowUp', run: v => this.recall(v, -1)}, {key: 'ArrowDown', run: v => this.recall(v, 1)},
          ...(code ? [] : [{key: 'Tab', run: v => this.complete(v)}])
        ])),
        code ? [codeAssistant({before: () => this.before(), ask: q => (this.running ? Promise.resolve(null) : this.controls.ask(q)), files: () => this.controls.files?.()}), python()]
          : autocompletion({override: [() => this.offers], activateOnTyping: false, icons: false}),
        editorSetup, indentUnit.of('    '), EditorView.lineWrapping,
        EditorView.contentAttributes.of({'aria-label': 'Command line', spellcheck: 'false'})
      ]})
    })
    if (focused) this.editor.focus()
  }

  /** What has been typed since the interpreter was opened, for completion. */
  before() {
    const list = this.entries.toArray()
    return list.slice(list.findLastIndex(e => e.get('mode') === 'shell') + 1).filter(e => !e.get('error')).map(e => e.get('input')) // a badly written line would mislead the analysis
  }

  get text() {
    return this.editor.state.doc.toString()
  }
  write(text) {
    this.editor.dispatch({changes: {from: 0, to: this.editor.state.doc.length, insert: text}, selection: {anchor: text.length}, scrollIntoView: true})
  }

  enter(view) {
    if (completionStatus(view.state) === 'active') return false
    const {text} = this
    if (this.asked) this.controls.answer(this.running.get('id'), text), this.write('')
    else if (!this.running && !this.checking) this.submit(view, text)
    return true
  }

  async submit(view, text) {
    if (this.mode !== 'shell' && text.trim()) {
      // Python says whether the block is finished; if not, typing goes on on the next line.
      this.checking = true
      const [status, indent] = (await this.controls.ask({check: text})) ?? ['complete']
      this.checking = false
      if (view !== this.editor || this.text !== text) return
      if (status === 'incomplete') return view.dispatch(view.state.replaceSelection('\n' + ' '.repeat(indent ?? 0)), {scrollIntoView: true})
    }
    this.write('')
    this.send(text)
  }

  /** Runs a line, or RUN_FILE. */
  send(line) {
    if (this.running) return
    this.past = null
    this.ranHere = true // if the program calls input(), the input line will get the focus
    if (this.folded) this.fold(false)
    this.controls.run(line)
    this.toEnd()
  }

  /** ↑ and ↓: previous commands, of the shell or of the interpreter. */
  recall(view, step) {
    const {state} = view, line = state.doc.lineAt(state.selection.main.head).number
    if (completionStatus(state) === 'active' || this.running || step < 0 && line > 1 || step > 0 && line < state.doc.lines) return false
    const kind = this.mode === 'shell' ? 'shell' : 'python'
    this.past ??= {at: 0, draft: this.text, list: (this.shared.get('history') ?? []).filter(([k]) => k === kind).map(([, text]) => text).reverse()}
    const at = this.past.at - step
    if (at < 0 || at > this.past.list.length) return true
    this.past.at = at
    this.write(at ? this.past.list[at - 1] : this.past.draft)
    if (!at) this.past = null
    return true
  }

  /** Tab: completes as much as possible, then offers a list. */
  complete(view) {
    if (completionStatus(view.state) === 'active' || this.running) return false
    const {text} = this, {head} = view.state.selection.main, line = text.slice(0, head)
    this.controls.ask({shell: line}).then(found => {
      if (!found?.options.length || this.text !== text || view !== this.editor) return
      const {from, options} = found
      const common = options.reduce((a, b) => a.slice(0, [...a].findIndex((c, k) => c !== b[k]) >>> 0))
      if (common.length > head - from || options.length === 1) return view.dispatch({changes: {from, to: head, insert: common}, selection: {anchor: from + common.length}})
      this.offers = {from, options: options.map(label => ({label: label.trimEnd(), apply: label.trimEnd() + (DIRECTORY.test(label) ? '' : ' ')}))}
      startCompletion(view)
    })
    return true
  }

  onKey(e) {
    if (!this.controls || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
    const key = e.key.toLowerCase()
    const act = {
      // With some text selected, Ctrl+C copies.
      c: () => e.ctrlKey && getSelection().isCollapsed && this.editor.state.selection.main.empty && (() => (this.running ? this.controls.interrupt() : this.write(''))),
      l: () => () => this.erase(),
      d: () => () => this.mode !== 'shell' && !this.running && !this.text && this.send('exit')
    }[key]?.()
    if (key === 'f') return e.stopPropagation() // the browser's search, not the editor's
    if (!act) return
    e.preventDefault()
    e.stopPropagation()
    act()
  }

  erase() {
    if (!this.running) this.controls.run('clear')
    this.focus()
  }

  focus() {
    if (!this.controls) return
    if (this.folded) this.fold(false)
    this.editor.focus()
  }
  get focused() {
    return Boolean(this.editor?.hasFocus)
  }

  destroy() {
    this.entries.unobserveDeep(this.onChange)
    this.shared.unobserve(this.onChange)
    this.editor?.destroy()
  }
}
