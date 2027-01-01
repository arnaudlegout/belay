// The language of the interface, French or English. Every text is written in both, side by side: t('Ouvrir', 'Open').
// Changing one means changing the other in the same edit: both must always say exactly the same thing.
// The terminal, Python and everything Belay adds to their outputs are always in English: no t() there.

const KEY = 'belay:language'
const LANGUAGES = ['fr', 'en']
let usual = 'fr' // whatever the language of the browser
/** The choice made with the flag, remembered by the browser; until then, the usual language. */
const initial = () => (LANGUAGES.includes(localStorage[KEY]) ? localStorage[KEY] : usual)
let language = initial()
document.documentElement.lang = language

/** A text in both languages. Used as a string, it reads in the current one; given to h() or put(), it follows the flag. */
export class Words {
  constructor(fr, en) {
    Object.assign(this, {fr, en})
  }
  toString() {
    return this[language]
  }
}

function evaluate(text, as) {
  if (typeof text !== 'function') return text
  const before = language
  language = as
  try {
    return String(text())
  } finally {
    language = before
  }
}

/** When a text contains another translated text, give functions: each one is then computed in its own language. */
export const t = (fr, en) => new Words(evaluate(fr, 'fr'), evaluate(en, 'en'))
/** A text built the same way in both languages from parts that are translated. */
export const both = text => t(text, text)

/** "2 fichiers", "2 files": zero is singular in French, plural in English. */
export const countFr = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
export const countEn = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A translated text does not survive a message or a file: to send one to the other side, and to read it back. */
export const pack = text => (text instanceof Words ? {fr: text.fr, en: text.en} : text)
export const unpack = text => (text && typeof text === 'object' ? t(String(text.fr ?? ''), String(text.en ?? '')) : String(text ?? ''))

/** An error whose message is a translated text: wordsOf() gives it back, in both languages. */
export const problem = words => Object.assign(new Error(words), {words})
export const wordsOf = e => e.words ?? e.message

// --- texts on the page, rewritten in place when the language changes: nothing is reloaded, Python keeps its variables ---
const texts = new WeakMap() // node -> {property: Words}
const nodes = new Set() // WeakRef of these nodes, even those off the page for now
const gone = new FinalizationRegistry(ref => nodes.delete(ref))

function write(node, key, value) {
  if (value instanceof Words) value = String(value)
  if (key === 'textContent' && node.textContent === value) return
  if (key in node && key !== 'list') node[key] = value
  else node.setAttribute(key, value)
}

/** Sets a property or an attribute. A translated one must always be set this way: assigned directly, it would not follow the flag. */
export function put(node, key, value) {
  let kept = texts.get(node)
  if (value instanceof Words) {
    if (!kept) {
      const ref = new WeakRef(node)
      texts.set(node, (kept = {}))
      nodes.add(ref)
      gone.register(node, ref)
    }
    kept[key] = value
  } else if (kept) delete kept[key]
  write(node, key, value)
}

function show(next) {
  language = next
  document.documentElement.lang = language
  for (const ref of nodes) {
    const node = ref.deref()
    for (const [key, words] of Object.entries((node && texts.get(node)) ?? {})) write(node, key, words)
  }
}
export function switchLanguage() {
  localStorage[KEY] = language === 'fr' ? 'en' : 'fr'
  show(localStorage[KEY])
}
/** Language chosen by the trainer for the learners of a course; the flag still wins. */
export function setUsual(wanted) {
  if (LANGUAGES.includes(wanted)) usual = wanted
  show(initial())
}
addEventListener('storage', e => e.key === KEY && show(initial())) // switched in another tab
