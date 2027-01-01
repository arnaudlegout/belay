import {Words, put} from './lang.js'

/** Creates an element. Its texts may be translated ones (lang.js): they then follow the language of the page. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else put(el, k, v === true && !(k in el) ? '' : v)
  }
  el.append(...children.flat().filter(c => c != null && c !== false).map(c => (c instanceof Words ? textNode(c) : c)))
  return el
}

/** A translated text to place among other nodes, without h(). */
export function textNode(words) {
  const node = document.createTextNode('')
  put(node, 'textContent', words)
  return node
}

/** Returns a function that groups close calls into a single one, shortly after. */
export function soon(action, delay = 100) {
  let timer = null
  return () => (timer ??= setTimeout(() => ((timer = null), action()), delay))
}

export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], {type}))
  h('a', {href: url, download: name}).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
