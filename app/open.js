// What happens when a file is clicked, the only moment when its type matters:
// it shows up in its editor or, if Belay has none for it, gets downloaded. A very large text leaves the choice.
import {Y} from '../vendor/belay-vendor.js'
import {h, download} from './dom.js'
import {LARGE, documentFrom, fileName, fileOf, isEmpty, isFile, isPlain, isText, setContent, textOf, toIpynb} from './notebook.js'
import {askLarge} from './ui.js'
import {t} from './lang.js'

const IMAGES = {png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', avif: 'avif', bmp: 'bmp', ico: 'x-icon'}
const imageType = title => IMAGES[title.split('.').pop().toLowerCase()]
const isLarge = doc => (fileOf(doc)?.size ?? (isText(doc) ? textOf(doc).length : 0)) > LARGE

/** True if Belay can display it; for the "Open" menus. */
export const canOpen = (title, doc) => !isFile(doc) || Boolean(fileOf(doc)?.text || imageType(title))
/** True if Belay can open it on its own, without asking or downloading anything. */
export const opensAlone = doc => !isFile(doc) && !isLarge(doc)

/** True if it shows up without asking a question or downloading anything. */
export const opensDirectly = (title, doc) => opensAlone(doc) || isFile(doc) && canOpen(title, doc) && !fileOf(doc).text

const late = () => alert(t('Le contenu de ce fichier n’est pas encore arrivé. Il viendra dès que la connexion sera établie.', 'The content of this file has not arrived yet. It will come as soon as the connection is established.'))
const saveBytes = (name, bytes) => download(name, bytes, 'application/octet-stream')

/** Downloads any file. load(doc) promises the bytes, or undefined if they have not arrived. */
export async function save(title, doc, load) {
  if (isEmpty(doc)) return late()
  const name = fileName(title, doc)
  if (!isPlain(doc)) return download(name, JSON.stringify(toIpynb(doc), null, 1))
  const bytes = await load(doc)
  bytes ? saveBytes(name, bytes) : late()
}

/** Returns what to display, {doc} or {doc, source} (a copy to read of the source document), or null if there is nothing to display. */
export async function toOpen(title, doc, load, readOnly = false) {
  if (opensDirectly(title, doc)) return {doc}
  if (!canOpen(title, doc)) return save(title, doc, load), null
  const bytes = await load(doc)
  if (!bytes) return late(), null
  const answer = await askLarge(title, bytes.byteLength)
  if (answer === 'download') saveBytes(title, bytes)
  if (answer !== 'open') return null
  if (!isFile(doc)) return {doc}
  // The text goes into the editor. It remains "the same file" until it is edited.
  const target = readOnly ? new Y.Doc() : doc, content = documentFrom(title, bytes, Infinity)
  setContent(target, {...content, file: content.script ? undefined : fileOf(doc)})
  return readOnly ? {doc: target, source: doc} : {doc}
}

export class ImageView {
  constructor(doc, {title, load}) {
    Object.assign(this, {meta: doc.getMap('meta'), doc, title, load})
    this.el = h('div', {className: 'picture'})
    this.onMeta = () => this.show()
    this.meta.observe(this.onMeta) // Python, or the live session, has changed it
    this.show()
  }

  async show() {
    const hash = fileOf(this.doc)?.hash
    if (!hash || hash === this.hash) return
    this.hash = hash
    if (!this.url) this.el.replaceChildren(h('p', {}, t('Cette image arrive…', 'This image is on its way…')))
    const bytes = await this.load(this.doc)
    if (this.closed || this.hash !== hash) return
    if (!bytes) return this.hash = null, this.el.replaceChildren(h('p', {}, t('Cette image n’est pas encore arrivée. Cliquez à nouveau sur son nom quand la connexion sera établie.', 'This image has not arrived yet. Click its name again once the connection is established.')))
    const old = this.url, image = h('img', {alt: this.title, className: 'image-output sheet'})
    this.url = image.src = URL.createObjectURL(new Blob([bytes], {type: 'image/' + imageType(this.title)}))
    image.onerror = () => this.closed || this.el.replaceChildren(h('p', {}, t('Cette image est illisible.', 'This image cannot be read.')))
    this.el.replaceChildren(image)
    URL.revokeObjectURL(old)
  }

  destroy() {
    this.closed = true
    this.meta.unobserve(this.onMeta)
    URL.revokeObjectURL(this.url)
  }
}
