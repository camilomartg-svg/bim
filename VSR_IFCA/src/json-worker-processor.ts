/**
 * json-worker-processor.ts
 * Parses and single-pass normalizes heavy BIM/IFC JSON property files inside a dedicated Web Worker
 * so the browser UI & WebGL render thread NEVER freeze when loading multiple heavy models.
 */

export interface ProcessedModelJsonResult {
    properties: Record<string, any>;
    totalKeys: number;
    normalizedCount: number;
    durationMs: number;
    usedWorker: boolean;
}

const WORKER_SOURCE = `
self.onmessage = function(e) {
    var reqId = e.data && e.data.id;
    var rawText = e.data && e.data.text;
    var t0 = Date.now();
    try {
        var parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            self.postMessage({ id: reqId, ok: true, properties: parsed || {}, totalKeys: 0, normalizedCount: 0, durationMs: Date.now() - t0 });
            return;
        }

        // Fast key normalizer (strips accents, fixes common UTF-8 mojibake, uppercases)
        var normCache = Object.create(null);
        function normKey(k) {
            var cached = normCache[k];
            if (cached !== undefined) return cached;
            var s = String(k || '')
                .replace(/CLASIFICACI[\\u00c3\\u00d3A\\u00c1][\\u201c\\u201d"\\u0093]?N/gi, 'CLASIFICACION')
                .normalize('NFD')
                .replace(/[\\u0300-\\u036f]/g, '')
                .replace(/[\\s_\\-]+/g, ' ')
                .trim()
                .toUpperCase();
            normCache[k] = s;
            return s;
        }

        function unwrap(val) {
            if (val === undefined || val === null) return null;
            var v = (typeof val === 'object' && !Array.isArray(val) && 'value' in val) ? val.value : val;
            if (v === undefined || v === null) return null;
            if (typeof v === 'object') return null;
            var str = String(v).trim();
            return str !== '' ? str : null;
        }

        // Canonical lookup table: normalized key -> target slot index
        // 0: CLASIFICACION, 1: NIVEL, 2: MATERIAL, 3: NOMBRE_INT, 4: AREA, 5: VOLUMEN, 6: LONGITUD, 7: SUBPROYECTO, 8: DETALLE, 9: PILOTE
        var FIELD_MAP = Object.create(null);
        var groups = [
            ['CLASIFICACION', 'CLASSIFICATION'],
            ['NIVEL INTEGRADO', 'NIVEL', 'LEVEL', 'STOREY', 'PISO', 'PLANTA', 'BUILDING STORY', 'IFCBUILDINGSTOREY'],
            ['MATERIAL INTEGRADO'],
            ['NOMBRE INTEGRADO'],
            ['AREA INTEGRADO', 'NETSIDEAREA', 'GROSSSIDEAREA', 'NETAREA', 'GROSSAREA', 'AREA'],
            ['VOLUMEN INTEGRADO', 'NETVOLUME', 'GROSSVOLUME', 'VOLUMEN', 'VOLUME'],
            ['LONGITUD INTEGRADO', 'LENGTH', 'LONGITUD'],
            ['SUBPROYECTOS INTEGRADO', 'SUBPROYECTO INTEGRADO', 'WORKSET1', 'WORKSET'],
            ['DETALLE'],
            ['NUMERO DE PILOTE', 'NUMERO PILOTE', 'N PILOTE', 'N° PILOTE', 'Nº PILOTE', 'PILOTE']
        ];
        // Priority rank per key (lower index inside each group = higher priority)
        var PRIORITY_MAP = Object.create(null);
        for (var g = 0; g < groups.length; g++) {
            for (var p = 0; p < groups[g].length; p++) {
                var nk = normKey(groups[g][p]);
                FIELD_MAP[nk] = g;
                PRIORITY_MAP[nk] = p;
            }
        }

        var keys = Object.keys(parsed);
        var normalizedCount = 0;
        var skipKeys = { ObjectPlacement: 1, Representation: 1, OwnerHistory: 1, geometry: 1, __noraNormalized: 1 };

        for (var i = 0; i < keys.length; i++) {
            var entity = parsed[keys[i]];
            if (!entity || typeof entity !== 'object' || Array.isArray(entity)) continue;

            var bestVals = [null, null, null, null, null, null, null, null, null, null];
            var bestPrio = [999, 999, 999, 999, 999, 999, 999, 999, 999, 999];

            var scanObj = function(obj, depth) {
                if (!obj || typeof obj !== 'object' || Array.isArray(obj) || depth > 2) return;
                var oKeys = Object.keys(obj);
                for (var j = 0; j < oKeys.length; j++) {
                    var ok = oKeys[j];
                    if (skipKeys[ok]) continue;
                    var rawVal = obj[ok];
                    if (rawVal === undefined || rawVal === null) continue;

                    var nk = normKey(ok);
                    var slot = FIELD_MAP[nk];
                    if (slot !== undefined) {
                        var prio = PRIORITY_MAP[nk] + (depth * 20);
                        if (prio < bestPrio[slot]) {
                            var u = unwrap(rawVal);
                            if (u !== null) {
                                bestVals[slot] = u;
                                bestPrio[slot] = prio;
                            }
                        }
                    }

                    // Recurse into psets / nested property groups (up to depth 2)
                    if (depth < 2 && typeof rawVal === 'object' && !Array.isArray(rawVal) && !('value' in rawVal)) {
                        scanObj(rawVal, depth + 1);
                    }
                }
            };

            scanObj(entity, 0);

            if (bestVals[0] !== null) {
                entity['CLASIFICACIÓN'] = bestVals[0];
                entity['CLASIFICACION'] = bestVals[0];
                entity['classification'] = bestVals[0];
            }
            if (bestVals[1] !== null) {
                entity['NIVEL INTEGRADO'] = bestVals[1];
                entity['level'] = bestVals[1];
            }
            if (bestVals[2] !== null) {
                entity['MATERIAL INTEGRADO'] = bestVals[2];
                entity['material'] = bestVals[2];
            }
            if (bestVals[3] !== null) {
                entity['NOMBRE INTEGRADO'] = bestVals[3];
            }
            if (bestVals[4] !== null) {
                entity['AREA INTEGRADO'] = bestVals[4];
            }
            if (bestVals[5] !== null) {
                entity['VOLUMEN INTEGRADO'] = bestVals[5];
            }
            if (bestVals[6] !== null) {
                entity['LONGITUD INTEGRADO'] = bestVals[6];
            }
            if (bestVals[7] !== null) {
                entity['SUBPROYECTOS INTEGRADO'] = bestVals[7];
            }
            if (bestVals[8] !== null) {
                entity['DETALLE'] = bestVals[8];
            }
            if (bestVals[9] !== null) {
                entity['PILOTE'] = bestVals[9];
            }

            entity.__noraNormalized = true;
            normalizedCount++;
        }

        self.postMessage({
            id: reqId,
            ok: true,
            properties: parsed,
            totalKeys: keys.length,
            normalizedCount: normalizedCount,
            durationMs: Date.now() - t0
        });
    } catch (err) {
        self.postMessage({
            id: reqId,
            ok: false,
            error: (err && err.message) ? err.message : String(err)
        });
    }
};
`;

let sharedWorker: Worker | null = null;
let workerFailed = false;
let reqCounter = 0;
const pendingRequests = new Map<number, { resolve: (v: ProcessedModelJsonResult) => void; reject: (e: any) => void }>();

function getJsonWorker(): Worker | null {
    if (workerFailed || typeof Worker === 'undefined' || typeof Blob === 'undefined') return null;
    if (sharedWorker) return sharedWorker;
    try {
        const blob = new Blob([WORKER_SOURCE], { type: 'text/javascript' });
        const url = URL.createObjectURL(blob);
        const w = new Worker(url);
        URL.revokeObjectURL(url);
        w.onmessage = (ev: MessageEvent) => {
            const msg = ev.data;
            if (!msg || typeof msg.id !== 'number') return;
            const entry = pendingRequests.get(msg.id);
            if (!entry) return;
            pendingRequests.delete(msg.id);
            if (msg.ok) {
                entry.resolve({
                    properties: msg.properties || {},
                    totalKeys: msg.totalKeys || 0,
                    normalizedCount: msg.normalizedCount || 0,
                    durationMs: msg.durationMs || 0,
                    usedWorker: true
                });
            } else {
                entry.reject(new Error(msg.error || 'JSON worker error'));
            }
        };
        w.onerror = (err) => {
            console.warn('[JsonWorker] Worker error, falling back to main thread:', err);
            workerFailed = true;
            sharedWorker = null;
            pendingRequests.forEach((p) => p.reject(err));
            pendingRequests.clear();
        };
        sharedWorker = w;
        return w;
    } catch (err) {
        console.warn('[JsonWorker] Could not create Web Worker:', err);
        workerFailed = true;
        return null;
    }
}

/**
 * Parses and single-pass normalizes a model's JSON text in a background Web Worker.
 * Automatically falls back to JSON.parse on the main thread if Workers are restricted.
 */
export async function parseAndNormalizeModelJson(rawText: string): Promise<ProcessedModelJsonResult> {
    const t0 = performance.now();
    const w = getJsonWorker();
    if (w) {
        try {
            return await new Promise<ProcessedModelJsonResult>((resolve, reject) => {
                const id = ++reqCounter;
                pendingRequests.set(id, { resolve, reject });
                w.postMessage({ id, text: rawText });
            });
        } catch (err) {
            console.warn('[JsonWorker] Fallback to main thread parse:', err);
        }
    }

    const parsed = JSON.parse(rawText);
    return {
        properties: parsed && typeof parsed === 'object' ? parsed : {},
        totalKeys: parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 0,
        normalizedCount: 0,
        durationMs: Math.round(performance.now() - t0),
        usedWorker: false
    };
}
