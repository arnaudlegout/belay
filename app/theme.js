// Light or dark theme. style.css holds every colour, each with its two values: light-dark(light, dark).
import {h} from './dom.js'
import {t} from './lang.js'

const KEY = 'belay:theme' // also read in index.html, before the first display
const root = document.documentElement
const buttons = []

export const scheme = () => (root.dataset.theme === 'dark' ? 'dark' : 'light')

export function switchTheme() {
  localStorage[KEY] = scheme() === 'dark' ? 'light' : 'dark'
  show()
}

const ICONS = `<span class="knob"><svg class="sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.500" fill="currentColor"/><path d="M12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M4.900 4.900l1.800 1.800M17.300 17.300l1.800 1.800M19.100 4.900l-1.800 1.800M6.700 17.300l-1.800 1.800"/></svg>
<svg class="moon" viewBox="0 0 24 24"><path fill="currentColor" d="M20 14.200A8.300 8.300 0 0 1 9.800 4a8.300 8.300 0 1 0 10.200 10.200z"/></svg></span>`
/** Small switch: a sun on the left, a moon on the right. The choice is remembered by the browser. */
export function themeSwitch() {
  const name = t('Mode sombre', 'Dark mode')
  const button = h('button', {className: 'theme', role: 'switch', title: name, ariaLabel: name, innerHTML: ICONS, onclick: switchTheme})
  buttons.push(button)
  show()
  return button
}

function show() {
  root.dataset.theme = localStorage[KEY] === 'dark' ? 'dark' : 'light'
  for (const button of buttons) button.ariaChecked = String(scheme() === 'dark')
  for (const frame of document.querySelectorAll('iframe.html-output')) follow(frame)
}
addEventListener('storage', e => e.key === KEY && show()) // switched in another tab

/** An isolated output is a page of its own: it has to be told. On a sheet, it stays light. */
export function follow(frame) {
  const page = frame.contentDocument?.documentElement
  if (page) page.style.colorScheme = frame.classList.contains('sheet') ? 'light' : scheme()
}

/** A colour chosen for a light background, lightened in the dark theme as much as needed to be read. */
export const readable = color => `light-dark(${color}, oklch(from ${color} max(l, .75) c h))`

/**
 * Colours written by the author of a notebook, for a white page. In the dark theme, a coloured text is lightened,
 * and an element with its own background keeps it, with everything inside as in the light theme (.sheet in style.css).
 */
export function adapt(el) {
  for (const e of el.querySelectorAll('[color], [bgcolor]')) {
    e.style.color ||= e.getAttribute('color') ?? ''
    e.style.backgroundColor ||= e.getAttribute('bgcolor') ?? ''
  }
  const coloured = [...el.querySelectorAll('[style]')]
  for (const {style, classList} of coloured) {
    const back = style.backgroundColor
    if (!back || back === 'transparent') continue
    classList.add('sheet')
    style.background = `linear-gradient(${back}, ${back}) #fff` // white below, for a see-through colour
  }
  for (const e of coloured) if (e.style.color && !e.closest('.sheet')) e.style.color = readable(e.style.color)
}

/** HTML with colours of its own (a Styler, a diagram) was made for a white page too. */
export function hasColours(html) {
  const box = h('template', {innerHTML: html}).content
  return Boolean(box.querySelector('[color], [bgcolor], [style*=color], [style*=background], svg')) || [...box.querySelectorAll('style')].some(s => /color|background/.test(s.textContent))
}
