/* QRTAMS scanner service worker — caches the app shell for offline scanning.
   Network responses are network-first (fresh roster); shell is cache-first. */
const SHELL_CACHE = 'qrtams-shell-v1'
const SHELL_ASSETS = ['/', '/offline.html', '/manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL_ASSETS)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return // POST /api/scan must hit the network
  const url = new URL(request.url)

  // Never cache API traffic — attendance state must be live
  if (url.pathname.startsWith('/api/')) return

  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone()
          caches.open(SHELL_CACHE).then((c) => c.put(request, copy))
        }
        return res
      })
      .catch(() =>
        caches.match(request).then((cached) => cached ?? caches.match('/offline.html'))
      )
  )
})
