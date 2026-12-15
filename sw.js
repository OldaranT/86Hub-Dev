// 86Hub's service worker keeps two things in the browser:
// - the site's built code and styles (files under /assets/, whose names change with every build), so a returning
//   visitor loads them from disk instead of GitHub Pages, which only lets browsers keep files for 10 minutes;
// - live pictures from maplestory.io: the last copy shows at once, and a fresh one is fetched in the background for
//   next time. If maplestory.io fails, the page falls back to the copy saved in the repo (see src/mapleLive.ts).
// Pages, the API and everything else go to the network as usual.
const CACHE = 'assets-v1'
const MAPLE = 'maple-v1'
const KEEP = 300
const MAPLE_KEEP = 600

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE && n !== MAPLE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.hostname === 'maplestory.io' && request.destination === 'image') {
    event.respondWith(maplePicture(event, request))
    return
  }
  if (url.origin !== self.location.origin || !/\/assets\/[^/]+-[\w-]{6,}\.\w+$/.test(url.pathname)) return
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request)
      if (hit) return hit
      const response = await fetch(request)
      if (response.ok) {
        await cache.put(request, response.clone())
        const keys = await cache.keys()
        // Old builds' files: drop the oldest once the cache holds more than a few builds' worth.
        await Promise.all(keys.slice(0, Math.max(0, keys.length - KEEP)).map((k) => cache.delete(k)))
      }
      return response
    }),
  )
})

/** Stale-while-revalidate for maplestory.io pictures. */
async function maplePicture(event, request) {
  const cache = await caches.open(MAPLE)
  const hit = await cache.match(request)
  const fresh = fetch(request).then(async (response) => {
    // maplestory.io may not allow reading its answers (no CORS), so an "opaque" answer is kept too; if it turns out
    // broken, the <img> falls back to the repo copy, so a bad answer never shows.
    if (response.ok || response.type === 'opaque') {
      await cache.put(request, response.clone())
      const keys = await cache.keys()
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAPLE_KEEP)).map((k) => cache.delete(k)))
    }
    return response
  })
  if (hit) {
    event.waitUntil(fresh.catch(() => undefined))
    return hit
  }
  return fresh
}
