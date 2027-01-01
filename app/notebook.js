// Modèle d'un fichier de la formation : un Y.Doc chacun, quel que soit son type ; import/export .ipynb.
// Tous suivent le même chemin (distribuer, montrer en direct, archiver…) ; seul change le contenu, et l'éditeur qui l'ouvre :
//   {cells: […]}                 un notebook
//   {text: '…'}                  un fichier texte
//   {text: '…', script: true}    un fichier Python : une seule cellule de code, et son terminal (app/terminal.js)
//   {file: {hash, size}}         tout le reste, image ou Parquet par exemple : le contenu est dans Blobs (app/files.js), sous cette empreinte
import {Y} from '../vendor/belay-vendor.js'

export const newId = () => crypto.randomUUID().slice(0, 8)
export const cellsOf = doc => doc.getArray('cells')
export const isText = doc => doc.getMap('meta').get('kind') === 'text'
export const isScript = doc => doc.getMap('meta').get('kind') === 'script'
export const isFile = doc => doc.getMap('meta').get('kind') === 'file'
/** {hash, size} du contenu rangé à part ; aussi pour un texte très gros ouvert dans l'éditeur, tant qu'il n'a pas été modifié. */
export const fileOf = doc => doc.getMap('meta').get('file')
/** Texte d'un fichier texte ou Python. */
export const textOf = doc => (isScript(doc) ? cellsOf(doc).get(0).get('source') : doc.getText('text'))
/** Fichier que Python lit et écrit tel quel, à la différence d'un notebook. */
export const isPlain = doc => doc.getMap('meta').has('kind')
/** Rien n'est encore arrivé de l'autre côté : on ne sait même pas de quel type de fichier il s'agit. */
export const isEmpty = doc => !isPlain(doc) && !cellsOf(doc).length

const ending = name => /\.[a-z]\w*$/i.exec(name)?.[0] ?? ''
/** Extension d'un document, et son nom de fichier : « notes.txt », « ventes.csv », « a.py », « TP 1.ipynb ». Le titre d'un fichier contient déjà la sienne, sauf pour un notebook. */
export const extensionOf = (doc, title) => (isScript(doc) ? '.py' : isPlain(doc) ? ending(title) : '.ipynb')
export const withExtension = (title, extension) => (title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension)
export const fileName = (title, doc) => withExtension(title.replaceAll('/', '-'), extensionOf(doc, title))
/** « photo (retiré).png » : l'extension reste à la fin. */
export const annotate = (title, doc, note) => (end => `${title.slice(0, title.length - end.length)} (${note})${end}`)(isPlain(doc) ? ending(title) : '')
/** Nom affiché d'un fichier du disque : un notebook s'écrit sans extension. */
export const titleOf = (name, content) => (content.cells ? name.replace(/\.ipynb$/i, '') : name)
/** Nouveau nom d'un fichier, sauf notebook : sans extension, il garde l'ancienne ; un .py reste un .py, et rien d'autre ne le devient. */
export function keepExtension(typed, before) {
  const old = ending(before), now = ending(typed)
  return /^\.py$/i.test(old) || /^\.(py|ipynb)$/i.test(now) || !now ? withExtension(typed, old.toLowerCase()) : typed
}

export const LARGE = 20e6 // octets ; au-delà, un texte n'est chargé dans l'éditeur que si on le demande

const BINARY = /[\x00-\x08\x0e-\x1a\x1c-\x1f]/
const western = new TextDecoder('windows-1252')
/** Lit un fichier texte : {text, encoding, bom, crlf}, ou null si ce n'en est pas un. Excel, en français, écrit encore en Windows-1252. */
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

/** L'inverse. Un caractère que l'encodage d'origine ne connaît pas fait passer tout le fichier en UTF-8. */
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

/** Encodage d'un fichier texte, quand ce n'est pas de l'UTF-8 ordinaire : il est gardé avec le document, pour rendre le fichier tel qu'il était. */
const formatOf = doc => doc.getMap('meta').get('format')
/** Contenu d'un fichier texte ou Python, comme sur le disque. */
export const bytesOf = doc => encodeText(textOf(doc).toString(), {encoding: 'utf-8', ...formatOf(doc)})
/** Change quand le contenu ou l'encodage change ; ne sert pas aux notebooks. */
export const versionOf = doc => fileOf(doc)?.hash ?? JSON.stringify(formatOf(doc) ?? '') + textOf(doc).toString()

/** Nouveau contenu d'un fichier, sauf notebook ; son type peut changer, si Python remplace un texte par autre chose. */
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
    if (kind !== 'file') writeText(doc, content.text.replace(/\r\n?/g, '\n')) // l'éditeur compte un seul caractère par fin de ligne
    for (const key of ['format', 'file']) {
      if (JSON.stringify(content[key]) === JSON.stringify(meta.get(key))) continue
      if (content[key]) meta.set(key, content[key])
      else meta.delete(key)
    }
  })
}

/** Un texte très gros ouvert dans l'éditeur n'est plus le fichier d'origine dès qu'on y écrit. */
export const trackChanges = doc => doc.getText('text').observe((e, {changed}) => {
  const meta = doc.getMap('meta'), opening = changed.get(meta) // il vient de passer dans l'éditeur
  if (isText(doc) && fileOf(doc) && !opening?.has('kind') && !opening?.has('file')) meta.delete('file')
})

/** Contenu d'un fichier du disque ou écrit par Python : notebook, fichier Python ou fichier texte. null pour tout le reste. */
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

/** Remplit un document vide ; nb : .ipynb déjà décodé, ou contenu d'un autre fichier. */
export function loadIpynb(doc, nb, {keepOutputs = true} = {}) {
  if (typeof nb?.text === 'string' || nb?.file) return setContent(doc, nb)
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

/** Remplace tout le contenu (mise à jour depuis un fichier). */
export function replaceIpynb(doc, nb) {
  if (isPlain(doc)) return setContent(doc, nb)
  doc.transact(() => {
    const old = cellsOf(doc).length
    loadIpynb(doc, nb)
    cellsOf(doc).delete(cellsOf(doc).length - old, old)
  })
}

/** Empreinte du contenu saisi, sans les sorties : sert à savoir si un notebook a été modifié. */
export const contentOf = doc => fileOf(doc) ? fileOf(doc).hash : isPlain(doc) ? textOf(doc).toString() : JSON.stringify(cellsOf(doc).toArray().map(c => [c.get('type'), c.get('source').toString()]))
export async function digest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...bytes.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Dans un notebook, une cellule en erreur ; pour un fichier Python, la dernière commande de son terminal. */
export const hasError = doc => isScript(doc) ? Boolean(doc.getArray('terminal').toArray().findLast(e => e.get('input').trim())?.get('error')) : cellsOf(doc).toArray().some(c => c.get('outputs').toArray().some(o => o.output_type === 'error'))
