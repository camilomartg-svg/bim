/**
 * nora-file-cache.js
 * Motor unificado de caché local (IndexedDB) con vigencia deslizable de 21 días para nora CDE.
 * - Guarda modelos 3D (.frag / .ifc / JSON), planos PDF, planos DWG/DXF y archivos abiertos.
 * - Cada vez que un archivo se vuelve a abrir antes de 21 días, su vigencia se renueva automáticamente por otros 21 días.
 * - Si un archivo pasa más de 21 días sin abrirse, se elimina automáticamente de la caché local.
 * - Incluye evicción LRU automática ante límites de cuota del navegador y coordinación con el Service Worker.
 */
(function (global) {
  'use strict';

  if (global.NoraFileCache && global.NoraFileCache.__initialized) {
    return;
  }

  var DB_NAME = 'Nora_FileCache_v1';
  var DB_VERSION = 1;
  var STORE_NAME = 'files';
  var TTL_DAYS = 21;
  var TTL_MS = TTL_DAYS * 24 * 60 * 60 * 1000; // 1,814,400,000 ms (21 días)

  var _dbPromise = null;
  var _persistRequested = false;

  function isNoCacheForced() {
    try {
      var params = new URLSearchParams((global.location && global.location.search) || '');
      return params.get('nocache') === 'true' || params.get('cache') === 'false';
    } catch (_) {
      return false;
    }
  }

  function requestPersistentStorageOnce() {
    if (_persistRequested) return;
    _persistRequested = true;
    try {
      if (global.navigator && global.navigator.storage && typeof global.navigator.storage.persist === 'function') {
        global.navigator.storage.persist().catch(function () {});
      }
    } catch (_) {}
  }

  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve, reject) {
      if (typeof global.indexedDB === 'undefined') {
        reject(new Error('IndexedDB no disponible'));
        return;
      }
      try {
        var req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (event) {
          var db = event.target.result;
          var store;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          } else {
            store = event.target.transaction.objectStore(STORE_NAME);
          }
          if (!store.indexNames.contains('expiresAt')) {
            store.createIndex('expiresAt', 'expiresAt', { unique: false });
          }
          if (!store.indexNames.contains('lastAccessedAt')) {
            store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
          }
        };
        req.onsuccess = function () {
          var db = req.result;
          db.onversionchange = function () {
            try { db.close(); } catch (_) {}
            _dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = function () {
          _dbPromise = null;
          reject(req.error || new Error('Error abriendo IndexedDB'));
        };
      } catch (err) {
        _dbPromise = null;
        reject(err);
      }
    });
    return _dbPromise;
  }

  function toArrayBuffer(input) {
    if (!input) return Promise.resolve(null);
    if (input instanceof ArrayBuffer) {
      return Promise.resolve(input);
    }
    if (ArrayBuffer.isView(input)) {
      return Promise.resolve(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength));
    }
    if (typeof Blob !== 'undefined' && input instanceof Blob) {
      if (typeof input.arrayBuffer === 'function') {
        return input.arrayBuffer();
      }
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(fr.result); };
        fr.onerror = function () { reject(fr.error); };
        fr.readAsArrayBuffer(input);
      });
    }
    if (typeof input === 'string') {
      var enc = new TextEncoder().encode(input);
      return Promise.resolve(enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength));
    }
    return Promise.resolve(null);
  }

  function remove(key) {
    if (!key) return Promise.resolve();
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(String(key));
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (_) {
          resolve();
        }
      });
    }).catch(function () {});
  }

  function renewEntry(record, now) {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          var store = tx.objectStore(STORE_NAME);
          var updated = {
            key: record.key,
            data: record.data,
            name: record.name || '',
            kind: record.kind || 'file',
            mimeType: record.mimeType || 'application/octet-stream',
            size: record.size || (record.data ? record.data.byteLength : 0),
            projectId: record.projectId || '',
            createdAt: record.createdAt || now,
            lastAccessedAt: now,
            expiresAt: now + TTL_MS
          };
          store.put(updated);
          tx.oncomplete = function () { resolve(updated); };
          tx.onerror = function () { resolve(record); };
        } catch (_) {
          resolve(record);
        }
      });
    }).catch(function () { return record; });
  }

  function get(key, options) {
    var opts = options || {};
    if (!key) return Promise.resolve(null);
    if (!opts.ignoreNoCache && isNoCacheForced()) {
      return Promise.resolve(null);
    }

    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readonly');
          var req = tx.objectStore(STORE_NAME).get(String(key));
          req.onsuccess = function () {
            var rec = req.result;
            if (!rec || !rec.data) {
              resolve(null);
              return;
            }
            var now = Date.now();
            var expiresAt = typeof rec.expiresAt === 'number'
              ? rec.expiresAt
              : ((rec.lastAccessedAt || rec.createdAt || 0) + TTL_MS);

            // Si pasaron más de 21 días sin abrirse, borrar definitivamente de la caché
            if (now > expiresAt) {
              console.log('[NoraFileCache] Caché expirada (>21 días sin abrir), eliminando:', key);
              remove(key);
              resolve(null);
              return;
            }

            // Si se vuelve a abrir antes de 21 días, renovar vigencia por otros 21 días
            if (opts.renew !== false) {
              renewEntry(rec, now);
            }

            resolve({
              key: rec.key,
              data: rec.data,
              name: rec.name || '',
              kind: rec.kind || 'file',
              mimeType: rec.mimeType || 'application/octet-stream',
              size: rec.size || (rec.data ? rec.data.byteLength : 0),
              projectId: rec.projectId || '',
              createdAt: rec.createdAt || now,
              lastAccessedAt: now,
              expiresAt: now + TTL_MS
            });
          };
          req.onerror = function () { resolve(null); };
        } catch (_) {
          resolve(null);
        }
      });
    }).catch(function () { return null; });
  }

  function getBuffer(key, options) {
    return get(key, options).then(function (entry) {
      return entry && entry.data instanceof ArrayBuffer ? entry.data : null;
    });
  }

  function evictOldestEntries(bytesNeeded) {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          var store = tx.objectStore(STORE_NAME);
          var index = store.index('lastAccessedAt');
          var freed = 0;
          var deleted = 0;
          var cursorReq = index.openCursor();
          cursorReq.onsuccess = function (e) {
            var cursor = e.target.result;
            if (!cursor) return;
            var rec = cursor.value;
            var sz = (rec && rec.size) || (rec && rec.data ? rec.data.byteLength : 0);
            cursor.delete();
            freed += sz;
            deleted += 1;
            if (freed < bytesNeeded && deleted < 20) {
              cursor.continue();
            }
          };
          tx.oncomplete = function () {
            if (deleted > 0) {
              console.log('[NoraFileCache] Evicción LRU completada:', deleted, 'archivos liberados');
            }
            resolve(deleted);
          };
          tx.onerror = function () { resolve(0); };
        } catch (_) {
          resolve(0);
        }
      });
    }).catch(function () { return 0; });
  }

  function putRecord(record) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(record);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('IDB put error')); };
          tx.onabort = function () { reject(tx.error || new Error('IDB put aborted')); };
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  function set(key, data, meta) {
    if (!key || !data) return Promise.resolve(false);
    requestPersistentStorageOnce();

    return toArrayBuffer(data).then(function (buffer) {
      if (!buffer || buffer.byteLength === 0) return false;
      var now = Date.now();
      var info = meta || {};
      var record = {
        key: String(key),
        data: buffer,
        name: info.name || String(key),
        kind: info.kind || 'file',
        mimeType: info.mimeType || 'application/octet-stream',
        size: buffer.byteLength,
        projectId: info.projectId || '',
        createdAt: now,
        lastAccessedAt: now,
        expiresAt: now + TTL_MS
      };

      return putRecord(record).catch(function (err) {
        var errName = (err && err.name) || '';
        if (errName === 'QuotaExceededError' || String(err).indexOf('Quota') !== -1) {
          return purgeExpired().then(function () {
            return evictOldestEntries(Math.max(buffer.byteLength * 2, 20 * 1024 * 1024));
          }).then(function () {
            return putRecord(record).catch(function () { return false; });
          });
        }
        console.warn('[NoraFileCache] No se pudo guardar en caché:', err);
        return false;
      });
    }).catch(function () { return false; });
  }

  function touch(key) {
    return get(key, { renew: true, ignoreNoCache: true }).then(function (res) {
      return Boolean(res);
    });
  }

  function purgeExpired() {
    var now = Date.now();
    var dbClean = openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          var store = tx.objectStore(STORE_NAME);
          var deletedCount = 0;
          var cursorReq;

          if (store.indexNames.contains('expiresAt')) {
            var index = store.index('expiresAt');
            cursorReq = index.openCursor(IDBKeyRange.upperBound(now));
          } else {
            cursorReq = store.openCursor();
          }

          cursorReq.onsuccess = function (e) {
            var cursor = e.target.result;
            if (!cursor) return;
            var rec = cursor.value;
            var exp = typeof rec.expiresAt === 'number'
              ? rec.expiresAt
              : ((rec.lastAccessedAt || rec.createdAt || 0) + TTL_MS);
            if (now > exp) {
              cursor.delete();
              deletedCount += 1;
            }
            cursor.continue();
          };

          tx.oncomplete = function () {
            if (deletedCount > 0) {
              console.log('[NoraFileCache] Limpieza automática: eliminados', deletedCount, 'archivos con >21 días sin abrir.');
            }
            resolve(deletedCount);
          };
          tx.onerror = function () { resolve(0); };
        } catch (_) {
          resolve(0);
        }
      });
    }).catch(function () { return 0; });

    // También notificar al Service Worker para purgar caché del sistema expirado (>21 días)
    try {
      if (global.navigator && global.navigator.serviceWorker && global.navigator.serviceWorker.controller) {
        global.navigator.serviceWorker.controller.postMessage({
          type: 'PURGE_EXPIRED_CACHE',
          ttlMs: TTL_MS
        });
      }
    } catch (_) {}

    return dbClean;
  }

  function clear(options) {
    var opts = options || {};
    var p = openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (_) {
          resolve(false);
        }
      });
    }).catch(function () { return false; });

    if (opts.includeSystem) {
      try {
        if (global.navigator && global.navigator.serviceWorker && global.navigator.serviceWorker.controller) {
          global.navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_ALL_CACHES' });
        }
      } catch (_) {}
    }

    return p;
  }

  function getStats() {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readonly');
          var req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = function () {
            var now = Date.now();
            var list = Array.isArray(req.result) ? req.result : [];
            var totalBytes = 0;
            var entries = list.map(function (r) {
              var sz = r.size || (r.data ? r.data.byteLength : 0);
              totalBytes += sz;
              var remainingMs = Math.max(0, (r.expiresAt || 0) - now);
              return {
                key: r.key,
                name: r.name,
                kind: r.kind,
                size: sz,
                projectId: r.projectId || '',
                lastAccessedAt: r.lastAccessedAt,
                expiresAt: r.expiresAt,
                remainingDays: Math.ceil(remainingMs / (24 * 60 * 60 * 1000))
              };
            });
            resolve({
              ttlDays: TTL_DAYS,
              count: entries.length,
              totalBytes: totalBytes,
              entries: entries
            });
          };
          req.onerror = function () { resolve({ ttlDays: TTL_DAYS, count: 0, totalBytes: 0, entries: [] }); };
        } catch (_) {
          resolve({ ttlDays: TTL_DAYS, count: 0, totalBytes: 0, entries: [] });
        }
      });
    }).catch(function () { return { ttlDays: TTL_DAYS, count: 0, totalBytes: 0, entries: [] }; });
  }

  global.NoraFileCache = {
    __initialized: true,
    TTL_DAYS: TTL_DAYS,
    TTL_MS: TTL_MS,
    get: get,
    getBuffer: getBuffer,
    set: set,
    touch: touch,
    remove: remove,
    purgeExpired: purgeExpired,
    clear: clear,
    getStats: getStats
  };

  // Ejecutar purga automática silenciosa de archivos con >21 días sin abrir al iniciar la página
  try {
    var runStartupPurge = function () {
      purgeExpired();
    };
    if (typeof global.requestIdleCallback === 'function') {
      global.requestIdleCallback(runStartupPurge, { timeout: 3000 });
    } else {
      global.setTimeout(runStartupPurge, 1500);
    }
  } catch (_) {}
})(typeof window !== 'undefined' ? window : self);
