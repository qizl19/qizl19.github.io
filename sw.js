/* Qzl's Blog & Photography Archive — Resilient Service Worker Cache (Phase 3) */
const CACHE_VERSION = 'qzl-v20261225-p1';
const HTML_CACHE = CACHE_VERSION + '-html';
const STATIC_CACHE = CACHE_VERSION + '-static';
/* Decoupled from CACHE_VERSION so SW updates never wipe up to 500 cached photos/images */
const MEDIA_CACHE = 'qzl-media-v1';

const MAX_HTML_ENTRIES = 60;
const MAX_STATIC_ENTRIES = 220;
const MAX_MEDIA_ENTRIES = 500;
const HTML_CACHE_RACE_MS = 1500;

const trimTimers = Object.create(null);

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== MEDIA_CACHE && !k.startsWith(CACHE_VERSION + '-'))
            .map((k) => caches.delete(k))
        )
      ),
      self.registration && self.registration.navigationPreload
        ? self.registration.navigationPreload.enable().catch(() => {})
        : Promise.resolve(),
    ]).then(() => self.clients.claim())
  );
});

function scheduleTrim(cacheName, maxEntries) {
  if (trimTimers[cacheName]) return;
  trimTimers[cacheName] = setTimeout(async () => {
    delete trimTimers[cacheName];
    try {
      const cache = await caches.open(cacheName);
      const keys = await cache.keys();
      if (keys.length <= maxEntries) return;
      const excess = keys.length - maxEntries;
      for (let i = 0; i < excess; i++) {
        await cache.delete(keys[i]);
      }
    } catch (e) { /* ignore quota errors */ }
  }, 2500);
}

function isCacheableResponse(res) {
  return Boolean(res && res.ok && res.status === 200 && res.type === 'basic');
}

function stripRetryParam(urlObj) {
  const clean = new URL(urlObj.href);
  clean.searchParams.delete('r');
  return clean.href;
}

async function handleHtml(event, request) {
  const cache = await caches.open(HTML_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });

  // Consume Navigation Preload response if browser started it before SW boot; never abort!
  const netPromise = Promise.resolve(event.preloadResponse)
    .then((preloadRes) => preloadRes || fetch(request))
    .then((netRes) => {
      if (isCacheableResponse(netRes)) {
        const clone = netRes.clone();
        event.waitUntil(
          cache.put(request, clone).then(() => scheduleTrim(HTML_CACHE, MAX_HTML_ENTRIES)).catch(() => {})
        );
      }
      return netRes;
    });

  // No cached copy: ALWAYS wait patiently for network (never abort slow cross-border connections!)
  if (!cached) {
    return netPromise;
  }

  // Cached copy exists: race network vs 1500ms timer; keep network alive in background via waitUntil
  event.waitUntil(netPromise.catch(() => {}));

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(cached);
    }, HTML_CACHE_RACE_MS);

    netPromise.then(
      (netRes) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (netRes && (netRes.ok || netRes.type === 'opaqueredirect')) {
          resolve(netRes);
        } else {
          resolve(cached);
        }
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(cached);
      }
    );
  });
}

async function handleCacheFirst(event, request, cacheName, maxEntries, isRetryReq) {
  const cache = await caches.open(cacheName);
  const urlObj = new URL(request.url);
  const cleanKey = stripRetryParam(urlObj);

  if (!isRetryReq) {
    const cached = await cache.match(cleanKey);
    if (cached) return cached;
  }

  const netRes = await fetch(request);
  if (isCacheableResponse(netRes)) {
    const clone = netRes.clone();
    event.waitUntil(
      cache.put(cleanKey, clone).then(() => scheduleTrim(cacheName, maxEntries)).catch(() => {})
    );
  }
  return netRes;
}

async function handleStaleWhileRevalidate(event, request, cacheName, maxEntries, isRetryReq) {
  const cache = await caches.open(cacheName);
  const urlObj = new URL(request.url);
  const cleanKey = stripRetryParam(urlObj);
  const cached = isRetryReq ? null : await cache.match(cleanKey);

  const networkPromise = fetch(request).then((netRes) => {
    if (isCacheableResponse(netRes)) {
      const clone = netRes.clone();
      event.waitUntil(
        cache.put(cleanKey, clone).then(() => scheduleTrim(cacheName, maxEntries)).catch(() => {})
      );
    }
    return netRes;
  });

  if (cached) {
    event.waitUntil(networkPromise.catch(() => {}));
    return cached;
  }
  return networkPromise;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const path = url.pathname;
  if (path === '/sw.js' || /\.(?:glb|gltf|pdf|mp4|webm)$/i.test(path)) return;

  const isRetryReq = url.searchParams.has('r');
  const accept = req.headers.get('accept') || '';

  // 1. HTML documents: Navigation Preload + uncached never aborts + cached 1.5s race
  if (req.mode === 'navigate' || path.endsWith('/') || path.endsWith('.html') || accept.includes('text/html')) {
    event.respondWith(handleHtml(event, req));
    return;
  }

  // 2. Images & visual media: Durable Cache-First (MEDIA_CACHE decoupled from CACHE_VERSION)
  if (
    /\.(?:webp|avif|jpe?g|png|gif|svg|ico)$/i.test(path) &&
    (path.startsWith('/img/') ||
      path.startsWith('/p/') ||
      path.startsWith('/images/') ||
      path.startsWith('/photos/'))
  ) {
    event.respondWith(handleCacheFirst(event, req, MEDIA_CACHE, MAX_MEDIA_ENTRIES, isRetryReq));
    return;
  }

  // 3. Fonts & vendored static libs: Cache-First
  if (
    /\.(?:woff2?|ttf|otf|eot)$/i.test(path) ||
    path.startsWith('/photos/assets/vendor/') ||
    path.startsWith('/lib/fontawesome/') ||
    path.startsWith('/lib/fancybox/') ||
    path.startsWith('/lib/snackbar/') ||
    path.startsWith('/lib/typed/') ||
    path.startsWith('/lib/social-share/') ||
    path.startsWith('/lib/fjgallery/')
  ) {
    event.respondWith(handleCacheFirst(event, req, STATIC_CACHE, MAX_STATIC_ENTRIES, isRetryReq));
    return;
  }

  // 4. App CSS / JS / JSON data / search index: Stale-While-Revalidate
  if (
    /\.(?:css|js|json|xml)$/i.test(path) &&
    (path.startsWith('/css/') ||
      path.startsWith('/js/') ||
      path.startsWith('/lib/') ||
      path.startsWith('/data/') ||
      path.startsWith('/photos/assets/') ||
      path.startsWith('/photos/data/') ||
      path === '/search.xml')
  ) {
    event.respondWith(handleStaleWhileRevalidate(event, req, STATIC_CACHE, MAX_STATIC_ENTRIES, isRetryReq));
  }
});
