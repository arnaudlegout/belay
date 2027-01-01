// Fichiers .csv et .tsv dans l'éditeur : une couleur par colonne, l'en-tête en gras, et le nom de la colonne au survol.
import {Decoration, EditorView, ViewPlugin} from '../vendor/belay-vendor.js'

const COLORS = 6
const MAX_LINE = 20_000 // caractères colorés par ligne
export const isCsv = name => /\.(csv|tsv)$/i.test(name ?? '')

/** Champs d'une ligne : [{from, to}], sans les séparateurs ; un séparateur entre guillemets n'en est pas un. */
function fieldsOf(line, separator) {
  const fields = []
  let from = 0, quoted = false
  for (let k = 0; k < line.length; k++) {
    if (line[k] === '"') quoted = !quoted
    else if (line[k] === separator && !quoted) fields.push({from, to: k}), (from = k + 1)
  }
  return [...fields, {from, to: line.length}]
}

/** Celui qui coupe le plus de lignes en un même nombre de champs que la première. */
function separatorOf(doc) {
  const lines = doc.sliceString(0, 5000).split('\n').slice(0, 20).filter(Boolean)
  let best = ',', score = 0
  for (const separator of [',', ';', '\t', '|']) {
    const counts = lines.map(l => fieldsOf(l, separator).length)
    const same = counts[0] > 1 ? counts.filter(n => n === counts[0]).length + counts[0] / 1000 : 0
    if (same > score) (best = separator), (score = same)
  }
  return best
}

function decorate(view) {
  const {doc} = view.state, separator = separatorOf(doc), ranges = [Decoration.line({class: 'csv-head'}).range(0)], marks = []
  const head = doc.line(1).text.slice(0, MAX_LINE), names = fieldsOf(head, separator).map(f => head.slice(f.from, f.to).replace(/^"|"$/g, ''))
  const mark = k => (marks[k] ??= Decoration.mark({class: 'csv-' + (k % COLORS), attributes: {title: names[k] ?? `Colonne ${k + 1}`}}))
  let last = 0
  for (const {from, to} of view.visibleRanges) {
    for (let line = doc.lineAt(from); ; line = doc.line(line.number + 1)) {
      if (line.number > last) fieldsOf(line.text.slice(0, MAX_LINE), separator).forEach((f, k) => f.to > f.from && ranges.push(mark(k).range(line.from + f.from, line.from + f.to)))
      last = line.number
      if (line.to >= to || line.number === doc.lines) break
    }
  }
  return Decoration.set(ranges, true)
}

export const csvColumns = ViewPlugin.fromClass(class {
  constructor(view) {
    this.decorations = decorate(view)
  }
  update(u) {
    if (u.docChanged || u.viewportChanged) this.decorations = decorate(u.view)
  }
}, {decorations: v => v.decorations})
