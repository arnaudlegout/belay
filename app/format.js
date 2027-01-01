// Python code formatting by Ruff, with the usual rules (Black's), in the page and without Python.
import {RUFF} from './config.js'

let workspace, loading

/** Loads Ruff if needed; meanwhile, the code stays as it is. */
export const load = () => (loading ??= (async () => {
  const ruff = await import(RUFF + 'ruff_wasm.js')
  await ruff.default({module_or_path: RUFF + 'ruff_wasm_bg.wasm'})
  workspace = new ruff.Workspace({}, ruff.PositionEncoding.Utf16)
})().catch(e => {
  console.warn('formatting unavailable', e)
  loading = null // try again at the next use
}))

function attempt(code) {
  try {
    return workspace.format(code)
  } catch {
    return null // incomplete or incorrect code
  }
}

/** Formatted code; null if there is nothing to change or if the code is not valid. */
export function format(code) {
  if (!workspace || !code.trim()) return null
  const magic = /^%%.*(\n|$)/.exec(code)?.[0] ?? ''
  if (magic && !/^%%(time|timeit|capture|prun)\b/.test(magic)) return null // %%html, %%writefile…: not Python
  const body = code.slice(magic.length)
  let result = attempt(body)
  if (result === null) {
    // % and ! commands are not Python: put aside, then put back as they were.
    const aside = []
    const masked = body.replace(/^(\s*)([%!].*)$/gm, (_, indent, line) => `${indent}# belay:${aside.push(line) - 1}:`)
      .replace(/^(\s*[\p{L}_][\p{L}\p{N}_, ]*=[ \t]*)([%!].*)$/gmu, (_, start, line) => `${start}belay_${aside.push(line) - 1}_`)
    result = aside.length ? attempt(masked) : null
    if (result === null) return null
    let restored = 0
    result = result.replace(/# belay:(\d+):|\bbelay_(\d+)_/g, (_, a, b) => (restored++, aside[a ?? b]))
    if (restored !== aside.length) return null
  }
  result = result.trimEnd()
  // A final ";" hides the result of a cell: Ruff removes it, we keep it.
  const last = body.trimEnd().split('\n').at(-1)
  if (/;\s*#/.test(last)) return null
  if (last.endsWith(';') && !result.endsWith(';')) result += ';'
  return magic + result === code ? null : magic + result
}

/** Editor changes leading from one text to the other, line by line if possible: other people's cursors hardly move. */
export function changes(before, after) {
  const trim = (a, b, offset) => {
    let start = 0, end = 0
    while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++
    while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++
    return a === b ? [] : [{from: offset + start, to: offset + a.length - end, insert: b.slice(start, b.length - end)}]
  }
  const from = before.split('\n'), to = after.split('\n')
  if (from.length !== to.length) return trim(before, after, 0)
  let offset = 0
  return from.flatMap((line, i) => {
    const found = trim(line, to[i], offset)
    offset += line.length + 1
    return found
  })
}

/** Equivalent position after formatting: same number of visible characters before it. */
export function follow(before, after, position) {
  let seen = before.slice(0, position).replace(/\s/g, '').length, i = 0
  while (seen && i < after.length) if (/\S/.test(after[i++])) seen--
  return i
}
