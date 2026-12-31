// Modèle d'un notebook ou d'un fichier texte : un Y.Doc chacun, import/export .ipynb.
// Un fichier texte (dont l'évaluation) suit le même chemin qu'un notebook : son contenu s'écrit {text: '…'}.
import {Y} from '../vendor/belay-vendor.js'

export const newId = () => crypto.randomUUID().slice(0, 8)
export const cellsOf = doc => doc.getArray('cells')
export const isText = doc => doc.getMap('meta').get('kind') === 'text'
export const textOf = doc => doc.getText('text')

export function cellById(doc, id) {
  for (const cell of cellsOf(doc)) if (cell.get('id') === id) return cell
}

export function makeCell({id = newId(), type = 'code', source = '', outputs = [], count = null, attachments = null} = {}) {
  const cell = new Y.Map()
  const text = new Y.Text()
  text.insert(0, source)
  const outs = new Y.Array()
  outs.insert(0, outputs)
  const values = {id, type, source: text, outputs: outs, count, state: null}
  if (attachments) values.attachments = attachments
  for (const [k, v] of Object.entries(values)) cell.set(k, v)
  return cell
}

const join = s => (Array.isArray(s) ? s.join('') : (s ?? ''))

function readOutput(o) {
  if (o.output_type === 'stream') return {output_type: 'stream', name: o.name, text: join(o.text)}
  if (o.output_type === 'error') return {output_type: 'error', ename: o.ename, evalue: o.evalue, traceback: o.traceback ?? []}
  const data = {}
  for (const [mime, v] of Object.entries(o.data ?? {})) data[mime] = Array.isArray(v) ? join(v) : v
  return {output_type: o.output_type, data}
}

/** Remplit un document vide à partir d'un .ipynb déjà décodé. */
export function loadIpynb(doc, nb, {keepOutputs = true} = {}) {
  if (typeof nb?.text === 'string') {
    doc.transact(() => {
      doc.getMap('meta').set('kind', 'text')
      textOf(doc).insert(0, nb.text)
    })
    return
  }
  if (!Array.isArray(nb?.cells)) throw new Error('fichier .ipynb non reconnu (format 4 attendu)')
  const seen = new Set()
  const cells = nb.cells.map(c => {
    const id = typeof c.id === 'string' && !seen.has(c.id) ? c.id : newId()
    seen.add(id)
    const code = c.cell_type === 'code'
    return makeCell({
      id,
      type: code ? 'code' : c.cell_type === 'markdown' ? 'markdown' : 'raw',
      source: join(c.source),
      outputs: code && keepOutputs ? (c.outputs ?? []).map(readOutput) : [],
      count: code && keepOutputs ? (c.execution_count ?? null) : null,
      attachments: c.attachments ?? null
    })
  })
  doc.transact(() => cellsOf(doc).insert(0, cells.length ? cells : [makeCell()]))
}

export function toIpynb(doc, {keepOutputs = true} = {}) {
  if (isText(doc)) return {text: textOf(doc).toString()}
  return {
    cells: cellsOf(doc).map(c => {
      const type = c.get('type')
      const cell = {cell_type: type, id: c.get('id'), metadata: {}, source: c.get('source').toString()}
      if (c.get('attachments')) cell.attachments = c.get('attachments')
      if (type === 'code') {
        const count = keepOutputs ? c.get('count') : null
        cell.execution_count = count
        cell.outputs = !keepOutputs ? [] : c.get('outputs').toArray().map(({truncated, ...o}) =>
          o.data ? {...o, metadata: {}, ...(o.output_type === 'execute_result' && {execution_count: count})} : o)
      }
      return cell
    }),
    metadata: {
      kernelspec: {display_name: 'Python 3', language: 'python', name: 'python3'},
      language_info: {name: 'python'}
    },
    nbformat: 4,
    nbformat_minor: 5
  }
}

/** Remplace tout le contenu (mise à jour depuis un fichier). */
export function replaceIpynb(doc, nb) {
  doc.transact(() => {
    const old = cellsOf(doc).length
    loadIpynb(doc, nb)
    cellsOf(doc).delete(cellsOf(doc).length - old, old)
  })
}

/** Empreinte du contenu saisi, sans les sorties : sert à savoir si un notebook a été modifié. */
export const contentOf = doc => isText(doc) ? textOf(doc).toString() : JSON.stringify(cellsOf(doc).toArray().map(c => [c.get('type'), c.get('source').toString()]))
export async function digest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export const hasError = doc => cellsOf(doc).toArray().some(c => c.get('outputs').toArray().some(o => o.output_type === 'error'))
