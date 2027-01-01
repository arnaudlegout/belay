// Assistance à la frappe dans une cellule de code : complétion, documentation et signature des fonctions.
// L'analyse du texte (app/analyzer.js) propose ; Python, s'il est libre, ajoute colonnes, clés et variables (app/complete.py).
import {
  autocompletion, startCompletion, acceptCompletion, closeCompletion, completionStatus, selectedCompletion, localCompletionSource, globalCompletion,
  syntaxTree, showTooltip, StateField, StateEffect, ViewPlugin, EditorView, Prec, keymap
} from '../vendor/belay-vendor.js'
import * as analyzer from './analyzer.js'
import {h} from './dom.js'

const PATIENCE_MS = 700 // au-delà, on montre déjà les mots-clés et les noms de la cellule
const LIVE_MS = 400 // Python complète l'analyse, il ne la retarde pas
const KINDS = {2: 'method', 3: 'function', 4: 'class', 5: 'property', 6: 'variable', 7: 'class', 8: 'class', 9: 'namespace', 10: 'property', 13: 'enum', 14: 'keyword', 21: 'constant', 22: 'class'}
// À résultat égal, ce qui sert le plus en formation passe devant.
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
  return {from: found[0].from, options: [...options.values()]} // sans validFor : on redemande à la frappe suivante
}

/** Ce qu'il y a à compléter au curseur ; null s'il n'y a rien. */
function situation({state, pos, explicit}) {
  const node = syntaxTree(state).resolveInner(pos, -1)
  if (/Comment/.test(node.name)) return null
  if (/String$/.test(node.name)) {
    const text = state.sliceDoc(node.from, pos)
    const open = /^\w*("""|'''|"|')/.exec(text)
    if (!open || (pos === node.to && text.length > open[0].length && text.endsWith(open[1]))) return null // après le guillemet fermant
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
    if (/(\b(def|class|as)|^\s*for)\s+[\p{L}\p{N}_]*$/u.test(start)) return null // un nom que l'on invente
  }
  return {string: false, sure: member || importing, member, importing, head: state.sliceDoc(0, pos - typed.length), typed}
}

/** Signature puis explication. De plusieurs variantes déclarées pour une fonction, on ne montre que la première. */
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
  // D'abord ce qui est propre à ces données : colonnes d'un tableau, clés d'un dictionnaire, variables.
  const known = new Set((found ?? []).map(i => i.label))
  for (const [label, type] of Array.isArray(facts) ? facts : []) if (s.string || !known.has(label)) add(String(label), String(type), s.string || (s.member && found?.length) ? 30 : 5)
  for (const item of found ?? []) {
    const quoted = /^(["'])(.*)\1$/s.exec(item.label)
    if (s.string !== Boolean(quoted)) continue // dans une chaîne, seulement les valeurs possibles : kind="quicksort"
    add(s.string ? quoted[2] : item.label, item.label.endsWith('=') ? 'property' : KINDS[item.kind] ?? 'variable',
      s.string ? 20 : 30 - 5 * (parseInt(item.sortText, 10) || 0), {info: () => analyzer.describe(item).then(documentation)})
  }
  if (!options.size) return s.sure ? null : withoutAnalysis(context)
  return {
    from: pos - s.typed.length, options: [...options.values()],
    // Réponse partielle, ou noms commençant par _ : on redemande à la frappe suivante.
    validFor: s.string ? /^[^"'\/]*$/ : found ? text => /^[\p{L}\p{N}_]*$/u.test(text) && text.startsWith('_') === hidden : undefined
  }
}

/** Tab : accepte la proposition, ou en demande après un mot, un point ou dans une chaîne. Ailleurs, il indente. */
function tab(view) {
  if (acceptCompletion(view)) return true
  const {state} = view
  if (completionStatus(state) === 'active') {
    setTimeout(() => view.state === state && acceptCompletion(view), 90) // l'éditeur refuse une liste affichée depuis moins de 75 ms
    return true
  }
  const {head, empty} = state.selection.main
  const s = empty && situation({state, pos: head, explicit: true})
  return Boolean(s && (s.string || s.typed || s.member)) && startCompletion(view)
}

/** Entrée : si le mot proposé est déjà écrit en entier, va à la ligne au lieu de ne rien faire. */
function enter(view) {
  const {state} = view
  if (completionStatus(state) === 'active' && selectedCompletion(state)?.label === wordAt(state, state.selection.main.head)) closeCompletion(view)
  return false
}

// --- signature de la fonction dont on écrit les arguments ---
const setSignature = StateEffect.define()
const signatureField = StateField.define({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value
    return value && tr.docChanged ? {...value, pos: tr.changes.mapPos(value.pos)} : value
  },
  provide: field => showTooltip.from(field)
})

/** Début des arguments de l'appel qui entoure le curseur. */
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

/** @param notebook {before() : code des cellules précédentes ; ask(question) : promet la réponse de Python, ou null ; files() : promet les fichiers .py que le code peut importer} */
export const codeAssistant = notebook => [
  Prec.highest(keymap.of([{key: 'Tab', run: tab}, {key: 'Enter', run: enter}])), // avant les touches de autocompletion()
  autocompletion({override: [source(notebook)]}),
  signatureField, signatures(notebook),
  EditorView.domEventHandlers({focus: () => void analyzer.start()})
]
