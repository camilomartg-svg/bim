const CACHE_NAME = 'portal-bim-nora-v142';
const RUNTIME_CACHE_NAME = 'portal-bim-nora-runtime-v1';
const CACHE_TTL_DAYS = 21;
const CACHE_TTL_MS = CACHE_TTL_DAYS * 24 * 60 * 60 * 1000; // 21 días en ms
const META_DB_NAME = 'Nora_SW_CacheMeta_v1';
const META_STORE_NAME = 'entries';
const PURGE_THROTTLE_MS = 6 * 60 * 60 * 1000; // Purga periódica cada 6 horas

let _metaDbPromise = null;
let _lastPurgeTs = 0;

const urlsToCache = [
  'home.html',
  'nora-file-cache.js',
  'nora-drive-store.js',
  'nora-navigation.js',
  'nora-user-header.js',
  'nora-user-signature.js',
  'perfil.html',
  'portal-config.json',
  'portal-configurator.html',
  'portal-configurator.js',
  'project-landing.html',
  'wompi-integration.js',
  'manifest.json',
  'portal.webmanifest',
  'inse.html',
  'empresas.html',
  'empresas.json',
  'config-EMPRESA_PRUEBA.json',

  'assets/icons/favicon.png',
  'assets/icons/favicon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/portal-bim-192.png',
  'assets/icons/portal-bim-512.png',
  'assets/icons/portal-bim-maskable-512.png',
  'assets/icons/portal-bim-apple-touch.png'
];

// --- IndexedDB metadata store for 21-day sliding TTL ---
function openMetaDB() {
  if (_metaDbPromise) return _metaDbPromise;
  _metaDbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(META_DB_NAME, 1);
      req.onupgradeneeded = event => {
        const db = event.target.result;
        let store;
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          store = db.createObjectStore(META_STORE_NAME, { keyPath: 'url' });
        } else {
          store = event.target.transaction.objectStore(META_STORE_NAME);
        }
        if (!store.indexNames.contains('expiresAt')) {
          store.createIndex('expiresAt', 'expiresAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        _metaDbPromise = null;
        reject(req.error);
      };
    } catch (err) {
      _metaDbPromise = null;
      reject(err);
    }
  });
  return _metaDbPromise;
}

async function touchCacheMeta(url, cacheName) {
  try {
    const db = await openMetaDB();
    const now = Date.now();
    await new Promise(resolve => {
      const tx = db.transaction(META_STORE_NAME, 'readwrite');
      tx.objectStore(META_STORE_NAME).put({
        url,
        cacheName,
        lastAccessedAt: now,
        expiresAt: now + CACHE_TTL_MS
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (_) {}
}

async function getCacheMeta(url) {
  try {
    const db = await openMetaDB();
    return await new Promise(resolve => {
      const tx = db.transaction(META_STORE_NAME, 'readonly');
      const req = tx.objectStore(META_STORE_NAME).get(url);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

async function deleteCacheMeta(url) {
  try {
    const db = await openMetaDB();
    await new Promise(resolve => {
      const tx = db.transaction(META_STORE_NAME, 'readwrite');
      tx.objectStore(META_STORE_NAME).delete(url);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (_) {}
}

async function purgeExpiredEntries(customTtlMs) {
  const now = Date.now();
  const ttlMs = typeof customTtlMs === 'number' && customTtlMs > 0 ? customTtlMs : CACHE_TTL_MS;
  _lastPurgeTs = now;
  try {
    const db = await openMetaDB();
    const expired = await new Promise(resolve => {
      const list = [];
      const tx = db.transaction(META_STORE_NAME, 'readwrite');
      const store = tx.objectStore(META_STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = e => {
        const cursor = e.target.result;
        if (!cursor) return;
        const rec = cursor.value;
        const exp = typeof rec.expiresAt === 'number'
          ? rec.expiresAt
          : ((rec.lastAccessedAt || 0) + ttlMs);
        if (now > exp) {
          list.push(rec);
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(list);
      tx.onerror = () => resolve(list);
    });

    if (expired.length > 0) {
      const [mainCache, runtimeCache] = await Promise.all([
        caches.open(CACHE_NAME),
        caches.open(RUNTIME_CACHE_NAME)
      ]);
      await Promise.all(
        expired.map(rec =>
          Promise.all([
            mainCache.delete(rec.url).catch(() => {}),
            runtimeCache.delete(rec.url).catch(() => {})
          ])
        )
      );
      console.log(`[SW] Limpieza 21 días: eliminados ${expired.length} archivos del caché del sistema.`);
    }
  } catch (err) {
    console.warn('[SW] Error purgando caché expirado:', err);
  }
}

function maybeSchedulePeriodicPurge() {
  const now = Date.now();
  if (now - _lastPurgeTs > PURGE_THROTTLE_MS) {
    _lastPurgeTs = now;
    purgeExpiredEntries();
  }
}

function isImmutableHashedAsset(urlStr) {
  try {
    const u = new URL(urlStr);
    // Vite hashed bundles in /assets/ (e.g., index-BxdfQmJp.js, main-CZgMuo7m.js, worker-DOeenzQu.mjs)
    if (/\/assets\/.+-[A-Za-z0-9_-]{6,}\.(js|mjs|css|wasm|woff2?|ttf|png|jpg|jpeg|webp|svg)$/i.test(u.pathname)) {
      return true;
    }
    // External versioned CDN fonts / libs (pdf.js, font-awesome, google fonts, sheetjs)
    if (
      u.hostname === 'cdnjs.cloudflare.com' ||
      u.hostname === 'cdn.sheetjs.com' ||
      u.hostname === 'fonts.gstatic.com' ||
      u.hostname === 'fonts.googleapis.com'
    ) {
      return true;
    }
  } catch (_) {}
  return false;
}

async function getValidCachedResponse(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (!cached) return null;

  const meta = await getCacheMeta(request.url);
  const now = Date.now();
  if (meta && typeof meta.expiresAt === 'number' && now > meta.expiresAt) {
    // Expiró (>21 días sin abrir): borrar definitivamente
    await Promise.all([
      cache.delete(request).catch(() => {}),
      deleteCacheMeta(request.url)
    ]);
    return null;
  }

  // Renovar vigencia por otros 21 días al volver a abrir
  touchCacheMeta(request.url, cacheName);
  return cached;
}

async function storeResponseWithTTL(request, response, cacheName) {
  try {
    if (!response || (response.status !== 200 && response.type !== 'opaque')) return;
    if (request.url.includes('super-admin') || request.url.includes('super_admin')) return;
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
    await touchCacheMeta(request.url, cacheName);
  } catch (_) {}
}

// Evento de instalación: guarda archivos básicos del sistema en caché
self.addEventListener('install', event => {
  // IMPORTANTE: NO llamamos self.skipWaiting() automáticamente para no recargar sin permiso del usuario
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      console.log('[SW] Cache abierto:', CACHE_NAME);
      try {
        await cache.addAll(urlsToCache);
        const now = Date.now();
        await Promise.all(
          urlsToCache.map(rel => {
            try {
              const absUrl = new URL(rel, self.location.href).href;
              return touchCacheMeta(absUrl, CACHE_NAME);
            } catch (_) {
              return Promise.resolve();
            }
          })
        );
      } catch (err) {
        console.warn('[SW] Error en pre-cache:', err);
      }
    })
  );
});

// Mensajes desde clientes para activación inmediata, limpieza o purga de expirados
self.addEventListener('message', event => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING' || event.data === 'skipWaiting') {
    console.log('[SW] SKIP_WAITING recibido del usuario.');
    self.skipWaiting();
  } else if (event.data.type === 'CLEAR_ALL_CACHES') {
    console.log('[SW] CLEAR_ALL_CACHES recibido.');
    event.waitUntil(
      Promise.all([
        caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k)))),
        openMetaDB().then(db => new Promise(resolve => {
          const tx = db.transaction(META_STORE_NAME, 'readwrite');
          tx.objectStore(META_STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        })).catch(() => {})
      ])
    );
  } else if (event.data.type === 'PURGE_EXPIRED_CACHE') {
    event.waitUntil(purgeExpiredEntries(event.data.ttlMs));
  }
});

// Evento de activación: limpia cachés antiguos, purga entradas >21 días y toma control
self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME, RUNTIME_CACHE_NAME];
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheWhitelist.indexOf(cacheName) === -1) {
            console.log('[SW] Borrando caché obsoleto:', cacheName);
            return caches.delete(cacheName);
          }
        })
      );
    })
      .then(() => purgeExpiredEntries())
      .then(() => self.clients.claim())
  );
});

// Evento fetch: caché deslizable de 21 días para sistema y archivos abiertos
self.addEventListener('fetch', event => {
  if (!event.request.url.startsWith('http')) return;
  if (event.request.method !== 'GET') return;

  // Nunca interceptar llamadas dinámicas a APIs, version.json o sw.js
  if (
    event.request.url.includes('script.google.com') ||
    event.request.url.includes('googleusercontent.com') ||
    event.request.url.includes('googleapis.com') ||
    event.request.url.includes('version.json') ||
    event.request.url.includes('sw.js') ||
    event.request.url.includes('_nocache')
  ) {
    return;
  }

  maybeSchedulePeriodicPurge();

  // 1. Assets inmutables con hash (bundles de visores, workers, WASM, fuentes):
  //    Cache-first con renovación automática de 21 días al volver a abrir.
  if (isImmutableHashedAsset(event.request.url)) {
    event.respondWith(
      (async () => {
        const cached = await getValidCachedResponse(event.request, RUNTIME_CACHE_NAME);
        if (cached) return cached;
        try {
          const networkRes = await fetch(event.request);
          await storeResponseWithTTL(event.request, networkRes, RUNTIME_CACHE_NAME);
          return networkRes;
        } catch (err) {
          const fallback = await caches.match(event.request);
          if (fallback) return fallback;
          throw err;
        }
      })()
    );
    return;
  }

  // 2. Páginas HTML, scripts del sistema y archivos estáticos:
  //    Network-first con renovación y fallback a caché válido (21 días sin abrir -> se borra).
  event.respondWith(
    (async () => {
      try {
        const response = await fetch(event.request);
        if (response && response.status === 200) {
          event.waitUntil(storeResponseWithTTL(event.request, response.clone(), CACHE_NAME));
        }
        return response;
      } catch (_) {
        const validMain = await getValidCachedResponse(event.request, CACHE_NAME);
        if (validMain) return validMain;
        const validRuntime = await getValidCachedResponse(event.request, RUNTIME_CACHE_NAME);
        if (validRuntime) return validRuntime;
        return caches.match(event.request);
      }
    })()
  );
});

self.addEventListener('sync', event => {
  if (event.tag === 'nora-sync-issues') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(clients => {
        clients.forEach(client => {
          client.postMessage({ type: 'TRIGGER_BACKGROUND_SYNC' });
        });
      })
    );
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const urlToOpen = (event.notification.data && event.notification.data.url) || self.location.origin;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      for (let client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(urlToOpen);
      }
    })
  );
});
