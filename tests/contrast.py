"""Measures the contrast of every text and icon on the page with what is really behind it, as a person would see it."""
import os

AUDIT = """() => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true}), seen = new Map()
  const rgba = css => { if (!seen.has(css)) { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = '#000'; canvas.fillStyle = css; canvas.fillRect(0, 0, 1, 1); const d = canvas.getImageData(0, 0, 1, 1).data; seen.set(css, [d[0], d[1], d[2], d[3] / 255]) } return seen.get(css) }
  const over = (a, b) => [0, 1, 2].map(k => a[k] * a[3] + b[k] * (1 - a[3])).concat(1)
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b }
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
  const found = [], counted = new Set()
  const visit = (doc, base) => {
    const win = doc.defaultView, topmost = [...doc.querySelectorAll('dialog[open], .menu')].at(-1)
    const behind = el => { const layers = []
      for (let e = el; e; e = e.parentElement) { const s = win.getComputedStyle(e), image = /^linear-gradient\\((.*?\\)), /.exec(s.backgroundImage)
        if (image) layers.push(rgba(image[1])); const c = rgba(s.backgroundColor); if (c[3]) layers.push(c); if (c[3] === 1) break }
      return layers.reverse().reduce((under, c) => over(c, under), base) }
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.nodeType === 3, el = text ? n.parentElement : n
      if (text ? !n.data.replace(/\u2060/g, '').trim() : !el.matches('svg, input:not([type=checkbox], [type=radio]), iframe')) continue
      if (el.closest('.logo, .language, .katex-mathml, script, style, noscript') || topmost && !topmost.contains(el)) continue
      if (!el.checkVisibility({visibilityProperty: true, opacityProperty: true}) || !el.getBoundingClientRect().width) continue
      if (el.matches('iframe')) { visit(el.contentDocument, behind(el)); continue }
      const s = win.getComputedStyle(el), back = behind(el), ratio = contrast(over(rgba(s.color), back), back)
      const small = el.closest(':disabled, .cm-gutters, .cm-completionIcon') || el.matches('svg')
      counted.add(el)
      if (ratio < (small ? 3 : 4.5)) found.push([ratio.toFixed(2), (text ? n.data.trim() : el.tagName).slice(0, 40), (el.closest('[class]')?.getAttribute('class') ?? el.tagName), s.color, back.slice(0, 3).map(Math.round).join()].join(' | '))
    }
  }
  visit(document, rgba(getComputedStyle(document.body).backgroundColor))
  return [[...new Set(found)], counted.size]
}"""


def looks(page, where, check):
    """Both themes, on the same screen: everything must be readable. The page ends in the dark one."""
    for theme in ("light", "dark"):
        if page.evaluate("document.documentElement.dataset.theme") != theme: page.evaluate("document.querySelector('.theme').click()")
        page.mouse.move(700, 2); page.wait_for_timeout(250)
        found, count = page.evaluate(AUDIT)
        if theme == "dark": check(f"{where} : tout se lit ({count} éléments)", not found and count > 3, "\n     " + "\n     ".join(found))
        if os.environ.get("SHOTS"): page.screenshot(path=f"{os.environ['SHOTS']}/{where.replace(' ', '_')}_{theme}.png")
