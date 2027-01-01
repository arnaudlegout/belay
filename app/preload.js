// Remplit le cache du navigateur avec l'environnement Python : le service worker garde chaque fichier.
import {PYODIDE, PRELOAD, ON_DEMAND, WHEELS, PYRIGHT, STUBS, RUFF} from './config.js'

/** Paquets de Python et leurs dépendances : {lock, names}. */
async function packages(wanted) {
  const lock = await (await fetch(PYODIDE + 'pyodide-lock.json')).json()
  const names = new Set()
  const visit = raw => {
    // Les dépendances sont parfois notées prompt_toolkit pour prompt-toolkit.
    const n = raw.toLowerCase().replace(/[-_.]+/g, '-')
    if (!lock.packages[n]) console.warn('préchargement : paquet inconnu', raw)
    if (names.has(n) || !lock.packages[n]) return
    names.add(n)
    lock.packages[n].depends.forEach(visit)
  }
  wanted.forEach(visit)
  return {lock, names}
}

/** « pip list » : ce que l'on peut importer sans rien installer, et ce que l'on a ajouté. */
export async function installedPackages(added) {
  const {lock, names} = await packages([...PRELOAD, ...ON_DEMAND])
  const list = new Map([...names].map(n => [lock.packages[n].name, lock.packages[n].version]))
  for (const [name, url] of Object.entries(WHEELS)) list.set(name, url.split('/').pop().split('-')[1])
  for (const spec of added) {
    const [, name, version] = /^([\w.-]+?)(?:==(.+))?$/.exec(spec) ?? [0, spec]
    if (!list.has(name)) list.set(name, version ?? lock.packages[name.toLowerCase()]?.version ?? '(added)')
  }
  const width = Math.max(...[...list.keys()].map(n => n.length))
  return [['Package', 'Version'], ['-'.repeat(width), '-------'], ...[...list].sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))].map(([n, v]) => `${n.padEnd(width)} ${v}\n`).join('')
}

export async function preload(onProgress) {
  if (!navigator.serviceWorker?.controller) return
  const {lock, names} = await packages([...PRELOAD, ...ON_DEMAND])
  const urls = [
    new URL('./kernel-worker.js', import.meta.url).href, // sinon absent tant que rien n'a été exécuté
    ...['base.py', 'kernel.py', 'process.py', 'complete.py', 'analyzer-worker.js'].map(f => new URL('./' + f, import.meta.url).href),
    ...['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'].map(f => PYODIDE + f),
    ...[...names].map(n => new URL(lock.packages[n].file_name, PYODIDE).href),
    ...Object.values(WHEELS), PYRIGHT, ...STUBS, RUFF + 'ruff_wasm.js', RUFF + 'ruff_wasm_bg.wasm'
  ]
  let done = 0, failed = 0
  const next = async () => {
    for (let url; (url = urls.shift()); ) {
      try {
        const r = await fetch(url)
        if (!r.ok) throw new Error(`${r.status} ${url}`)
        await r.arrayBuffer()
      } catch (e) {
        failed++
        console.warn('préchargement', e)
      }
      onProgress(++done, total, failed)
    }
  }
  const total = urls.length
  await Promise.all([next(), next(), next(), next()])
}
