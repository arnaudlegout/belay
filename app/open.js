// Ce qui se passe quand on clique sur un fichier, seul moment où son type compte :
// il s'affiche dans son éditeur ou, si Belay n'en a pas pour lui, se télécharge. Un texte très gros laisse le choix.
import {Y} from '../vendor/belay-vendor.js'
import {h, download} from './dom.js'
import {LARGE, documentFrom, fileName, fileOf, isEmpty, isFile, isPlain, isText, setContent, textOf, toIpynb} from './notebook.js'
import {askLarge} from './ui.js'

const IMAGES = {png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', avif: 'avif', bmp: 'bmp', ico: 'x-icon'}
const imageType = title => IMAGES[title.split('.').pop().toLowerCase()]
const isLarge = doc => (fileOf(doc)?.size ?? (isText(doc) ? textOf(doc).length : 0)) > LARGE

/** Vrai si Belay sait l'afficher ; pour les menus « Ouvrir ». */
export const canOpen = (title, doc) => !isFile(doc) || Boolean(fileOf(doc)?.text || imageType(title))
/** Vrai si Belay peut l'ouvrir de lui-même, sans rien demander ni télécharger. */
export const opensAlone = doc => !isFile(doc) && !isLarge(doc)

/** Vrai s'il s'affiche sans poser de question ni rien télécharger. */
export const opensDirectly = (title, doc) => opensAlone(doc) || isFile(doc) && canOpen(title, doc) && !fileOf(doc).text

const late = () => alert('Le contenu de ce fichier n’est pas encore arrivé. Il viendra dès que la connexion sera établie.')
const saveBytes = (name, bytes) => download(name, bytes, 'application/octet-stream')

/** Télécharge n'importe quel fichier. load(doc) promet les octets, ou undefined s'ils ne sont pas arrivés. */
export async function save(title, doc, load) {
  if (isEmpty(doc)) return late()
  const name = fileName(title, doc)
  if (!isPlain(doc)) return download(name, JSON.stringify(toIpynb(doc), null, 1))
  const bytes = await load(doc)
  bytes ? saveBytes(name, bytes) : late()
}

/** Rend ce qu'il faut afficher, {doc} ou {doc, source} (une copie à lire du document source), ou null s'il n'y a rien à afficher. */
export async function toOpen(title, doc, load, readOnly = false) {
  if (opensDirectly(title, doc)) return {doc}
  if (!canOpen(title, doc)) return save(title, doc, load), null
  const bytes = await load(doc)
  if (!bytes) return late(), null
  const answer = await askLarge(title, bytes.byteLength)
  if (answer === 'download') saveBytes(title, bytes)
  if (answer !== 'open') return null
  if (!isFile(doc)) return {doc}
  // Le texte passe dans l'éditeur. Il reste « le même fichier » tant qu'on n'y écrit pas.
  const target = readOnly ? new Y.Doc() : doc, content = documentFrom(title, bytes, Infinity)
  setContent(target, {...content, file: content.script ? undefined : fileOf(doc)})
  return readOnly ? {doc: target, source: doc} : {doc}
}

export class ImageView {
  constructor(doc, {title, load}) {
    Object.assign(this, {meta: doc.getMap('meta'), doc, title, load})
    this.el = h('div', {className: 'picture'})
    this.onMeta = () => this.show()
    this.meta.observe(this.onMeta) // Python, ou le direct, l'a changée
    this.show()
  }

  async show() {
    const hash = fileOf(this.doc)?.hash
    if (!hash || hash === this.hash) return
    this.hash = hash
    if (!this.url) this.el.replaceChildren(h('p', {}, 'Cette image arrive…'))
    const bytes = await this.load(this.doc)
    if (this.closed || this.hash !== hash) return
    if (!bytes) return this.hash = null, this.el.replaceChildren(h('p', {}, 'Cette image n’est pas encore arrivée. Cliquez à nouveau sur son nom quand la connexion sera établie.'))
    const old = this.url, image = h('img', {alt: this.title, className: 'image-output'})
    this.url = image.src = URL.createObjectURL(new Blob([bytes], {type: 'image/' + imageType(this.title)}))
    image.onerror = () => this.closed || this.el.replaceChildren(h('p', {}, 'Cette image est illisible.'))
    this.el.replaceChildren(image)
    URL.revokeObjectURL(old)
  }

  destroy() {
    this.closed = true
    this.meta.unobserve(this.onMeta)
    URL.revokeObjectURL(this.url)
  }
}
