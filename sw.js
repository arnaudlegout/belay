// 1. Ajoute les en-têtes d'isolation que les hébergeurs statiques (GitHub Pages) ne permettent pas de régler :
//    SharedArrayBuffer devient disponible, donc on peut interrompre un calcul sans perdre les variables.
// 2. Garde l'environnement Python et l'application : pas de nouveau téléchargement, travail possible hors ligne.
const PYTHON = 'belay-python'
const APP = 'belay-app'
// Adresses versionnées, au contenu immuable : le cache fait foi.
const immutable = url => /^https:\/\/(cdn\.jsdelivr\.net\/(pyodide\/v|npm\/(@[^/]+\/)?[^/]+@\d)|files\.pythonhosted\.org\/packages\/)/.test(url)

addEventListener('install', () => skipWaiting())
addEventListener('activate', e => e.waitUntil(clients.claim()))
addEventListener('fetch', e => {
  const {request} = e
  if (request.method !== 'GET') return
  if (immutable(request.url)) return e.respondWith(python(request))
  if (new URL(request.url).origin === location.origin) return e.respondWith(application(request))
})

async function python(request) {
  const cache = await caches.open(PYTHON)
  const hit = await cache.match(request.url)
  if (hit) return hit
  const r = await fetch(request.url, {mode: 'cors', credentials: 'omit'})
  if (r.ok) await cache.put(request.url, r.clone()).catch(() => {}) // quota plein : on continue sans cache
  return r
}

async function application(request) {
  const cache = await caches.open(APP)
  let r
  try {
    // L'hébergeur autorise 10 minutes de cache : on revérifie, pour ne jamais mélanger deux versions.
    r = await fetch(request, {cache: 'no-cache'})
    if (r.ok) cache.put(request, r.clone()).catch(() => {})
  } catch (e) {
    r = await cache.match(request)
    if (!r) throw e
  }
  if (!r.status || r.type === 'opaqueredirect') return r
  const headers = new Headers(r.headers)
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  return new Response([204, 304].includes(r.status) ? null : r.body, {status: r.status, statusText: r.statusText, headers})
}
