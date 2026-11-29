const CACHE_NAME = 'portal-bim-nora-v136';
// Lista de archivos que queremos guardar en caché para que la app funcione offline.
const urlsToCache = [
  'home.html', // Ruta relativa a la ubicación del Service Worker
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
  'assets/icons/portal-bim-apple-touch.png',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;800&display=swap',
  'https://fonts.googleapis.com/css2?family=Source+Sans+Pro:wght@900&display=swap',
  'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200'
];

// Evento de instalación: se abre el caché y se guardan los archivos.
self.addEventListener('install', event => {
  // Forzar al nuevo Service Worker a activarse inmediatamente.
  self.skipWaiting(); 
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Cache abierto');
        return cache.addAll(urlsToCache);
      })
  );
});

// Mensajes desde clientes para forzar activación inmediata y limpieza
self.addEventListener('message', event => {
  if (event.data && (event.data.type === 'SKIP_WAITING' || event.data === 'skipWaiting')) {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'CLEAR_ALL_CACHES') {
    caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k))));
  }
});

// Evento de activación: limpia cachés antiguos.
self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME];
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheWhitelist.indexOf(cacheName) === -1) {
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Evento fetch: intercepta las peticiones.
self.addEventListener('fetch', event => {
  // Ignorar URLs que no sean http/https o peticiones que no sean GET
  if (!event.request.url.startsWith('http')) return;
  if (event.request.method !== 'GET') return;

  // Nunca interceptar llamadas dinámicas a Google Apps Script / Google Drive / version.json / sw.js
  if (
    event.request.url.includes('script.google.com') ||
    event.request.url.includes('googleusercontent.com') ||
    event.request.url.includes('googleapis.com') ||
    event.request.url.includes('version.json') ||
    event.request.url.includes('sw.js')
  ) {
    return;
  }

  // Estrategia Network-First, fallback to Cache
  event.respondWith(
    fetch(event.request)
      .then(response => {
        // Clonar la respuesta antes de guardarla en caché
        const responseClone = response.clone();
        caches.open(CACHE_NAME).then(cache => {
          // Solo guardar en caché si es una petición GET válida y no es un archivo de super-admin
          const isSuperAdminFile = event.request.url.includes('super-admin');
          if (event.request.method === 'GET' && response.status === 200 && !isSuperAdminFile) {
            cache.put(event.request, responseClone);
          }
        });
        return response;
      })
      .catch(() => {
        // Si falla la red, intentar sacar del caché
        return caches.match(event.request);
      })
  );
});

// Evento sync: Sincronización en segundo plano al recuperar señal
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

// Evento de clic en notificación push / del sistema
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const urlToOpen = (event.notification.data && event.notification.data.url) || self.location.origin;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      // Si la ventana ya está abierta, enfocarla
      for (let client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      // Si no hay ventana abierta, abrir una nueva
      if (self.clients.openWindow) {
        return self.clients.openWindow(urlToOpen);
      }
    })
  );
});
