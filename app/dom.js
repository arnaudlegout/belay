export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && k !== 'list') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...children.flat().filter(c => c != null && c !== false))
  return el
}

/** Rend une fonction qui regroupe les appels rapprochés en un seul, peu après. */
export function soon(action, delay = 100) {
  let timer = null
  return () => (timer ??= setTimeout(() => ((timer = null), action()), delay))
}

export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], {type}))
  h('a', {href: url, download: name}).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
