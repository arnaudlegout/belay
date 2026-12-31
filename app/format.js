// Mise en forme du code Python par Ruff, aux règles habituelles (celles de Black), dans la page et sans Python.
import {RUFF} from './config.js'

let workspace, loading

/** Charge Ruff si besoin ; en attendant, le code reste tel quel. */
export const load = () => (loading ??= (async () => {
  const ruff = await import(RUFF + 'ruff_wasm.js')
  await ruff.default({module_or_path: RUFF + 'ruff_wasm_bg.wasm'})
  workspace = new ruff.Workspace({}, ruff.PositionEncoding.Utf16)
})().catch(e => {
  console.warn('mise en forme indisponible', e)
  loading = null // nouvel essai au prochain usage
}))

function attempt(code) {
  try {
    return workspace.format(code)
  } catch {
    return null // code incomplet ou incorrect
  }
}

/** Code mis en forme ; null s'il n'y a rien à changer ou si le code n'est pas valide. */
export function format(code) {
  if (!workspace || !code.trim()) return null
  const magic = /^%%.*(\n|$)/.exec(code)?.[0] ?? ''
  if (magic && !/^%%(time|timeit|capture|prun)\b/.test(magic)) return null // %%html, %%writefile… : ce n'est pas du Python
  const body = code.slice(magic.length)
  let result = attempt(body)
  if (result === null) {
    // Les commandes % et ! ne sont pas du Python : mises de côté, puis remises telles quelles.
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
  // Un « ; » final cache le résultat d'une cellule : Ruff l'enlève, on le garde.
  const last = body.trimEnd().split('\n').at(-1)
  if (/;\s*#/.test(last)) return null
  if (last.endsWith(';') && !result.endsWith(';')) result += ';'
  return magic + result === code ? null : magic + result
}

/** Changements d'éditeur qui mènent d'un texte à l'autre, ligne par ligne si possible : les curseurs des autres bougent peu. */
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

/** Position équivalente après mise en forme : même nombre de caractères visibles avant elle. */
export function follow(before, after, position) {
  let seen = before.slice(0, position).replace(/\s/g, '').length, i = 0
  while (seen && i < after.length) if (/\S/.test(after[i++])) seen--
  return i
}
