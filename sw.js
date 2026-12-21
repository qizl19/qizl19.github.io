/* Qzl's Blog & Photography Archive — Resilient Service Worker Cache */
const CACHE_VERSION = 'qzl-v20261221-p2';
const HTML_CACHE = CACHE_VERSION + '-html';
const STATIC_CACHE = CACHE_VERSION + '-static';
const MEDIA_CACHE = CACHE_VERSION + '-media';

const MAX_HTML_ENTRIES = 60;
const MAX_STATIC_ENTRIES = 200;
const MAX_MEDIA_ENTRIES = 500;
const HTML_NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => !k.startsWith(CACHE_VERSION + '-'))
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  } catch (e) { /* ignore quota errors */ }
}

function isCacheableResponse(res) {
  return Boolean(res && res.ok && res.status === 200 && res.type === 'basic');
}

function stripRetryParam(urlObj) {
  const clean = new URL(urlObj.href);
  clean.searchParams.delete('r');
  return clean.href;
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (controller) {
        try { controller.abort(); } catch (e) { /* ignore */ }
      }
      reject(new Error('network-timeout'));
    }, timeoutMs);

    const opts = controller ? { signal: controller.signal } : undefined;
    fetch(request, opts).then(
      (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function handleHtml(request) {
  const cache = await caches.open(HTML_CACHE);
  try {
    const netRes = await fetchWithTimeout(request, HTML_NETWORK_TIMEOUT_MS);
    if (isCacheableResponse(netRes)) {
      cache.put(request, netRes.clone()).then(() => trimCache(HTML_CACHE, MAX_HTML_ENTRIES)).catch(() => {});
    }
    return netRes;
  } catch (e) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw e;
  }
}

async function handleCacheFirst(request, cacheName, maxEntries, isRetryReq) {
  const cache = await caches.open(cacheName);
  const urlObj = new URL(request.url);
  const cleanKey = stripRetryParam(urlObj);

  if (!isRetryReq) {
    const cached = await cache.match(cleanKey);
    if (cached) return cached;
  }

  const netRes = await fetch(request);
  if (isCacheableResponse(netRes)) {
    cache.put(cleanKey, netRes.clone()).then(() => trimCache(cacheName, maxEntries)).catch(() => {});
  }
  return netRes;
}

async function handleStaleWhileRevalidate(request, cacheName, maxEntries, isRetryReq) {
  const cache = await caches.open(cacheName);
  const urlObj = new URL(request.url);
  const cleanKey = stripRetryParam(urlObj);
  const cached = isRetryReq ? null : await cache.match(cleanKey);

  const networkPromise = fetch(request).then((netRes) => {
    if (isCacheableResponse(netRes)) {
      cache.put(cleanKey, netRes.clone()).then(() => trimCache(cacheName, maxEntries)).catch(() => {});
    }
    return netRes;
  });

  if (cached) {
    networkPromise.catch(() => {});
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
  // Never cache the Service Worker itself or huge 3D GLB/PDF binaries
  if (path === '/sw.js' || /\.(?:glb|gltf|pdf|mp4|webm)$/i.test(path)) return;

  const isRetryReq = url.searchParams.has('r');
  const accept = req.headers.get('accept') || '';

  // 1. HTML documents: Network-First with 4s timeout fallback to cache
  if (req.mode === 'navigate' || path.endsWith('/') || path.endsWith('.html') || accept.includes('text/html')) {
    event.respondWith(handleHtml(req));
    return;
  }

  // 2. Images & visual media: Cache-First (up to 500 entries LRU)
  if (
    /\.(?:webp|avif|jpe?g|png|gif|svg|ico)$/i.test(path) &&
    (path.startsWith('/img/') ||
      path.startsWith('/p/') ||
      path.startsWith('/images/') ||
      path.startsWith('/photos/'))
  ) {
    event.respondWith(handleCacheFirst(req, MEDIA_CACHE, MAX_MEDIA_ENTRIES, isRetryReq));
    return;
  }

  // 3. Fonts & heavy vendored static libs: Cache-First (instant 0ms repeat load)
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
    event.respondWith(handleCacheFirst(req, STATIC_CACHE, MAX_STATIC_ENTRIES, isRetryReq));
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
    event.respondWith(handleStaleWhileRevalidate(req, STATIC_CACHE, MAX_STATIC_ENTRIES, isRetryReq));
  }
});
