// 1. Adds the isolation headers that static hosts (GitHub Pages) do not let you set:
//    SharedArrayBuffer becomes available, so a computation can be interrupted without losing the variables.
// 2. Keeps the Python environment and the application: no new download, work possible offline.
const PYTHON = 'belay-python'
const APP = 'belay-app'
// Versioned addresses, with immutable content: the cache is authoritative.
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
  if (r.ok) await cache.put(request.url, r.clone()).catch(() => {}) // quota full: go on without cache
  return r
}

async function application(request) {
  const cache = await caches.open(APP)
  let r
  try {
    // The host allows 10 minutes of cache: we check again, so as never to mix two versions.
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
