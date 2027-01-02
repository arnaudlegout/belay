// Display of the outputs. They may come from another browser: no script is ever executed.
import {t} from './lang.js'
import {DOMPurify} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {markdown} from './markdown.js'
import {follow, hasColours, readable, scheme} from './theme.js'

const COLORS = Array.from({length: 8}, (_, k) => `var(--ansi-${k})`) // in style.css

/** Converts ANSI sequences (IPython tracebacks) into coloured <span>s. */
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
  // Darkened to stay readable on a light background.
  const level = v => Math.round((v ? v * 40 + 55 : 0) * 0.65)
  return readable(`rgb(${level(Math.floor(c / 36))},${level(Math.floor(c / 6) % 6)},${level(c % 6)})`)
}

const FRAME_STYLE = `
body{margin:0;font:13px/1.45 system-ui,sans-serif;color:light-dark(#161a23,#d4d4d4)}
table{border-collapse:collapse;border-color:light-dark(#161a23,#4b4b50);font-variant-numeric:tabular-nums}
th,td{padding:4px 10px;text-align:right;border:0}
thead th{border-bottom:1px solid light-dark(#cdd3df,#4b4b50)}
tbody tr:nth-child(even){background:light-dark(#f6f7fb,#ffffff0d)}
tbody th{color:light-dark(#5c6475,#a6a6a6);font-weight:600}`

/** Rich HTML (DataFrame, Styler…): iframe without script, without network, isolated from the page. */
function htmlFrame(html) {
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
  const clean = DOMPurify.sanitize(html, {FORBID_TAGS: ['form', 'input', 'button', 'iframe'], ADD_TAGS: ['style'], FORCE_BODY: true})
  const sheet = hasColours(clean)
  const frame = h('iframe', {className: 'html-output' + (sheet ? ' sheet' : ''), title: t('Sortie HTML', 'HTML output')})
  frame.setAttribute('sandbox', 'allow-same-origin') // no allow-scripts; same-origin is there to measure the height
  frame.addEventListener('load', () => {
    const body = frame.contentDocument?.body
    follow(frame)
    if (body) frame.style.height = Math.min(body.scrollHeight + 18, 640) + 'px'
  })
  frame.srcdoc = `<!doctype html><html style="color-scheme:${sheet ? 'light' : scheme()}"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${FRAME_STYLE}</style><body>${clean}`
  return frame
}

const image = src => h('img', {src, className: 'image-output sheet', alt: 'Figure'})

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
  if (d['text/latex']) return markdown(String(d['text/latex']))
  const pre = h('pre', {className: 'stream'})
  pre.append(ansi(String(d['text/plain'] ?? '')))
  return pre
}
