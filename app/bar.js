// The title bar, always on a single line. When space runs out, its items shrink one by one, and the least useful ones move into a menu.
import {h} from './dom.js'
import {put, switchLanguage, t} from './lang.js'
import {menu, settings} from './ui.js'
import {scheme, switchTheme} from './theme.js'

/** A text with a shorter form, which style.css shows at the step that asks for it. Screen readers always get the long one. */
export const sized = (long, short = '') => h('span', {className: 'sized', 'data-short': short}, long)
export function setSized(el, long, short = '') {
  put(el, 'textContent', long)
  put(el, 'data-short', short)
}

const WHOLE = 300, CUT = 120 // px that a long course name keeps at least, before and after the step 'title'

/**
 * Title bar in three parts, the middle one centred in the page as long as there is room, and the theme and language at the far right.
 * steps: what to give up, in this order, each one only if the previous ones are not enough; style.css says what each step does.
 * They are enough down to the minimum width of the page, in style.css: below it, the page scrolls sideways.
 * The first one is always 'menu': theme and language move into it. items(gone): what the menu offers above them; gone(step): has this step been reached?
 */
export function topBar(className, start, middle, end, {steps = [], items = () => []} = {}) {
  const all = ['menu', ...steps], gone = step => bar.dataset.fit.split(' ').includes(step)
  const more = h('button', {className: 'more top-menu', ariaLabel: t('Autres commandes', 'More commands'), title: t('Autres commandes', 'More commands'), onclick: () => {
    const own = items(gone).filter(i => i || i === '').filter((i, n) => i || n) // no separator at the very top
    menu(more, [...own, own.length > 0 && '',
      [scheme() === 'dark' ? t('Passer en mode clair', 'Switch to light mode') : t('Passer en mode sombre', 'Switch to dark mode'), switchTheme],
      [t('Switch to English', 'Passer en français'), switchLanguage]])
  }}, '⋯')
  const bar = h('header', {className: ('top ' + className).trim(), 'data-fit': ''},
    h('div', {className: 'top-start'}, start), h('div', {className: 'top-middle'}, middle), h('div', {className: 'top-end'}, end, settings(), more))

  function fit() {
    const width = bar.clientWidth, title = bar.querySelector('h1')
    if (!width) return // not on the page
    bar.dataset.measuring = ''
    let room = 0
    for (let n = 0; n <= all.length; n++) {
      bar.dataset.fit = all.slice(0, n).join(' ')
      const wanted = title?.getBoundingClientRect().width ?? 0
      room = width - parseFloat(getComputedStyle(bar).paddingRight) - (bar.lastElementChild.getBoundingClientRect().right - bar.getBoundingClientRect().left - wanted)
      if (room >= Math.min(wanted, gone('title') ? CUT : WHOLE)) break
    }
    delete bar.dataset.measuring
    bar.style.setProperty('--title', Math.max(0, Math.floor(room * 10) / 10) + 'px')
  }
  new ResizeObserver(fit).observe(bar)
  // Writing the same value again also counts as a change for the browser: measuring each time would be costly.
  const changed = m => m.type !== 'attributes' || m.oldValue !== m.target.getAttribute(m.attributeName)
  new MutationObserver(list => list.some(changed) && fit()).observe(bar, {subtree: true, childList: true, characterData: true, attributeFilter: ['hidden', 'data-short', 'data-on'], attributeOldValue: true})
  document.fonts.addEventListener('loadingdone', fit)
  return bar
}
