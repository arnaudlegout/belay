// Modèle d'un notebook ou d'un fichier texte : un Y.Doc chacun, import/export .ipynb.
// Un fichier texte (dont l'évaluation) suit le même chemin qu'un notebook : son contenu s'écrit {text: '…'}.
// Un fichier Python aussi, {text: '…', script: true} : c'est un document d'une seule cellule de code, qui garde ses sorties.
import {Y} from '../vendor/belay-vendor.js'

export const newId = () => crypto.randomUUID().slice(0, 8)
export const cellsOf = doc => doc.getArray('cells')
export const isText = doc => doc.getMap('meta').get('kind') === 'text'
export const isScript = doc => doc.getMap('meta').get('kind') === 'script'
/** Texte d'un fichier texte ou Python. */
export const textOf = doc => (isScript(doc) ? cellsOf(doc).get(0).get('source') : doc.getText('text'))
/** Fichier que Python lit et écrit tel quel, à la différence d'un notebook. */
export const isPlain = doc => isText(doc) || isScript(doc)

const ending = name => /\.[a-z]\w*$/i.exec(name)?.[0] ?? ''
/** Extension d'un document, et son nom de fichier : « notes.txt », « ventes.csv », « a.py », « TP 1.ipynb ». Le titre d'un fichier texte contient déjà la sienne. */
export const extensionOf = (doc, title) => (isScript(doc) ? '.py' : isText(doc) ? ending(title) : '.ipynb')
export const withExtension = (title, extension) => (title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension)
export const fileName = (title, doc) => withExtension(title.replaceAll('/', '-'), extensionOf(doc, title))
/** Nouveau nom d'un fichier, sauf notebook : sans extension, il garde l'ancienne ; un .py reste un .py, et rien d'autre ne le devient. */
export function keepExtension(typed, before) {
  const old = ending(before), now = ending(typed)
  return /^\.py$/i.test(old) || /^\.(py|ipynb)$/i.test(now) || !now ? withExtension(typed, old.toLowerCase()) : typed
}

const MAX_EDITABLE = 1e6 // octets
/** Contenu d'un fichier .ipynb ou .py choisi sur le disque ; null si un .py n'est pas du texte que l'on sait modifier. */
export async function readDocument(file) {
  if (!/\.py$/i.test(file.name)) return JSON.parse(await file.text())
  if (file.size > MAX_EDITABLE) return null
  const text = await file.text()
  return /[\0\ufffd]/.test(text) ? null : {text, script: true}
}

/** Document pour un fichier que Python vient d'écrire : notebook, fichier Python ou fichier texte ; null pour tout le reste, gardé tel quel. */
export function documentFrom(path, bytes) {
  const script = /\.py$/i.test(path)
  let text
  try {
    text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: !script}).decode(bytes)
    const nb = /\.ipynb$/i.test(path) && JSON.parse(text)
    if (nb) return Array.isArray(nb.cells) ? nb : null
  } catch {
    return null
  }
  if (bytes.byteLength > MAX_EDITABLE || /[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(text)) return null
  return {text: text.replace(/\r\n?/g, '\n'), ...(script && {script})}
}

/** Remplace le texte en ne touchant qu'à ce qui change : les curseurs bougent peu. */
export function writeText(doc, after) {
  const text = textOf(doc), before = text.toString()
  if (before === after) return
  let start = 0, end = 0
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++
  doc.transact(() => {
    text.delete(start, before.length - end - start)
    text.insert(start, after.slice(start, after.length - end))
  })
}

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
    const text = nb.text.replace(/\r\n?/g, '\n') // l'éditeur compte un seul caractère par fin de ligne
    doc.transact(() => {
      doc.getMap('meta').set('kind', nb.script ? 'script' : 'text')
      if (nb.script) cellsOf(doc).insert(0, [makeCell({source: text})])
      else textOf(doc).insert(0, text)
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
  if (isPlain(doc)) return {text: textOf(doc).toString(), ...(isScript(doc) && {script: true})}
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
  if (isPlain(doc)) return writeText(doc, nb.text.replace(/\r\n?/g, '\n'))
  doc.transact(() => {
    const old = cellsOf(doc).length
    loadIpynb(doc, nb)
    cellsOf(doc).delete(cellsOf(doc).length - old, old)
  })
}

/** Empreinte du contenu saisi, sans les sorties : sert à savoir si un notebook a été modifié. */
export const contentOf = doc => isPlain(doc) ? textOf(doc).toString() : JSON.stringify(cellsOf(doc).toArray().map(c => [c.get('type'), c.get('source').toString()]))
export async function digest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export const hasError = doc => cellsOf(doc).toArray().some(c => c.get('outputs').toArray().some(o => o.output_type === 'error'))
