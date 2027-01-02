// Text cells: Markdown, LaTeX (KaTeX) and the usual HTML of notebooks, with nothing executable.
import {DOMPurify, katex, marked} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {adapt} from './theme.js'

// Code and \$ are recognised first, so as not to look for formulas inside them.
const MATH = /(```[\s\S]*?```|~~~[\s\S]*?~~~|(`+)(?!`)[\s\S]*?[^`]\2(?!`)|\\\$)|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|(\\begin\{([a-zA-Z]+\*?)\}[\s\S]*?\\end\{\6\})|\$(?!\s)((?:\\[\s\S]|(?!\n\s*\n)[^$\\])+?)(?<!\s)\$(?!\d)|\\\(([\s\S]+?)\\\)/g

const SAFE_STYLE = ['color', 'background-color', 'text-align', 'font-size', 'font-weight', 'font-style', 'width', 'height', 'max-width',
  'padding', 'margin', 'margin-left', 'margin-right', 'border', 'border-left', 'border-radius', 'float', 'vertical-align', 'display']

/** Keeps simple formatting; no remote image, no element laid over the page. */
function restrict(el) {
  const kept = SAFE_STYLE.map(p => [p, el.style.getPropertyValue(p)])
    .filter(([p, v]) => v && !/url\(|var\(/i.test(v) && !/^-|\s-/.test(p.startsWith('margin') ? v : ''))
  el.removeAttribute('style')
  for (const [p, v] of kept) el.style.setProperty(p, v)
}

const anchor = text => text.trim().replace(/\s+/g, '-')

export function markdown(source, attachments) {
  const formulas = []
  const text = source
    .replace(/\(attachment:([^)\s]+)\)/g, (all, name) => {
      const [mime, data] = Object.entries(attachments?.[name] ?? attachments?.[decodeURIComponent(name)] ?? {})[0] ?? []
      return mime ? `(data:${mime};base64,${data})` : all
    })
    .replace(MATH, (all, verbatim, tick, block, bracket, environment, name, inline, paren) => {
      if (verbatim) return verbatim
      const tex = block ?? bracket ?? environment
      formulas.push({tex: tex ?? inline ?? paren, display: tex !== undefined})
      return `\uE000${formulas.length - 1}\uE001`
    })
  const el = h('div', {className: 'markdown'})
  el.innerHTML = DOMPurify.sanitize(marked.parse(text), {FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['id']})
  for (const e of el.querySelectorAll('[class]')) e.className = [...e.classList].filter(c => /^alert(-\w+)?$/.test(c)).join(' ')
  for (const e of el.querySelectorAll('[style]')) restrict(e)
  for (const a of el.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href')
    if (href.startsWith('#')) a.addEventListener('click', e => {
      // Internal table of contents: the page address identifies the course, it must not change.
      e.preventDefault()
      const wanted = decodeURIComponent(href.slice(1)).toLowerCase()
      const titles = [...(a.closest('.cells')?.querySelectorAll('h1,h2,h3,h4,h5,h6') ?? [])]
      titles.find(t => anchor(t.textContent).toLowerCase() === wanted)?.scrollIntoView({behavior: 'smooth'})
    })
    else (a.target = '_blank'), (a.rel = 'noopener noreferrer')
  }
  if (formulas.length) placeFormulas(el, formulas)
  adapt(el)
  return el
}

function placeFormulas(root, formulas) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes = []
  while (walker.nextNode()) if (walker.currentNode.data.includes('\uE000')) nodes.push(walker.currentNode)
  for (const node of nodes) {
    node.replaceWith(...node.data.split(/\uE000(\d+)\uE001/).map((part, i) => {
      const f = i % 2 && formulas[part]
      if (!f) return part
      const el = h('span')
      katex.render(f.tex, el, {displayMode: f.display, throwOnError: false, trust: false, maxExpand: 500})
      return el
    }))
  }
}
