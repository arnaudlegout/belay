// Typing assistance in a code cell: completion, documentation and function signatures.
// Text analysis (app/analyzer.js) makes suggestions; Python, when free, adds columns, keys and variables (app/complete.py).
import {
  autocompletion, startCompletion, acceptCompletion, closeCompletion, completionStatus, selectedCompletion, localCompletionSource, globalCompletion,
  syntaxTree, showTooltip, StateField, StateEffect, ViewPlugin, EditorView, Prec, keymap
} from '../vendor/belay-vendor.js'
import * as analyzer from './analyzer.js'
import {h} from './dom.js'

const PATIENCE_MS = 700 // after this, we already show the keywords and the names of the cell
const LIVE_MS = 400 // Python completes the analysis, it does not delay it
const KINDS = {2: 'method', 3: 'function', 4: 'class', 5: 'property', 6: 'variable', 7: 'class', 8: 'class', 9: 'namespace', 10: 'property', 13: 'enum', 14: 'keyword', 21: 'constant', 22: 'class'}
// All else being equal, what is most useful in a course comes first.
const FREQUENT = new Set(`print len range append split join strip lower upper replace format items keys values get sort sorted enumerate zip sum min max open read readlines write
  array arange linspace zeros ones reshape shape mean std median random DataFrame Series read_csv read_excel to_csv concat merge head tail info describe columns index dtypes loc iloc
  groupby agg sort_values value_counts unique nunique isna fillna dropna drop drop_duplicates rename reset_index set_index astype apply map query pivot_table plot corr
  figure subplots show title xlabel ylabel legend scatter bar hist savefig grid set_title set_xlabel set_ylabel histplot boxplot scatterplot lineplot barplot heatmap pairplot load_dataset set_theme
  fit predict transform fit_transform score predict_proba train_test_split`.split(/\s+/))
const WORD = /[\p{L}\p{N}_]*$/u
const wordAt = (state, pos) => WORD.exec(state.sliceDoc(state.doc.lineAt(pos).from, pos))[0]
const within = (promise, ms) => Promise.race([promise, new Promise(done => setTimeout(done, ms, null))])

function withoutAnalysis(context) {
  const found = [localCompletionSource(context), globalCompletion(context)].filter(Boolean)
  if (!found.length) return null
  const options = new Map(found.flatMap(r => r.options).reverse().map(o => [o.label, o]))
  return {from: found[0].from, options: [...options.values()]} // no validFor: ask again at the next keystroke
}

/** What there is to complete at the cursor; null if nothing. */
function situation({state, pos, explicit}) {
  const node = syntaxTree(state).resolveInner(pos, -1)
  if (/Comment/.test(node.name)) return null
  if (/String$/.test(node.name)) {
    const text = state.sliceDoc(node.from, pos)
    const open = /^\w*("""|'''|"|')/.exec(text)
    if (!open || (pos === node.to && text.length > open[0].length && text.endsWith(open[1]))) return null // after the closing quote
    return {string: true, sure: true, head: state.sliceDoc(0, node.from), typed: text.slice(open[0].length)}
  }
  const line = state.doc.lineAt(pos)
  const start = line.text.slice(0, pos - line.from)
  const typed = WORD.exec(start)[0]
  if (/^\p{N}/u.test(typed) || /(^|[^\p{L}\p{N}_.])\d+\.$/u.test(start) || /^\s*[%!]/.test(start) || start.endsWith('..')) return null
  const member = start.slice(0, start.length - typed.length).endsWith('.')
  const importing = /^\s*(from\s|import\s)/.test(start)
  if (!explicit) {
    if (!typed && !member && !/^\s*(from\s+\S+\s+)?import\s+$/.test(start)) return null
    if (/(\b(def|class|as)|^\s*for)\s+[\p{L}\p{N}_]*$/u.test(start)) return null // a name being made up
  }
  return {string: false, sure: member || importing, member, importing, head: state.sliceDoc(0, pos - typed.length), typed}
}

/** Signature then explanation. When a function declares several variants, only the first is shown. */
function documentation(text) {
  if (!text) return null
  const parts = String(text).split(/\n\n|\n(?=def )/)
  const signature = parts.shift().replace(/:? \.\.\.$/, '')
  const doc = parts.filter(p => !p.startsWith('def ')).join('\n\n').slice(0, 6000)
  return h('div', {}, h('div', {className: 'signature'}, signature), doc && h('div', {className: 'doc'}, doc))
}

const source = notebook => async context => {
  const {state, pos, explicit} = context
  const s = situation(context)
  if (!s) return null
  const before = notebook.before()
  const analysis = analyzer.complete({before, head: state.sliceDoc(0, pos), tail: state.sliceDoc(pos), files: notebook.files()})
  const live = s.importing ? null : within(notebook.ask({string: s.string, head: s.head, typed: s.typed, explicit}), LIVE_MS)
  const [found, facts] = await Promise.all([s.sure ? analysis : within(analysis, PATIENCE_MS), live])
  if (context.aborted) return null

  const hidden = s.typed.startsWith('_')
  const used = new Set((before.join('\n') + state.doc).match(/[\p{L}_][\p{L}\p{N}_]*/gu))
  const options = new Map()
  const add = (label, type, boost, extra) => {
    if (options.has(label) || (!s.string && label.startsWith('_') && !hidden)) return
    const name = label.replace(/=$/, '')
    options.set(label, {label, type, boost: Math.min(99, boost + (FREQUENT.has(name) ? 12 : 0) + (name !== s.typed && used.has(name) ? 8 : 0)), ...extra})
  }
  // First what is specific to this data: columns of a table, keys of a dictionary, variables.
  const known = new Set((found ?? []).map(i => i.label))
  for (const [label, type] of Array.isArray(facts) ? facts : []) if (s.string || !known.has(label)) add(String(label), String(type), s.string || (s.member && found?.length) ? 30 : 5)
  for (const item of found ?? []) {
    const quoted = /^(["'])(.*)\1$/s.exec(item.label)
    if (s.string !== Boolean(quoted)) continue // inside a string, only the possible values: kind="quicksort"
    add(s.string ? quoted[2] : item.label, item.label.endsWith('=') ? 'property' : KINDS[item.kind] ?? 'variable',
      s.string ? 20 : 30 - 5 * (parseInt(item.sortText, 10) || 0), {info: () => analyzer.describe(item).then(documentation)})
  }
  if (!options.size) return s.sure ? null : withoutAnalysis(context)
  return {
    from: pos - s.typed.length, options: [...options.values()],
    // Partial answer, or names starting with _: ask again at the next keystroke.
    validFor: s.string ? /^[^"'\/]*$/ : found ? text => /^[\p{L}\p{N}_]*$/u.test(text) && text.startsWith('_') === hidden : undefined
  }
}

/** Tab: accepts the suggestion, or asks for some after a word, a dot or inside a string. Elsewhere, it indents. */
function tab(view) {
  if (acceptCompletion(view)) return true
  const {state} = view
  if (completionStatus(state) === 'active') {
    setTimeout(() => view.state === state && acceptCompletion(view), 90) // the editor refuses a list shown for less than 75 ms
    return true
  }
  const {head, empty} = state.selection.main
  const s = empty && situation({state, pos: head, explicit: true})
  return Boolean(s && (s.string || s.typed || s.member)) && startCompletion(view)
}

/** Enter: if the suggested word is already fully typed, goes to the next line instead of doing nothing. */
function enter(view) {
  const {state} = view
  if (completionStatus(state) === 'active' && selectedCompletion(state)?.label === wordAt(state, state.selection.main.head)) closeCompletion(view)
  return false
}

// --- signature of the function whose arguments are being typed ---
const setSignature = StateEffect.define()
const signatureField = StateField.define({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value
    return value && tr.docChanged ? {...value, pos: tr.changes.mapPos(value.pos)} : value
  },
  provide: field => showTooltip.from(field)
})

/** Start of the arguments of the call around the cursor. */
function callAt(state) {
  const {head} = state.selection.main
  for (let node = syntaxTree(state).resolveInner(head, -1); node; node = node.parent) {
    if (node.name === 'ArgList' && head > node.from && (head < node.to || state.sliceDoc(node.to - 1, node.to) !== ')')) return node.from
  }
  return null
}

function drawSignature({signatures, activeSignature = 0, activeParameter = 0}) {
  const chosen = signatures[activeSignature] ?? signatures[0]
  const [from, to] = chosen.parameters?.[chosen.activeParameter ?? activeParameter]?.label ?? [0, 0]
  const active = h('b', {}, chosen.label.slice(from, to))
  const dom = h('div', {className: 'cm-signature'}, chosen.label.slice(0, from), active, chosen.label.slice(to))
  return {dom, mount: () => (dom.scrollTop = active.offsetTop - dom.offsetTop - 20)}
}

const signatures = notebook => ViewPlugin.define(view => {
  let timer, turn = 0
  const shown = () => view.state.field(signatureField)
  const hide = () => (clearTimeout(timer), turn++, setTimeout(() => shown() && view.dispatch({effects: setSignature.of(null)})))
  async function refresh() {
    const mine = ++turn
    const {state} = view
    const {head} = state.selection.main
    const pos = callAt(state)
    const r = pos === null ? null : await analyzer.signature({before: notebook.before(), head: state.sliceDoc(0, head), tail: state.sliceDoc(head), files: notebook.files()})
    if (mine !== turn) return
    if (r?.signatures?.length) view.dispatch({effects: setSignature.of({pos, above: true, create: () => drawSignature(r)})})
    else if (shown()) view.dispatch({effects: setSignature.of(null)})
  }
  return {
    update(u) {
      if (u.focusChanged && !view.hasFocus) return hide()
      if (!u.docChanged && !u.selectionSet) return
      let opened = false
      if (u.transactions.some(t => t.isUserEvent('input'))) u.changes.iterChanges((a, b, c, d, text) => (opened ||= /[(,]/.test(text.toString())))
      if (!opened && !u.state.field(signatureField)) return
      if (callAt(u.state) === null) return hide()
      clearTimeout(timer)
      timer = setTimeout(refresh, 120)
    },
    destroy: () => (clearTimeout(timer), turn++)
  }
})

/** @param notebook {before(): code of the previous cells; ask(question): promises Python's answer, or null; files(): promises the .py files the code can import} */
export const codeAssistant = notebook => [
  Prec.highest(keymap.of([{key: 'Tab', run: tab}, {key: 'Enter', run: enter}])), // before the keys of autocompletion()
  autocompletion({override: [source(notebook)]}),
  signatureField, signatures(notebook),
  EditorView.domEventHandlers({focus: () => void analyzer.start()})
]
