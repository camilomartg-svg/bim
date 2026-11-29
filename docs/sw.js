const CACHE_NAME = 'portal-bim-nora-v137';

const urlsToCache = [
  'home.html',
  'nora-drive-store.js',
  'nora-navigation.js',
  'nora-user-header.js',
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

// Evento de instalación: guarda archivos básicos en caché
self.addEventListener('install', event => {
  // IMPORTANTE: NO llamamos self.skipWaiting() automáticamente para no recargar sin permiso del usuario
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      console.log('[SW] Cache abierto:', CACHE_NAME);
      return cache.addAll(urlsToCache).catch(err => console.warn('[SW] Error en pre-cache:', err));
    })
  );
});

// Mensajes desde clientes para forzar activación inmediata y limpieza
self.addEventListener('message', event => {
  if (event.data && (event.data.type === 'SKIP_WAITING' || event.data === 'skipWaiting')) {
    console.log('[SW] SKIP_WAITING recibido del usuario.');
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'CLEAR_ALL_CACHES') {
    console.log('[SW] CLEAR_ALL_CACHES recibido.');
    caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k))));
  }
});

// Evento de activación: limpia cachés antiguos y toma control
self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME];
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
    }).then(() => self.clients.claim())
  );
});

// Evento fetch: intercepta peticiones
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

  // Network-first con fallback a cache
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (!response || response.status !== 200) {
          return response;
        }
        const responseClone = response.clone();
        caches.open(CACHE_NAME).then(cache => {
          const isSuperAdminFile = event.request.url.includes('super-admin');
          if (!isSuperAdminFile) {
            cache.put(event.request, responseClone);
          }
        });
        return response;
      })
      .catch(() => {
        return caches.match(event.request);
      })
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
