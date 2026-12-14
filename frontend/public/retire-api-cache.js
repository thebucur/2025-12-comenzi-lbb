// Older releases stored API responses between sessions.
self.addEventListener('activate', event => {
  event.waitUntil(caches.delete('api-cache'))
})
