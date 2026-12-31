// Affichage des sorties. Elles peuvent venir d'un autre navigateur : aucun script n'est jamais exécuté.
import {DOMPurify, marked} from '../vendor/belay-vendor.js'
import {h} from './dom.js'

const COLORS = ['#3b4252', '#c0392b', '#23803c', '#9a6700', '#2456b3', '#8e3aa8', '#0f7b86', '#6b7280']

/** Convertit les séquences ANSI (tracebacks IPython) en <span> colorés. */
function ansi(text) {
  const root = document.createDocumentFragment()
  let color = null, bold = false
  for (const part of text.split(/(\x1b\[[0-9;]*m)/)) {
    const code = /^\x1b\[([0-9;]*)m$/.exec(part)
    if (!code) {
      if (!part) continue
      const span = h('span', {textContent: part.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')})
      if (color) span.style.color = color
      if (bold) span.style.fontWeight = '600'
      root.append(span)
      continue
    }
    const n = code[1].split(';').map(Number)
    for (let i = 0; i < n.length; i++) {
      if (n[i] === 0) (color = null), (bold = false)
      else if (n[i] === 1) bold = true
      else if (n[i] === 22) bold = false
      else if (n[i] === 39) color = null
      else if (n[i] >= 30 && n[i] <= 37) color = COLORS[n[i] - 30]
      else if (n[i] >= 90 && n[i] <= 97) color = COLORS[n[i] - 90]
      else if ((n[i] === 38 || n[i] === 48) && n[i + 1] === 5) {
        if (n[i] === 38) color = n[i + 2] < 16 ? COLORS[n[i + 2] % 8] : xterm(n[i + 2])
        i += 2
      } else if (n[i] === 38 || n[i] === 48) i += 4
    }
  }
  return root
}

function xterm(n) {
  if (n >= 232) return COLORS[7]
  const c = n - 16
  // Assombri pour rester lisible sur fond clair.
  const level = v => Math.round((v ? v * 40 + 55 : 0) * 0.65)
  return `rgb(${level(Math.floor(c / 36))},${level(Math.floor(c / 6) % 6)},${level(c % 6)})`
}

const FRAME_STYLE = `
body{margin:0;font:13px/1.45 system-ui,sans-serif;color:#1d2430}
table{border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:4px 10px;text-align:right;border:0}
thead th{border-bottom:1px solid #aab2bf}
tbody tr:nth-child(even){background:#f4f6f8}
tbody th{color:#5b6472;font-weight:600}`

/** HTML riche (DataFrame, Styler…) : iframe sans script, sans réseau, isolée de la page. */
function htmlFrame(html) {
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
  const frame = h('iframe', {className: 'html-output', title: 'Sortie HTML'})
  frame.setAttribute('sandbox', 'allow-same-origin') // sans allow-scripts ; same-origin sert à mesurer la hauteur
  frame.addEventListener('load', () => {
    const body = frame.contentDocument?.body
    if (body) frame.style.height = Math.min(body.scrollHeight + 18, 640) + 'px'
  })
  const clean = DOMPurify.sanitize(html, {FORBID_TAGS: ['form', 'input', 'button', 'iframe'], ADD_TAGS: ['style'], FORCE_BODY: true})
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${FRAME_STYLE}</style><body>${clean}`
  return frame
}

export function markdown(source, attachments) {
  const text = source.replace(/\(attachment:([^)\s]+)\)/g, (all, name) => {
    const [mime, data] = Object.entries(attachments?.[name] ?? attachments?.[decodeURIComponent(name)] ?? {})[0] ?? []
    return mime ? `(data:${mime};base64,${data})` : all
  })
  const el = h('div', {className: 'markdown'})
  el.innerHTML = DOMPurify.sanitize(marked.parse(text), {FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['style', 'id', 'class']})
  for (const a of el.querySelectorAll('a')) (a.target = '_blank'), (a.rel = 'noopener noreferrer')
  return el
}

const image = src => h('img', {src, className: 'image-output', alt: 'Figure'})

export function renderOutput(o) {
  if (o.output_type === 'stream') {
    const pre = h('pre', {className: 'stream ' + (o.name === 'stderr' ? 'stderr' : 'stdout')})
    pre.append(ansi(String(o.text)))
    return pre
  }
  if (o.output_type === 'error') {
    const pre = h('pre', {className: 'error-output'})
    pre.append(ansi((o.traceback?.length ? o.traceback : [`${o.ename}: ${o.evalue}`]).join('\n')))
    return pre
  }
  const d = o.data ?? {}
  if (d['image/png']) return image('data:image/png;base64,' + d['image/png'])
  if (d['image/jpeg']) return image('data:image/jpeg;base64,' + d['image/jpeg'])
  if (d['image/svg+xml']) return image('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(d['image/svg+xml']))
  if (d['text/html']) return htmlFrame(String(d['text/html']))
  if (d['text/markdown']) return markdown(String(d['text/markdown']))
  const pre = h('pre', {className: 'stream'})
  pre.append(ansi(String(d['text/plain'] ?? '')))
  return pre
}
