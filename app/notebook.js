// Model of a course file: one Y.Doc each, whatever its type; .ipynb import/export.
// They all go through the same path (distribute, show live, archive…); only the content changes, and the editor that opens it:
//   {cells: […]}                 a notebook
//   {text: '…'}                  a text file
//   {text: '…', script: true}    a Python file: a single code cell, and its terminal (app/terminal.js)
//   {file: {hash, size}}         everything else, an image or Parquet for instance: the content is in Blobs (app/files.js), under this hash
import {Y} from '../vendor/belay-vendor.js'
import {problem, t} from './lang.js'

export const newId = () => crypto.randomUUID().slice(0, 8)
export const cellsOf = doc => doc.getArray('cells')
export const isText = doc => doc.getMap('meta').get('kind') === 'text'
export const isScript = doc => doc.getMap('meta').get('kind') === 'script'
export const isFile = doc => doc.getMap('meta').get('kind') === 'file'
/** {hash, size} of the content stored apart; also for a very large text opened in the editor, until it is changed. */
export const fileOf = doc => doc.getMap('meta').get('file')
/** Text of a text or Python file. */
export const textOf = doc => (isScript(doc) ? cellsOf(doc).get(0).get('source') : doc.getText('text'))
/** File that Python reads and writes as it is, unlike a notebook. */
export const isPlain = doc => doc.getMap('meta').has('kind')
/** Nothing has arrived from the other side yet: we do not even know what type of file it is. */
export const isEmpty = doc => !isPlain(doc) && !cellsOf(doc).length

const ending = name => /\.[a-z]\w*$/i.exec(name)?.[0] ?? ''
/** Extension of a document, and its file name: "notes.txt", "sales.csv", "a.py", "TP 1.ipynb". The title of a file already contains its own, except for a notebook. */
export const extensionOf = (doc, title) => (isScript(doc) ? '.py' : isPlain(doc) ? ending(title) : '.ipynb')
export const withExtension = (title, extension) => (title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension)
export const fileName = (title, doc) => withExtension(title.replaceAll('/', '-'), extensionOf(doc, title))
/** "photo (withdrawn).png": the extension stays at the end. */
export const annotate = (title, doc, note) => (end => `${title.slice(0, title.length - end.length)} (${note})${end}`)(isPlain(doc) ? ending(title) : '')
/** Name shown for a file from disk: a notebook is written without extension. */
export const titleOf = (name, content) => (content.cells ? name.replace(/\.ipynb$/i, '') : name)
/** New name of a file, except a notebook: without extension, it keeps the old one; a .py stays a .py, and nothing else becomes one. */
export function keepExtension(typed, before) {
  const old = ending(before), now = ending(typed)
  return /^\.py$/i.test(old) || /^\.(py|ipynb)$/i.test(now) || !now ? withExtension(typed, old.toLowerCase()) : typed
}

export const LARGE = 20e6 // bytes; beyond, a text is only loaded into the editor when asked for

const BINARY = /[\x00-\x08\x0e-\x1a\x1c-\x1f]/
const western = new TextDecoder('windows-1252')
/** Reads a text file: {text, encoding, bom, crlf}, or null if it is not one. Excel, in French, still writes in Windows-1252. */
export function decodeText(bytes) {
  if (new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 1e5)).includes(0)) return null
  let text, encoding = 'utf-8'
  try {
    text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes)
  } catch {
    encoding = 'windows-1252'
    text = western.decode(bytes)
    if (/[\x80-\x9f]/.test(text) || (text.match(/[\x80-\uffff]/g)?.length ?? 0) > text.length / 3) return null
  }
  if (BINARY.test(text)) return null
  const bom = text.startsWith('\ufeff'), crlf = text.includes('\r\n')
  return {text: text.slice(bom ? 1 : 0).replace(/\r\n?/g, '\n'), encoding, bom, crlf}
}

/** The reverse. A character unknown to the original encoding turns the whole file into UTF-8. */
export function encodeText(text, format) {
  if (format.crlf) text = text.replaceAll('\n', '\r\n')
  if (format.encoding !== 'utf-8') {
    const codes = new Map(Array.from({length: 128}, (_, k) => [western.decode(new Uint8Array([k + 128])), k + 128]))
    const bytes = new Uint8Array(text.length)
    let k = 0
    for (; k < text.length; k++) {
      const code = text.charCodeAt(k) < 128 ? text.charCodeAt(k) : codes.get(text[k])
      if (code === undefined) break
      bytes[k] = code
    }
    if (k === text.length) return bytes.buffer
    format.encoding = 'utf-8'
  }
  return new TextEncoder().encode((format.bom ? '\ufeff' : '') + text).buffer
}

/** Encoding of a text file, when it is not plain UTF-8: kept with the document, to give the file back as it was. */
const formatOf = doc => doc.getMap('meta').get('format')
/** Content of a text or Python file, as on disk. */
export const bytesOf = doc => encodeText(textOf(doc).toString(), {encoding: 'utf-8', ...formatOf(doc)})
/** Changes when the content or the encoding changes; not used for notebooks. */
export const versionOf = doc => fileOf(doc)?.hash ?? JSON.stringify(formatOf(doc) ?? '') + textOf(doc).toString()

/** New content of a file, except a notebook; its type may change, if Python replaces a text by something else. */
export function setContent(doc, content) {
  const meta = doc.getMap('meta'), kind = typeof content.text !== 'string' ? 'file' : content.script ? 'script' : 'text'
  doc.transact(() => {
    if (meta.get('kind') !== kind) {
      cellsOf(doc).delete(0, cellsOf(doc).length)
      doc.getText('text').delete(0, doc.getText('text').length)
      doc.getArray('terminal').delete(0, doc.getArray('terminal').length)
      if (kind === 'script') cellsOf(doc).insert(0, [makeCell()])
      meta.set('kind', kind)
    }
    if (kind !== 'file') writeText(doc, content.text.replace(/\r\n?/g, '\n')) // the editor counts a single character per line ending
    for (const key of ['format', 'file']) {
      if (JSON.stringify(content[key]) === JSON.stringify(meta.get(key))) continue
      if (content[key]) meta.set(key, content[key])
      else meta.delete(key)
    }
  })
}

/** A very large text opened in the editor is no longer the original file as soon as it is edited. */
export const trackChanges = doc => doc.getText('text').observe((e, {changed}) => {
  const meta = doc.getMap('meta'), opening = changed.get(meta) // it has just gone into the editor
  if (isText(doc) && fileOf(doc) && !opening?.has('kind') && !opening?.has('file')) meta.delete('file')
})

/** Content of a file from disk or written by Python: notebook, Python file or text file. null for everything else. */
export function documentFrom(name, bytes, limit = LARGE) {
  const script = /\.py$/i.test(name), notebook = /\.ipynb$/i.test(name)
  const read = (notebook || bytes.byteLength <= limit) && decodeText(bytes)
  if (!read) return null
  const {text, ...format} = read
  if (!notebook) return {text, ...((format.encoding !== 'utf-8' || format.bom || format.crlf) && {format}), ...(script && {script})}
  try {
    const nb = JSON.parse(text)
    return Array.isArray(nb.cells) ? nb : null
  } catch {
    return null
  }
}

/** Replaces the text by touching only what changes: cursors hardly move. */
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

/** Fills an empty document; nb: .ipynb already decoded, or content of another file. */
export function loadIpynb(doc, nb, {keepOutputs = true} = {}) {
  if (typeof nb?.text === 'string' || nb?.file) return setContent(doc, nb)
  if (!Array.isArray(nb?.cells)) throw problem(t('fichier .ipynb non reconnu (format 4 attendu)', '.ipynb file not recognised (format 4 expected)'))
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
  if (fileOf(doc)) return {file: fileOf(doc)}
  if (isPlain(doc)) return {text: textOf(doc).toString(), ...(formatOf(doc) && {format: formatOf(doc)}), ...(isScript(doc) && {script: true})}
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

/** Replaces the whole content (update from a file). */
export function replaceIpynb(doc, nb) {
  if (isPlain(doc)) return setContent(doc, nb)
  doc.transact(() => {
    const old = cellsOf(doc).length
    loadIpynb(doc, nb)
    cellsOf(doc).delete(cellsOf(doc).length - old, old)
  })
}

/** Fingerprint of the typed content, without the outputs: tells whether a notebook has been changed. */
export const contentOf = doc => fileOf(doc) ? fileOf(doc).hash : isPlain(doc) ? textOf(doc).toString() : JSON.stringify(cellsOf(doc).toArray().map(c => [c.get('type'), c.get('source').toString()]))
export async function digest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** In a notebook, a cell in error; for a Python file, the last command of its terminal. */
export const hasError = doc => isScript(doc) ? Boolean(doc.getArray('terminal').toArray().findLast(e => e.get('input').trim())?.get('error')) : cellsOf(doc).toArray().some(c => c.get('outputs').toArray().some(o => o.output_type === 'error'))
