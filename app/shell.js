// Le petit shell du terminal : il lit une ligne et agit sur les fichiers de la formation, sans démarrer Python.
// Tout ce qui s'affiche est en anglais, comme dans un vrai terminal. « python », « ipython » et « pip » sont dans app/terminal.js. Ce n'est pas un vrai shell Linux : ce qui manque est refusé avec un message clair.
import {ROOT, placeOf, withParents} from './files.js'
import {decodeText, isPlain} from './notebook.js'

export class Problem extends Error {}
const fail = text => {
  throw new Problem(text)
}

const OUTSIDE = path => `${path}: outside of ${ROOT}, which is all there is here`

/** Nom de commande -> [options acceptées, arguments au moins, exemple]. */
const USAGE = {
  ls: ['la', 0, 'ls [-l] [-a] [directory]'], dir: ['la', 0, 'dir [directory]'], tree: ['', 0, 'tree [directory]'], pwd: ['', 0, 'pwd'], cd: ['', 0, 'cd [directory]'],
  cat: ['', 1, 'cat file...'], head: ['n', 1, 'head [-n 10] file...'], tail: ['n', 1, 'tail [-n 10] file...'], wc: ['lwc', 1, 'wc [-l] [-w] [-c] file...'],
  grep: ['inv', 2, 'grep [-i] [-n] [-v] pattern file...'], mkdir: ['p', 1, 'mkdir [-p] directory...'], touch: ['', 1, 'touch file...'],
  cp: ['rR', 2, 'cp [-r] source... destination'], mv: ['', 2, 'mv source... destination'], rm: ['rRf', 1, 'rm [-r] [-f] file...'], echo: [null, 0, 'echo text']
}
const ABOUT = {
  'python a.py': 'run a program; python -i a.py then keeps its variables', python: 'open the Python interpreter', ipython: 'open IPython, which has %run a.py', 'pip install x': 'install a package; pip list shows them all',
  ls: 'list files', tree: 'list files and subdirectories', cd: 'change directory', pwd: 'print the current directory', cat: 'print a file', 'head, tail': 'print the beginning or the end of a file',
  grep: 'search for text', wc: 'count lines, words and bytes', mkdir: 'create a directory', touch: 'create an empty file', cp: 'copy', mv: 'move or rename',
  rm: 'remove, asking first; rm -f does not ask', echo: 'print text', clear: 'clear the screen', history: 'show previous commands'
}
export const COMMANDS = [...new Set([...Object.keys(USAGE), 'python', 'ipython', 'pip', 'clear', 'history', 'help', 'exit'])].sort()
export const help = () => Object.entries(ABOUT).map(([name, text]) => name.padEnd(15) + text).join('\n') + '\n\nCtrl+C stops a program, Ctrl+L clears the screen, ↑ recalls commands, Tab completes a name.\n'

/** Découpe une ligne en mots : [{text, glob}] ; glob : les caractères, avec ceux qui servent de jokers, s'il y en a. */
export function parse(line) {
  const words = []
  let word = null, quote = null
  const add = (c, joker) => ((word ??= []), c && word.push({c, joker}))
  for (let k = 0; k < line.length; k++) {
    const c = line[k]
    if (quote) c === quote ? (quote = null) : add(c === '\\' && quote === '"' && /["\\]/.test(line[k + 1]) ? line[++k] : c)
    else if (c === '"' || c === "'") (quote = c), add('')
    else if (c === '\\' && k + 1 < line.length) add(line[++k])
    else if (/\s/.test(c)) word && (words.push(word), (word = null))
    else if (/[|<>;&]/.test(c)) fail(`'${c}' is not supported here: type one simple command at a time`)
    else if (c === '#' && !word) break
    else add(c, '*?[]'.includes(c))
  }
  if (quote) fail(`syntax error: missing closing ${quote}`)
  if (word) words.push(word)
  return words.map(chars => ({text: chars.map(x => x.c).join(''), glob: chars.some(x => x.joker && x.c !== ']') ? chars : null}))
}

/** Comme le ferait un utilisateur : entre guillemets s'il le faut. */
export const quoted = name => (/[^\p{L}\p{N}_.\/~+:@%,=-]/u.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name)
const parentOf = path => path.slice(0, path.lastIndexOf('/'))
const baseOf = path => path.slice(path.lastIndexOf('/') + 1)
const byName = new Intl.Collator('fr', {numeric: true}).compare
const folderOf = path => path.slice(ROOT.length + 1) || null
const blue = text => `\x1b[1;34m${text}\x1b[0m`

/** En colonnes, comme ls. names : [[texte, affichage]] */
function columns(names) {
  const width = Math.max(...names.map(([t]) => t.length)) + 2, count = Math.max(1, Math.floor(80 / width)), rows = Math.ceil(names.length / count)
  return Array.from({length: rows}, (_, r) => names.filter((_, k) => k % rows === r).map(([t, shown]) => shown + ' '.repeat(width - t.length)).join('').trimEnd()).join('\n') + '\n'
}

export class Shell {
  /** @param tree FileTree ; home() : répertoire du fichier ; confirm(question) : promet la réponse tapée, ou null si Ctrl+C */
  constructor({tree, home, confirm}) {
    Object.assign(this, {tree, home, confirm})
    this.place = null
  }

  files = () => new Map(this.tree.documents().map(x => [x.path, x]))
  dirs = files => new Set([ROOT, this.home(), ...withParents([...this.tree.folders(), ...[...(files ?? this.files()).keys()].map(p => placeOf(p).folder ?? '')]).map(name => `${ROOT}/${name}`)])
  /** Répertoire courant ; celui du fichier s'il a été renommé ou supprimé. */
  get cwd() {
    if (this.place && !this.dirs().has(this.place)) this.place = null
    return this.place ?? this.home()
  }
  prompt = () => `${folderOf(this.cwd) ?? 'formation'} $ `

  resolve(path) {
    const from = path.startsWith('/') ? [] : path === '~' || path.startsWith('~/') ? this.home().split('/').slice(1) : this.cwd.split('/').slice(1)
    for (const part of path.replace(/^~(?=\/|$)/, '').split('/')) {
      if (part === '..') from.pop()
      else if (part && part !== '.') from.push(part)
    }
    return '/' + from.join('/')
  }

  /** Chemin à écrire pour désigner ce fichier depuis le répertoire courant. */
  relative(path) {
    const from = this.cwd.split('/'), to = path.split('/')
    while (from.length && to.length > 1 && from[0] === to[0]) from.shift(), to.shift()
    return [...from.map(() => '..'), ...to].join('/')
  }

  children(dir, files, dirs) {
    const inside = p => p !== dir && parentOf(p) === dir
    return [...[...dirs].filter(inside).map(path => ({path, name: baseOf(path), dir: true})), ...[...files].filter(([p]) => inside(p)).map(([path, file]) => ({path, name: baseOf(path), file}))].sort((a, b) => byName(a.name, b.name))
  }

  /** Remplace « *.csv » par les noms qui correspondent ; laissé tel quel s'il n'y en a pas. */
  expand({text, glob}) {
    if (!glob) return [text]
    const files = this.files(), dirs = this.dirs(files), segments = [[]]
    for (const x of glob) x.c === '/' ? segments.push([]) : segments.at(-1).push(x)
    let found = [text.startsWith('/') ? '/' : '']
    for (const segment of segments) {
      const name = segment.map(x => x.c).join('')
      if (!name) continue
      const join = (base, n) => (base && !base.endsWith('/') ? base + '/' : base) + n
      if (!segment.some(x => x.joker)) {
        found = found.map(base => join(base, name))
        continue
      }
      const source = segment.map(({c, joker}) => (joker ? {'*': '.*', '?': '.', '[': '[', ']': ']'}[c] : c === '-' ? c : c.replace(/[\\^$.*+?()[\]{}|\/]/g, '\\$&'))).join('')
      let pattern
      try {
        pattern = new RegExp(`^${source}$`, 'u')
      } catch {
        return [text]
      }
      found = found.flatMap(base => this.children(this.resolve(base || '.'), files, dirs).filter(x => pattern.test(x.name)).map(x => join(base, x.name)))
    }
    const real = found.filter(p => files.has(this.resolve(p)) || dirs.has(this.resolve(p)))
    return real.length ? real : [text]
  }

  /** Sépare les options des arguments, et refuse celles qui n'existent pas ici. */
  options(name, words) {
    const [allowed, least, usage] = USAGE[name], flags = new Set(), args = []
    let count = 10, plain = false
    for (let k = 0; k < words.length; k++) {
      const {text} = words[k]
      if (allowed === null || plain || !/^-./.test(text)) args.push(...(name === 'grep' && !args.length ? [text] : this.expand(words[k])))
      else if (text === '--') plain = true
      else if (allowed === 'n') {
        const given = text === '-n' ? words[++k]?.text : text.replace(/^-n?/, '')
        if (!/^\d+$/.test(given ?? '')) fail(`invalid option '${text}'\nUsage: ${usage}`)
        count = Number(given)
      } else {
        const unknown = [...text.slice(1)].find(c => !allowed.includes(c))
        if (unknown) fail(`invalid option '${text.startsWith('--') ? text : '-' + unknown}'\nUsage: ${usage}`)
        for (const c of text.slice(1)) flags.add(c.toLowerCase())
      }
    }
    if (args.length < least) fail(`missing argument\nUsage: ${usage}`)
    return {flags, args, count}
  }

  /** out(texte), err(texte) : sorties. Rend 0 si tout s'est bien passé. */
  async execute(words, out, err) {
    const name = words[0].text
    if (!Object.hasOwn(USAGE, name)) {
      err(`${name}: command not found. ${/\.py$/i.test(name) ? `To run a program: python ${quoted(name)}` : 'Type help for the list of commands.'}\n`)
      return 127
    }
    let status = 0
    const each = async (list, action) => {
      for (const arg of list) try {
        await action(arg)
      } catch (e) {
        if (!(e instanceof Problem)) throw e
        err(`${name}: ${e.message}\n`)
        status = 1
      }
    }
    await each([null], async () => {
      await this.tree.saving // ce qu'un programme vient d'écrire
      const {flags, args, count} = this.options(name, words.slice(1))
      await this['do_' + (name === 'dir' ? 'ls' : name)]({flags, args, count, out, each, err})
    })
    return status
  }

  /** Le fichier que désigne ce chemin ; verb : « cannot stat » pour cp et mv, comme sous Linux. */
  entry(path, files = this.files(), verb = '') {
    const real = this.resolve(path)
    if (files.has(real)) return files.get(real)
    fail((verb ? `${verb} '${path}'` : path) + (this.dirs(files).has(real) ? ': Is a directory' : ': No such file or directory'))
  }
  async bytes(path) {
    return (await this.tree.contentBytes(this.entry(path).doc)) ?? fail(`${path}: not received yet`)
  }
  async text(path) {
    return (decodeText(await this.bytes(path)) ?? fail(`${path}: not a text file`)).text
  }
  lines = async path => ((await this.text(path)).match(/[^\n]*\n|[^\n]+$/g) ?? [])

  do_pwd({out}) {
    out(this.cwd + '\n')
  }
  do_echo({args, out}) {
    out(args.join(' ') + '\n')
  }
  do_cd({args}) {
    if (args.length > 1) fail('too many arguments')
    const to = args.length ? this.resolve(args[0]) : this.home()
    if (this.files().has(to)) fail(`${args[0]}: Not a directory`)
    if (!this.dirs().has(to)) fail(ROOT.startsWith(to) || !to.startsWith(ROOT + '/') ? OUTSIDE(args[0]) : `${args[0]}: No such file or directory`)
    this.place = to
  }

  async do_ls({args, flags, out, each}) {
    const files = this.files(), dirs = this.dirs(files), list = args.length ? args : ['.']
    const show = async items => {
      const names = items.map(x => (x.dir ? [x.name + '/', blue(x.name + '/')] : [x.name, x.name]))
      if (!names.length) return
      if (!flags.has('l')) return out(columns(names))
      const sizes = await Promise.all(items.map(async x => (x.dir ? '-' : String((await this.tree.contentBytes(x.file.doc))?.byteLength ?? '?'))))
      const width = Math.max(...sizes.map(s => s.length))
      out(items.map((x, k) => `${x.dir ? 'd' : '-'}  ${sizes[k].padStart(width)}  ${names[k][1]}\n`).join(''))
    }
    const alone = list.filter(p => files.has(this.resolve(p)))
    if (alone.length) await show(alone.map(p => ({name: p, file: files.get(this.resolve(p))})))
    await each(list.filter(p => !alone.includes(p)), async path => {
      const dir = this.resolve(path)
      if (!dirs.has(dir)) fail(`cannot access '${path}': No such file or directory`)
      if (list.length > 1) out(`${path}:\n`)
      await show([...(flags.has('a') ? [{name: '.', dir: true}, {name: '..', dir: true}] : []), ...this.children(dir, files, dirs)])
    })
  }

  async do_tree({args, out, each}) {
    const files = this.files(), dirs = this.dirs(files)
    await each(args.length ? args : ['.'], path => {
      const top = this.resolve(path)
      if (!dirs.has(top)) fail(`${path}: No such file or directory`)
      const lines = [blue(path)]
      const walk = (dir, margin) => this.children(dir, files, dirs).forEach((x, k, all) => {
        const last = k === all.length - 1
        lines.push(margin + (last ? '└── ' : '├── ') + (x.dir ? blue(x.name) : x.name))
        if (x.dir) walk(x.path, margin + (last ? '    ' : '│   '))
      })
      walk(top, '')
      out(lines.join('\n') + '\n')
    })
  }

  do_cat = ({args, out, each}) => each(args, async path => out(await this.text(path)))
  slice = (args, out, each, cut) => each(args, async path => {
    if (args.length > 1) out(`==> ${path} <==\n`)
    out(cut(await this.lines(path)).join(''))
  })
  do_head = ({args, count, out, each}) => this.slice(args, out, each, lines => lines.slice(0, count))
  do_tail = ({args, count, out, each}) => this.slice(args, out, each, lines => (count ? lines.slice(-count) : []))

  do_wc = ({args, flags, out, each}) => each(args, async path => {
    const bytes = new Uint8Array(await this.bytes(path)), words = new TextDecoder().decode(bytes).match(/\S+/g)?.length ?? 0
    const counts = {l: bytes.reduce((n, b) => n + (b === 10), 0), w: words, c: bytes.length}
    out(Object.entries(counts).filter(([k]) => !flags.size || flags.has(k)).map(([, n]) => String(n).padStart(7)).join(' ') + ` ${path}\n`)
  })

  async do_grep({args: [motif, ...paths], flags, out, each}) {
    let pattern
    try {
      pattern = new RegExp(motif, flags.has('i') ? 'iu' : 'u')
    } catch {
      fail(`invalid pattern '${motif}'`)
    }
    await each(paths, async path => {
      const found = (await this.lines(path)).map((line, k) => [line.replace(/\n$/, ''), k + 1]).filter(([line]) => pattern.test(line) !== flags.has('v'))
      if (found.length) out(found.map(([line, k]) => `${paths.length > 1 ? path + ':' : ''}${flags.has('n') ? k + ':' : ''}${line}\n`).join(''))
    })
  }

  /** Chemin d'un nouveau fichier ou répertoire : dans la formation, et dans un répertoire qui existe. */
  fresh(path, dirs) {
    const real = this.resolve(path)
    if (!real.startsWith(ROOT + '/')) fail(OUTSIDE(path))
    if (baseOf(real).startsWith('.')) fail(`cannot create '${path}': hidden files are not supported here`)
    if (!dirs.has(parentOf(real))) fail(`cannot create '${path}': No such file or directory`)
    return real
  }

  do_mkdir = ({args, flags, each}) => each(args, path => {
    const files = this.files(), dirs = this.dirs(files), real = this.resolve(path)
    if (files.has(real) || dirs.has(real)) return flags.has('p') && dirs.has(real) ? undefined : fail(`cannot create directory '${path}': File exists`)
    if (!flags.has('p')) this.fresh(path, dirs)
    if (!real.startsWith(ROOT + '/')) fail(OUTSIDE(path))
    this.tree.makeFolder(folderOf(real))
  })

  do_touch = ({args, each}) => each(args, async path => {
    const files = this.files(), dirs = this.dirs(files), real = this.fresh(path, dirs)
    if (!files.has(real) && !dirs.has(real)) await this.write(real, /\.ipynb$/i.test(real) ? new TextEncoder().encode('{"cells": [], "metadata": {}, "nbformat": 4, "nbformat_minor": 5}').buffer : new ArrayBuffer(0))
  })

  write = (path, bytes) => this.tree.save({files: [{path, bytes}], removed: []}, new Map())

  /** Où va la source : dans la destination si c'est un répertoire, sinon à sa place. */
  target(source, to, dirs) {
    const real = this.resolve(to)
    return this.fresh(dirs.has(real) ? `${real}/${baseOf(this.resolve(source))}` : real, dirs)
  }
  several(args) {
    const to = args.at(-1), sources = args.slice(0, -1)
    if (sources.length > 1 && !this.dirs().has(this.resolve(to))) fail(`target '${to}' is not a directory`)
    return {to, sources}
  }
  replaceable(target, files) {
    const old = files.get(target)
    if (old && !isPlain(old.doc)) fail(`cannot overwrite notebook '${baseOf(target)}'`)
  }

  async do_cp({args, flags, each}) {
    const {to, sources} = this.several(args)
    await each(sources, async source => {
      const files = this.files(), dirs = this.dirs(files), from = this.resolve(source), target = this.target(source, to, dirs)
      if (from === target) fail(`'${source}' and '${to}' are the same file`)
      if (!dirs.has(from)) {
        this.entry(source, files, 'cannot stat')
        const bytes = await this.bytes(source)
        if (dirs.has(target)) fail(`cannot overwrite directory '${to}' with a file`)
        this.replaceable(target, files)
        return this.write(target, bytes)
      }
      if (!flags.has('r')) fail(`-r not specified; omitting directory '${source}'`)
      if ((target + '/').startsWith(from + '/')) fail(`cannot copy a directory, '${source}', into itself`)
      for (const dir of [...dirs].filter(d => (d + '/').startsWith(from + '/'))) this.tree.makeFolder(folderOf(target + dir.slice(from.length)))
      for (const path of [...files.keys()].filter(p => p.startsWith(from + '/'))) this.replaceable(target + path.slice(from.length), files), await this.write(target + path.slice(from.length), await this.bytes(path))
    })
  }

  async do_mv({args, each}) {
    const {to, sources} = this.several(args)
    await each(sources, async source => {
      const files = this.files(), dirs = this.dirs(files), from = this.resolve(source), target = this.target(source, to, dirs)
      if (from === target) return
      if (from === ROOT) fail(`cannot move '${source}': it is the top directory`)
      if (dirs.has(from)) {
        if ((target + '/').startsWith(from + '/')) fail(`cannot move '${source}' to a subdirectory of itself`)
        if (files.has(target) || dirs.has(target)) fail(`cannot move '${source}' to '${to}': File exists`)
        const problem = this.tree.moveFolder(folderOf(from), folderOf(target))
        if (problem) fail(`cannot move '${source}': ${problem}`)
        if ((this.cwd + '/').startsWith(from + '/')) this.place = target + this.cwd.slice(from.length)
        return
      }
      const file = this.entry(source, files, 'cannot stat'), old = files.get(target), kind = path => /\.(py|ipynb)$/i.exec(path)?.[0].toLowerCase() ?? ''
      if (dirs.has(target)) fail(`cannot overwrite directory '${baseOf(target)}' with a file`)
      this.replaceable(target, files)
      if (old && !old.free) this.guard(old, baseOf(target))
      if (kind(from) !== kind(target)) { // il change d'éditeur : c'est un autre document
        this.guard(file, source)
        await this.write(target, await this.bytes(source))
        return this.tree.remove([file.file])
      }
      if (old) await this.tree.remove([old.file])
      const {folder, name} = placeOf(target), problem = this.tree.move(file.file, folder, isPlain(file.doc) ? name : name.replace(/\.ipynb$/i, ''))
      if (problem) fail(`cannot move '${source}': ${problem}`)
    })
  }

  /** Ce que les autres ont, ou ce qui tourne, ne s'efface pas d'ici. */
  guard({free, path}, name) {
    if (!free) fail(path === this.self?.() ? `'${name}' is the file of this terminal: delete it from its ⋯ menu` : `'${name}' is protected: it is shared, or running`)
  }

  do_rm = ({args, flags, each}) => each(args, async path => {
    const files = this.files(), dirs = this.dirs(files), real = this.resolve(path), force = flags.has('f')
    const sure = async what => {
      const answer = force ? 'y' : await this.confirm(`rm: remove ${what}? (y/n) `)
      if (answer === null) throw new Problem('interrupted')
      return /^\s*y/i.test(answer)
    }
    if (files.has(real)) {
      this.guard(files.get(real), path)
      if (await sure(`regular file '${path}'`)) await this.tree.remove([files.get(real).file])
      return
    }
    if (!dirs.has(real)) return force ? undefined : fail(`cannot remove '${path}': No such file or directory`)
    if (!flags.has('r')) fail(`cannot remove '${path}': Is a directory (use rm -r)`)
    if ((this.cwd + '/').startsWith(real + '/')) fail(`cannot remove '${path}': it is the current directory, or contains it`)
    const inside = [...files.values()].filter(x => x.path.startsWith(real + '/'))
    for (const x of inside) this.guard(x, this.relative(x.path))
    if (!(await sure(`directory '${path}'${inside.length ? ` and its contents (${inside.length} file${inside.length > 1 ? 's' : ''})` : ''}`))) return
    const problem = this.tree.dropFolder(folderOf(real))
    if (problem) fail(`cannot remove '${path}': ${problem}`)
    if (inside.length) await this.tree.remove(inside.map(x => x.file))
  })

  /** Tab : ce qui peut remplacer le dernier mot de la ligne. {from, options} */
  complete(line) {
    const typed = /(?:"[^"]*"?|'[^']*'?|\\.|[^\s"'\\])*$/.exec(line)[0], from = line.length - typed.length, word = typed.replace(/\\(.)/g, '$1').replace(/["']/g, '')
    if (!line.slice(0, from).trim()) return {from, options: COMMANDS.filter(c => c.startsWith(word)).map(c => c + ' ')}
    const files = this.files(), dirs = this.dirs(files), head = word.slice(0, word.lastIndexOf('/') + 1), start = word.slice(head.length).toLowerCase()
    const only = /^\s*cd\s/.test(line) ? x => x.dir : () => true
    return {from, options: this.children(this.resolve(head || '.'), files, dirs).filter(x => only(x) && x.name.toLowerCase().startsWith(start)).map(x => quoted(head + x.name + (x.dir ? '/' : '')) + (x.dir ? '' : ' '))}
  }
}
