import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import CameraControls from 'camera-controls';
import * as OBC from '@thatopen/components';
import * as OBF from '@thatopen/components-front';
import * as BUI from '@thatopen/ui';
import * as CUI from '@thatopen/ui-obc';
import * as FRAGS from '@thatopen/fragments';
import { ViewpointsManager, ViewpointStateProvider } from './viewpoints-manager';
import {
    DRIVE_MODELS_API_URL as DEFAULT_DRIVE_MODELS_API_URL,
    DRIVE_MODELS_FOLDER_ID as DEFAULT_DRIVE_MODELS_FOLDER_ID,
} from './config';
import './style.css';
import { loadSecurityContext, isUserAuthorizedForFile, getUserEffectivePermissions, getStatusMatchesForFile } from './securityUtils';
import { NoraAIWidget, NoraAIAction } from './nora-ai-widget';
import { IncidenciasPanel } from './incidencias-panel';
import './status-charts-module';
import {
    PartialProgressManager,
    PartialProgressRecord,
    ElementStatusSlice,
    PartialElementInfo,
    SnappedHit,
    computeElementPartialSummary,
    computeElementStatusBreakdown
} from './partial-progress-manager';
import {
    EstadosAnalyticsState,
    EstadosGroupTab,
    EstadosMetricKey,
    EstadosSortKey,
    GROUP_TAB_LABELS,
    METRIC_LABELS,
    computeGroupedEstadosStats,
    renderEstadosAnalyticsHtml
} from './status-estados-analytics';
import {
    WorkCalendarConfig,
    buildDefaultCalendarConfig,
    isWorkingDateStr,
    getDayScheduleLabel,
    renderCalendarRulerHtml,
    renderTimelineZoomSliderHtml,
    openWorkCalendarModal
} from './status-timeline-calendar';
import { AnnotationManager, AnnotationType, AnnotationData } from './annotations/annotation-manager';
import {
    parseAndNormalizeModelJson,
    compressTextGzip,
    decompressBufferToText,
    serializeCompactModelIndex,
    deserializeCompactModelIndex,
    indexModelForWorkerSearch,
    searchElementsInWorker,
    CompactModelCacheEntry,
    WorkerSearchHit
} from './json-worker-processor';
import {
    COMMERCIAL_SHEET_PRESETS,
    extractModularWallPieces,
    extractWallFaceProfileFromMeshes,
    optimizeSheetCutting,
    generateSheetSvg,
    escapeDespieceHtml,
    CutSheet,
    ModularPiece,
    WallFaceProfile2D,
    checkIsModular,
    checkIsEjecutado,
    PIECE_COLORS,
    roundToModularStepM
} from './despiece-optimizer';


const currentUrl = typeof window !== 'undefined' ? new URL(window.location.href) : null;
const currentParams = currentUrl?.searchParams ?? new URLSearchParams();
const normalizeProjectRuntimeKey = (value: string | null | undefined) =>
    String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'default';
const extractDriveFolderId = (val: string): string => {
    const trimmed = String(val || '').trim();
    const foldersMatch = trimmed.match(/\/folders\/([a-zA-Z0-9-_]+)/);
    if (foldersMatch) return foldersMatch[1];
    const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9-_]+)/);
    if (idMatch) return idMatch[1];
    return trimmed;
};

const DRIVE_MODELS_API_URL = String(
    currentParams.get('driveScriptUrl') || DEFAULT_DRIVE_MODELS_API_URL || '',
).trim();
const DRIVE_MODELS_FOLDER_ID = extractDriveFolderId(
    currentParams.get('driveFolderId') || DEFAULT_DRIVE_MODELS_FOLDER_ID || '',
);
const PROJECT_RUNTIME_KEY = normalizeProjectRuntimeKey(
    currentParams.get('project') || currentParams.get('driveFolderName') || DRIVE_MODELS_FOLDER_ID || 'default',
);

let activeSecurityContext: any = null;


// --- Viewpoints State ---
interface MeasurementData {
    type: 'point' | 'length' | 'area' | 'angle' | 'slope';
    points: { x: number, y: number, z: number }[];
    label: string;
    labelPosition: { x: number, y: number, z: number };
    color?: number;
}
let completedMeasurements: MeasurementData[] = [];
let viewpointsManager: ViewpointsManager | null = null;


// --- EDGE & VERTEX SNAP PATCH (v26) ---
// Intercepts raycasts to snap to Vertices (Corners) and Edges (Surface boundaries).
const originalIntersectObjects = THREE.Raycaster.prototype.intersectObjects;
const originalIntersectObject = THREE.Raycaster.prototype.intersectObject;

const pushUniqueSnapPoint = (points: THREE.Vector3[], candidate: THREE.Vector3, epsilon = 1e-6) => {
    for (const existing of points) {
        if (existing.distanceToSquared(candidate) <= epsilon) return;
    }
    points.push(candidate);
};

const getActiveSnapClippingPlanes = (): THREE.Plane[] => {
    const result: THREE.Plane[] = [];
    try {
        const rendererPlanes = (world?.renderer?.three as any)?.clippingPlanes;
        if (Array.isArray(rendererPlanes)) {
            for (const plane of rendererPlanes) {
                if (plane?.normal) result.push(plane);
            }
        }
    } catch { }
    return result;
};

const getSectionSnapCandidates = (vertices: THREE.Vector3[], hitPoint?: THREE.Vector3): THREE.Vector3[] => {
    if (!vertices || vertices.length < 3) return [];
    const planes = getActiveSnapClippingPlanes();
    if (planes.length === 0) return [];
    const triangleEdges: Array<[THREE.Vector3, THREE.Vector3]> = [
        [vertices[0], vertices[1]],
        [vertices[1], vertices[2]],
        [vertices[2], vertices[0]]
    ];
    const candidates: THREE.Vector3[] = [];
    const planeTolerance = 0.02;

    for (const plane of planes) {
        if (hitPoint && Math.abs(plane.distanceToPoint(hitPoint)) > 0.2) continue;
        const intersections: THREE.Vector3[] = [];

        for (const [start, end] of triangleEdges) {
            const d1 = plane.distanceToPoint(start);
            const d2 = plane.distanceToPoint(end);

            if (Math.abs(d1) <= planeTolerance) pushUniqueSnapPoint(intersections, start.clone());
            if (Math.abs(d2) <= planeTolerance) pushUniqueSnapPoint(intersections, end.clone());

            if (d1 * d2 < 0) {
                const t = d1 / (d1 - d2);
                const point = start.clone().lerp(end, t);
                pushUniqueSnapPoint(intersections, point);
            }
        }

        for (const point of intersections) {
            pushUniqueSnapPoint(candidates, point);
        }
    }

    return candidates;
};

type SnapTriangleCache = {
    triangles: Array<{ indices: [number, number, number]; normal: THREE.Vector3; constant: number }>;
    vertexToTriangles: Map<number, number[]>;
};

const getSnapTriangleCache = (geom: THREE.BufferGeometry): SnapTriangleCache | null => {
    const pos = geom.attributes.position;
    if (!pos) return null;
    const cached = (geom.userData.__snapTriangleCache || null) as SnapTriangleCache | null;
    if (cached) return cached;

    const triangles: SnapTriangleCache['triangles'] = [];
    const vertexToTriangles = new Map<number, number[]>();
    const readVertex = (idx: number) => new THREE.Vector3().fromBufferAttribute(pos, idx);
    const registerTriangle = (a: number, b: number, c: number) => {
        const va = readVertex(a);
        const vb = readVertex(b);
        const vc = readVertex(c);
        const normal = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va));
        if (normal.lengthSq() < 1e-12) return;
        normal.normalize();
        const constant = normal.dot(va);
        const triangleIndex = triangles.length;
        triangles.push({ indices: [a, b, c], normal, constant });
        for (const idx of [a, b, c]) {
            const list = vertexToTriangles.get(idx) || [];
            list.push(triangleIndex);
            vertexToTriangles.set(idx, list);
        }
    };

    if (geom.index) {
        const index = geom.index;
        for (let i = 0; i < index.count; i += 3) {
            registerTriangle(index.getX(i), index.getX(i + 1), index.getX(i + 2));
        }
    } else {
        for (let i = 0; i < pos.count; i += 3) {
            registerTriangle(i, i + 1, i + 2);
        }
    }

    const cache = { triangles, vertexToTriangles };
    geom.userData.__snapTriangleCache = cache;
    return cache;
};

const getConnectedCoplanarVertices = (intersection: THREE.Intersection): THREE.Vector3[] => {
    if (!intersection.face) return [];
    const geom = (intersection.object as any)?.geometry as THREE.BufferGeometry | undefined;
    const pos = geom?.attributes?.position;
    if (!geom || !pos) return [];

    const cache = getSnapTriangleCache(geom);
    if (!cache) return [];

    const seedIndices = [intersection.face.a, intersection.face.b, intersection.face.c];
    const seedTriangle = cache.triangles.find((triangle) =>
        triangle.indices[0] === seedIndices[0] &&
        triangle.indices[1] === seedIndices[1] &&
        triangle.indices[2] === seedIndices[2]
    ) || cache.triangles.find((triangle) => {
        const triSet = new Set(triangle.indices);
        return seedIndices.every((idx) => triSet.has(idx));
    });
    if (!seedTriangle) return [];

    const pending: number[] = [];
    const visited = new Set<number>();
    for (const idx of seedTriangle.indices) {
        const triangles = cache.vertexToTriangles.get(idx) || [];
        pending.push(...triangles);
    }

    const normalTolerance = 0.999;
    const planeTolerance = 1e-4;
    const collectedIndices = new Set<number>();

    while (pending.length > 0) {
        const triIndex = pending.pop()!;
        if (visited.has(triIndex)) continue;
        visited.add(triIndex);

        const triangle = cache.triangles[triIndex];
        if (!triangle) continue;
        if (Math.abs(triangle.normal.dot(seedTriangle.normal)) < normalTolerance) continue;
        if (Math.abs(triangle.constant - seedTriangle.constant) > planeTolerance) continue;

        for (const idx of triangle.indices) {
            collectedIndices.add(idx);
            const neighbors = cache.vertexToTriangles.get(idx) || [];
            for (const neighbor of neighbors) {
                if (!visited.has(neighbor)) pending.push(neighbor);
            }
        }
    }

    const worldVertices: THREE.Vector3[] = [];
    const transformVertex = (idx: number) => {
        const v = new THREE.Vector3().fromBufferAttribute(pos, idx);
        if (intersection.object instanceof THREE.InstancedMesh && intersection.instanceId !== undefined) {
            const instanceMatrix = new THREE.Matrix4();
            intersection.object.getMatrixAt(intersection.instanceId, instanceMatrix);
            v.applyMatrix4(instanceMatrix);
        }
        intersection.object.updateMatrixWorld();
        v.applyMatrix4(intersection.object.matrixWorld);
        return v;
    };

    for (const idx of collectedIndices) {
        pushUniqueSnapPoint(worldVertices, transformVertex(idx));
    }
    return worldVertices;
};

let lastMousePixelPos: { x: number; y: number } | null = null;

const updateSnapIndicator = (worldPoint: THREE.Vector3 | null, type: 'VERTEX' | 'EDGE' | 'SECTION' = 'VERTEX') => {
    let el = document.getElementById('snap-indicator-2d');
    if (!el) {
        el = document.createElement('div');
        el.id = 'snap-indicator-2d';
        el.className = 'snap-square-marker';
        document.body.appendChild(el);
    }

    if ((window as any).debugSphere) {
        (window as any).debugSphere.visible = false;
    }
    if (typeof snappingCursor !== 'undefined' && snappingCursor) {
        snappingCursor.visible = false;
    }

    if (!worldPoint || !world || !world.camera || !world.camera.three) {
        el.style.display = 'none';
        return;
    }

    const camera = world.camera.three;
    const container = document.getElementById('viewer-container');
    const rect = container ? container.getBoundingClientRect() : document.body.getBoundingClientRect();

    const proj = worldPoint.clone().project(camera);
    if (proj.z > 1 || proj.z < -1) {
        el.style.display = 'none';
        return;
    }

    const screenX = ((proj.x + 1) / 2) * rect.width + rect.left;
    const screenY = ((-proj.y + 1) / 2) * rect.height + rect.top;

    el.style.position = 'fixed';
    el.style.left = `${screenX}px`;
    el.style.top = `${screenY}px`;
    el.style.transform = 'translate(-50%, -50%)';
    el.style.zIndex = '999999';
    el.style.display = 'block';

    if (type === 'VERTEX' || type === 'SECTION') {
        el.className = 'snap-square-marker vertex';
    } else {
        el.className = 'snap-square-marker edge';
    }
};

const getAllNeighborVertices = (intersection: THREE.Intersection): THREE.Vector3[] => {
    if (!intersection.face) return [];
    const geom = (intersection.object as any)?.geometry as THREE.BufferGeometry | undefined;
    const pos = geom?.attributes?.position;
    if (!geom || !pos) return [];

    const cache = getSnapTriangleCache(geom);
    if (!cache) return [];

    const seedIndices = [intersection.face.a, intersection.face.b, intersection.face.c];
    const neighborTriangles = new Set<number>();
    for (const idx of seedIndices) {
        const list = cache.vertexToTriangles.get(idx) || [];
        for (const triIdx of list) neighborTriangles.add(triIdx);
    }

    const collectedIndices = new Set<number>(seedIndices);
    for (const triIdx of neighborTriangles) {
        const tri = cache.triangles[triIdx];
        if (tri) {
            for (const idx of tri.indices) collectedIndices.add(idx);
        }
    }

    const worldVertices: THREE.Vector3[] = [];
    const transformVertex = (idx: number) => {
        const v = new THREE.Vector3().fromBufferAttribute(pos, idx);
        if (intersection.object instanceof THREE.InstancedMesh && intersection.instanceId !== undefined) {
            const instanceMatrix = new THREE.Matrix4();
            intersection.object.getMatrixAt(intersection.instanceId, instanceMatrix);
            v.applyMatrix4(instanceMatrix);
        }
        intersection.object.updateMatrixWorld();
        v.applyMatrix4(intersection.object.matrixWorld);
        return v;
    };

    for (const idx of collectedIndices) {
        pushUniqueSnapPoint(worldVertices, transformVertex(idx));
    }

    return worldVertices;
};

// --- GLOBAL SNAP CONFIGURATION & MAGNET CONTROLS ---
export const snapConfig = {
    enablePoint: true,    // Corner / Vertex / Endpoint snap
    enableLine: true,     // Edge / Line snap
    enableFace: true,     // Surface / Face snap
    snapRadiusPx: 100,    // Default max magnet radius (100px)
    snapDistance3D: 1.20, // 3D magnet distance
    pickerSize: 16,       // Default marker size (16px)
};

let updateSnappingModes = () => {};

// --- Measurement State (Hoisted to top for 0ms snap bypass when not measuring) ---
let measurementMode: 'length' | 'point' | 'area' | 'angle' | 'slope' | 'volume' | null = null;
let partialProgressSnapEnabled = false;
let annotationManager: AnnotationManager | null = null;

const applyGlobalSnap = (intersects: THREE.Intersection[], mousePixelPos?: { x: number; y: number }) => {
    // HIGH-PERFORMANCE: If no measurement or partial-progress tool is active, return immediately
    if (!measurementMode && !partialProgressSnapEnabled) {
        updateSnapIndicator(null);
        return intersects;
    }

    if (!intersects || intersects.length === 0) {
        updateSnapIndicator(null);
        return intersects;
    }

    const closest = intersects.find(i => {
        if (!i) return false;
        // Native Fragments v3 RaycastResult (carries localId/point/normal/snappingClass even without Mesh face)
        if (typeof (i as any).localId === 'number' && i.point) return true;
        if (!i.object) return false;
        if (i.object === (window as any).debugSphere || i.object === snappingCursor || i.object.name === 'debugSphere' || (i.object as any).userData?.isHelper) return false;
        return (i.object instanceof THREE.Mesh || i.object instanceof THREE.InstancedMesh);
    });

    if (!closest || !closest.point) {
        updateSnapIndicator(null);
        return intersects;
    }

    // Native Fragments v3 snapped hit: show exact snap dot for POINT / LINE / FACE directly!
    if (!closest.face) {
        const sc = (closest as any).snappingClass;
        if (sc === FRAGS.SnappingClass.POINT || sc === 0) {
            updateSnapIndicator(closest.point, 'VERTEX');
        } else if (sc === FRAGS.SnappingClass.LINE || sc === 1) {
            updateSnapIndicator(closest.point, 'EDGE');
        } else if (snapConfig.enableFace) {
            updateSnapIndicator(closest.point, 'EDGE');
        } else {
            updateSnapIndicator(null);
        }
        return intersects;
    }

    try {
        const geom = (closest.object as any).geometry;
        const pos = geom?.attributes?.position;
        if (!pos) {
            updateSnapIndicator(null);
            return intersects;
        }

        const getVertexWorld = (idx: number) => {
            const v = new THREE.Vector3();
            if (idx >= 0 && idx < pos.count) {
                v.fromBufferAttribute(pos, idx);
                if (closest.object instanceof THREE.InstancedMesh && closest.instanceId !== undefined) {
                    const instanceMatrix = new THREE.Matrix4();
                    closest.object.getMatrixAt(closest.instanceId, instanceMatrix);
                    v.applyMatrix4(instanceMatrix);
                }
                closest.object.updateMatrixWorld();
                v.applyMatrix4(closest.object.matrixWorld);
            }
            return v;
        };

        const va = getVertexWorld(closest.face.a);
        const vb = getVertexWorld(closest.face.b);
        const vc = getVertexWorld(closest.face.c);

        const candidatePool: THREE.Vector3[] = [va, vb, vc];
        const neighborVertices = getAllNeighborVertices(closest);
        neighborVertices.forEach(v => pushUniqueSnapPoint(candidatePool, v));

        const coplanarVertices = getConnectedCoplanarVertices(closest);
        coplanarVertices.forEach(v => pushUniqueSnapPoint(candidatePool, v));

        const sectionCandidates = getSectionSnapCandidates([va, vb, vc], closest.point);
        sectionCandidates.forEach(v => pushUniqueSnapPoint(candidatePool, v));

        if (candidatePool.length === 0) {
            updateSnapIndicator(null);
            return intersects;
        }

        const camera = world?.camera?.three;
        const container = document.getElementById('viewer-container');
        const rect = container ? container.getBoundingClientRect() : document.body.getBoundingClientRect();

        let bestPoint: THREE.Vector3 | null = null;
        let bestType: 'VERTEX' | 'EDGE' | 'SECTION' = 'VERTEX';
        let minPixelDist = snapConfig.snapRadiusPx; // Strong magnet radius
        let min3dDist = snapConfig.snapDistance3D;

        const mX = mousePixelPos ? mousePixelPos.x : (lastMousePixelPos ? lastMousePixelPos.x : null);
        const mY = mousePixelPos ? mousePixelPos.y : (lastMousePixelPos ? lastMousePixelPos.y : null);

        // 1. CORNER / VERTEX SNAPPING (If enabled)
        if (snapConfig.enablePoint) {
            for (const candidate of candidatePool) {
                const d3d = candidate.distanceTo(closest.point);
                let pDist = Infinity;

                if (camera && mX !== null && mY !== null) {
                    const proj = candidate.clone().project(camera);
                    if (proj.z <= 1 && proj.z >= -1) {
                        const screenX = ((proj.x + 1) / 2) * rect.width + rect.left;
                        const screenY = ((-proj.y + 1) / 2) * rect.height + rect.top;
                        pDist = Math.hypot(mX - screenX, mY - screenY);
                    }
                }

                if (pDist <= minPixelDist) {
                    minPixelDist = pDist;
                    bestPoint = candidate;
                    bestType = sectionCandidates.includes(candidate) ? 'SECTION' : 'VERTEX';
                } else if (mX === null && d3d < min3dDist) {
                    min3dDist = d3d;
                    bestPoint = candidate;
                    bestType = sectionCandidates.includes(candidate) ? 'SECTION' : 'VERTEX';
                }
            }
        }

        // 2. EDGE / LINE SNAPPING (If enabled and no vertex matched)
        if (!bestPoint && snapConfig.enableLine) {
            const edges = [
                new THREE.Line3(va, vb),
                new THREE.Line3(vb, vc),
                new THREE.Line3(vc, va)
            ];

            let bestEdgePoint: THREE.Vector3 | null = null;
            let minEdgePixelDist = Math.max(25, snapConfig.snapRadiusPx * 0.65);
            let minEdge3dDist = snapConfig.snapDistance3D * 0.5;

            for (const edge of edges) {
                const target = new THREE.Vector3();
                edge.closestPointToPoint(closest.point, true, target);
                const d3d = target.distanceTo(closest.point);
                let pDist = Infinity;

                if (camera && mX !== null && mY !== null) {
                    const proj = target.clone().project(camera);
                    if (proj.z <= 1 && proj.z >= -1) {
                        const screenX = ((proj.x + 1) / 2) * rect.width + rect.left;
                        const screenY = ((-proj.y + 1) / 2) * rect.height + rect.top;
                        pDist = Math.hypot(mX - screenX, mY - screenY);
                    }
                }

                if (pDist <= minEdgePixelDist) {
                    minEdgePixelDist = pDist;
                    bestEdgePoint = target;
                } else if (mX === null && d3d < minEdge3dDist) {
                    minEdge3dDist = d3d;
                    bestEdgePoint = target;
                }
            }

            if (bestEdgePoint) {
                bestPoint = bestEdgePoint;
                bestType = 'EDGE';
            }
        }

        // 3. FACE / SURFACE SNAPPING
        if (bestPoint) {
            closest.point.copy(bestPoint);
            updateSnapIndicator(bestPoint, bestType);
        } else if (snapConfig.enableFace) {
            // Face snap enabled: snap to surface point
            updateSnapIndicator(closest.point, 'EDGE');
        } else {
            // Face snap disabled and no edge/vertex matched -> clear snap indicator
            updateSnapIndicator(null);
        }
    } catch (e) {
        console.error("Snap Error", e);
        updateSnapIndicator(null);
    }

    return intersects;
};

const getSnappedPointForMouse = async (event: { clientX: number; clientY: number }): Promise<SnappedHit | null> => {
    lastMousePixelPos = { x: event.clientX, y: event.clientY };

    // Sync ThatOpen SimpleRaycaster mouse position with the exact pointer coordinates (like AnnotationManager)
    const domEl = (world?.renderer?.three?.domElement as HTMLElement | undefined) || container;
    if (simpleRaycaster && domEl) {
        try {
            const rect = domEl.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0 && (simpleRaycaster as any).mouse) {
                const mouseObj = (simpleRaycaster as any).mouse;
                if (mouseObj.rawPosition && typeof mouseObj.rawPosition.set === 'function') {
                    mouseObj.rawPosition.set(event.clientX, event.clientY);
                }
                if (mouseObj.position && typeof mouseObj.position.set === 'function') {
                    const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
                    const ndcY = -((event.clientY - rect.top) / rect.height) * 2 + 1;
                    mouseObj.position.set(ndcX, ndcY);
                }
            }
        } catch { /* ignore */ }
    }

    // 1. Primary: ThatOpen SimpleRaycaster with native Fragments v3 snapping (POINT / LINE / FACE)
    if (simpleRaycaster) {
        try {
            const snappingClasses: FRAGS.SnappingClass[] = [];
            if (snapConfig.enablePoint) snappingClasses.push(FRAGS.SnappingClass.POINT);
            if (snapConfig.enableLine) snappingClasses.push(FRAGS.SnappingClass.LINE);
            if (snapConfig.enableFace) snappingClasses.push(FRAGS.SnappingClass.FACE);

            const castArgs = (partialProgressSnapEnabled || measurementMode) && snappingClasses.length > 0
                ? { snappingClasses }
                : undefined;

            const result: any = await (simpleRaycaster as any).castRay(castArgs);
            if (result && result.point) {
                return {
                    point: result.point.clone ? result.point.clone() : new THREE.Vector3(result.point.x, result.point.y, result.point.z),
                    normal: result.normal ? (result.normal.clone ? result.normal.clone() : new THREE.Vector3(result.normal.x, result.normal.y, result.normal.z)) : null,
                    object: result.object,
                    face: result.face || null,
                    instanceId: typeof result.instanceId === 'number' ? result.instanceId : undefined,
                    localId: typeof result.localId === 'number' ? result.localId : undefined,
                    itemId: typeof result.itemId === 'number' ? result.itemId : undefined,
                    modelId: result.fragments?.modelId ? String(result.fragments.modelId) : undefined,
                    snappingClass: typeof result.snappingClass === 'number' ? result.snappingClass : undefined
                };
            }
        } catch (e) {
            console.warn('[PartialProgress/Snap] SimpleRaycaster error, trying fallback:', e);
        }
    }

    // 2. Fallback: Direct Three.js Raycaster against world.meshes / scene meshes (identical to AnnotationManager)
    try {
        const camera = world?.camera?.three as THREE.Camera | undefined;
        if (!camera || !domEl) return null;
        const rect = domEl.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const mouseX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const mouseY = -((event.clientY - rect.top) / rect.height) * 2 + 1;

        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(new THREE.Vector2(mouseX, mouseY), camera);

        const meshes: THREE.Object3D[] = [];
        if (world.meshes && world.meshes instanceof Set) {
            meshes.push(...Array.from(world.meshes as Set<THREE.Mesh>));
        }
        if (meshes.length === 0) {
            world.scene.three.traverse((child: any) => {
                if (child.isMesh && child.visible && !child.userData?.isHelper && !child.userData?.isPartialProgress) {
                    meshes.push(child);
                }
            });
        }
        const hits = raycaster.intersectObjects(meshes, true);
        const validHit = hits.find((h) => h.point && h.object && !(h.object as any).userData?.isHelper);
        if (validHit && validHit.point) {
            return {
                point: validHit.point.clone(),
                object: validHit.object,
                face: validHit.face || null,
                instanceId: typeof validHit.instanceId === 'number' ? validHit.instanceId : undefined
            };
        }
    } catch { /* ignore */ }

    return null;
};

THREE.Raycaster.prototype.intersectObjects = function (objects, recursive, optionalTarget) {
    const res = originalIntersectObjects.call(this, objects, recursive, optionalTarget);
    return applyGlobalSnap(res);
};

THREE.Raycaster.prototype.intersectObject = function (object, recursive, optionalTarget) {
    const res = originalIntersectObject.call(this, object, recursive, optionalTarget);
    return applyGlobalSnap(res);
};
// ------------------------------------------------










// --- GLOBAL DEBUG SPHERE ---
let debugSphere: THREE.Mesh | null = null;
let debugLog: ((msg: string) => void) | null = null;


const setupDebugSphere = (scene: THREE.Scene) => {
    if (debugSphere) return; // Already setup
    const geom = new THREE.SphereGeometry(0.3, 16, 16);
    const mat = new THREE.MeshBasicMaterial({ color: 0x00ff00, depthTest: false, transparent: true, opacity: 0.8 });
    debugSphere = new THREE.Mesh(geom, mat);
    debugSphere.raycast = () => {};
    (debugSphere as any).userData = { isHelper: true };
    (window as any).debugSphere = debugSphere;
    debugSphere.renderOrder = 9999;
    debugSphere.visible = false;

    // Also setup log
    const debugConsole = document.getElementById('debug-console');
    if (debugConsole) {
        debugConsole.style.display = 'block';
        debugLog = (msg: string) => {
            const line = document.createElement('div');
            line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
            debugConsole.appendChild(line);
            debugConsole.scrollTop = debugConsole.scrollHeight;
            if (debugConsole.children.length > 50) debugConsole.removeChild(debugConsole.firstChild);
        };
        (window as any).debugLog = debugLog;
    }
};


// --- Measurement State (Hoisted to top to avoid ReferenceError) ---
// (measurementMode moved to top)
let areaTool: any = null; // Area Measurement Tool
let volumeTool: any = null; // Volume Measurement Tool
let measurementPoints: THREE.Vector3[] = [];
let tempMeasurementLine: THREE.Line | null = null;
const measurementLabels: HTMLElement[] = [];
const measurementMarkers: THREE.Mesh[] = [];
let snappingCursor: THREE.Mesh | null = null;


// --- EMERGENCY PATCH: Vector3.fromBufferAttribute ---
// This is the specific call site failing in the stack trace.
const originalFromBufferAttribute = THREE.Vector3.prototype.fromBufferAttribute;
THREE.Vector3.prototype.fromBufferAttribute = function (attribute, index) {
    try {
        // Double check attribute validity before calling
        if (!attribute || (attribute.isBufferAttribute && !attribute.array)) {
            return this.set(0, 0, 0);
        }
        return originalFromBufferAttribute.call(this, attribute, index);
    } catch (e) {
        // console.warn("Prevented Vector3.fromBufferAttribute crash", e);
        return this.set(0, 0, 0);
    }
};

// --- EMERGENCY PATCH: InstancedMesh.raycast ---
const originalInstancedRaycast = THREE.InstancedMesh.prototype.raycast;
THREE.InstancedMesh.prototype.raycast = function (raycaster, intersects) {
    try {
        if (!this.geometry) return;
        originalInstancedRaycast.call(this, raycaster, intersects);
    } catch (e) {
        // console.warn("Prevented InstancedMesh.raycast crash", e);
    }
};

// --- CRITICAL FIX: Monkey-patch THREE.BufferAttribute.prototype.getX to prevent crashes ---
// The measurement tool's raycaster crashes when hitting geometry with undefined attributes.
// We intercept the low-level call to prevent the entire app from freezing.
const originalGetX = THREE.BufferAttribute.prototype.getX;
THREE.BufferAttribute.prototype.getX = function (index) {
    // Safety check: if array is missing or index is out of bounds
    if (!this.array || this.array.length === 0) return 0;
    try {
        return originalGetX.call(this, index);
    } catch (e) {
        return 0;
    }
};

const originalGetY = THREE.BufferAttribute.prototype.getY;
THREE.BufferAttribute.prototype.getY = function (index) {
    if (!this.array || this.array.length === 0) return 0;
    try {
        return originalGetY.call(this, index);
    } catch (e) {
        return 0;
    }
};

const originalGetZ = THREE.BufferAttribute.prototype.getZ;
THREE.BufferAttribute.prototype.getZ = function (index) {
    if (!this.array || this.array.length === 0) return 0;
    try {
        return originalGetZ.call(this, index);
    } catch (e) {
        return 0;
    }
};

// Patch InterleavedBufferAttribute as well (Crucial for IFC models)
const originalInterleavedGetX = THREE.InterleavedBufferAttribute.prototype.getX;
THREE.InterleavedBufferAttribute.prototype.getX = function (index) {
    try {
        if (!this.data || !this.data.array) return 0;
        return originalInterleavedGetX.call(this, index);
    } catch (e) {
        return 0;
    }
};

const originalInterleavedGetY = THREE.InterleavedBufferAttribute.prototype.getY;
THREE.InterleavedBufferAttribute.prototype.getY = function (index) {
    try {
        if (!this.data || !this.data.array) return 0;
        return originalInterleavedGetY.call(this, index);
    } catch (e) {
        return 0;
    }
};

const originalInterleavedGetZ = THREE.InterleavedBufferAttribute.prototype.getZ;
THREE.InterleavedBufferAttribute.prototype.getZ = function (index) {
    try {
        if (!this.data || !this.data.array) return 0;
        return originalInterleavedGetZ.call(this, index);
    } catch (e) {
        return 0;
    }
};

// Also patch Mesh.raycast to be safe
const originalRaycast = THREE.Mesh.prototype.raycast;
THREE.Mesh.prototype.raycast = function (raycaster, intersects) {
    try {
        // Skip if geometry is missing or invalid
        if (!this.geometry) return;
        originalRaycast.call(this, raycaster, intersects);
    } catch (e) {
        // console.warn('Prevented Mesh.raycast crash', e);
    }
};

// Patch Line and LineSegments raycast as well
const originalLineRaycast = THREE.Line.prototype.raycast;
THREE.Line.prototype.raycast = function (raycaster, intersects) {
    try {
        if (!this.geometry) return;
        originalLineRaycast.call(this, raycaster, intersects);
    } catch (e) {
        // console.warn('Prevented Line.raycast crash', e);
    }
};

const originalLineSegmentsRaycast = THREE.LineSegments.prototype.raycast;
THREE.LineSegments.prototype.raycast = function (raycaster, intersects) {
    try {
        if (!this.geometry) return;
        originalLineSegmentsRaycast.call(this, raycaster, intersects);
    } catch (e) {
        // console.warn('Prevented LineSegments.raycast crash', e);
    }
};

// Patch acceleratedRaycast if it exists (three-mesh-bvh)
// We wrap it in a getter/setter or just check periodically, 
// but since it's likely already loaded by imports, we check now.
const patchAcceleratedRaycast = () => {
    const proto = THREE.Mesh.prototype as any;
    if (proto.acceleratedRaycast && !proto._patchedAcceleratedRaycast) {
        const originalAccelerated = proto.acceleratedRaycast;
        proto.acceleratedRaycast = function (raycaster: any, intersects: any) {
            try {
                if (!this.geometry || !this.geometry.attributes.position) return;

                // Ensure bounding sphere exists to prevent culling issues
                if (!this.geometry.boundingSphere) {
                    this.geometry.computeBoundingSphere();
                }

                originalAccelerated.call(this, raycaster, intersects);
            } catch (e) {
                // console.warn('Prevented acceleratedRaycast crash', e);
            }
        };
        proto._patchedAcceleratedRaycast = true;
        console.log('[Fix] Patched acceleratedRaycast successfully');
    }
};
// Try patching immediately and also after a small delay in case it loads async
patchAcceleratedRaycast();
setTimeout(patchAcceleratedRaycast, 1000);

// ------------------------------------------------------------------------------------------------------------------
// --- Polyfills / Monkey-patching if needed (Snapper / Edges)
// ------------------------------------------------------------------------------------------------------------------
// It seems OBC.Edges and OBC.Snapper are not exported in the current version of @thatopen/components.
// We'll stub them or check if they exist on the instance to avoid build errors,
// or use alternative logic if they were removed/renamed.

// NOTE: Based on inspection of index.d.ts:
// - OBC.Edges is NOT exported.
// - OBC.Snapper is NOT exported.
// - OBF.Snap exists in types, but likely not what we want for "Snapper".

// We will comment out the failing lines or wrap them in try-catch with `any` casting to bypass TS check for now
// while preserving the intent if they are available at runtime (which is unlikely if not in d.ts).
// But for "Edges", we can try to find if there is an alternative.
// Since we are fixing the build, we will remove the calls to missing components for now.

// --- Global Error Handler ---
window.addEventListener('error', (event) => {
    const message = String(event.message || '');
    const filename = String(event.filename || '');

    // Cross-origin JSONP/script errors are often opaque and should not look like a fatal viewer crash.
    if (
        message === 'Script error.' ||
        message.includes('cross-origin') ||
        message.includes('Blocked a frame') ||
        message.includes('ResizeObserver') ||
        filename.includes('script.google.com')
    ) {
        console.warn('Non-fatal external script error:', message, filename);
        return;
    }

    try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('embed') === 'true' || window !== window.parent) {
            console.warn('[Viewer Embed Error]:', message, filename);
            return;
        }
    } catch (_) {
        return;
    }

    if (document.getElementById('global-error-box')) return;

    const box = document.createElement('div');
    box.id = 'global-error-box';
    box.style.position = 'fixed';
    box.style.top = '10px';
    box.style.left = '10px';
    box.style.background = 'rgba(255, 0, 0, 0.9)';
    box.style.color = 'white';
    box.style.padding = '15px';
    box.style.zIndex = '10000';
    box.style.borderRadius = '5px';
    box.style.fontFamily = 'monospace';
    box.style.maxWidth = '80%';
    box.style.wordBreak = 'break-all';
    box.innerHTML = `<strong>Error Critico:</strong><br>${message}<br><small>${filename}:${event.lineno}</small>`;
    document.body.appendChild(box);
    console.error("Global Error Caught:", event.error);
});

// --- Initialization of That Open Engine ---

const components = new OBC.Components();
// Ensure components.meshes exists for Raycasters that might rely on it
if (!(components as any).meshes) (components as any).meshes = [];

const worlds = components.get(OBC.Worlds);

const world = worlds.create<
    OBC.SimpleScene,
    OBC.OrthoPerspectiveCamera,
    OBF.PostproductionRenderer
>();

world.scene = new OBC.SimpleScene(components);
world.scene.setup();
world.scene.three.background = new THREE.Color(0x202020); // Dark gray

const container = document.getElementById('viewer-container') as HTMLElement;
world.renderer = new OBF.PostproductionRenderer(components, container);
if (world.renderer && (world.renderer as any).three) {
    const threeRenderer = (world.renderer as any).three;
    threeRenderer.powerPreference = 'high-performance';
    threeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
}
world.camera = new OBC.OrthoPerspectiveCamera(components);
world.camera.threePersp.near = 0.05;
world.camera.threePersp.updateProjectionMatrix();
world.camera.threeOrtho.near = 0.05;
world.camera.threeOrtho.updateProjectionMatrix();

// Configure Navigation Mouse Controls per User Request:
// 1. Presionar la rueda del mouse (Middle click drag): Paneo (TRUCK)
// 2. Mayús + Presionar la rueda (Shift + Middle click drag): Órbita (ROTATE)
// 3. Click izquierdo: Quitado el paneo (NONE)
// 4. Girar la rueda (Scroll wheel): Zoom (DOLLY)
// 5. Click derecho (Right click drag): Zoom auxiliar (DOLLY)
if (world.camera && world.camera.controls) {
    world.camera.controls.mouseButtons.left = CameraControls.ACTION.NONE;

    // --- WINDOW (L->R, solid) & CROSSING (R->L, dashed) BOX SELECTION ---
    (function initBoxSelection() {
        const canvasEl = world.renderer?.three?.domElement as HTMLCanvasElement | undefined;
        if (!canvasEl) return;

        let isDraggingBox = false;
        let hasExceededThreshold = false;
        let startX = 0;
        let startY = 0;
        let lastEndX = 0;
        let lastEndY = 0;
        let suppressNextClick = false;
        let boxEl: HTMLDivElement | null = null;

        const ensureBoxEl = () => {
            if (boxEl) return boxEl;
            boxEl = document.createElement('div');
            boxEl.id = 'nora-box-selection-overlay';
            boxEl.style.cssText = `
                position: fixed;
                pointer-events: none;
                z-index: 9400;
                display: none;
                box-sizing: border-box;
                border-radius: 2px;
            `;
            document.body.appendChild(boxEl);
            return boxEl;
        };

        const canStartBoxSelection = (e: PointerEvent) => {
            if (e.button !== 0) return false;
            if (measurementMode || partialProgressSnapEnabled) return false;
            if (annotationManager && (annotationManager.isDrawing || (annotationManager as any).activeTool !== 'none')) return false;
            const clipper = components.get(OBC.Clipper);
            if (clipper && clipper.enabled) return false;
            const target = e.target as HTMLElement | null;
            if (!target || target !== canvasEl) return false;
            return true;
        };

        canvasEl.addEventListener('pointerdown', (e: PointerEvent) => {
            if (!canStartBoxSelection(e)) return;
            isDraggingBox = true;
            hasExceededThreshold = false;
            startX = e.clientX;
            startY = e.clientY;
            lastEndX = e.clientX;
            lastEndY = e.clientY;
        });

        window.addEventListener('pointermove', (e: PointerEvent) => {
            if (!isDraggingBox) return;
            lastEndX = e.clientX;
            lastEndY = e.clientY;
            const dx = lastEndX - startX;
            const dy = lastEndY - startY;

            if (!hasExceededThreshold) {
                if (Math.hypot(dx, dy) < 6) return;
                hasExceededThreshold = true;
            }

            const el = ensureBoxEl();
            const left = Math.min(startX, lastEndX);
            const top = Math.min(startY, lastEndY);
            const width = Math.abs(dx);
            const height = Math.abs(dy);
            const isCrossing = lastEndX < startX; // Derecha -> Izquierda = Crossing (punteado); Izquierda -> Derecha = Window (continuo)

            el.style.display = 'block';
            el.style.left = `${left}px`;
            el.style.top = `${top}px`;
            el.style.width = `${width}px`;
            el.style.height = `${height}px`;

            if (isCrossing) {
                el.style.border = '2px dashed #10b981';
                el.style.background = 'rgba(16, 185, 129, 0.12)';
            } else {
                el.style.border = '2px solid #2563eb';
                el.style.background = 'rgba(37, 99, 235, 0.10)';
            }
        });

        window.addEventListener('pointerup', async (e: PointerEvent) => {
            if (!isDraggingBox) return;
            isDraggingBox = false;
            if (boxEl) boxEl.style.display = 'none';

            if (!hasExceededThreshold) return;
            hasExceededThreshold = false;
            suppressNextClick = true;
            setTimeout(() => { suppressNextClick = false; }, 120);

            const rect = canvasEl.getBoundingClientRect();
            const minX = Math.max(0, Math.min(startX, lastEndX) - rect.left);
            const maxX = Math.min(rect.width, Math.max(startX, lastEndX) - rect.left);
            const minY = Math.max(0, Math.min(startY, lastEndY) - rect.top);
            const maxY = Math.min(rect.height, Math.max(startY, lastEndY) - rect.top);

            if (maxX - minX < 4 || maxY - minY < 4) return;

            const isCrossing = lastEndX < startX;
            const fullyIncluded = !isCrossing; // Window = 100% encerrado; Crossing = toca/cruza o dentro

            try {
                const camera = world.camera.three as THREE.PerspectiveCamera | THREE.OrthographicCamera;
                const topLeft = new THREE.Vector2(minX, minY);
                const bottomRight = new THREE.Vector2(maxX, maxY);

                const modelIdMap: Record<string, Set<number>> = {};
                const addAdditive = e.shiftKey || e.ctrlKey || e.metaKey || multiSelectModeActive;
                const hl = components.get(OBF.Highlighter);

                if (addAdditive && hl?.selection?.select) {
                    for (const [mId, idSet] of Object.entries(hl.selection.select)) {
                        if (idSet instanceof Set && idSet.size > 0) {
                            modelIdMap[mId] = new Set(Array.from(idSet).map(Number));
                        }
                    }
                }

                const tasks: Promise<void>[] = [];
                for (const [modelId, model] of fragments.list) {
                    if (!model || typeof (model as any).rectangleRaycast !== 'function') continue;
                    tasks.push(
                        (model as any).rectangleRaycast({
                            camera,
                            dom: canvasEl,
                            topLeft,
                            bottomRight,
                            fullyIncluded
                        }).then((res: any) => {
                            if (res && Array.isArray(res.localIds) && res.localIds.length > 0) {
                                const targetId = res.fragments?.modelId || modelId;
                                if (!modelIdMap[targetId]) modelIdMap[targetId] = new Set();
                                for (const id of res.localIds) {
                                    modelIdMap[targetId].add(Number(id));
                                }
                            }
                        }).catch(() => {})
                    );
                }

                await Promise.all(tasks);

                if (hl) {
                    const totalSelected = Object.values(modelIdMap).reduce((acc, s) => acc + s.size, 0);
                    if (totalSelected > 0) {
                        await hl.highlightByID('select', modelIdMap as any, !addAdditive, false);
                    } else if (!addAdditive) {
                        await hl.clear('select');
                    }
                }
                requestOnDemandRender(700);
            } catch (err) {
                console.warn('[BoxSelection] Error during rectangleRaycast:', err);
            }
        });

        canvasEl.addEventListener('click', (e: MouseEvent) => {
            if (suppressNextClick) {
                suppressNextClick = false;
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
        }, true);
    })();
    world.camera.controls.mouseButtons.middle = CameraControls.ACTION.TRUCK;
    world.camera.controls.mouseButtons.right = CameraControls.ACTION.DOLLY;
    world.camera.controls.mouseButtons.wheel = CameraControls.ACTION.DOLLY;
    world.camera.controls.dollyToCursor = true;

    const updateMiddleButtonAction = (isShiftPressed: boolean) => {
        if (world.camera && world.camera.controls) {
            world.camera.controls.mouseButtons.middle = isShiftPressed
                ? CameraControls.ACTION.ROTATE
                : CameraControls.ACTION.TRUCK;
        }
    };

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Shift') updateMiddleButtonAction(true);
    });

    window.addEventListener('keyup', (e) => {
        if (e.key === 'Shift') updateMiddleButtonAction(false);
    });

    window.addEventListener('pointerdown', (e) => {
        updateMiddleButtonAction(e.shiftKey);
    });

    window.addEventListener('pointermove', (e) => {
        if (e.buttons === 4) { // Middle mouse button held down
            updateMiddleButtonAction(e.shiftKey);
        }
    });
}

components.init();
BUI.Manager.init();

// Grids
const grids = components.get(OBC.Grids);
grids.create(world);

// --- IFC & Fragments Setup ---

const baseUrl = import.meta.env.BASE_URL || './';

const debugConsole = document.getElementById('debug-console');
if (debugConsole) {
    debugConsole.style.display = 'none';
    window.debugLog = () => { };
} else {
    window.debugLog = () => { };
}

const fragments = components.get(OBC.FragmentsManager);

// Initialize fragments with the worker BEFORE getting other components
// that might depend on it (like Classifier or Hider)
try {
    const workerScriptUrl = new URL(`${baseUrl}fragments/fragments.mjs`, window.location.href).href;
    let initWorkerTarget = workerScriptUrl;
    let useClassicBlobWorker = false;
    try {
        const wResp = await fetch(workerScriptUrl);
        if (wResp.ok) {
            const wRaw = await wResp.text();
            // Strip trailing ES module export so the bundle runs cleanly as a Classic Worker inside sandbox="allow-scripts" (origin === 'null')
            const wClassicCode = wRaw.replace(/\bexport\s*\{[^}]*\}\s*;?\s*$/, '');
            const wBlob = new Blob([wClassicCode], { type: 'text/javascript' });
            const blobWorkerUrl = URL.createObjectURL(wBlob);
            initWorkerTarget = blobWorkerUrl;
            useClassicBlobWorker = true;

            const NativeWorker = window.Worker;
            const PatchedWorker: any = function (scriptURL: string | URL, options?: WorkerOptions) {
                const urlStr = String(scriptURL);
                if (urlStr === blobWorkerUrl) {
                    // Force classic worker (omit type: 'module' which fails CORS in opaque 'null' origin)
                    return new NativeWorker(scriptURL);
                }
                return options ? new NativeWorker(scriptURL, options) : new NativeWorker(scriptURL);
            };
            PatchedWorker.prototype = NativeWorker.prototype;
            window.Worker = PatchedWorker;
        }
    } catch (workerBlobErr) {
        console.warn('[Fragments] Blob worker fallback:', workerBlobErr);
    }
    await (fragments as any).init(initWorkerTarget, useClassicBlobWorker ? { classicWorker: true } : undefined);
} catch (error) {
    console.error("Critical Error: Fragments init failed", error);
    throw new Error(`Fragments init failed: ${error}`);
}

const classifier = components.get(OBC.Classifier);
const hider = components.get(OBC.Hider);

// --- App Init ---
const versionStr = '2026-02-27-LocalPersistence-Fix';
console.warn(`VSR_IFCA Version: ${versionStr}`);

// UI Update for version (optional, but good for user confirmation)
const versionEl = document.getElementById('version-display');
if (versionEl) versionEl.innerText = `v${versionStr}`;

// --- GLOBAL RAYCASTER PATCH FOR SNAPPING (Official Tools Support) ---
// This ensures that ALL tools using OBC.Raycasters (like Length, Area) benefit from snapping logic
// even if they don't explicitly use a VertexPicker or if Snapper is missing.
const raycasters = components.get(OBC.Raycasters);
const simpleRaycaster = raycasters.get(world);

const originalCastRayToObjects = simpleRaycaster.castRayToObjects.bind(simpleRaycaster);

const applySnappingToIntersection = (valid: THREE.Intersection | null) => {
    if (!valid || !valid.point) {
        updateSnapIndicator(null);
        return valid;
    }
    const res = applyGlobalSnap([valid]);
    return res && res.length > 0 ? res[0] : valid;
};

// Override castRayToObjects
simpleRaycaster.castRayToObjects = (items?: THREE.Object3D[], position?: THREE.Vector2) => {
    // if (window.debugLog && Math.random() < 0.01) window.debugLog("Tool Raycast Triggered");
    // If items is undefined, it uses components.meshes (which we populated)
    const result = originalCastRayToObjects(items, position);
    return applySnappingToIntersection(result);
};

// Also override castRay if it exists and is different
// @ts-ignore
if (simpleRaycaster.castRay) {
    // @ts-ignore
    const originalCastRay = simpleRaycaster.castRay.bind(simpleRaycaster);
    // @ts-ignore
    simpleRaycaster.castRay = (items) => { // args vary
        // @ts-ignore
        const result = originalCastRay(items);
        // If result is promise?
        if (result && typeof result.then === 'function') {
            return result.then((res: any) => applySnappingToIntersection(res));
        }
        return applySnappingToIntersection(result);
    };
}

// @ts-ignore
if (simpleRaycaster.castRayFromVector) {
    // @ts-ignore
    const originalCastRayFromVector = simpleRaycaster.castRayFromVector.bind(simpleRaycaster);
    // @ts-ignore
    simpleRaycaster.castRayFromVector = (origin, direction, items) => {
        const result = originalCastRayFromVector(origin, direction, items);
        return applySnappingToIntersection(result);
    };
}

// --- OFFICIAL THAT OPEN ENGINE LENGTH MEASUREMENT & SNAP CONFIG ---
const measurer = components.get(OBF.LengthMeasurement);
measurer.world = world;
measurer.color = new THREE.Color("#494cb6");
measurer.enabled = false;

updateSnappingModes = () => {
    const list: FRAGS.SnappingClass[] = [];
    if (snapConfig.enablePoint) list.push(FRAGS.SnappingClass.POINT);
    if (snapConfig.enableLine) list.push(FRAGS.SnappingClass.LINE);
    if (snapConfig.enableFace) list.push(FRAGS.SnappingClass.FACE);
    if (measurer) {
        measurer.snappings = list;
        measurer.pickerSize = snapConfig.pickerSize;
        measurer.snapDistance = snapConfig.snapDistance3D;
    }
};

updateSnappingModes();

// Synchronous vertex picking setup for fast & accurate snapping
const setupSynchronousPicking = async () => {
    try {
        const meshes: THREE.Mesh[] = [];
        for (const [, model] of fragments.list) {
            const idsWithGeometry = await model.getItemsIdsWithGeometry();
            const allMeshesData = await model.getItemsGeometry(idsWithGeometry);
            const geometries = new Map<number, THREE.BufferGeometry>();

            for (const itemId in allMeshesData) {
                const meshData = allMeshesData[itemId];
                for (const geomData of meshData) {
                    if (
                        !geomData.positions ||
                        !geomData.indices ||
                        !geomData.transform ||
                        !geomData.representationId
                    ) {
                        continue;
                    }

                    const representationId = geomData.representationId;
                    if (!geometries.has(representationId)) {
                        const geometry = new THREE.BufferGeometry();
                        geometry.setAttribute(
                            "position",
                            new THREE.Float32BufferAttribute(geomData.positions, 3),
                        );
                        geometry.setIndex(Array.from(geomData.indices));
                        geometries.set(representationId, geometry);
                    }

                    const geometry = geometries.get(representationId)!;
                    const mesh = new THREE.Mesh(geometry);
                    mesh.applyMatrix4(geomData.transform);
                    mesh.applyMatrix4(model.object.matrixWorld);
                    mesh.updateWorldMatrix(true, true);
                    meshes.push(mesh);
                }
            }
        }

        if (meshes.length > 0) {
            measurer.pickerMode = OBF.GraphicVertexPickerMode.SYNCHRONOUS;
            measurer.delay = 0;
            for (const mesh of meshes) {
                world.meshes.add(mesh);
            }
        }
    } catch (err) {
        console.warn("[Synchronous Picking Setup]", err);
    }
};

fragments.list.onItemSet.add(() => {
    setupSynchronousPicking();
});

// Delete hovered measurement key handler
window.addEventListener('keydown', (event) => {
    if (event.code === 'Delete' || event.code === 'Backspace') {
        measurer.delete();
    }
});

// Double-click container to create dimension
container.addEventListener('dblclick', () => {
    if (measurer.enabled) {
        measurer.create();
    }
});

// Expose measurer globally for UI controls and debugging
(window as any).measurer = measurer;
(window as any).displayRectangleDimensions = () => {
    for (const dimension of (measurer as any).lines) {
        dimension.displayRectangularDimensions();
    }
};
(window as any).invertRectangleDimensions = () => {
    for (const dimension of (measurer as any).lines) {
        dimension.invertRectangularDimensions();
    }
};
(window as any).displayProjectionDimensions = () => {
    for (const dimension of (measurer as any).lines) {
        dimension.displayProjectionDimensions();
    }
};
(window as any).removeComplementaryDimensions = () => {
    for (const dimension of (measurer as any).lines) {
        dimension.rectangleDimensions?.clear();
        dimension.projectionDimensions?.clear();
    }
};



// Monkey-patch Hider to sync hiddenItems globally
const isNonEmptyMapOrObj = (items: any) => {
    if (!items) return false;
    if (items instanceof Map) return items.size > 0;
    if (typeof items === 'object') return Object.keys(items).length > 0;
    return false;
};

const originalSet = hider.set.bind(hider);
hider.set = async (visible: boolean, items?: any) => {
    await originalSet(visible, items);

    if (isNonEmptyMapOrObj(items)) {
        updateHiddenItems(items, visible);
    } else if (visible) {
        // Show All case
        for (const key in hiddenItems) {
            delete hiddenItems[key];
        }
    }
};

const originalIsolate = hider.isolate.bind(hider);
hider.isolate = async (selection: any) => {
    await originalIsolate(selection);

    // Sync hiddenItems for Isolate
    try {
        console.warn("[DEBUG] Global Isolate Triggered. Syncing hiddenItems...");
        const entries = selection instanceof Map ? Array.from(selection.entries()) : (typeof selection === 'object' ? Object.entries(selection) : []);

        for (const [uuid, model] of fragments.list) {
            const allIds = await model.getItemsIdsWithGeometry();

            // Collect visible IDs for this model
            const visibleIDsForThisModel = new Set<number>();

            // Selection is Record<FragmentID, Iterable<ExpressID>> or Map<FragmentID, Iterable<ExpressID>>
            for (const [fragID, idSet] of entries) {
                let belongs = (fragID === uuid);

                if (!belongs) {
                    if (model.items && Array.isArray(model.items) && model.items.length > 0) {
                        belongs = model.items.some((f: any) => f.id === fragID);
                    } else if (model.children && Array.isArray(model.children) && model.children.length > 0) {
                        belongs = model.children.some((child: any) => child.uuid === fragID);
                    }
                }

                if (belongs) {
                    const items = idSet instanceof Set ? Array.from(idSet) : (Array.isArray(idSet) ? idSet : []);
                    for (const id of items) visibleIDsForThisModel.add(Number(id));
                }
            }

            if (!hiddenItems[uuid]) hiddenItems[uuid] = new Set();
            const hiddenSet = hiddenItems[uuid];
            hiddenSet.clear(); // Reset before repopulating based on Isolate logic

            let hiddenCount = 0;
            for (const id of allIds) {
                if (visibleIDsForThisModel.has(id)) {
                    // It's visible
                } else {
                    hiddenSet.add(Number(id));
                    hiddenCount++;
                }
            }
            console.log(`[DEBUG] Model ${uuid}: Total ${allIds.size}, Visible ${visibleIDsForThisModel.size}, Hidden ${hiddenCount}`);
        }
    } catch (e) {
        console.error("Error updating hidden items during global isolate:", e);
    }
};

const clipper = components.get(OBC.Clipper);
clipper.material = new THREE.MeshBasicMaterial({
    color: 0xCFD8DC, // Light gray-blue typical of BIM software
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
    opacity: 0.2,
    transparent: true
});

// --- ClipStyler Setup ---
const clipStyler = components.get(OBF.ClipStyler);
clipStyler.enabled = true;
clipStyler.world = world; // Ensure ClipStyler knows about the world

const fillMaterial = new THREE.MeshBasicMaterial({
    color: 0xCFD8DC,
    side: THREE.DoubleSide
});

const lineMaterial = new LineMaterial({
    color: 0x333333,
    linewidth: 2, // Width in pixels
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight)
});

// Update resolution on resize to keep line thickness consistent
window.addEventListener('resize', () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    lineMaterial.resolution.set(width, height);
});

clipStyler.styles.set('filled', {
    fillsMaterial: fillMaterial,
    linesMaterial: lineMaterial
});

clipper.onAfterCreate.add((plane) => {
    console.log('[DEBUG] Clipper Plane Created:', plane);
    let planeId = '';
    for (const [id, p] of clipper.list) {
        if (p === plane) {
            planeId = id;
            break;
        }
    }

    console.log('[DEBUG] Found Plane ID:', planeId);

    if (planeId) {
        // Apply style to all meshes
        // We can refine this later to apply different styles per category if needed
        try {
            console.log('[DEBUG] Applying ClipStyle "filled" to all items...');
            clipStyler.createFromClipping(planeId, {
                world: world, // Explicitly pass world
                items: {
                    all: { style: 'filled' }
                }
            });
            console.log('[DEBUG] ClipStyle applied successfully.');
        } catch (e) {
            console.error('[DEBUG] Failed to apply ClipStyle:', e);
        }
    } else {
        console.warn('[DEBUG] Could not find Plane ID in clipper.list');
    }
});

clipper.onAfterDelete.add((plane) => {
    // ClipStyler should handle disposal if linked, but we can double check or just let it be.
    // The 'link' property in createFromClipping defaults to true.
});

// Initialize Highlighter
const highlighter = components.get(OBF.Highlighter);
highlighter.setup({
    world, // Pass the world instance to enable raycasting
    select: {
        name: 'select',
        material: new THREE.MeshBasicMaterial({ color: 0xff0000, depthTest: false, opacity: 0.8, transparent: true })
    }
});
highlighter.enabled = true; // Ensure it's enabled explicitly

// Register Status Styles on Highlighter for procurement status-based coloring
try {
    highlighter.styles.set("select", {
        color: new THREE.Color(0xff0000),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_PENDIENTE", {
        color: new THREE.Color(0x9ca3af),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_PEDIDO", {
        color: new THREE.Color(0x3b82f6),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_COMPRADO", {
        color: new THREE.Color(0xffa400),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_ALMACEN", {
        color: new THREE.Color(0xa78bfa),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_INSTALADO", {
        color: new THREE.Color(0x22c55e),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_const_NINGUNO", {
        color: new THREE.Color(0x9ca3af),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_const_EN_PROGRESO", {
        color: new THREE.Color(0xf59e0b),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_const_PARA_INSPECCION", {
        color: new THREE.Color(0x3b82f6),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_const_APROBADO", {
        color: new THREE.Color(0x86efac),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_const_CERRADO", {
        color: new THREE.Color(0x166534),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
    highlighter.styles.set("status_const_RECHAZADO", {
        color: new THREE.Color(0xff0000),
        opacity: 1,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        renderedFaces: FRAGS.RenderedFaces.ONE
    });
} catch (e) {
    console.error("Error registering status styles on highlighter:", e);
}

try {
    setupVisibilityToolbar();
} catch (e) {
    console.error("Error setting up visibility toolbar:", e);
}

try {
    setupNoraAI();
} catch (e) {
    console.error("Error setting up nora AI Copilot:", e);
}

try {
    setupIncidenciasPanel();
} catch (e) {
    console.error("Error setting up Incidencias panel:", e);
}

try {
    setupMeasurementTools();
} catch (e) {
    console.error("Error setting up measurement tools:", e);
    // Alert user non-intrusively
    console.warn("Measurement tools failed to initialize");
}

try {
    setupAnnotationTools();
} catch (e) {
    console.error("Error setting up annotation tools:", e);
}

// Add 3D Click Event for Selection
// Listener removed to prevent conflict logs with measurement tools
/*
if (container) {
    container.addEventListener('click', () => {
        // Just verify highlighter is active, though it handles its own events.
        // If selection happened, properties table updates via event listener below.
        // console.log('[DEBUG] 3D View clicked. Checking selection...');
    });
}
*/

// Initialize IfcLoader once
const ifcLoader = components.get(OBC.IfcLoader);

// Construct absolute path dynamically based on current page URL
// This handles both local dev (base=/) and GitHub Pages (base=/bim/VSR_IFC/)
const url = new URL(window.location.href);
// Remove index.html or anything after last slash to get directory
const pathDir = url.pathname.substring(0, url.pathname.lastIndexOf('/') + 1);
const wasmPath = `${url.origin}${pathDir}wasm/`;

/*
// USE UNPKG to avoid local path/serving issues with GitHub Pages
const wasmPath = "https://unpkg.com/web-ifc@0.0.72/";
*/

console.log('[DEBUG] Computed WASM Path:', wasmPath);
console.log('[DEBUG] Cross-Origin Isolated:', window.crossOriginIsolated ? 'Yes' : 'No (SharedArrayBuffer restricted)');

ifcLoader.setup({
    wasm: {
        path: wasmPath,
        absolute: true,
        logLevel: 2 // Debug level
    },
    autoSetWasm: false,
    webIfc: {
        COORDINATE_TO_ORIGIN: true,
        USE_FAST_BOOLS: false
    }
});

// Expose IFC conversion test for debugging
(window as any).testIFC = async () => {
    try {
        logToScreen('Starting IFC conversion test...');
        const ifcLoader = components.get(OBC.IfcLoader);
        // Setup is done globally, but ensure it's ready

        logToScreen('Fetching temp.ifc...');
        const file = await fetch(`${baseUrl}temp.ifc`);
        if (!file.ok) throw new Error('Failed to fetch temp.ifc');
        const buffer = await file.arrayBuffer();
        const data = new Uint8Array(buffer);

        logToScreen(`IFC loaded (Size: ${(data.length / 1024 / 1024).toFixed(2)} MB). Processing...`);
        const model = await ifcLoader.load(data, true, 'temp_model');

        logToScreen('IFC conversion complete!');
        let meshCount = 0;
        model.object.traverse((child: any) => {
            if (child.isMesh) meshCount++;
        });
        logToScreen(`Converted Model meshes: ${meshCount}`);

        world.scene.three.add(model.object);
        logToScreen('Added converted model to scene');

        // Center camera on it
        const bbox = new THREE.Box3().setFromObject(model.object);
        const sphere = new THREE.Sphere();
        bbox.getBoundingSphere(sphere);
        world.camera.controls.fitToSphere(sphere, true);

    } catch (e) {
        logToScreen(`IFC Test Failed: ${e}`, true);
        console.error(e);
    }
};

// Keep Fragments engine in sync with camera + On-Demand Idle Sleep + Dynamic GPU Scaling + Modo Rendimiento
const getVisibleFederatedModelCount = (): number => {
    try {
        const unique = new Set<any>();
        for (const m of loadedModels.values()) {
            if (m && m.object && m.object.visible !== false) unique.add(m);
        }
        return unique.size;
    } catch {
        return 1;
    }
};

let _perfModeEnabled = (() => {
    try { return localStorage.getItem('vsr_ifca_perf_mode') === '1'; } catch { return false; }
})();
let _cameraRestDebounce: number | null = null;
let _idleSleepTimer: number | null = null;
let _isCameraMovingForPerf = false;
let _savedPostprodState: boolean | null = null;
let _hiddenMicroMeshesDuringDrag: THREE.Object3D[] = [];

const requestOnDemandRender = (wakeMs = 650) => {
    const rendererAny = world.renderer as any;
    if (!rendererAny) return;
    if (rendererAny.mode !== OBC.RendererMode.AUTO) {
        rendererAny.mode = OBC.RendererMode.AUTO;
    }
    rendererAny.needsUpdate = true;

    if (_idleSleepTimer !== null) {
        window.clearTimeout(_idleSleepTimer);
    }
    _idleSleepTimer = window.setTimeout(() => {
        _idleSleepTimer = null;
        if (!_isCameraMovingForPerf && rendererAny) {
            rendererAny.mode = OBC.RendererMode.MANUAL;
            rendererAny.needsUpdate = false;
        }
    }, wakeMs);
};
(window as any).requestOnDemandRender = requestOnDemandRender;

const getRestingPixelRatio = () => {
    const dpr = window.devicePixelRatio || 1;
    const count = getVisibleFederatedModelCount();
    if (_perfModeEnabled) return Math.min(dpr, 0.85);
    if (count >= 3) return Math.min(dpr, 1.0);
    if (count === 2) return Math.min(dpr, 1.25);
    return Math.min(dpr, 1.5);
};

const getMovingPixelRatio = () => {
    const dpr = window.devicePixelRatio || 1;
    const count = getVisibleFederatedModelCount();
    if (_perfModeEnabled) return Math.min(dpr, 0.65);
    if (count >= 2) return Math.min(dpr, 0.75);
    return Math.min(dpr, 1.0);
};

const setMicroMeshesHiddenForDrag = (hide: boolean) => {
    if (hide) {
        if (_hiddenMicroMeshesDuringDrag.length > 0) return;
        const uniqueModels = new Set<any>();
        for (const m of loadedModels.values()) {
            if (m && m.object && m.object.visible !== false) uniqueModels.add(m);
        }
        uniqueModels.forEach((m) => {
            m.object.traverse((child: any) => {
                if (child.isMesh && child.visible && child.geometry) {
                    const bs = child.geometry.boundingSphere;
                    if (bs && bs.radius > 0 && bs.radius < 0.12) {
                        child.visible = false;
                        _hiddenMicroMeshesDuringDrag.push(child);
                    }
                }
            });
        });
    } else if (_hiddenMicroMeshesDuringDrag.length > 0) {
        for (let i = 0; i < _hiddenMicroMeshesDuringDrag.length; i++) {
            _hiddenMicroMeshesDuringDrag[i].visible = true;
        }
        _hiddenMicroMeshesDuringDrag = [];
    }
};

const applyAdaptiveGpuQuality = (isMoving = false) => {
    const threeRenderer = (world.renderer as any)?.three as THREE.WebGLRenderer | undefined;
    if (!threeRenderer) return;
    const targetPr = isMoving ? getMovingPixelRatio() : getRestingPixelRatio();
    if (Math.abs(threeRenderer.getPixelRatio() - targetPr) > 0.02) {
        threeRenderer.setPixelRatio(targetPr);
    }
    try {
        const postprod = (world.renderer as any)?.postproduction;
        // Solo tocar postproduction si su basePass ya fue inicializado (evita "Base pass not initialized")
        const isPostprodInitialized = Boolean(postprod && (postprod._basePass || postprod.initialized));
        if (isPostprodInitialized && typeof postprod.enabled === 'boolean') {
            const count = getVisibleFederatedModelCount();
            if (_perfModeEnabled) {
                if (_savedPostprodState === null && postprod.enabled) _savedPostprodState = true;
                if (postprod.enabled) postprod.enabled = false;
            } else if (isMoving && count >= 2) {
                if (_savedPostprodState === null && postprod.enabled) _savedPostprodState = true;
                if (postprod.enabled) postprod.enabled = false;
            } else if (!isMoving && _savedPostprodState === true) {
                postprod.enabled = true;
                _savedPostprodState = null;
            }
        }
    } catch (_) {
        _savedPostprodState = null;
    }
    if (_perfModeEnabled && getVisibleFederatedModelCount() >= 2) {
        setMicroMeshesHiddenForDrag(isMoving);
    } else if (!isMoving) {
        setMicroMeshesHiddenForDrag(false);
    }
    requestOnDemandRender(isMoving ? 1000 : 500);
};

const setClassifierListSafe = (key: string, builtMap: any) => {
    if (!classifier || !classifier.list) return;
    try {
        if (builtMap && typeof builtMap === 'object' && typeof builtMap.dispose !== 'function') {
            builtMap.dispose = () => {};
        }
        // Limpiar el Map base sin disparar onItemDeleted -> t.dispose() sobre mapas personalizados
        Map.prototype.clear.call(classifier.list);
        Map.prototype.set.call(classifier.list, key, builtMap);
    } catch (_) {
        try {
            (classifier.list as any).set(key, builtMap);
        } catch (__) {}
    }
};

const scheduleFragmentsUpdate = (delayMs = 120) => {
    if (_cameraRestDebounce !== null) {
        window.clearTimeout(_cameraRestDebounce);
    }
    _cameraRestDebounce = window.setTimeout(() => {
        _cameraRestDebounce = null;
        _isCameraMovingForPerf = false;
        applyAdaptiveGpuQuality(false);
        fragments.core.update(true);
        requestOnDemandRender(450);
    }, delayMs);
};

world.camera.controls.addEventListener('controlstart', () => {
    if (_cameraRestDebounce !== null) {
        window.clearTimeout(_cameraRestDebounce);
        _cameraRestDebounce = null;
    }
    if (!_isCameraMovingForPerf) {
        _isCameraMovingForPerf = true;
        applyAdaptiveGpuQuality(true);
    }
    requestOnDemandRender(1200);
});

world.camera.controls.addEventListener('update', () => {
    requestOnDemandRender(700);
});

world.camera.controls.addEventListener('rest', () => {
    scheduleFragmentsUpdate(_perfModeEnabled ? 180 : 120);
});

// Despertar render bajo demanda ante cualquier interacción real de UI/canvas (0% GPU en reposo)
['pointerdown', 'pointerup', 'wheel', 'click', 'keydown'].forEach((evName) => {
    window.addEventListener(evName, () => requestOnDemandRender(650), { passive: true, capture: true });
});
window.addEventListener('resize', () => requestOnDemandRender(700), { passive: true });
requestOnDemandRender(1500);

function initPerformanceModeToggle() {
    const btn = document.getElementById('perf-mode-toggle');
    if (!btn) return;
    const syncBtn = () => {
        btn.classList.toggle('active', _perfModeEnabled);
        btn.style.color = _perfModeEnabled ? '#10b981' : '';
        btn.title = _perfModeEnabled
            ? 'Modo Rendimiento ACTIVO (GPU optimizada y micro-geometría reducida al orbitar)'
            : 'Activar Modo Rendimiento (ideal para 3+ modelos pesados)';
    };
    syncBtn();
    btn.addEventListener('click', () => {
        _perfModeEnabled = !_perfModeEnabled;
        try { localStorage.setItem('vsr_ifca_perf_mode', _perfModeEnabled ? '1' : '0'); } catch (_) {}
        syncBtn();
        applyAdaptiveGpuQuality(false);
        fragments.core.update(true);
        logToScreen(_perfModeEnabled
            ? '⚡ Modo Rendimiento ACTIVADO (GPU optimizada para modelos federados)'
            : 'Modo visual estándar restaurado');
    });
}

// --- Helper Functions ---
// Master list of specialties, search patterns and 3-letter classification codes
interface NoraSpecialtyRule {
    name: string;
    code: string;
    aliases?: string[];
    patterns: string[];
}

const NORA_SPECIALTIES_CATALOG: NoraSpecialtyRule[] = [
    // 01. Arquitectura y Espacio
    { name: 'Arquitectura', code: 'ARQ', patterns: ['ARQUITECTURA', 'ARQUITECTONICO', 'ARQUITECTONICA', 'ARCHITECTURE'] },
    { name: 'Interiorismo', code: 'INT', patterns: ['INTERIORISMO', 'INTERIORES', 'DISENO DE INTERIORES', 'ARQUITECTURA DE INTERIORES'] },
    { name: 'Paisajismo', code: 'PAI', patterns: ['PAISAJISMO', 'PAISAJISTICO', 'PAISAJISTICA', 'ARQUITECTURA DEL PAISAJE', 'LANDSCAPE'] },
    { name: 'Urbanismo', code: 'URB', patterns: ['URBANISMO', 'URBANISTICO', 'URBANISTICA', 'DISENO URBANO', 'PLANEAMIENTO URBANO'] },
    { name: 'Bioclimática', code: 'BIO', patterns: ['BIOCLIMATICA', 'BIOCLIMATICO', 'ARQUITECTURA BIOCLIMATICA', 'EFICIENCIA ENERGETICA', 'DISENO SOSTENIBLE'] },
    { name: 'Señalética', code: 'SEN', patterns: ['SENALETICA', 'SENALIZACION', 'WAYFINDING'] },
    { name: 'Luminotecnia', code: 'ILU', patterns: ['LUMINOTECNIA', 'ILUMINACION', 'DISENO DE ILUMINACION'] },

    // 02. Estructura y Geotecnia
    { name: 'Estructura', code: 'EST', aliases: ['ESTR'], patterns: ['ESTRUCTURA', 'ESTRUCTURAL', 'STRUCTURE', 'STRUCTURAL'] },
    { name: 'Geotecnia', code: 'GEO', patterns: ['GEOTECNIA', 'GEOTECNICO', 'GEOTECNICA', 'ESTUDIO DE SUELOS', 'SUELOS'] },
    { name: 'Fundaciones', code: 'CIM', patterns: ['FUNDACIONES', 'CIMENTACIONES', 'CIMENTACION', 'PILOTES', 'ZAPATAS'] },
    { name: 'Elementos No Estructurales', code: 'ENE', patterns: ['ELEMENTOS NO ESTRUCTURALES', 'NO ESTRUCTURALES', 'NO ESTRUCTURAL', 'A.9', 'A9'] },
    { name: 'Seguridad Humana', code: 'SHU', patterns: ['SEGURIDAD HUMANA', 'EVACUACION', 'PROTECCION A LA VIDA', 'TITULO K'] },
    { name: 'Patología Estructural', code: 'PAT', patterns: ['PATOLOGIA', 'PATOLOGIA ESTRUCTURAL', 'VULNERABILIDAD', 'REFORZAMIENTO', 'REFORZAMIENTO ESTRUCTURAL'] },
    { name: 'Sismorresistencia', code: 'SIS', patterns: ['SISMORRESISTENCIA', 'SISMORRESISTENTE', 'INGENIERIA SISMICA', 'ANALISIS SISMICO'] },

    // 03. Redes Hidrosanitarias y Gas (MEP)
    { name: 'Hidrosanitario', code: 'HDS', aliases: ['HS'], patterns: ['HIDROSANITARIO', 'HIDROSANITARIA', 'HIDRAULICO Y SANITARIO', 'HIDRAULICO-SANITARIO'] },
    { name: 'Hidráulico', code: 'HID', patterns: ['HIDRAULICO', 'HIDRAULICA', 'INSTALACIONES HIDRAULICAS', 'AGUA POTABLE', 'AGUA FRIA', 'AGUA CALIENTE', 'PLOMERIA', 'PLUMBING'] },
    { name: 'Sanitario', code: 'SAN', patterns: ['SANITARIO', 'SANITARIA', 'INSTALACIONES SANITARIAS', 'DESAGUES', 'DESAGUE', 'AGUAS SERVIDAS'] },
    { name: 'Pluvial', code: 'PLU', patterns: ['PLUVIAL', 'REDES PLUVIALES', 'DRENAJE PLUVIAL', 'AGUAS LLUVIAS'] },
    { name: 'Gas Combustible', code: 'GAS', patterns: ['GAS COMBUSTIBLE', 'GAS NATURAL', 'GLP', 'INSTALACIONES DE GAS'] },
    { name: 'Tratamiento de Agua', code: 'PTAR', aliases: ['PTAP'], patterns: ['PTAR', 'PTAP', 'TRATAMIENTO DE AGUA', 'PLANTA DE TRATAMIENTO'] },

    // 04. Protección Contra Incendios
    { name: 'Red Contra Incendio', code: 'RCI', patterns: ['RED CONTRA INCENDIO', 'PROTECCION CONTRA INCENDIO', 'PCI', 'EXTINCION DE INCENDIO', 'ROCIADORES', 'GABINETES', 'FIRE'] },
    { name: 'Protección Pasiva', code: 'PPC', patterns: ['PROTECCION PASIVA', 'SELLADO CORTAFUEGO', 'COMPARTIMENTACION', 'RETARDANTE'] },

    // 05. Instalaciones Eléctricas
    { name: 'Eléctrico', code: 'ELE', aliases: ['ELEC'], patterns: ['ELECTRICO', 'ELECTRICA', 'ELECTRIFICACION', 'INSTALACIONES ELECTRICAS', 'ELECTRIC'] },
    { name: 'Subestación Eléctrica', code: 'SUB', patterns: ['SUBESTACION', 'SUBESTACION ELECTRICA', 'TRANSFORMACION'] },
    { name: 'Puesta a Tierra', code: 'SPT', patterns: ['PUESTA A TIERRA', 'APANTALLAMIENTO', 'PARARRAYOS', 'PROTECCION ATMOSFERICA'] },
    { name: 'Respaldo Eléctrico', code: 'GEN', patterns: ['PLANTA ELECTRICA', 'PLANTAS ELECTRICAS', 'UPS', 'GENERADOR'] },
    { name: 'Media Tensión', code: 'MT', patterns: ['MEDIA TENSION'] },
    { name: 'Baja Tensión', code: 'BT', patterns: ['BAJA TENSION'] },

    // 06. Climatización y Ventilación (HVAC)
    { name: 'HVAC / Climatización', code: 'MEC', patterns: ['HVAC', 'CLIMATIZACION', 'AIRE ACONDICIONADO', 'CALEFACCION', 'MECANICO', 'MECANICA', 'MECHANICAL'] },
    { name: 'Ventilación Mecánica', code: 'VMC', patterns: ['VENTILACION', 'VENTILACION MECANICA', 'EXTRACCION', 'INYECCION DE AIRE'] },
    { name: 'Refrigeración', code: 'REF', patterns: ['REFRIGERACION', 'REFRIGERACION COMERCIAL', 'REFRIGERACION INDUSTRIAL'] },
    { name: 'Control Calidad de Aire', code: 'CCA', patterns: ['CALIDAD DE AIRE', 'MONITOREO CO', 'EXTRACCION CO'] },

    // 07. Telecomunicaciones y Control (BMS)
    { name: 'Telecomunicaciones', code: 'TEL', patterns: ['TELECOMUNICACIONES', 'TELECOMUNICATIVO', 'CABLEADO ESTRUCTURADO', 'REDES DE DATOS', 'DATOS'] },
    { name: 'Detección de Incendio', code: 'DET', patterns: ['DETECCION', 'DETECCION DE INCENDIO', 'ALARMA DE INCENDIO', 'DETECCION Y ALARMA'] },
    { name: 'CCTV / Videovigilancia', code: 'VIG', aliases: ['CCTV'], patterns: ['CCTV', 'VIDEOVIGILANCIA', 'CIRCUITO CERRADO'] },
    { name: 'Control de Acceso', code: 'CAC', patterns: ['CONTROL DE ACCESO', 'CITOFONIA', 'INTERCOMUNICACION'] },
    { name: 'BMS / Inmótica', code: 'BMS', patterns: ['BMS', 'INMOTICA', 'DOMOTICA', 'AUTOMATIZACION Y CONTROL', 'AUTOMATIZACION'] },
    { name: 'Audio y Megafonía', code: 'AUD', patterns: ['AUDIO', 'MEGAFONIA', 'SONIDO', 'SONIDO EVACUACION', 'AUDIOVISUAL', 'AV'] },

    // 08. Especialidades Complementarias
    { name: 'Acústica', code: 'ACU', patterns: ['ACUSTICA', 'ACUSTICO', 'CONTROL DE RUIDO', 'AISLAMIENTO ACUSTICO'] },
    { name: 'Transporte Vertical', code: 'TVE', patterns: ['TRANSPORTE VERTICAL', 'ELEVACION', 'ASCENSORES', 'ESCALERAS MECANICAS'] },
    { name: 'Fachadas', code: 'FAC', patterns: ['FACHADAS', 'FACHADA', 'FACHADISMO', 'ENVOLVENTE', 'ENVOLVENTE TERMICA'] },
    { name: 'Impermeabilización', code: 'IMP', patterns: ['IMPERMEABILIZACION', 'CUBIERTAS', 'AISLAMIENTO HIDROFUGO'] },
    { name: 'Manejo de Residuos', code: 'BAS', patterns: ['BASURAS', 'RESIDUOS', 'RESIDUOS SOLIDOS', 'CHUTE', 'CUARTO DE ACOPIO'] },
    { name: 'Tránsito y Vías', code: 'VIA', patterns: ['VIAL', 'VIALIDAD', 'TRANSITO', 'MOVILIDAD', 'PMT', 'PLAN DE MANEJO DE TRANSITO'] },
    { name: 'Accesibilidad', code: 'ACC', patterns: ['ACCESIBILIDAD', 'ACCESIBILIDAD UNIVERSAL', 'DISENO INCLUSIVO'] },

    // 09. Legal, Licencias y Curaduría
    { name: 'Propiedad Horizontal', code: 'PH', patterns: ['PROPIEDAD HORIZONTAL', 'REGLAMENTO PH', 'PLANOS PH', 'LEY 675'] },
    { name: 'Licencia de Construcción', code: 'CUR', patterns: ['LICENCIA', 'CURADURIA', 'LICENCIA DE CONSTRUCCION', 'PLANO MARCO'] },
    { name: 'Subdivisión', code: 'SBD', aliases: ['SUB'], patterns: ['SUBDIVISION', 'URBANIZACION', 'ENGLOBE', 'DESENGLOBE', 'RELOTEO'] },
    { name: 'Reconocimiento', code: 'REC', patterns: ['RECONOCIMIENTO', 'LEGALIZACION'] },

    // 10. Ambiental, Silvicultura y SST
    { name: 'Gestión Ambiental', code: 'PMA', patterns: ['GESTION AMBIENTAL', 'IMPACTO AMBIENTAL', 'EIA', 'PMA', 'PLAN DE MANEJO AMBIENTAL'] },
    { name: 'Gestión RCD', code: 'RCD', patterns: ['RCD', 'RESIDUOS DE CONSTRUCCION', 'ESCOMBROS'] },
    { name: 'Silvicultura', code: 'SIL', patterns: ['SILVICULTURA', 'INVENTARIO FORESTAL', 'ARBOLADO', 'TALA', 'TRASPLANTE'] },
    { name: 'Seguridad y Salud en Trabajo', code: 'SST', aliases: ['SGSST'], patterns: ['SST', 'SGSST', 'SEGURIDAD Y SALUD EN EL TRABAJO'] },

    // 11. Usos Especiales e Industriales
    { name: 'Gases Medicinales', code: 'GMD', patterns: ['GASES MEDICINALES', 'GAS MEDICINAL'] },
    { name: 'Equipamiento Hospitalario', code: 'HOS', patterns: ['HOSPITALARIO', 'EQUIPAMIENTO MEDICO', 'ARQUITECTURA HOSPITALARIA'] },
    { name: 'Cocinas Industriales', code: 'COC', patterns: ['COCINA INDUSTRIAL', 'COCINAS INDUSTRIALES', 'GASTRONOMIA'] },
    { name: 'Piscinería', code: 'PIS', patterns: ['PISCINERIA', 'PISCINAS', 'FILTRACION PISCINA'] },
    { name: 'Aire Comprimido Industrial', code: 'ACI', patterns: ['AIRE COMPRIMIDO', 'VAPOR INDUSTRIAL'] }
];

function getSpecialtyFromIfcPath(path: string): string {
    if (!path) return 'General';
    const filename = path.split('/').pop() ?? path;
    const cleanFilename = filename.split('?')[0];
    const baseName = cleanFilename.replace(/\.(ifc|frag)$/i, '');

    const norm = baseName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();

    // 1. Exact 3-letter classification code matching (boundaries: start/end, _, -, ., space)
    for (const spec of NORA_SPECIALTIES_CATALOG) {
        const codes = [spec.code, ...(spec.aliases || [])];
        for (const c of codes) {
            const escaped = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const codeRegex = new RegExp(`(?:^|[\\s_\\.\\-])${escaped}(?:[\\s_\\.\\-]|$)`, 'i');
            if (codeRegex.test(norm)) {
                return spec.name;
            }
        }
    }

    // 2. Keyword/phrase pattern matching
    for (const spec of NORA_SPECIALTIES_CATALOG) {
        for (const p of spec.patterns) {
            const pNorm = p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
            if (pNorm.length <= 4) {
                // Short tokens require word boundary matching
                const escaped = pNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const pRegex = new RegExp(`(?:^|[\\s_\\.\\-])${escaped}(?:[\\s_\\.\\-]|$)`, 'i');
                if (pRegex.test(norm)) {
                    return spec.name;
                }
            } else if (norm.includes(pNorm)) {
                return spec.name;
            }
        }
    }

    // 3. ISO 19650 standard naming fallback: parts[3]
    const parts = baseName.split('_');
    const raw = (parts[3] ?? '').trim();
    if (raw) {
        const rawUpper = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
        for (const spec of NORA_SPECIALTIES_CATALOG) {
            const codes = [spec.code, ...(spec.aliases || [])];
            if (codes.includes(rawUpper)) {
                return spec.name;
            }
        }
        if (rawUpper === 'DESAGUES' || rawUpper === 'DESAGUE') return 'Sanitario';
        return raw;
    }

    return 'General';
}

function isNonPhysicalIfcEntity(categoryOrType: string): boolean {
    if (!categoryOrType) return false;
    const cat = categoryOrType.toUpperCase().trim();
    return (
        cat === 'IFCPROJECT' ||
        cat === 'IFCSITE' ||
        cat === 'IFCBUILDING' ||
        cat === 'IFCBUILDINGSTOREY' ||
        cat.endsWith('TYPE') ||
        cat.endsWith('STYLE') ||
        cat.startsWith('IFCREL') ||
        cat.startsWith('IFCPROPERTY') ||
        cat.startsWith('IFCMATERIAL') ||
        cat.startsWith('IFCPRESENTATION') ||
        cat.startsWith('IFCORGANIZATION') ||
        cat.startsWith('IFCPERSON') ||
        cat.startsWith('IFCAPPLICATION') ||
        cat.startsWith('IFCOWNERHISTORY')
    );
}


// Configure Fragments Manager (Culling, etc.)
// Offload heavy tasks to worker if possible (FragmentsManager has internal workers for geometry)
// Note: We are not setting up a separate Fragments worker URL here as we are loading IFCs directly mostly,
// but if we were loading .frag files we would need it. 
// However, the tutorial mentions initializing FragmentsManager with a worker.
// Since we are primarily loading IFCs which *become* fragments, the IfcLoader handles the conversion.

// Enable culling for performance
// const culler = components.get(OBC.Cullers).create(world);
// culler.threshold = 10; // Threshold for culling

// world.camera.controls.addEventListener('sleep', () => {
//    culler.needsUpdate = true;
// });

// Track loaded models
// Key: path, Value: FragmentsGroup (the model)
const loadedModels = new Map<string, any>();
const projectLinksBar = document.getElementById('project-links-bar') as HTMLElement | null;

function updateProjectLinksBarVisibility() {
    if (!projectLinksBar) return;
    let hasVisible = false;
    for (const model of loadedModels.values()) {
        if (model?.object?.visible !== false) {
            hasVisible = true;
            break;
        }
    }
    if (hasVisible) {
        const currentSearch = window.location.search;
        if (currentSearch) {
            const links = projectLinksBar.querySelectorAll('a');
            links.forEach(link => {
                try {
                    const hrefAttr = link.getAttribute('href') || '';
                    if (hrefAttr) {
                        const url = new URL(hrefAttr, window.location.origin);
                        const searchParams = new URLSearchParams(currentSearch);
                        searchParams.forEach((value, key) => {
                            url.searchParams.set(key, value);
                        });
                        link.setAttribute('href', url.toString());
                    }
                } catch (e) {
                    console.error('[LinksBar] Error updating link URL:', e);
                }
            });
        }
        projectLinksBar.style.display = 'flex';
    } else {
        projectLinksBar.style.display = 'none';
    }
}

let propertiesTableElement: HTMLElement | null = null;

// Helper to log to screen
function logToScreen(msg: string, isError = false) {
    if (isError) console.error(msg);
    else console.log(msg);

    try {
        const isEmbed = window.location.search.includes('embed=true') || (window !== window.parent);
        if (isEmbed) {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'NORA_VIEWER_STATUS', text: msg, isError }, '*');
            } else {
                let hud = document.getElementById('nora-embed-hud');
                if (!hud) {
                    hud = document.createElement('div');
                    hud.id = 'nora-embed-hud';
                    hud.style.cssText = 'position:fixed; bottom:8px; left:8px; z-index:999999; font-family:Segoe UI, sans-serif; font-size:11px; padding:4px 10px; border-radius:6px; pointer-events:none; transition:all 0.3s ease; box-shadow:0 4px 12px rgba(0,0,0,0.5); max-width:90vw; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
                    document.body.appendChild(hud);
                }
                hud.style.background = isError ? 'rgba(220, 38, 38, 0.92)' : 'rgba(15, 23, 42, 0.88)';
                hud.style.color = isError ? '#ffffff' : '#38bdf8';
                hud.style.border = isError ? '1px solid #ef4444' : '1px solid rgba(56, 189, 248, 0.4)';
                hud.innerText = (isError ? '⚠️ ' : '⚡ ') + msg;
                hud.style.opacity = '1';

                if (!isError && (msg.includes('completado') || msg.includes('Cargado') || msg.includes('listo') || msg.includes('análisis') || msg.includes('Mallas:'))) {
                    setTimeout(() => { if (hud) hud.style.opacity = '0.35'; }, 6000);
                }
            }
        }
    } catch (_) {}
}

/**
 * Genera geometría de bordes en memoria para permitir Snapping si el archivo original no los tiene.
 * Cumple con los requisitos:
 * - No sobrescribe el archivo original (todo es en memoria).
 * - Mantiene la integridad de los datos (vincula al fragmento original).
 */
export function ensureModelEdges(model: any) {
    if (!model || !model.items) return;
    // DISABLE EDGES GENERATION - It was creating invalid InstancedMesh with EdgesGeometry (Lines)
    // which causes rendering issues and potentially blocks the raycaster.
    // Snapping is now handled dynamically in getIntersection via Triangle Analysis.
    console.log(`[DEBUG] Skipped static edge generation for ${model.uuid} (using dynamic snapping)`);
}

// --- IndexedDB Helper for Local Models Persistence (21-day sliding TTL) ---
const DB_NAME = `VSR_IFCA_Storage_${PROJECT_RUNTIME_KEY}`;
const STORE_NAME = 'models';
const CACHE_TTL_DAYS = 21;
const CACHE_TTL_MS = CACHE_TTL_DAYS * 24 * 60 * 60 * 1000; // 21 días (se renueva al volver a abrir y se borra si vence)
let _dbPromise: Promise<IDBDatabase> | null = null;

function getSharedFileCache(): any {
    return (window as any).NoraFileCache || null;
}

function toSharedCacheKey(key: string): string {
    return key.startsWith('drive:') ? `3d:${key}` : `3d:${PROJECT_RUNTIME_KEY}:${key}`;
}

function getDB(): Promise<IDBDatabase> {
    if (!_dbPromise) {
        _dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
    return _dbPromise;
}

async function deleteFromLegacyIndexedDB(key: string) {
    try {
        const db = await getDB();
        await new Promise<void>((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    } catch (_) {}
}

async function saveToIndexedDB(key: string, data: ArrayBuffer) {
    const shared = getSharedFileCache();
    if (shared && typeof shared.set === 'function') {
        try {
            const ok = await shared.set(toSharedCacheKey(key), data, {
                name: key,
                kind: key.includes('json') ? 'json' : 'frag',
                projectId: PROJECT_RUNTIME_KEY
            });
            if (ok) return;
        } catch (e) {
            console.warn('[NoraFileCache] fallback to local IDB:', e);
        }
    }

    try {
        const db = await getDB();
        const now = Date.now();
        const entry = {
            data: data,
            ts: now,
            lastAccessedAt: now,
            expiresAt: now + CACHE_TTL_MS
        };
        return new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const req = store.put(entry, key);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    } catch (e) {
        console.warn('IndexedDB save failed:', e);
    }
}

async function loadFromIndexedDB(key: string): Promise<ArrayBuffer | undefined> {
    const params = new URLSearchParams(window.location.search);
    const forceNoCache = params.get('nocache') === 'true' || params.get('cache') === 'false';
    if (forceNoCache) return undefined;

    // 1. Buscar en el motor unificado de caché 21 días (renueva automáticamente por otros 21 días si existe, o borra si venció)
    const shared = getSharedFileCache();
    if (shared && typeof shared.getBuffer === 'function') {
        try {
            const sharedBuf = await shared.getBuffer(toSharedCacheKey(key));
            if (sharedBuf && sharedBuf.byteLength > 0) {
                return sharedBuf;
            }
        } catch (e) {
            console.warn('[NoraFileCache] read failed:', e);
        }
    }

    // 2. Compatibilidad y migración desde almacenamiento legado por proyecto (también con vigencia deslizable de 21 días)
    try {
        const db = await getDB();
        const res: any = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });

        if (!res) return undefined;

        const now = Date.now();
        if (res instanceof ArrayBuffer) {
            // Entrada legada sin timestamp: migrar con vigencia de 21 días
            saveToIndexedDB(key, res).then(() => {
                if (shared) deleteFromLegacyIndexedDB(key);
            }).catch(() => {});
            return res;
        }

        if (res && typeof res === 'object' && res.data instanceof ArrayBuffer) {
            const refTs = res.lastAccessedAt || res.ts || 0;
            const expiresAt = typeof res.expiresAt === 'number' ? res.expiresAt : (refTs + CACHE_TTL_MS);

            if (now > expiresAt) {
                console.log(`[Cache 21d] Modelo expirado (>21 días sin abrir), borrando: ${key}`);
                await deleteFromLegacyIndexedDB(key);
                return undefined;
            }

            // Renovar vigencia por otros 21 días al volver a abrir
            if (shared && typeof shared.set === 'function') {
                shared.set(toSharedCacheKey(key), res.data, {
                    name: key,
                    kind: key.includes('json') ? 'json' : 'frag',
                    projectId: PROJECT_RUNTIME_KEY
                }).then((ok: boolean) => {
                    if (ok) deleteFromLegacyIndexedDB(key);
                }).catch(() => {});
            } else {
                const renewed = {
                    data: res.data,
                    ts: now,
                    lastAccessedAt: now,
                    expiresAt: now + CACHE_TTL_MS
                };
                try {
                    const wtx = db.transaction(STORE_NAME, 'readwrite');
                    wtx.objectStore(STORE_NAME).put(renewed, key);
                } catch (_) {}
            }
            return res.data;
        }

        return undefined;
    } catch (e) {
        console.warn('IndexedDB load failed:', e);
        return undefined;
    }
}

async function purgeExpiredModelCache() {
    const shared = getSharedFileCache();
    if (shared && typeof shared.purgeExpired === 'function') {
        try { await shared.purgeExpired(); } catch (_) {}
    }

    try {
        const db = await getDB();
        const now = Date.now();
        await new Promise<void>((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const req = store.openCursor();
            let removed = 0;
            req.onsuccess = (ev) => {
                const cursor = (ev.target as IDBRequest<IDBCursorWithValue | null>).result;
                if (!cursor) return;
                const val = cursor.value;
                if (val && typeof val === 'object' && !(val instanceof ArrayBuffer)) {
                    const refTs = val.lastAccessedAt || val.ts || 0;
                    const exp = typeof val.expiresAt === 'number' ? val.expiresAt : (refTs + CACHE_TTL_MS);
                    if (now > exp) {
                        cursor.delete();
                        removed++;
                    }
                }
                cursor.continue();
            };
            tx.oncomplete = () => {
                if (removed > 0) {
                    console.log(`[Cache 21d] Purgados ${removed} modelos legados expirados (>21 días).`);
                }
                resolve();
            };
            tx.onerror = () => resolve();
        });
    } catch (_) {}
}

setTimeout(() => {
    purgeExpiredModelCache().catch(() => {});
}, 1500);

async function clearModelCache() {
    const shared = getSharedFileCache();
    if (shared && typeof shared.clear === 'function') {
        try { await shared.clear(); } catch (_) {}
    }
    try {
        const db = await getDB();
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        logToScreen('Búfer y caché local de modelos vaciada correctamente.');
    } catch (e) {
        console.warn('Error clearing IndexedDB cache:', e);
    }
    try {
        await loadModelList(true);
    } catch (e) {
        window.location.reload();
    }
}
(window as any).clearModelCache = clearModelCache;

const cacheClearBtn = document.getElementById('cache-clear-btn');
if (cacheClearBtn) {
    cacheClearBtn.addEventListener('click', () => {
        if (confirm('¿Deseas vaciar el búfer local y recargar el modelo desde el origen?')) {
            clearModelCache();
        }
    });
}


type RemoteModelItem = {
    name: string;
    path: string;
    url?: string;
    driveFragId?: string;
    driveJsonId?: string | null;
};

let loadModelListInFlight: Promise<void> | null = null;
let modelListRefreshTimer: number | null = null;

const loadPublishedModelList = async (): Promise<RemoteModelItem[]> => {
    const response = await fetch(`${baseUrl}models.json`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`models.json error: ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid models.json response');
    return data
        .filter((item: any) => item && String(item.path || '').toLowerCase().endsWith('.frag'))
        .map((item: any) => ({
            name: String(item.name || item.path || '').trim(),
            path: String(item.path || '').trim(),
            url: item.url ? String(item.url) : undefined,
        }));
};

const base64ToBytes = (b64: string): Uint8Array => {
    const normalized = String(b64 || '').replace(/[\r\n\s]/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(normalized);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
};

const concatBytes = (parts: Uint8Array[], totalLen: number) => {
    const out = new Uint8Array(totalLen);
    let off = 0;
    for (const p of parts) {
        out.set(p, off);
        off += p.byteLength;
    }
    return out;
};

const jsonpRequest = async <T,>(url: URL, timeoutMs = 30000): Promise<T> => {
    return await new Promise<T>((resolve, reject) => {
        const cb = `__jsonp_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
        url.searchParams.set('callback', cb);
        const script = document.createElement('script');
        let done = false;

        const cleanup = () => {
            if (done) return;
            done = true;
            try {
                delete (window as any)[cb];
            } catch {
                (window as any)[cb] = undefined;
            }
            if (script.parentNode) script.parentNode.removeChild(script);
        };

        const timer = window.setTimeout(() => {
            cleanup();
            reject(new Error('Tiempo de espera agotado (JSONP)'));
        }, timeoutMs);

        (window as any)[cb] = (data: T) => {
            window.clearTimeout(timer);
            cleanup();
            resolve(data);
        };

        script.onerror = () => {
            window.clearTimeout(timer);
            cleanup();
            reject(new Error('No se pudo cargar el script JSONP'));
        };

        script.src = url.toString();
        document.head.appendChild(script);
    });
};

const jsonpRequestWithRetry = async <T,>(
    url: URL,
    options: { timeoutMs?: number; retries?: number } = {}
): Promise<T> => {
    const timeoutMs = options.timeoutMs ?? 30000;
    const retries = options.retries ?? 3;
    let lastError: any = null;
    for (let attempt = 0; attempt < retries; attempt++) {
        try {
            return await jsonpRequest<T>(url, timeoutMs);
        } catch (err) {
            lastError = err;
            console.warn(`JSONP request attempt ${attempt + 1} failed:`, err);
            if (attempt < retries - 1) {
                await new Promise((resolve) => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
            }
        }
    }
    throw lastError || new Error('JSONP request failed after retries');
};

const shouldUseDriveModels = () => {
    const url = String(DRIVE_MODELS_API_URL || '').trim();
    return !!url && url.startsWith('https://') && url.includes('script.google.com');
};

const driveApiUrl = () => new URL(String(DRIVE_MODELS_API_URL || '').trim());

interface DriveModelItem {
    name: string;
    fragId: string;
    jsonId?: string | null;
    folder?: string;
    ownerEmail?: string;
    ownerName?: string;
    lastUpdated?: string;
}


function updateTopBarProjectBadge(projectName?: string) {
    const badge = document.getElementById('viewer-project-badge');
    const label = document.getElementById('viewer-project-name');
    if (!label) return;
    
    let resolvedName = projectName;
    if (!resolvedName) {
        resolvedName = activeSecurityContext?.activeProject?.name || 
                       activeSecurityContext?.activeProject?.title || 
                       currentParams.get('driveFolderName') || 
                       currentParams.get('projectName') || 
                       currentParams.get('project') || 
                       '';
    }
    if (resolvedName) {
        label.textContent = resolvedName;
        label.setAttribute('title', resolvedName);
        if (badge) badge.style.display = 'inline-flex';
    }
}

const listDriveModels = async (overrideContext?: any, forceRefresh: boolean = false): Promise<DriveModelItem[]> => {
    const secCtx = overrideContext || activeSecurityContext;
    const targetFolderId = extractDriveFolderId(
        secCtx?.activeProject?.dataSources?.driveFolderId ||
        currentParams.get('driveFolderId') ||
        DRIVE_MODELS_FOLDER_ID
    );
    const prj = secCtx?.activeProject?.slug || currentParams.get('project') || '';
    const dfn = secCtx?.activeProject?.dataSources?.driveFolderName || currentParams.get('driveFolderName') || '';
    const scriptUrlStr = secCtx?.activeProject?.dataSources?.driveScriptUrl || currentParams.get('driveScriptUrl') || DRIVE_MODELS_API_URL;

    const url = new URL(String(scriptUrlStr || '').trim());
    url.searchParams.set('action', 'list');
    if (targetFolderId) url.searchParams.set('folderId', targetFolderId);
    if (prj) url.searchParams.set('project', prj);
    if (dfn) url.searchParams.set('driveFolderName', dfn);
    if (forceRefresh) {
        url.searchParams.set('_t', Date.now().toString());
        url.searchParams.set('forceRefresh', 'true');
    }

    let data: { models?: any[]; allModels?: any[] } | null = null;

    // Try POST fetch first (faster and handles large payloads without URL length limits)
    try {
        const resp = await fetch(url.toString(), {
            method: 'POST',
            mode: 'cors',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            cache: forceRefresh ? 'no-store' : 'default',
            body: JSON.stringify({
                action: 'list',
                folderId: targetFolderId,
                driveFolderName: dfn,
                project: prj,
                forceRefresh: forceRefresh,
                _t: Date.now()
            })
        });
        if (resp.ok) {
            data = await resp.json();
        }
    } catch (_e) {
        // Fallback to JSONP if fetch is blocked by CORS/network
    }

    if (!data) {
        data = await jsonpRequest<{ models?: any[]; allModels?: any[] }>(url, 45000);
    }

    const modelsMap = new Map<string, DriveModelItem>();

    // 1. Ingest data.models
    if (Array.isArray(data?.models)) {
        data.models.forEach((m: any) => {
            if (m && m.name && m.fragId) {
                const cleanName = String(m.name).trim();
                const key = cleanName.toLowerCase();
                modelsMap.set(key, {
                    name: cleanName,
                    fragId: String(m.fragId).trim(),
                    jsonId: m.jsonId ? String(m.jsonId).trim() : null,
                    folder: m.folder || '',
                    ownerEmail: m.ownerEmail || '',
                    ownerName: m.ownerName || '',
                    lastUpdated: m.lastUpdated || ''
                });
            }
        });
    }

    // 2. Ingest any .frag models from data.allModels that might have been uploaded separately or paired with RVT
    if (Array.isArray(data?.allModels)) {
        // Build map of JSONs by base name
        const jsonByBase = new Map<string, string>();
        data.allModels.forEach((item: any) => {
            const iname = String(item?.name || '').trim();
            if (iname.toLowerCase().endsWith('.json')) {
                const base = iname.slice(0, -5).toLowerCase().trim();
                const fid = item.fileId || item.id;
                if (fid) jsonByBase.set(base, String(fid).trim());
            }
        });

        data.allModels.forEach((item: any) => {
            const iname = String(item?.name || '').trim();
            const lower = iname.toLowerCase();
            const fid = item?.fileId || item?.id;
            if (fid && lower.endsWith('.frag')) {
                const key = lower;
                if (!modelsMap.has(key)) {
                    const base = lower.slice(0, -5).trim();
                    const jsonId = jsonByBase.get(base) || null;
                    modelsMap.set(key, {
                        name: iname,
                        fragId: String(fid).trim(),
                        jsonId: jsonId,
                        folder: item.folder || '',
                        ownerEmail: item.ownerEmail || '',
                        ownerName: item.ownerName || '',
                        lastUpdated: item.lastUpdated || ''
                    });
                }
            }
        });
    }

    return Array.from(modelsMap.values());
};

const fetchDriveBytesDirect = async (id: string): Promise<Uint8Array | null> => {
    const urls = [
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download`,
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`
    ];
    for (const u of urls) {
        try {
            const res = await fetch(u, { mode: 'cors' });
            if (res.ok) {
                const buf = await res.arrayBuffer();
                if (buf && buf.byteLength > 100) {
                    console.log(`[Drive CDN] Descarga binaria directa exitosa (${(buf.byteLength / 1024 / 1024).toFixed(2)} MB)`);
                    return new Uint8Array(buf);
                }
            }
        } catch (_) {}
    }
    return null;
};

const fetchDriveTextDirect = async (id: string): Promise<string | null> => {
    const urls = [
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download`,
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`
    ];
    for (const u of urls) {
        try {
            const res = await fetch(u, { mode: 'cors' });
            if (res.ok) {
                const buf = await res.arrayBuffer();
                if (buf && buf.byteLength > 0) {
                    const txt = await decompressBufferToText(buf);
                    if (txt && txt.length > 0) {
                        console.log(`[Drive CDN] Descarga JSON directa exitosa (${(buf.byteLength / 1024).toFixed(0)} KB -> ${txt.length} chars)`);
                        return txt;
                    }
                }
            }
        } catch (_) {}
    }
    return null;
};

const fetchDriveBytes = async (id: string): Promise<Uint8Array> => {
    try {
        const direct = await fetchDriveBytesDirect(id);
        if (direct && direct.byteLength > 0) {
            return direct;
        }
    } catch (_) {}
    let limit = 2 * 1024 * 1024;
    let offset = 0;
    let total: number | null = null;
    const parts: Uint8Array[] = [];

    for (; ;) {
        const url = driveApiUrl();
        url.searchParams.set('action', 'chunk');
        url.searchParams.set('id', id);
        url.searchParams.set('offset', String(offset));
        url.searchParams.set('limit', String(limit));

        let payload: { data?: string; total?: number; nextOffset?: number; done?: boolean } | null = null;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                payload = await jsonpRequest(url, 45000);
                lastErr = null;
                break;
            } catch (e) {
                lastErr = e;
                const msg = String((e as any)?.message ?? '');
                const isTimeout = msg.includes('Tiempo de espera agotado (JSONP)');
                if (isTimeout && limit > 256 * 1024) {
                    limit = Math.max(256 * 1024, Math.floor(limit / 2));
                }
                await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            }
        }
        if (!payload) throw (lastErr instanceof Error ? lastErr : new Error('No se pudo descargar chunk (JSONP).'));

        const chunk = payload.data ? base64ToBytes(String(payload.data)) : new Uint8Array(0);
        parts.push(chunk);
        if (typeof payload.total === 'number' && Number.isFinite(payload.total)) total = payload.total;
        offset = typeof payload.nextOffset === 'number' && Number.isFinite(payload.nextOffset) ? payload.nextOffset : offset + chunk.byteLength;
        if (payload.done) break;
        if (chunk.byteLength === 0) break;
        if (total !== null && offset >= total) break;
    }

    const finalTotal = total ?? parts.reduce((a, b) => a + b.byteLength, 0);
    return concatBytes(parts, finalTotal);
};

const fetchDriveText = async (id: string): Promise<string> => {
    try {
        const direct = await fetchDriveTextDirect(id);
        if (direct && direct.length > 0) return direct;
    } catch (_) {}
    const url = driveApiUrl();
    url.searchParams.set('action', 'text');
    url.searchParams.set('id', id);
    const data = await jsonpRequest<{ text?: string }>(url, 45000);
    return String(data?.text ?? '');
};

const loadDriveFragBuffer = async (fragId: string): Promise<ArrayBuffer> => {
    const dbKey = `drive:frag:${fragId}`;
    try {
        const cached = await loadFromIndexedDB(dbKey);
        if (cached && cached.byteLength > 100) {
            logToScreen(`Geometría desde caché local · renovado por 21 días (${(cached.byteLength / 1024 / 1024).toFixed(2)} MB)`);
            return cached;
        }
    } catch (e) {
        console.warn('[IDB] Error leyendo caché:', e);
    }

    logToScreen(`Descargando modelo 3D (${fragId})...`);
    const bytes = await fetchDriveBytes(fragId);
    if (!bytes || bytes.byteLength === 0) {
        throw new Error(`Descarga vacía para fragId: ${fragId}`);
    }
    logToScreen(`Descarga completada (${(bytes.byteLength / 1024 / 1024).toFixed(2)} MB). Procesando...`);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    try {
        await saveToIndexedDB(dbKey, buffer);
    } catch (_) {}
    return buffer;
};

const loadDriveJsonProps = async (jsonId: string): Promise<any | null> => {
    const dbKey = `drive:json:${jsonId}`;
    const cached = await loadFromIndexedDB(dbKey);
    if (cached && cached.byteLength > 0) {
        try {
            const text = await decompressBufferToText(cached);
            const res = await parseAndNormalizeModelJson(text);
            console.log(`[JsonWorker] Caché JSON (GZIP/UTF-8) procesado en ${res.durationMs}ms (${res.totalKeys} claves, worker=${res.usedWorker})`);
            return res.properties;
        } catch {
            return null;
        }
    }
    const text = await fetchDriveText(jsonId);
    if (!text) return null;
    try {
        // Comprimir con GZIP nativo (~85-92% menos espacio) antes de guardar en caché de 21 días en segundo plano
        compressTextGzip(text)
            .then((gzBuf) => saveToIndexedDB(dbKey, gzBuf))
            .catch(() => {});

        const res = await parseAndNormalizeModelJson(text);
        console.log(`[JsonWorker] Drive JSON procesado en ${res.durationMs}ms (${res.totalKeys} claves, worker=${res.usedWorker})`);
        return res.properties;
    } catch {
        return null;
    }
};

// --- Compact Pre-Resolved Model Index Cache (21-day GZIP IndexedDB -> < 25ms 2nd open) ---
const loadCachedModelIndex = async (cacheKey: string): Promise<Map<number, CompactModelCacheEntry> | null> => {
    if (!cacheKey) return null;
    try {
        const buf = await loadFromIndexedDB(cacheKey);
        if (!buf || buf.byteLength < 10) return null;
        const text = await decompressBufferToText(buf);
        const snap = JSON.parse(text);
        const map = deserializeCompactModelIndex(snap);
        return map.size > 0 ? map : null;
    } catch (err) {
        console.warn('[CompactIndex] Cache read error:', err);
        return null;
    }
};

const saveCachedModelIndex = async (cacheKey: string, entries: Map<number, CompactModelCacheEntry>) => {
    if (!cacheKey || !entries || entries.size === 0) return;
    try {
        const snap = serializeCompactModelIndex(entries);
        const gzBuf = await compressTextGzip(JSON.stringify(snap));
        await saveToIndexedDB(cacheKey, gzBuf);
        console.log(`[CompactIndex] Índice pre-clasificado guardado (${entries.size} elem, ${(gzBuf.byteLength / 1024).toFixed(1)} KB GZIP, vigencia 21 días).`);
    } catch (err) {
        console.warn('[CompactIndex] Cache write error:', err);
    }
};

let _classificationUiTimer: number | null = null;
const scheduleClassificationUIUpdate = (delayMs = 80) => {
    if (_classificationUiTimer !== null) window.clearTimeout(_classificationUiTimer);
    _classificationUiTimer = window.setTimeout(() => {
        _classificationUiTimer = null;
        updateClassificationUI().catch(() => {});
    }, delayMs);
};

const setBackgroundIndexingStatus = (text: string | null) => {
    let badge = document.getElementById('nora-bg-indexing-pill');
    if (!text) {
        if (badge) badge.remove();
        return;
    }
    if (!badge) {
        badge = document.createElement('div');
        badge.id = 'nora-bg-indexing-pill';
        badge.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:9999;background:rgba(15,23,42,0.92);color:#e2e8f0;border:1px solid rgba(56,189,248,0.45);padding:7px 12px;border-radius:10px;font-size:11px;font-weight:700;display:flex;align-items:center;gap:8px;box-shadow:0 8px 24px rgba(0,0,0,0.35);pointer-events:none;backdrop-filter:blur(6px);';
        document.body.appendChild(badge);
    }
    badge.innerHTML = `<span style="width:10px;height:10px;border:2px solid #38bdf8;border-top-color:transparent;border-radius:50%;display:inline-block;animation:spin 0.8s linear infinite;"></span><span>${text}</span>`;
};

const yieldToMain = () => new Promise<void>(resolve => {
    if (typeof requestAnimationFrame !== 'undefined') {
        requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
        setTimeout(resolve, 0);
    }
});

/**
 * JSON exports are normally indexed by IFC ExpressID, whereas Fragments v3
 * addresses picked geometry by localId.  Keep the original index (relations
 * can still refer to ExpressIDs) and add aliases indexed by the localId.
 * GUID is the stable join key between the two formats.
 */
const attachExternalPropertiesToLocalIds = async (model: any, externalProperties: any) => {
    if (!externalProperties || typeof externalProperties !== 'object' || Array.isArray(externalProperties)) {
        return { properties: externalProperties, matched: 0, localIds: 0 };
    }

    const unwrapValue = (value: any): any => (
        value && typeof value === 'object' && 'value' in value ? value.value : value
    );
    const getGuid = (entity: any): string | null => {
        if (!entity || typeof entity !== 'object') return null;
        const raw = entity.GlobalId ?? entity.GlobalID ?? entity.globalId ?? entity.guid ?? entity.Guid ?? entity.GUID;
        const value = unwrapValue(raw);
        return value === undefined || value === null || String(value).trim() === '' ? null : String(value).trim();
    };
    const getTag = (entity: any): string | null => {
        if (!entity || typeof entity !== 'object') return null;
        const raw = entity.Tag ?? entity.tag ?? entity.TAG;
        const value = unwrapValue(raw);
        return value === undefined || value === null || String(value).trim() === '' ? null : String(value).trim();
    };
    const getName = (entity: any): string | null => {
        if (!entity || typeof entity !== 'object') return null;
        const raw = entity.Name ?? entity.name;
        const value = unwrapValue(raw);
        return value === undefined || value === null || String(value).trim() === '' ? null : String(value).trim();
    };

    const properties = externalProperties;
    const propertiesByGuid = new Map<string, any>();
    const propertiesByTag = new Map<string, any>();
    const propertiesByName = new Map<string, any>();
    const stairParentsByTag = new Map<string, any>();
    let firstStairParent: any = null;

    const entries = Object.entries(externalProperties);
    for (let idx = 0; idx < entries.length; idx++) {
        const [key, entity] = entries[idx] as [string, any];
        if (!entity || typeof entity !== 'object') continue;

        // Fast path: si el Web Worker ya normalizó las propiedades en 1 pasada O(N), omitir el BFS getValGlobal (ahorra segundos de congelamiento)
        if (!entity.__noraNormalized) {
            const clasifVal = getValGlobal(entity, 'CLASIFICACIÓN', 'CLASIFICACION', 'CLASIFICACIÃ"N', 'CLASIFICACIÃ“N', 'Clasificación', 'Clasificacion', 'classification');
            if (clasifVal) {
                entity['CLASIFICACIÓN'] = clasifVal;
                entity['CLASIFICACION'] = clasifVal;
                entity['classification'] = clasifVal;
            }
            const lvlVal = getValGlobal(entity, 'NIVEL INTEGRADO', 'Nivel Integrado', 'nivel integrado', 'Nivel', 'nivel', 'NIVEL', 'Level', 'level', 'LEVEL', 'Storey', 'storey', 'Piso', 'piso', 'Planta', 'planta');
            if (lvlVal) {
                entity['NIVEL INTEGRADO'] = lvlVal;
                entity['level'] = lvlVal;
            }
            const matVal = getValGlobal(entity, 'MATERIAL INTEGRADO', 'Material Integrado', 'material integrado', 'MATERIAL_INTEGRADO', 'material_integrado');
            if (matVal) {
                entity['MATERIAL INTEGRADO'] = matVal;
                entity['material'] = matVal;
            }
            const nmVal = getValGlobal(entity, 'NOMBRE INTEGRADO', 'Nombre Integrado', 'nombre integrado', 'NOMBRE_INTEGRADO', 'nombre_integrado');
            if (nmVal) {
                entity['NOMBRE INTEGRADO'] = nmVal;
            }
            const areaVal = getValGlobal(entity, 'AREA INTEGRADO', 'ÁREA INTEGRADO', 'Area Integrado', 'Área Integrado', 'area integrado', 'área integrado', 'AREA_INTEGRADO', 'ÁREA_INTEGRADO');
            if (areaVal) {
                entity['AREA INTEGRADO'] = areaVal;
            }
            const volVal = getValGlobal(entity, 'VOLUMEN INTEGRADO', 'Volumen Integrado', 'volumen integrado', 'VOLUMEN_INTEGRADO', 'volumen_integrado');
            if (volVal) {
                entity['VOLUMEN INTEGRADO'] = volVal;
            }
            const lenVal = getValGlobal(entity, 'LONGITUD INTEGRADO', 'Longitud Integrado', 'longitud integrado', 'LONGITUD_INTEGRADO', 'longitud_integrado');
            if (lenVal) {
                entity['LONGITUD INTEGRADO'] = lenVal;
            }
            entity.__noraNormalized = true;
        }

        const guid = getGuid(entity);
        if (guid && !propertiesByGuid.has(guid)) propertiesByGuid.set(guid, entity);
        const tag = getTag(entity);
        if (tag && !propertiesByTag.has(tag)) propertiesByTag.set(tag, entity);
        const name = getName(entity);
        if (name && !propertiesByName.has(name)) propertiesByName.set(name, entity);

        // Pre-indexar escaleras padre en O(1) para evitar escaneos O(N²) en classifyModel y extractAllElementsGlobal
        const catUpper = String(entity._category || entity.type || entity.ifcType || '').toUpperCase();
        if (catUpper === 'IFCSTAIR') {
            if (!firstStairParent) firstStairParent = entity;
            if (tag && !stairParentsByTag.has(tag)) stairParentsByTag.set(tag, entity);
            if (key && !stairParentsByTag.has(key)) stairParentsByTag.set(key, entity);
        }

        // Ceder el hilo cada 2.500 entidades para que nunca se congele la UI ni el navegador
        if ((idx & 2047) === 2047) {
            await yieldToMain();
        }
    }

    model._propertiesByGuid = propertiesByGuid;
    model._propertiesByTag = propertiesByTag;
    model._propertiesByName = propertiesByName;
    model._stairParentsByTag = stairParentsByTag;
    model._firstStairParent = firstStairParent;

    try {
        let localIds: number[] = [];
        if (typeof model.getItemsIdsWithGeometry === 'function') {
            try { localIds = await model.getItemsIdsWithGeometry(); } catch {}
        }
        if ((!localIds || localIds.length === 0) && typeof model.getLocalIds === 'function') {
            try { localIds = await model.getLocalIds(); } catch {}
        }

        if (!localIds || localIds.length === 0) {
            return { properties, matched: 0, localIds: 0 };
        }

        const modelUUID = model.uuid || '';
        let matched = 0;
        const CHUNK = 2500;
        for (let i = 0; i < localIds.length; i += CHUNK) {
            const chunk = localIds.slice(i, i + CHUNK);
            try {
                const res = await fragments.getData(
                    { [modelUUID]: chunk } as any,
                    { attributesDefault: true } as any
                );
                const items: any[] = (res as any)[modelUUID] || (res ? Object.values(res)[0] as any : []) || [];
                items.forEach((raw: any, idx: number) => {
                    const localId = chunk[idx];
                    if (localId === undefined) return;
                    const attrs = raw?.data || raw?.attributes || raw || {};
                    const tag = String(attrs.Tag?.value ?? attrs.Tag ?? '').trim();
                    const guid = String(attrs.GlobalId?.value ?? attrs.GlobalId ?? attrs._guid?.value ?? attrs._guid ?? raw.guid ?? '').trim();
                    const name = String(attrs.Name?.value ?? attrs.Name ?? '').trim();

                    const entity = (tag && propertiesByTag.get(tag)) ||
                                   (guid && propertiesByGuid.get(guid)) ||
                                   properties[String(localId)] ||
                                   (name && propertiesByName.get(name));

                    if (entity) {
                        entity.localId = localId;
                        properties[String(localId)] = entity;
                        properties[localId] = entity;
                        matched++;
                    }
                });
            } catch (chunkErr) {
                console.warn('[JSON bridge] chunk error:', chunkErr);
            }
            await yieldToMain();
        }

        return { properties, matched, localIds: localIds.length };
    } catch (error) {
        console.warn('[JSON bridge] Could not map external properties to fragment localIds:', error);
        return { properties, matched: 0, localIds: 0 };
    }
};


// --- Model Loading Logic ---

async function loadModel(
    url: string,
    path: string,
    options?: {
        propertiesUrl?: string;
        propertiesJson?: any | null;
        sourceUrl?: string;
        deferProperties?: boolean;
        propertiesPromise?: Promise<any | null>;
        cachedIndexPromise?: Promise<Map<number, CompactModelCacheEntry> | null>;
        indexCacheKey?: string;
    }
) {
    resetFilters();
    const urlParams = new URLSearchParams(window.location.search);
    const isEmbedMode = urlParams.get('embed') === 'true' || window !== window.parent;
    
    // Security check
    if (!activeSecurityContext && !isEmbedMode) {
        const project = urlParams.get('project') || '';
        const companyId = urlParams.get('empresa') || '';
        try {
            activeSecurityContext = await loadSecurityContext(project, companyId);
        } catch (se) {
            console.warn('Error loading security context in loadModel:', se);
        }
    }
    
    if (activeSecurityContext && !isEmbedMode) {
        const fname = path.split('/').pop() || path;
        let fid = '';
        if (options?.sourceUrl && options.sourceUrl.startsWith('drive://')) {
            try {
                const urlObj = new URL(options.sourceUrl);
                fid = urlObj.hostname;
            } catch (e) {
                const matchDrive = options.sourceUrl.match(/drive:\/\/([^?]+)/);
                if (matchDrive) fid = decodeURIComponent(matchDrive[1]);
            }
        }
        
        const match = activeSecurityContext.statusMap?.[fid] || activeSecurityContext.statusMap?.[fname.toLowerCase()] || null;
        const fileObj = {
            name: fname,
            filename: fname,
            fileId: fid || undefined,
            status: match?.status || 'EN_PROGRESO',
            changedBy: match?.changedBy || 'UNASSIGNED',
            changedByEmail: match?.changedByEmail || 'unassigned@nora.cde',
            folder: fname
        };
        
        const params = new URLSearchParams(window.location.search);
        const companyId = params.get('empresa') || '';
        
        const authorized = isUserAuthorizedForFile(
            activeSecurityContext.currentUser,
            fileObj,
            activeSecurityContext.activeProject,
            activeSecurityContext.currentCompany,
            companyId,
            'view'
        );
        
        if (!authorized) {
            const errorMsg = `Acceso denegado al modelo "${fname}": No autorizado para visualizar este archivo.`;
            logToScreen(errorMsg, true);
            throw new Error(errorMsg);
        }
    }

    try {
        let buffer: ArrayBuffer | undefined;
        const cacheKey = `url:frag:${path}`;
        const params = new URLSearchParams(window.location.search);
        const forceNoCache = params.get('nocache') === 'true' || params.get('cache') === 'false';
        if (!forceNoCache && !url.startsWith('blob:')) {
            buffer = await loadFromIndexedDB(cacheKey);
        }

        if (buffer && buffer.byteLength > 0) {
            logToScreen(`Fragment cargado desde búfer local (${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB)`);
        } else {
            logToScreen(`Fetching Fragment: ${url}`);
            const file = await fetch(url);
            if (!file.ok) throw new Error(`Failed to fetch ${url}`);
            buffer = await file.arrayBuffer();
            logToScreen(`Fetched ${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB`);
            if (!url.startsWith('blob:')) {
                saveToIndexedDB(cacheKey, buffer).catch(() => {});
            }
        }

        let data = new Uint8Array(buffer);

        logToScreen(`Fetched ${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB`);

        // Robust compression detection and client-side decompression
        const isGzip = data[0] === 0x1f && data[1] === 0x8b;
        const isZlib = data[0] === 0x78 && (data[1] === 0x9c || data[1] === 0x01 || data[1] === 0xda || data[1] === 0x5e);
        let decompressedData: Uint8Array = data;
        let isRaw = !isGzip && !isZlib;

        if (isGzip && typeof DecompressionStream !== 'undefined') {
            try {
                logToScreen('Descomprimiendo GZIP...');
                const ds = new DecompressionStream('gzip');
                const writer = ds.writable.getWriter();
                writer.write(data);
                writer.close();
                const ab = await new Response(ds.readable).arrayBuffer();
                decompressedData = new Uint8Array(ab);
                isRaw = true;
                logToScreen(`GZIP descomprimido: ${(decompressedData.byteLength / 1024 / 1024).toFixed(2)} MB`);
            } catch (decErr) {
                console.warn('GZIP manual decompression error, will fallback to worker:', decErr);
            }
        } else if (isZlib && typeof DecompressionStream !== 'undefined') {
            try {
                logToScreen('Descomprimiendo ZLIB...');
                const ds = new DecompressionStream('deflate');
                const writer = ds.writable.getWriter();
                writer.write(data);
                writer.close();
                const ab = await new Response(ds.readable).arrayBuffer();
                decompressedData = new Uint8Array(ab);
                isRaw = true;
                logToScreen(`ZLIB descomprimido: ${(decompressedData.byteLength / 1024 / 1024).toFixed(2)} MB`);
            } catch (decErr) {
                console.warn('ZLIB manual decompression error, will fallback to worker:', decErr);
            }
        }

        let model;
        logToScreen(`Procesando geometría 3D (${isRaw ? 'RAW' : 'COMPRIMIDO'})...`);
        try {
            model = await fragments.core.load(decompressedData, { 
                modelId: path, 
                raw: isRaw,
                camera: world?.camera?.three 
            });
        } catch (loadErr) {
            console.warn('Primary load failed, attempting fallback with worker decompressor...', loadErr);
            try {
                model = await fragments.core.load(data, { 
                    modelId: path, 
                    raw: false,
                    camera: world?.camera?.three 
                });
            } catch (fallbackErr) {
                throw loadErr;
            }
        }

        if (!model) throw new Error('Model failed to load (undefined result)');

        // EXPLICIT REGISTRATION: Ensure model is in fragments.groups
        // Some versions of FragmentsManager might not auto-add if loaded via core.load
        if (fragments.groups instanceof Map) {
            fragments.groups.set(model.uuid, model);
        } else if (fragments.groups) {
            (fragments.groups as any)[model.uuid] = model;
        }

        (model as any).name = path.split('/').pop() || 'Model';
        // Store URL for state persistence
        if (!model.userData) model.userData = {};
        model.userData.url = (options && options.sourceUrl) ? options.sourceUrl : url;
        console.log(`[Viewpoints] Registered model URL for persistence: ${model.uuid} -> ${model.userData.url}`);

        // FORCE UUID to match the path (which is the key in fragments.list)
        // This ensures the highlighter and classifier can find the model
        if (model.uuid !== path) {
            model.uuid = path;
            console.log(`[DEBUG] Forced model UUID to match path: ${model.uuid}`);
        }

        model.useCamera(world.camera.three);

        world.scene.three.add(model.object);

        // CRITICAL: Register meshes for OBC.Raycasters + enable frustum culling in a single pass
        let checkedMeshes = 0;
        let hasNormals = false;
        model.object.traverse((child: any) => {
            if (child.isMesh) {
                checkedMeshes++;
                child.frustumCulled = true;
                world.meshes.add(child);
                if (components.meshes && Array.isArray(components.meshes)) {
                    components.meshes.push(child);
                }
                if (!hasNormals && child.geometry?.attributes?.normal) hasNormals = true;
            }
        });

        applyAdaptiveGpuQuality(false);
        await fragments.core.update(true);

        if (hasNormals) {
            logToScreen(`Model ready (${checkedMeshes} meshes, frustum culling active).`);
        } else {
            logToScreen(`Model ready (${checkedMeshes} meshes, normals missing).`, true);
        }

        // Generate Edges (Snaps) for the model
        // This requires normals which are now present in the new .frag files
        /*
        try {
            // @ts-ignore
            if (OBC.Edges) {
                 // @ts-ignore
                const edges = components.get(OBC.Edges);
                edges.generate(model);
                logToScreen('Edges generated for snapping.');
            }
        } catch (err) {
            console.warn('Could not generate edges:', err);
        }
        */

        loadedModels.set(path, model);
        if (model.uuid) loadedModels.set(model.uuid, model);
        if (model.id) loadedModels.set(model.id, model);
        if (model.modelId) loadedModels.set(model.modelId, model);
        try {
            if (typeof model.getItemsIdsWithGeometry === 'function') {
                const rawGeomIds = await model.getItemsIdsWithGeometry();
                (model as any)._geometryIdsSet = new Set(Array.from(rawGeomIds || []).map(Number));
            }
        } catch (geomCacheErr) {
            console.warn('[GeometryCache] Failed caching geometry IDs:', geomCacheErr);
        }
        updateProjectLinksBarVisibility();

        // Generar bordes para snapping
        ensureModelEdges(model);

        const modelAny = model as any;
        if (options?.indexCacheKey) {
            modelAny._indexCacheKey = options.indexCacheKey;
        }

        // Registrar inmediatamente en fragments.list antes de hidratar propiedades
        if (!fragments.list.has(model.uuid)) {
            try { fragments.list.set(model.uuid, model); } catch (_) {}
        }

        // MODO "3D PRIMERO" (No bloqueante): mostrar el modelo 3D de inmediato y cargar propiedades/clasificación en segundo plano
        if (options?.deferProperties) {
            applyAdaptiveGpuQuality(false);
            if (getVisibleFederatedModelCount() <= 1) {
                const bbox = new THREE.Box3();
                if ((model as any).box && !(model as any).box.isEmpty()) {
                    bbox.copy((model as any).box);
                } else {
                    bbox.setFromObject(model.object);
                }
                const sphere = new THREE.Sphere();
                bbox.getBoundingSphere(sphere);
                if (sphere.radius > 0.1) {
                    world.camera.controls.fitToSphere(sphere, true);
                }
            }

            const modelDisplayName = String((model as any).name || path.split('/').pop() || 'Modelo');
            const bgHydration = (async () => {
                setBackgroundIndexingStatus(`Indexando ${modelDisplayName}...`);
                try {
                    let hydratedFromCache = false;
                    if (options.cachedIndexPromise) {
                        const cachedMap = await options.cachedIndexPromise.catch(() => null);
                        if (cachedMap && cachedMap.size > 0) {
                            await hydrateModelFromCachedIndex(model, cachedMap);
                            hydratedFromCache = true;
                        }
                    }

                    const jsonProps = options.propertiesPromise
                        ? await options.propertiesPromise.catch(() => null)
                        : (options.propertiesJson || null);

                    if (jsonProps && typeof jsonProps === 'object' && Object.keys(jsonProps).length > 0) {
                        const mapped = await attachExternalPropertiesToLocalIds(model, jsonProps);
                        modelAny.properties = mapped.properties;
                        if (!hydratedFromCache) {
                            await classifyModel(model);
                            scheduleClassificationUIUpdate(40);
                        }
                    } else if (!hydratedFromCache) {
                        // Fallback si no hay JSON externo
                        await classifyModel(model);
                        scheduleClassificationUIUpdate(40);
                    }
                } catch (bgErr) {
                    console.warn('[3D-First] Error hidratando propiedades en segundo plano:', bgErr);
                } finally {
                    setBackgroundIndexingStatus(null);
                    requestOnDemandRender();
                }
            })();
            modelAny._hydrationPromise = bgHydration;
            logToScreen(`⚡ Modelo 3D listo (${checkedMeshes} mallas). Propiedades hidratándose en segundo plano.`);
            return model;
        }

        // Debug: Check properties structure deeply
        let hasProps = modelAny.properties && Object.keys(modelAny.properties).length > 0;

        // Check data safely (Map or Object)
        let hasData = false;
        if (modelAny.data) {
            if (modelAny.data instanceof Map) hasData = modelAny.data.size > 0;
            else hasData = Object.keys(modelAny.data).length > 0;
        }

        logToScreen(`Model loaded. Properties: ${hasProps}, Data: ${hasData}`);
        console.log('[DEBUG] Model Keys:', Object.keys(modelAny));

        if (options && options.propertiesJson && typeof options.propertiesJson === 'object') {
            try {
                const keys = Object.keys(options.propertiesJson);
                if (keys.length > 0) {
                    const mapped = await attachExternalPropertiesToLocalIds(model, options.propertiesJson);
                    modelAny.properties = mapped.properties;
                    hasProps = true;
                    logToScreen(`Propiedades vinculadas (${keys.length} items; ${mapped.matched} enlazados).`);
                }
            } catch {
            }
        } else if ((options && options.propertiesUrl) || !url.startsWith('blob:')) {
            const jsonPath = (options && options.propertiesUrl) ? options.propertiesUrl : url.replace(/\.frag$/i, '.json');
            try {
                logToScreen(`Checking for external properties at ${jsonPath}...`);
                const response = await fetch(jsonPath);
                if (response.ok) {
                    const rawText = await response.text();
                    const workerRes = await parseAndNormalizeModelJson(rawText);
                    const jsonProps = workerRes.properties;
                    if (jsonProps && Object.keys(jsonProps).length > 0) {
                        const mapped = await attachExternalPropertiesToLocalIds(model, jsonProps);
                        modelAny.properties = mapped.properties;
                        hasProps = true;
                        logToScreen(`Loaded external properties from JSON (${Object.keys(jsonProps).length} items; ${mapped.matched} linked to fragment localIds).`);
                    }
                } else {
                    if (!hasProps) logToScreen(`Properties file not found at ${jsonPath} (Status: ${response.status}).`);
                }
            } catch (err) {
                console.error('Error fetching properties JSON:', err);
                if (!hasProps) logToScreen(`Error loading external properties.`, true);
            }
        }

        // Ensure model.types is populated from properties if missing
        if ((!modelAny.types || Object.keys(modelAny.types).length === 0) && hasProps) {
            logToScreen('Reconstructing model.types from properties...');
            modelAny.types = {};
            let typeCount = 0;
            for (const id in modelAny.properties) {
                const prop = modelAny.properties[id];
                if (prop && prop.type) {
                    const typeId = prop.type;
                    if (!modelAny.types[typeId]) modelAny.types[typeId] = [];
                    modelAny.types[typeId].push(Number(id));
                    typeCount++;
                }
            }
            logToScreen(`Reconstructed ${Object.keys(modelAny.types).length} types covering ${typeCount} items.`);
        }

        if (!hasProps) {
            console.warn('[DEBUG] Model has no properties attached! attempting to check data...');

            // FALLBACK PROPERTIES GENERATION
            if (!modelAny.properties || Object.keys(modelAny.properties).length === 0) {
                try {
                    logToScreen('Generating dummy properties for missing metadata...');
                    const ids = await model.getItemsIdsWithGeometry();
                    const dummyProperties: Record<string, any> = {};

                    for (const id of ids) {
                        dummyProperties[id] = {
                            expressID: id,
                            type: 4065, // IFCBUILDINGELEMENTPROXY (Unknown)
                            GlobalId: { type: 1, value: `generated-${id}` },
                            Name: { type: 1, value: `Element ${id}` },
                        };
                    }
                    modelAny.properties = dummyProperties;
                    hasProps = true;
                    logToScreen(`Generated fallback properties for ${ids.length} items.`);
                } catch (fallbackErr) {
                    logToScreen(`Failed to generate fallback properties: ${fallbackErr}`, true);
                }
            }
        }

        // CRITICAL FIX: Reconstruct model.data if missing
        // This links the ExpressIDs (in properties) to the Geometry (fragments)
        // Without this, the Classifier knows the category exists but can't find the items (Count 0)
        if (!modelAny.data || (modelAny.data instanceof Map && modelAny.data.size === 0)) {
            logToScreen('Reconstructing missing model.data from geometry items...');
            if (!modelAny.data) modelAny.data = new Map();

            // Try to use keyFragments map if available (most reliable for FragmentsGroup)
            let dataReconstructed = false;
            if (modelAny.keyFragments && modelAny.keyFragments instanceof Map && modelAny.keyFragments.size > 0) {
                logToScreen(`Found keyFragments map with ${modelAny.keyFragments.size} entries.`);
                for (const [expressID, fragID] of modelAny.keyFragments.entries()) {
                    modelAny.data.set(Number(expressID), [fragID, Number(expressID)]);
                }
                dataReconstructed = true;
                logToScreen(`Reconstructed model.data from keyFragments.`);
            }

            // Try to find fragments in model.items (Fragments) or model.object (Meshes)
            let fragmentsList: any[] = [];

            if (!dataReconstructed) {
                // Check if model has direct reference to fragments
                // @ts-ignore
                if (model.items && Array.isArray(model.items) && model.items.length > 0) {
                    // @ts-ignore
                    console.log(`[DEBUG] Found ${model.items.length} fragments in model.items`);
                    // @ts-ignore
                    fragmentsList = model.items;
                } else {
                    // Fallback to mesh traversal
                    console.log('[DEBUG] model.items empty or missing, traversing model.object for meshes...');
                    if (model.object) {
                        model.object.traverse((child: any) => {
                            if (child.isMesh) {
                                // Check if this mesh IS a fragment (has ids) or points to one
                                fragmentsList.push(child);
                            }
                        });
                    }

                    // Try looking in _itemsManager if available
                    if (fragmentsList.length === 0 && modelAny._itemsManager && modelAny._itemsManager.list) {
                        console.log('[DEBUG] Trying to recover from _itemsManager...');
                        modelAny._itemsManager.list.forEach((frag: any) => fragmentsList.push(frag));
                    }
                }

                if (fragmentsList.length > 0) {
                    logToScreen(`Found ${fragmentsList.length} fragments/meshes. Scanning for items...`);

                    let totalMapped = 0;

                    for (const frag of fragmentsList) {
                        // Check for items/ids in the fragment
                        let items = frag.items || frag.ids;

                        if (!items && frag.fragment) {
                            items = frag.fragment.items || frag.fragment.ids;
                        }

                        // Deep check: look in userData
                        if (!items && frag.userData && frag.userData.ids) {
                            items = frag.userData.ids;
                        }

                        if (items) {
                            const idList = Array.isArray(items) ? items : Array.from(items);
                            const fragUUID = frag.uuid || (frag.fragment ? frag.fragment.uuid : null);

                            if (idList.length > 0 && fragUUID) {
                                for (const id of idList) {
                                    modelAny.data.set(Number(id), [fragUUID, Number(id)]);
                                    totalMapped++;
                                }
                            }
                        } else {
                            // Fallback: Check geometry attributes if items are missing
                            const geom = frag.geometry;
                            if (geom && geom.attributes && geom.attributes.expressID) {
                                const attr = geom.attributes.expressID;
                                const count = attr.count;
                                const foundIds = new Set<number>();
                                for (let i = 0; i < count; i++) {
                                    foundIds.add(attr.getX(i));
                                }

                                const fragUUID = frag.uuid || (frag.fragment ? frag.fragment.uuid : null);
                                if (fragUUID) {
                                    for (const id of foundIds) {
                                        modelAny.data.set(Number(id), [fragUUID, Number(id)]);
                                        totalMapped++;
                                    }
                                }
                            }
                        }
                    }

                    logToScreen(`Reconstructed model.data with ${totalMapped} entries from ${fragmentsList.length} fragments.`);

                    // Fallback if scanning failed
                    if (totalMapped === 0) {
                        console.log('[Fragments v3] Using getItemsIdsWithGeometry mapping.');
                        const mainFragment = fragmentsList[0];
                        const fragmentId = mainFragment.uuid;

                        if (!mainFragment.ids) mainFragment.ids = new Set();
                        if (!mainFragment.items) mainFragment.items = mainFragment.ids;

                        try {
                            const ids = await model.getItemsIdsWithGeometry();
                            for (const id of ids) {
                                const numId = Number(id);
                                if (!modelAny.data.has(numId)) {
                                    modelAny.data.set(numId, [fragmentId, numId]);
                                    mainFragment.ids.add(numId);
                                    if (Array.isArray(mainFragment.items)) mainFragment.items.push(numId);
                                    totalMapped++;
                                }
                            }
                            logToScreen(`Fallback applied: Mapped ${totalMapped} items to main fragment.`);
                        } catch (e) {
                            logToScreen(`Fallback failed: ${e}`, true);
                        }
                    }

                    // Debug first entry
                    if (modelAny.data.size > 0) {
                        const firstKey = modelAny.data.keys().next().value;
                        // Console only, too verbose for screen
                        console.log(`[DEBUG] Sample model.data entry: Key=${firstKey} Val=`, modelAny.data.get(firstKey));
                    }

                    // CRITICAL FIX: Ensure model.types matches the data if we have dummy properties
                    if (modelAny.types && Object.keys(modelAny.types).length > 0) {
                        console.log(`[DEBUG] model.types found with ${Object.keys(modelAny.types).length} types.`);

                        // Check for ID mismatch between types and geometry
                        const typeIds = new Set<number>();
                        for (const key in modelAny.types) {
                            const ids = modelAny.types[key];
                            if (Array.isArray(ids)) ids.forEach((id: number) => typeIds.add(id));
                        }

                        // Get current geometry IDs from model.data
                        const geometryIds = new Set(modelAny.data.keys());

                        // Intersect
                        let matchCount = 0;
                        for (const id of typeIds) {
                            if (geometryIds.has(id)) matchCount++;
                        }

                        console.log(`[DEBUG] Type IDs: ${typeIds.size}, Geometry IDs: ${geometryIds.size}, Match: ${matchCount}`);

                        // If match is low (< 50%), force sync to ensure classification works
                        if ((matchCount === 0 || matchCount < typeIds.size * 0.5) && typeIds.size > 0) {
                            logToScreen(`Syncing ${typeIds.size - matchCount} missing items for classification...`);

                            // Force map all Type IDs to the first fragment so they show up in Classifier
                            const mainFragment = fragmentsList[0];
                            const fragmentId = mainFragment.uuid;

                            if (!mainFragment.ids) mainFragment.ids = new Set();
                            if (!mainFragment.items) mainFragment.items = mainFragment.ids;

                            let forcedCount = 0;
                            for (const id of typeIds) {
                                if (!modelAny.data.has(id)) {
                                    modelAny.data.set(id, [fragmentId, id]);
                                    mainFragment.ids.add(id);
                                    if (Array.isArray(mainFragment.items)) mainFragment.items.push(id);
                                    forcedCount++;
                                }
                            }
                            logToScreen(`Sync complete: ${forcedCount} items added.`);
                        }
                    }

                } else {
                    logToScreen('Cannot reconstruct model.data: No meshes found in model.object!', true);

                    // Debug internal managers if possible
                    if (modelAny._itemsManager) {
                        console.log('[DEBUG] _itemsManager:', modelAny._itemsManager);
                    }
                }
            }
        }

        // Check if model is in fragments list
        console.log('[DEBUG] Fragments List Keys:', Array.from(fragments.list.keys()));
        const isRegistered = fragments.list.has(model.uuid);
        console.log(`[DEBUG] Model registered in fragments.list: ${isRegistered} (UUID: ${model.uuid})`);

        if (!isRegistered) {
            console.log('[DEBUG] Manually registering model in fragments manager...');
            try {
                fragments.list.set(model.uuid, model);
                console.log('[DEBUG] Manual registration successful');
            } catch (regError) {
                console.error('[DEBUG] Manual registration failed:', regError);
                logToScreen(`Warning: Failed to register model: ${regError}`, true);
            }
        }

        // Classify the model
        if (hasProps) {
            try {
                console.log(`[DEBUG] Running classifyByFamily() for model ${model.uuid}`);
                await classifyModel(model);
                await updateClassificationUI();
                logToScreen('Classification updated');

                // AUTO-SWITCH to Classification Tab to show the user the categories
                const classTabBtn = document.querySelector('.tab-btn[data-tab="classification"]') as HTMLElement;
                if (classTabBtn) {
                    classTabBtn.click();
                    logToScreen('Switched to Classification tab.');
                }

            } catch (e) {
                logToScreen(`Classification error: ${e}`, true);
            }
        } else {
            logToScreen('Skipping classification (no properties)', true);
            const container = document.getElementById('classification-list');
            if (container) container.innerHTML = '<div style="padding: 20px; text-align: center; color: #888;">Sin propiedades para clasificar</div>';
        }

        logToScreen(`Model loaded successfully as Fragments (${checkedMeshes} meshes)`);
        applyAdaptiveGpuQuality(false);

        // Auto-center camera if it's the first model
        if (loadedModels.size === 1) {
            const bbox = new THREE.Box3();
            if ((model as any).box && !(model as any).box.isEmpty()) {
                bbox.copy((model as any).box);
            } else {
                bbox.setFromObject(model.object);
            }
            const sphere = new THREE.Sphere();
            bbox.getBoundingSphere(sphere);

            logToScreen(`BBox: min(${bbox.min.x.toFixed(2)}, ${bbox.min.y.toFixed(2)}, ${bbox.min.z.toFixed(2)}) max(${bbox.max.x.toFixed(2)}, ${bbox.max.y.toFixed(2)}, ${bbox.max.z.toFixed(2)}) Radius: ${sphere.radius.toFixed(2)}`);

            if (sphere.radius > 0.1) {
                world.camera.controls.fitToSphere(sphere, true);
                logToScreen('Camera centered on model');
            } else {
                logToScreen('Model bounds too small or empty - Camera not moved', true);
            }
        }

        return model;
    } catch (error) {
        logToScreen(`Error loading model: ${error}`, true);
        console.error(error);
        throw error;
    }
}

// --- Sidebar Logic (Kept mostly same, updated for new loading) ---

function initSidebarTabs() {
    const tabs = document.querySelectorAll('.tab-btn');
    const contents = document.querySelectorAll('.tab-content');

    if (tabs.length === 0) {
        console.warn('No sidebar tabs found during initialization');
    } else {
        console.log(`Initialized ${tabs.length} sidebar tabs`);
    }

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            contents.forEach(c => {
                c.classList.remove('active');
                (c as HTMLElement).style.display = 'none';
            });

            tab.classList.add('active');
            const tabId = tab.getAttribute('data-tab');
            const content = document.getElementById(`tab-${tabId}`);
            if (content) {
                content.classList.add('active');
                content.style.display = 'flex';
            }
        });
    });
}

// Global tracking for hidden items (Fragments/Items hidden via Hider)
const hiddenItems: Record<string, Set<number>> = {};

type IntegratedClassificationField = 'NIVEL INTEGRADO' | 'CLASIFICACIÓN' | 'MATERIAL INTEGRADO' | 'NOMBRE INTEGRADO' | 'SUBPROYECTOS INTEGRADO';
type IntegratedClassificationMode = 'filtrar' | 'ordenar';
type IntegratedClassificationOrder = 'cantidad' | 'az';

let integratedClassificationField: IntegratedClassificationField = 'CLASIFICACIÓN';
let integratedClassificationMode: IntegratedClassificationMode = 'filtrar';
let integratedClassificationOrder: IntegratedClassificationOrder = 'cantidad';
const activeIntegratedFilters = new Set<string>();

const integratedIndex: Record<IntegratedClassificationField, Map<string, Record<string, Set<number>>>> = {
    'NIVEL INTEGRADO': new Map(),
    'CLASIFICACIÓN': new Map(),
    'MATERIAL INTEGRADO': new Map(),
    'NOMBRE INTEGRADO': new Map(),
    'SUBPROYECTOS INTEGRADO': new Map()
};

const normalizeKey = (v: unknown) => String(v ?? '').trim();
const normalizeValue = (v: unknown) => {
    const s = String(v ?? '').trim();
    return s ? s : '(En blanco)';
};
function cleanMojibake(str: string): string {
    if (!str || typeof str !== 'string') return str;
    return str
        .replace(/CLASIFICACI[ÃÓAÁ][“"”\u0093]?N/gi, 'CLASIFICACIÓN')
        .replace(/Ã[\u0093\u201c\u201d"]/g, 'Ó')
        .replace(/Ã³/g, 'ó')
        .replace(/Ã\u0093/g, 'Ó')
        .replace(/Ã[\u0081]/g, 'Á')
        .replace(/Ã¡/g, 'á')
        .replace(/Ã[\u0089]/g, 'É')
        .replace(/Ã©/g, 'é')
        .replace(/Ã[\u008d]/g, 'Í')
        .replace(/Ã­/g, 'í')
        .replace(/Ã[\u009a]/g, 'Ú')
        .replace(/Ãº/g, 'ú')
        .replace(/Ã[\u0091]/g, 'Ñ')
        .replace(/Ã±/g, 'ñ');
}

const normalizePropKey = (v: unknown) => {
    const s = cleanMojibake(String(v ?? ''));
    return s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
};
const entityValue = (entity: any, key: string) => {
    if (!entity) return undefined;
    const raw = entity[key] ?? entity[key.toLowerCase()] ?? entity[key.toUpperCase()];
    if (raw && typeof raw === 'object' && 'value' in raw) return (raw as any).value;
    if (raw !== undefined) return raw;

    const target = normalizePropKey(key);
    if (!target) return undefined;
    for (const k of Object.keys(entity)) {
        if (normalizePropKey(k) === target) {
            const v = entity[k];
            if (v && typeof v === 'object' && 'value' in v) return (v as any).value;
            return v;
        }
    }
    return undefined;
};
const clearModelFromIndex = (modelUUID: string) => {
    for (const field of Object.keys(integratedIndex) as IntegratedClassificationField[]) {
        const map = integratedIndex[field];
        for (const [val, perModel] of map) {
            if (perModel[modelUUID]) {
                delete perModel[modelUUID];
            }
            if (Object.keys(perModel).length === 0) map.delete(val);
        }
    }
};
const addToIndex = (field: IntegratedClassificationField, modelUUID: string, value: string, id: number) => {
    const map = integratedIndex[field];
    if (!map.has(value)) map.set(value, {});
    const perModel = map.get(value)!;
    if (!perModel[modelUUID]) perModel[modelUUID] = new Set();
    perModel[modelUUID].add(id);
};

// --- Integrated Filter States for CANTIDADES ---
const selectedClassifications = new Set<string>();
const selectedCategories = new Set<string>();
const selectedLevels = new Set<string>();
const selectedMaterials = new Set<string>();
const selectedPilotes = new Set<string>();
const selectedNombresIntegrados = new Set<string>();
let selectedDiameter = 'Todos';

// Expose filter sets globally for status-charts-module
(window as any).__noraSelectedClassifications = selectedClassifications;
(window as any).__noraSelectedCategories = selectedCategories;
(window as any).__noraSelectedLevels = selectedLevels;
(window as any).__noraSelectedMaterials = selectedMaterials;

let activeModelFilter = 'ALL';
let isolateActiveModel = true;

const expandedClassifications = new Set<string>();
const expandedSubgroups = new Set<string>();
const collapsedSections = new Set<string>();

type ClassificationColorMode = 'none' | 'classification' | 'levels' | 'materials' | 'nombres' | 'pilotes';
let activeColorMode: ClassificationColorMode = 'none';
const currentClassificationColorsMap = new Map<string, string>();
let activeColorStyles: string[] = [];

function generateDistinctColors(count: number): string[] {
    const presetPalette = [
        '#e11d48', '#2563eb', '#059669', '#d97706', '#9333ea', 
        '#0891b2', '#ca8a04', '#4f46e5', '#be185d', '#0d9488',
        '#65a30d', '#c026d3', '#ea580c', '#0284c7', '#7c3aed'
    ];
    const colors: string[] = [];
    for (let i = 0; i < count; i++) {
        if (i < presetPalette.length) {
            colors.push(presetPalette[i]);
        } else {
            const hue = Math.round((i * 137.5) % 360);
            colors.push(`hsl(${hue}, 80%, 55%)`);
        }
    }
    return colors;
}

function clearClassificationColorization() {
    const highlighter = components.get(OBF.Highlighter);
    if (!highlighter) return;

    for (const styleName of activeColorStyles) {
        try {
            highlighter.clear(styleName);
        } catch {}
    }
    activeColorStyles = [];
    currentClassificationColorsMap.clear();
}

interface CustomClassification {
    id: string;
    paramName: string;
    selectedValues: Set<string>;
    isCollapsed: boolean;
}

const customClassifications: CustomClassification[] = [];
let showCustomParamPicker = false;
let customClassificationsLoaded = false;

function loadCustomClassificationsFromStorage() {
    try {
        const raw = localStorage.getItem('nora_custom_classifications');
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                customClassifications.length = 0;
                for (const item of parsed) {
                    if (item && item.paramName) {
                        customClassifications.push({
                            id: item.id || ('custom_' + Math.random().toString(36).slice(2, 8)),
                            paramName: String(item.paramName),
                            selectedValues: new Set<string>(),
                            isCollapsed: Boolean(item.isCollapsed)
                        });
                    }
                }
            }
        }
    } catch (e) {
        console.warn('Error loading custom classifications from storage:', e);
    }
}

function saveCustomClassificationsToStorage() {
    try {
        const data = customClassifications.map(c => ({
            id: c.id,
            paramName: c.paramName,
            isCollapsed: c.isCollapsed
        }));
        localStorage.setItem('nora_custom_classifications', JSON.stringify(data));
    } catch (e) {
        console.warn('Error saving custom classifications to storage:', e);
    }
}

function formatParamValue(v: any): string {
    if (v === null || v === undefined) return '(Vacío)';
    if (typeof v === 'object') {
        if ('value' in v && v.value !== undefined && v.value !== null) {
            return formatParamValue(v.value);
        }
        if ('NominalValue' in v && v.NominalValue !== undefined) {
            return formatParamValue(v.NominalValue);
        }
    }
    if (typeof v === 'boolean') {
        return v ? 'true' : 'false';
    }
    if (typeof v === 'number') {
        return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
    }
    const str = String(v).trim();
    if (str === '' || str.toLowerCase() === 'undefined' || str.toLowerCase() === 'null') {
        return '(Vacío)';
    }
    return cleanMojibake(str);
}

function getParameterValueFromEntity(attrs: any, paramName: string): string | null {
    if (!attrs || typeof attrs !== 'object') return null;

    if (attrs[paramName] !== undefined && attrs[paramName] !== null) {
        return formatParamValue(attrs[paramName]);
    }

    const targetNorm = normalizePropKey(paramName);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'psets' || k === 'relations' || k === 'Relations') continue;
        if (normalizePropKey(k) === targetNorm) {
            return formatParamValue(v);
        }
    }

    if (attrs.psets && typeof attrs.psets === 'object') {
        for (const [, psetProps] of Object.entries(attrs.psets)) {
            if (psetProps && typeof psetProps === 'object') {
                if (psetProps[paramName] !== undefined && psetProps[paramName] !== null) {
                    return formatParamValue(psetProps[paramName]);
                }
                for (const [pk, pv] of Object.entries(psetProps as Record<string, any>)) {
                    if (normalizePropKey(pk) === targetNorm) {
                        return formatParamValue(pv);
                    }
                }
            }
        }
    }

    return null;
}

function getModelEntity(modelUUID: string, expressID: number | string): any {
    for (const [, m] of loadedModels) {
        const modelAny = m as any;
        if (modelAny.uuid === modelUUID || modelAny.name === modelUUID || m.name === modelUUID || loadedModels.size === 1) {
            if (modelAny.properties) {
                const ent = modelAny.properties[String(expressID)] || modelAny.properties[Number(expressID)];
                if (ent) return ent;
            }
        }
    }
    return null;
}

function getCustomParamValueForElement(el: any, paramName: string): string {
    const raw = el.rawProperties || getModelEntity(el.modelUUID, el.expressID);
    if (!raw) return '(Sin dato)';
    const val = getParameterValueFromEntity(raw, paramName);
    return val !== null && val !== undefined ? val : '(Sin dato)';
}

function getAvailableModelParameters(): { name: string; count: number; sampleValues: string[] }[] {
    const paramStats = new Map<string, { count: number; values: Set<string> }>();
    const allElements = extractAllElementsGlobal(activeModelFilter);

    const ignoredKeys = new Set([
        'expressid', 'localid', 'type', 'globalid', '_guid', 'guid',
        'relations', 'psets', 'typeid', 'materialid', 'spatialstructureid',
        'containedinstructure', 'isdefinedby', 'hasassociations', 'hasassignments',
        'representation', 'objectplacement', 'tag'
    ]);

    for (const el of allElements) {
        const raw = el.rawProperties || getModelEntity(el.modelUUID, el.expressID);
        if (!raw || typeof raw !== 'object') continue;

        for (const [k, v] of Object.entries(raw)) {
            const norm = normalizePropKey(k);
            if (ignoredKeys.has(norm)) continue;
            if (v === null || v === undefined) continue;
            if (typeof v === 'object' && !('value' in v) && !('NominalValue' in v)) continue;

            const cleanName = cleanMojibake(k).trim();
            if (!cleanName) continue;

            let entry = paramStats.get(cleanName);
            if (!entry) {
                entry = { count: 0, values: new Set() };
                paramStats.set(cleanName, entry);
            }
            entry.count++;
            const valStr = formatParamValue(v);
            if (entry.values.size < 5) entry.values.add(valStr);
        }

        if (raw.psets && typeof raw.psets === 'object') {
            for (const [, psetProps] of Object.entries(raw.psets)) {
                if (psetProps && typeof psetProps === 'object') {
                    for (const [pk, pv] of Object.entries(psetProps as Record<string, any>)) {
                        const norm = normalizePropKey(pk);
                        if (ignoredKeys.has(norm)) continue;
                        if (pv === null || pv === undefined) continue;
                        if (typeof pv === 'object' && !('value' in pv) && !('NominalValue' in pv)) continue;

                        const cleanName = cleanMojibake(pk).trim();
                        if (!cleanName) continue;

                        let entry = paramStats.get(cleanName);
                        if (!entry) {
                            entry = { count: 0, values: new Set() };
                            paramStats.set(cleanName, entry);
                        }
                        entry.count++;
                        const valStr = formatParamValue(pv);
                        if (entry.values.size < 5) entry.values.add(valStr);
                    }
                }
            }
        }
    }

    const results = Array.from(paramStats.entries()).map(([name, stat]) => ({
        name,
        count: stat.count,
        sampleValues: Array.from(stat.values)
    }));

    results.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    return results;
}

function getCustomClassificationDistinctValues(paramName: string): { value: string; count: number }[] {
    const allElements = extractAllElementsGlobal(activeModelFilter);
    const map = new Map<string, number>();

    for (const el of allElements) {
        const val = getCustomParamValueForElement(el, paramName);
        map.set(val, (map.get(val) || 0) + 1);
    }

    const res = Array.from(map.entries()).map(([value, count]) => ({ value, count }));
    res.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'es', { sensitivity: 'base' }));
    return res;
}

function applyClassificationColorizationToViewer() {
    clearClassificationColorization();

    if (activeColorMode === 'none') return;

    const highlighter = components.get(OBF.Highlighter);
    if (!highlighter) return;

    const allElements = extractAllElementsGlobal();
    if (allElements.length === 0) return;

    const { tree, levels, materials, nombresIntegrados, pilotes } = getFilterDataGlobal();
    let keys: string[] = [];

    if (activeColorMode === 'classification') {
        keys = tree.map(t => t.name);
    } else if (activeColorMode === 'levels') {
        keys = levels;
    } else if (activeColorMode === 'materials') {
        keys = materials;
    } else if (activeColorMode === 'nombres') {
        keys = nombresIntegrados;
    } else if (activeColorMode === 'pilotes') {
        keys = pilotes;
    } else if (activeColorMode.startsWith('custom:')) {
        const pName = activeColorMode.slice('custom:'.length);
        const distinct = getCustomClassificationDistinctValues(pName);
        keys = distinct.map(d => d.value);
    }

    if (keys.length === 0) return;

    const colors = generateDistinctColors(keys.length);
    keys.forEach((key, idx) => {
        currentClassificationColorsMap.set(key, colors[idx]);
    });

    const keyToElements = new Map<string, any[]>();
    for (const key of keys) {
        keyToElements.set(key, []);
    }

    for (const el of allElements) {
        let elKey = '';
        if (activeColorMode === 'classification') {
            elKey = el.classification || 'SIN CLASIFICAR';
        } else if (activeColorMode === 'levels') {
            elKey = el.level || 'SIN NIVEL';
        } else if (activeColorMode === 'materials') {
            elKey = el.material ? el.material.trim() : 'SIN MATERIAL';
        } else if (activeColorMode === 'nombres') {
            elKey = el.nombreIntegrado ? el.nombreIntegrado.trim() : '(Sin Nombre Integrado)';
        } else if (activeColorMode === 'pilotes') {
            elKey = el.pilote ? el.pilote.trim() : '';
        } else if (activeColorMode.startsWith('custom:')) {
            const pName = activeColorMode.slice('custom:'.length);
            elKey = getCustomParamValueForElement(el, pName);
        }

        if (keyToElements.has(elKey)) {
            keyToElements.get(elKey)!.push(el);
        }
    }

    keys.forEach((key, idx) => {
        const els = keyToElements.get(key) || [];
        if (els.length === 0) return;

        const styleName = `cls_color_${idx}`;
        const colorCss = colors[idx];
        const threeColor = new THREE.Color(colorCss);

        try {
            highlighter.styles.set(styleName, {
                color: threeColor,
                opacity: 1,
                transparent: false,
                depthTest: true,
                depthWrite: true,
                renderedFaces: FRAGS.RenderedFaces.ONE
            });
            activeColorStyles.push(styleName);

            const map: Record<string, number[]> = {};
            els.forEach(el => {
                if (!map[el.modelUUID]) map[el.modelUUID] = [];
                map[el.modelUUID].push(el.expressID);
            });

            highlighter.highlightByID(styleName, map as any, true, false);
        } catch (err) {
            console.error(`Error setting color style ${styleName}:`, err);
        }
    });
}

function resetFilters() {
    (window as any).__noraIsolatedVisibleIds = null;
    selectedClassifications.clear();
    selectedCategories.clear();
    selectedLevels.clear();
    selectedMaterials.clear();
    selectedNombresIntegrados.clear();
    selectedPilotes.clear();
    selectedDiameter = 'Todos';
    customClassifications.forEach(c => c.selectedValues.clear());

    activeColorMode = 'none';
    clearClassificationColorization();

    expandedClassifications.clear();
    expandedSubgroups.clear();
    collapsedSections.clear();
}

const getValGlobal = (obj: any, ...keys: string[]): string | null => {
    if (!obj || typeof obj !== 'object') return null;

    // 1. Direct top-level key search
    for (const k of keys) {
        const raw = obj[k];
        if (raw !== undefined && raw !== null) {
            const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
            if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
        }
    }

    // 1b. Normalized top-level search (matches CLASIFICACIÓN, CLASIFICACION, CLASIFICACIÃ"N, etc.)
    const normalizedTargets = new Set(keys.map(k => normalizePropKey(k)).filter(Boolean));
    for (const actualKey of Object.keys(obj)) {
        if (normalizedTargets.has(normalizePropKey(actualKey))) {
            const raw = obj[actualKey];
            if (raw !== undefined && raw !== null) {
                const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
            }
        }
    }

    // 2. Recursive deep search (BFS)
    const queue = [obj];
    const seen = new Set<any>();
    let steps = 0;
    const maxSteps = 1000;
    while (queue.length > 0 && steps < maxSteps) {
        const current = queue.shift();
        if (!current || typeof current !== 'object') continue;
        if (seen.has(current)) continue;
        seen.add(current);
        steps++;

        for (const k of keys) {
            const raw = current[k];
            if (raw !== undefined && raw !== null) {
                const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
            }
        }

        for (const actualKey of Object.keys(current)) {
            if (normalizedTargets.has(normalizePropKey(actualKey))) {
                const raw = current[actualKey];
                if (raw !== undefined && raw !== null) {
                    const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                }
            }
        }

        for (const key in current) {
            if (key === 'ObjectPlacement' || key === 'Representation' || key === 'OwnerHistory') continue;
            const val = current[key];
            if (val && typeof val === 'object') {
                queue.push(val);
            }
        }
    }
    return null;
};

const parseNumGlobal = (value: unknown): number => {
    if (value === undefined || value === null) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const s = String(value).trim();
    if (!s || s === '-') return 0;
    const cleaned = s.replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
};

// Global cache populated by classifyModel — lets extractAllElementsGlobal read integrated
// values (level, material, name, classification, volumes, detail, category, pilote) without relying on external JSON.
const modelElementData = new Map<string, Map<number, {
    level: string;
    material: string;
    name: string;
    nombreIntegrado: string;
    classification: string;
    volume: number;
    area: number;
    length: number;
    detail: string;
    category: string;
    pilote: string;
    isModular?: boolean;
    tag?: string;
    guid?: string;
}>>();

// GLOBAL BOUNDS CACHE FOR 3D ELEMENTS (extracted directly from FragmentsModel)
// element3DBoundsCache is defined in module scope

async function _localPrefetchElements3DBounds(ids: number[]): Promise<void> {
    if (!ids || ids.length === 0) return;
    const missingIds = ids.map(Number).filter(id => !isNaN(id) && id > 0 && !element3DBoundsCache.has(id));
    if (missingIds.length === 0) return;

    const uniqueModels = getUniqueLoadedModels();
    const modelsToCheck: any[] = [];
    uniqueModels.forEach(m => { if (m.model && !modelsToCheck.includes(m.model)) modelsToCheck.push(m.model); });
    for (const [, m] of loadedModels.entries()) {
        if (m && !modelsToCheck.includes(m)) modelsToCheck.push(m);
    }
    if ((fragments as any)?.list && typeof (fragments as any).list.values === 'function') {
        for (const m of (fragments as any).list.values()) {
            if (m && !modelsToCheck.includes(m)) modelsToCheck.push(m);
        }
    }

    for (const model of modelsToCheck) {
        if (!model) continue;
        try {
            if (model.object) model.object.updateMatrixWorld(true);

            if (typeof model.getBoxes === 'function') {
                const boxes: THREE.Box3[] = await model.getBoxes(missingIds);
                if (boxes && Array.isArray(boxes) && boxes.length === missingIds.length) {
                    for (let i = 0; i < missingIds.length; i++) {
                        const id = missingIds[i];
                        const box = boxes[i];
                        if (box && !box.isEmpty() && isFinite(box.min.x) && isFinite(box.max.x)) {
                            const dx = Math.abs(box.max.x - box.min.x);
                            const dy = Math.abs(box.max.y - box.min.y);
                            const dz = Math.abs(box.max.z - box.min.z);

                            const heightM = dy;
                            const horizMax = Math.max(dx, dz);
                            const horizMin = Math.min(dx, dz);
                            let widthM = horizMax;
                            if (horizMin > 0.15) {
                                widthM = Math.hypot(dx, dz);
                            }
                            const depthM = horizMin;

                            const center = new THREE.Vector3();
                            box.getCenter(center);
                            center.y = Math.max(center.y, box.max.y) + 0.20;

                            element3DBoundsCache.set(id, { widthM, heightM, depthM, box, center });
                        }
                    }
                }
            }

            const stillMissing = missingIds.filter(id => !element3DBoundsCache.has(id));
            if (stillMissing.length > 0 && typeof model.getMergedBox === 'function') {
                for (const id of stillMissing) {
                    try {
                        const box: THREE.Box3 = await model.getMergedBox([id]);
                        if (box && !box.isEmpty() && isFinite(box.min.x) && isFinite(box.max.x)) {
                            const dx = Math.abs(box.max.x - box.min.x);
                            const dy = Math.abs(box.max.y - box.min.y);
                            const dz = Math.abs(box.max.z - box.min.z);

                            const heightM = dy;
                            const horizMax = Math.max(dx, dz);
                            const horizMin = Math.min(dx, dz);
                            let widthM = horizMax;
                            if (horizMin > 0.15) widthM = Math.hypot(dx, dz);
                            const depthM = horizMin;

                            const center = new THREE.Vector3();
                            box.getCenter(center);
                            center.y = Math.max(center.y, box.max.y) + 0.20;

                            element3DBoundsCache.set(id, { widthM, heightM, depthM, box, center });
                        }
                    } catch (_) {}
                }
            }
        } catch (err) {
            console.warn('[BoundsCache] Error fetching batch boxes for model:', err);
        }
    }
}

function getElement3DBounds(expressID: number, modelUUID?: string): { widthM: number; heightM: number; depthM: number; box: THREE.Box3; center: THREE.Vector3 } | null {
    return element3DBoundsCache.get(expressID) || null;
}

function getElementCenter(expressID: number, modelUUID?: string): THREE.Vector3 | null {
    return element3DBoundsCache.get(expressID)?.center || null;
}

function getUniqueLoadedModels(): { uuid: string; name: string; model: any; elementCount: number }[] {
    const seen = new Set<any>();
    const list: { uuid: string; name: string; model: any; elementCount: number }[] = [];
    for (const [key, model] of loadedModels.entries()) {
        if (!model || seen.has(model)) continue;
        seen.add(model);
        const uuid = model.uuid || key;
        const rawName = (model as any).name || (model as any).modelName || key;
        const cleanName = rawName.split('/').pop()?.split('?')[0] || rawName;

        let count = 0;
        const cached = modelElementData.get(uuid) || (model.uuid ? modelElementData.get(model.uuid) : undefined);
        if (cached) {
            count = cached.size;
        } else if (model.properties) {
            count = Object.keys(model.properties).length;
        }

        list.push({ uuid, name: cleanName, model, elementCount: count });
    }
    return list;
}

let cachedAllElements: any[] | null = null;
let lastLoadedModelsHash = '';

function getLoadedModelsHash(): string {
    let hash = '';
    for (const [k, m] of loadedModels.entries()) {
        hash += `${k}:${m?.uuid || ''};`;
    }
    let dataSize = 0;
    for (const cache of modelElementData.values()) {
        dataSize += cache.size;
    }
    return `${hash}_${dataSize}`;
}

function invalidateElementsCache() {
    cachedAllElements = null;
}

function rebuildAllElements(): any[] {
    const allElements: any[] = [];
    const models = getUniqueLoadedModels();

    for (const { uuid: modelUUID, name: modelName, model } of models) {
        const modelAny = model as any;

        const idsFromCache = modelElementData.get(modelUUID) || (model.uuid ? modelElementData.get(model.uuid) : undefined);
        const allIds = new Set<number>();

        if (idsFromCache && idsFromCache.size > 0) {
            for (const id of idsFromCache.keys()) allIds.add(id);
        } else if (modelAny.properties) {
            const propsKeys = Object.keys(modelAny.properties);
            for (const k of propsKeys) {
                const n = parseInt(k, 10);
                if (isNaN(n)) continue;
                const entity = modelAny.properties[k];
                if (!entity || typeof entity !== 'object') continue;
                if (entity.localId !== undefined && Number(entity.localId) !== n) continue;
                const cat = String(entity.type || entity.category || entity._category || '');
                if (isNonPhysicalIfcEntity(cat)) continue;
                allIds.add(n);
            }
        }

        for (const expressID of allIds) {
            const cached = idsFromCache?.get(expressID);

            let level: string, material: string, name: string, nombreIntegrado: string, classification: string;
            let volume: number, area: number, length: number, detail: string, category: string, pilote: string;
            let isModular: boolean = false;
            let isEjecutado: boolean = false;
            let tag: string = '';
            let guid: string = '';
            let rawAttrs: any = null;

            if (cached) {
                level = cached.level;
                material = cached.material;
                name = cached.name;
                nombreIntegrado = cached.nombreIntegrado || 'SIN NOMBRE INTEGRADO';
                classification = cached.classification;
                volume = cached.volume;
                area = cached.area;
                length = cached.length;
                detail = cached.detail;
                category = cached.category;
                pilote = cached.pilote || '';
                isModular = Boolean(cached.isModular);
                isEjecutado = Boolean(cached.isEjecutado);
                tag = cached.tag || '';
                guid = cached.guid || '';
                rawAttrs = (cached as any).rawProperties || (modelAny.properties ? (modelAny.properties[String(expressID)] || modelAny.properties[expressID]) : null);
            } else if (modelAny.properties) {
                const attrs = modelAny.properties[String(expressID)] || modelAny.properties[expressID] || (modelAny._propertiesByTag?.get(String(expressID))) || (modelAny._propertiesByGuid?.get(String(expressID)));
                if (!attrs || typeof attrs !== 'object') continue;
                rawAttrs = attrs;
                category = getValGlobal(attrs, 'type', 'ifcType', 'Category', 'ObjectType', 'CLASIFICACIÓN', 'CLASIFICACION', 'CLASIFICACIÃ"N', 'CLASIFICACIÃ“N', 'Clasificación', 'Clasificacion', 'clasificación', 'clasificacion', 'CATEGORÍA', 'CATEGORIA', 'Categoría', 'categoria', 'TIPO', 'Tipo', 'tipo', 'DETALLE', 'Detalle', 'detalle') || 'Elemento';
                nombreIntegrado = getValGlobal(attrs, 'NOMBRE INTEGRADO', 'Nombre Integrado', 'nombre integrado', 'NOMBRE_INTEGRADO', 'nombre_integrado') || 'SIN NOMBRE INTEGRADO';
                name = getValGlobal(attrs, 'Name', 'name', 'tag', 'Tag') || (nombreIntegrado !== 'SIN NOMBRE INTEGRADO' ? nombreIntegrado : `${category} - ${expressID}`);
                classification = getValGlobal(attrs, 'CLASIFICACIÓN', 'CLASIFICACION', 'CLASIFICACIÃ"N', 'CLASIFICACIÃ“N', 'CLASIFICACI\u00c3\u0093N', 'Clasificación', 'Clasificacion', 'clasificación', 'clasificacion', 'classification', 'Classification') || 'SIN CLASIFICAR';
                level = getValGlobal(attrs, 'NIVEL INTEGRADO', 'Nivel Integrado', 'nivel integrado', 'NIVEL', 'Nivel', 'nivel', 'Level', 'level', 'LEVEL', 'Storey', 'storey', 'Piso', 'piso', 'Planta', 'planta') || 'SIN NIVEL';
                material = getValGlobal(attrs, 'MATERIAL INTEGRADO', 'Material Integrado', 'material integrado', 'MATERIAL_INTEGRADO', 'material_integrado') || 'SIN MATERIAL';
                volume = parseNumGlobal(getValGlobal(attrs, 'VOLUMEN INTEGRADO', 'Volumen Integrado', 'volumen integrado', 'VOLUMEN_INTEGRADO', 'volumen_integrado', 'NetVolume', 'GrossVolume', 'Volumen', 'Volume'));
                area = parseNumGlobal(getValGlobal(attrs, 'AREA INTEGRADO', 'ÁREA INTEGRADO', 'Area Integrado', 'Área Integrado', 'area integrado', 'área integrado', 'AREA_INTEGRADO', 'ÁREA_INTEGRADO', 'NetSideArea', 'GrossSideArea', 'NetArea', 'GrossArea', 'Area', 'Área'));
                length = parseNumGlobal(getValGlobal(attrs, 'LONGITUD INTEGRADO', 'Longitud Integrado', 'longitud integrado', 'LONGITUD_INTEGRADO', 'longitud_integrado', 'Length', 'Longitud', 'length', 'longitud', 'LONGITUD'));
                detail = getValGlobal(attrs, 'DETALLE', 'Detalle', 'detalle') || '-';
                tag = getValGlobal(attrs, 'Tag', 'tag', 'TAG') || '';
                guid = getValGlobal(attrs, 'GlobalId', 'globalId', '_guid', 'guid', 'GUID') || '';
                if (!guid) {
                    guid = String(attrs.GlobalId?.value ?? attrs.GlobalId ?? attrs._guid?.value ?? attrs._guid ?? attrs.guid ?? '').trim();
                }

                // Soporte e inherencia de Escaleras para tramos (IfcStairFlight) y descansillos
                const rawCatUpper = String(attrs._category || attrs.category || attrs.type || attrs.ifcType || category || '').toUpperCase();
                const rawNameStr = String(name || attrs.Name || attrs.name || '');
                const isStairComponent = rawCatUpper.includes('STAIR') || rawCatUpper.includes('ESCALERA') ||
                                         rawNameStr.includes('Run ') || (rawNameStr.includes('Escalera') && rawNameStr.includes('Landing'));

                if (isStairComponent) {
                    if (classification === 'SIN CLASIFICAR') {
                        classification = 'ESCALERAS';
                    }
                    if (modelAny.properties) {
                        const mId = rawNameStr.match(/(?:Escalera:?|Stairs?:?)(\d+)/i);
                        const pTag = mId ? mId[1] : null;
                        // Búsqueda O(1) usando mapa pre-indexado (evita bucle O(N²))
                        const pEnt = (pTag && (
                            modelAny._stairParentsByTag?.get(pTag) ||
                            modelAny._propertiesByTag?.get(pTag) ||
                            modelAny.properties[pTag]
                        )) || modelAny._firstStairParent || null;
                        if (pEnt) {
                            if (level === 'SIN NIVEL') {
                                const parentLvl = pEnt['NIVEL INTEGRADO'] || getValGlobal(pEnt, 'NIVEL INTEGRADO', 'Nivel Integrado', 'NIVEL', 'Level', 'Storey');
                                if (parentLvl && parentLvl !== 'SIN NIVEL') level = parentLvl;
                            }
                            if (volume === 0) {
                                const pVol = parseNumGlobal(pEnt['VOLUMEN INTEGRADO'] ?? getValGlobal(pEnt, 'VOLUMEN INTEGRADO', 'NetVolume', 'Volume'));
                                if (pVol > 0) volume = pVol;
                            }
                            if (area === 0) {
                                const pAr = parseNumGlobal(pEnt['AREA INTEGRADO'] ?? getValGlobal(pEnt, 'AREA INTEGRADO', 'NetArea', 'Area'));
                                if (pAr > 0) area = pAr;
                            }
                            if (nombreIntegrado === 'SIN NOMBRE INTEGRADO') {
                                const pNom = pEnt['NOMBRE INTEGRADO'] || getValGlobal(pEnt, 'NOMBRE INTEGRADO', 'Nombre Integrado');
                                if (pNom) nombreIntegrado = pNom;
                            }
                        }
                    }
                }

                if (checkIsModular(attrs)) {
                    isModular = true;
                }
                if (checkIsEjecutado(attrs)) {
                    isEjecutado = true;
                }
                pilote = getValGlobal(attrs, 'NÚMERO DE PILOTE', 'NUMERO DE PILOTE', 'Número de pilote', 'Numero de pilote', 'NÚMERO PILOTE', 'NUMERO PILOTE', 'Número Pilote', 'Numero Pilote', 'N° PILOTE', 'Nº PILOTE', 'N° Pilote', 'Nº Pilote', 'PILOTE', 'Pilote', 'pilote') || '';
            } else {
                continue;
            }

            if (!tag && name) {
                const m = String(name).match(/:(\d+)$/);
                if (m) tag = m[1];
            }

            const searchStr = (classification + ' ' + name + ' ' + material).toLowerCase();
            const diameter = '';

            const isUnion = searchStr.includes('fitting') || searchStr.includes('conduitfitting') || searchStr.includes('cablecarrierfitting') || searchStr.includes('union') || searchStr.includes('codo') || searchStr.includes('tee') || searchStr.includes('reducc') || searchStr.includes('caja') || searchStr.includes('accesorio') || searchStr.includes('adaptador') || searchStr.includes('copla');
            const isPipe = (searchStr.includes('pipe') || searchStr.includes('conduit') || searchStr.includes('cablecarrier') || searchStr.includes('tuber') || searchStr.includes('tubo') || searchStr.includes('canalizacion') || searchStr.includes('canalización') || searchStr.includes('coraza') || searchStr.includes('ducto') || searchStr.includes('bandeja')) && !isUnion;

            allElements.push({
                modelUUID,
                modelName,
                expressID,
                id: String(expressID),
                tag,
                guid,
                name,
                nombreIntegrado,
                category,
                classification,
                level,
                material,
                detail,
                volume,
                area,
                length,
                diameter,
                pilote,
                isPipe,
                isUnion,
                isModular,
                isEjecutado,
                rawProperties: rawAttrs
            });
        }
    }
    return allElements;
}

function extractAllElementsGlobal(filterModelId: string = 'ALL') {
    const currentHash = getLoadedModelsHash();
    if (!cachedAllElements || lastLoadedModelsHash !== currentHash) {
        cachedAllElements = rebuildAllElements();
        lastLoadedModelsHash = currentHash;
    }

    if (!filterModelId || filterModelId === 'ALL') {
        return cachedAllElements;
    }

    return cachedAllElements.filter(el => 
        el.modelUUID === filterModelId || el.modelName === filterModelId
    );
}

(window as any).__noraExtractAllElements = () => extractAllElementsGlobal('ALL');

function isSanitaryModelGlobal(): boolean {
    const allElements = extractAllElementsGlobal(activeModelFilter);
    return allElements.some(el => {
        const text = [
            el.classification,
            el.category,
            el.name,
            el.diameter
        ].join(' ').toLowerCase();

        return (
            text.includes('tuber') ||
            text.includes('tubo') ||
            text.includes('union de tuberia') ||
            text.includes('uniones de tuberia') ||
            text.includes('ifcpipesegment') ||
            text.includes('ifcflowsegment') ||
            text.includes('ifcpipefitting') ||
            text.includes('ifcflowfitting') ||
            text.includes('pipesegment') ||
            text.includes('pipefitting') ||
            text.includes('conduit') ||
            text.includes('ifcconduit') ||
            text.includes('canalizacion') ||
            text.includes('canalización') ||
            text.includes('coraza') ||
            text.includes('ducto') ||
            text.includes('bandeja') ||
            text.includes('canaleta') ||
            text.includes('ifccablecarrier') ||
            text.includes('cablecarrier')
        );
    });
}

function getFilterDataGlobal(modelFilter: string = 'ALL') {
    const allElements = extractAllElementsGlobal(modelFilter);

    interface TreeSubGroup {
        nombre: string;
        items: string[];
    }
    interface TreeGroup {
        name: string;
        subgroups: TreeSubGroup[];
        categories: string[];
    }

    const classMap = new Map<string, Map<string, Set<string>>>();
    const levelsSet = new Set<string>();
    const materialsSet = new Set<string>();
    const nombresSet = new Set<string>();
    const pilotesSet = new Set<string>();
    const diametersSet = new Set<string>();

    for (const el of allElements) {
        const classification = el.classification || 'SIN CLASIFICAR';
        let rawNom = (el.nombreIntegrado && el.nombreIntegrado !== 'SIN NOMBRE INTEGRADO' && el.nombreIntegrado.trim() !== '')
            ? el.nombreIntegrado.trim()
            : '';
        if (!rawNom && el.name) {
            const parts = el.name.split(':');
            if (parts.length >= 3 && /^\d+$/.test(parts[parts.length - 1].trim())) {
                rawNom = parts[parts.length - 2].trim();
            } else if (parts.length === 2 && /^\d+$/.test(parts[1].trim())) {
                rawNom = parts[0].trim();
            } else {
                rawNom = el.name.trim();
            }
        }
        if (!rawNom) rawNom = '(Sin Nombre Integrado)';
        const categoryName = el.name || 'Sin Categoría';

        if (!classMap.has(classification)) {
            classMap.set(classification, new Map());
        }
        const nombresMap = classMap.get(classification)!;
        if (!nombresMap.has(rawNom)) {
            nombresMap.set(rawNom, new Set());
        }
        nombresMap.get(rawNom)!.add(categoryName);

        if (el.level && el.level !== 'SIN NIVEL') {
            levelsSet.add(el.level);
        }

        // Filtro MATERIAL INTEGRADO: Solo basado en el parámetro real
        if (el.material && el.material !== 'SIN MATERIAL' && el.material.trim() !== '') {
            materialsSet.add(el.material.trim());
        }

        if (el.nombreIntegrado && el.nombreIntegrado !== 'SIN NOMBRE INTEGRADO' && el.nombreIntegrado.trim() !== '') {
            nombresSet.add(el.nombreIntegrado.trim());
        }

        if (el.pilote && el.pilote.trim() !== '') {
            pilotesSet.add(el.pilote.trim());
        }

        if (el.diameter && el.diameter.trim() !== '') {
            diametersSet.add(el.diameter);
        }
    }

    // Direct fallback from model properties if allElements had unmapped values
    if (levelsSet.size === 0 || materialsSet.size === 0 || nombresSet.size === 0) {
        const uniqueModels = getUniqueLoadedModels();
        for (const { model } of uniqueModels) {
            const props = (model as any)?.properties;
            if (props && typeof props === 'object') {
                for (const k of Object.keys(props)) {
                    const item = props[k];
                    if (!item || typeof item !== 'object') continue;
                    if (levelsSet.size === 0) {
                        const l = getValGlobal(item, 'NIVEL INTEGRADO', 'Nivel Integrado', 'nivel integrado', 'NIVEL', 'Nivel', 'nivel', 'Level', 'level', 'LEVEL', 'Storey', 'storey', 'Piso', 'piso', 'Planta', 'planta');
                        if (l && l !== 'SIN NIVEL') levelsSet.add(l.trim());
                    }
                    if (materialsSet.size === 0) {
                        const m = getValGlobal(item, 'MATERIAL INTEGRADO', 'Material Integrado', 'material integrado', 'MATERIAL_INTEGRADO', 'material_integrado');
                        if (m && m !== 'SIN MATERIAL') materialsSet.add(m.trim());
                    }
                    if (nombresSet.size === 0) {
                        const n = getValGlobal(item, 'NOMBRE INTEGRADO', 'Nombre Integrado', 'nombre integrado', 'NOMBRE_INTEGRADO', 'nombre_integrado');
                        if (n && n !== 'SIN NOMBRE INTEGRADO') nombresSet.add(n.trim());
                    }
                }
            }
        }
    }

    const tree: TreeGroup[] = [];
    for (const [className, nombresMap] of classMap.entries()) {
        const subgroups: TreeSubGroup[] = [];
        const allItemsInClass: string[] = [];

        for (const [nombre, itemsSet] of nombresMap.entries()) {
            const sortedItems = Array.from(itemsSet).sort((a, b) => a.localeCompare(b, 'es'));
            subgroups.push({
                nombre,
                items: sortedItems
            });
            allItemsInClass.push(...sortedItems);
        }

        subgroups.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

        tree.push({
            name: className,
            subgroups,
            categories: allItemsInClass
        });
    }
    tree.sort((a, b) => a.name.localeCompare(b.name, 'es'));

    const levels = Array.from(levelsSet).sort((a, b) => {
        const getNum = (s: string) => {
            const m = s.match(/\d+/);
            return m ? parseInt(m[0], 10) : Infinity;
        };
        const na = getNum(a);
        const nb = getNum(b);
        if (na !== nb) return na - nb;
        return a.localeCompare(b, 'es');
    });

    const materials = Array.from(materialsSet).sort((a, b) => a.localeCompare(b, 'es'));
    const nombresIntegrados = Array.from(nombresSet).sort((a, b) => a.localeCompare(b, 'es'));

    const pilotes = Array.from(pilotesSet).sort((a, b) => {
        const na = parseInt(a, 10);
        const nb = parseInt(b, 10);
        if (!isNaN(na) && !isNaN(nb)) return na - nb;
        return a.localeCompare(b, 'es');
    });

    const asNumber = (v: string) => {
        const n = Number(String(v).replace(',', '.').replace(/[^\d.\-]/g, ''));
        return Number.isFinite(n) ? n : null;
    };
    const diameters = Array.from(diametersSet).sort((a, b) => {
        const na = asNumber(a);
        const nb = asNumber(b);
        if (na !== null && nb !== null) return na - nb;
        if (na !== null) return -1;
        if (nb !== null) return 1;
        return a.localeCompare(b, 'es');
    });

    return { tree, levels, materials, nombresIntegrados, pilotes, diameters };
}

async function applyFiltersToViewerGlobal() {
    const allElements = extractAllElementsGlobal('ALL');
    if (allElements.length === 0) return;

    const uniqueModels = getUniqueLoadedModels();
    const isSanitary = isSanitaryModelGlobal();
    const isTreeFilterActive = selectedClassifications.size > 0 || selectedCategories.size > 0;
    const isLevelFilterActive = selectedLevels.size > 0;
    const isMaterialFilterActive = selectedMaterials.size > 0;
    const isNombreFilterActive = selectedNombresIntegrados.size > 0;
    const isPiloteFilterActive = selectedPilotes.size > 0;
    const isDiameterFilterActive = isSanitary && selectedDiameter !== 'Todos';

    const activeCustomFilters = customClassifications.filter(c => c.selectedValues.size > 0);
    const isCustomFilterActive = activeCustomFilters.length > 0;

    const hasAnyFilter = isTreeFilterActive || isLevelFilterActive || isMaterialFilterActive || isNombreFilterActive || isPiloteFilterActive || isDiameterFilterActive || isCustomFilterActive;

    // 1. Control instantáneo de visibilidad a nivel de mesh Three.js (0ms)
    // Si un modelo específico está seleccionado:
    // Si hay un filtro activo o isolateActiveModel es true, los otros modelos se ocultan por completo en Three.js
    const shouldHideOtherModels = activeModelFilter !== 'ALL' && (hasAnyFilter || isolateActiveModel);

    for (const m of uniqueModels) {
        const isTargetModel = (m.uuid === activeModelFilter || m.name === activeModelFilter);
        if (m.model && m.model.object) {
            if (activeModelFilter === 'ALL') {
                m.model.object.visible = true;
            } else {
                m.model.object.visible = isTargetModel || !shouldHideOtherModels;
            }
        }
    }

    // 2. Filtrado de elementos
    const visibleElements = allElements.filter(el => {
        const isFromActiveModel = (activeModelFilter === 'ALL' || el.modelUUID === activeModelFilter || el.modelName === activeModelFilter);

        // Si se está filtrando un modelo específico, los demás modelos NUNCA deben mostrarse en el aislamiento
        if (activeModelFilter !== 'ALL' && !isFromActiveModel) {
            return false;
        }

        // Si no hay ningún filtro de categoría/nivel/material, se muestran todos los elementos del modelo activo
        if (!hasAnyFilter) return true;

        const treeMatch = !isTreeFilterActive || 
            selectedCategories.has(el.category) || 
            selectedCategories.has(el.name) || 
            selectedClassifications.has(el.classification) ||
            Array.from(selectedCategories).some(c => (el.name && el.name.toLowerCase().includes(c.toLowerCase())) || (el.detail && el.detail.toLowerCase().includes(c.toLowerCase())));
        const levelMatch = !isLevelFilterActive || selectedLevels.has(el.level);
        const materialMatch = !isMaterialFilterActive || selectedMaterials.has(el.material);
        const nombreMatch = !isNombreFilterActive || (el.nombreIntegrado ? selectedNombresIntegrados.has(el.nombreIntegrado.trim()) : false);
        const piloteMatch = !isPiloteFilterActive || selectedPilotes.has(el.pilote);
        const diameterMatch = !isDiameterFilterActive || el.diameter === selectedDiameter;

        let customMatch = true;
        if (isCustomFilterActive) {
            for (const c of activeCustomFilters) {
                const elVal = getCustomParamValueForElement(el, c.paramName);
                if (!c.selectedValues.has(elVal)) {
                    customMatch = false;
                    break;
                }
            }
        }

        return treeMatch && levelMatch && materialMatch && nombreMatch && piloteMatch && diameterMatch && customMatch;
    });

    const visibleMap: Record<string, Set<number>> = {};
    for (const el of visibleElements) {
        if (!visibleMap[el.modelUUID]) visibleMap[el.modelUUID] = new Set();
        visibleMap[el.modelUUID].add(el.expressID);
    }

    // 3. Aplicar aislamiento en el visor (1 sola llamada atómica en lugar de loops pesados)
    if (hasAnyFilter || activeModelFilter !== 'ALL') {
        const visIds = new Set<number>(visibleElements.map(e => Number(e.expressID || e.id)));
        (window as any).__noraIsolatedVisibleIds = visIds;
        if (visibleElements.length > 0) {
            await hider.isolate(visibleMap);
        } else {
            await hider.set(false);
        }
    } else {
        (window as any).__noraIsolatedVisibleIds = null;
        await hider.set(true);
    }

    if (activeColorMode !== 'none') {
        applyClassificationColorizationToViewer();
    }

    // Trigger cross-filtering event for active data panels (Quantities and Avance)
    window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
}

function renderIntegratedClassificationUI(container: HTMLElement) {
    const uniqueModels = getUniqueLoadedModels();
    const { tree, levels, materials, nombresIntegrados, pilotes, diameters } = getFilterDataGlobal(activeModelFilter);
    const isSanitary = isSanitaryModelGlobal();

    container.innerHTML = '';
    container.style.overflowY = 'auto';
    container.style.overflowX = 'hidden';
    container.style.height = '100%';
    container.style.flex = '1';
    container.style.minHeight = '0';

    const wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.gap = '12px';
    wrapper.style.padding = '10px';
    wrapper.style.paddingBottom = '50px';

    // --- In-place expansion helpers for 0ms, zero-DOM-rebuild interaction ---
    const toggleCategoryExpansion = (tNode: HTMLElement, catName: string, force?: boolean) => {
        const ch = tNode.querySelector(':scope > .filter-tree-children') as HTMLElement | null;
        const chv = tNode.querySelector(':scope > .filter-tree-header > i.fa-solid') as HTMLElement | null;
        if (!ch || !chv) return;

        const isCurrentlyCollapsed = ch.classList.contains('collapsed');
        const shouldExpand = (force !== undefined) ? force : isCurrentlyCollapsed;

        if (shouldExpand) {
            ch.classList.remove('collapsed');
            chv.classList.remove('fa-chevron-right');
            chv.classList.add('fa-chevron-down');
            expandedClassifications.add(catName);
        } else {
            ch.classList.add('collapsed');
            chv.classList.remove('fa-chevron-down');
            chv.classList.add('fa-chevron-right');
            expandedClassifications.delete(catName);
        }
    };

    const toggleSubgroupExpansion = (sgNode: HTMLElement, sgKey: string, force?: boolean) => {
        const ch = sgNode.querySelector(':scope > .filter-subgroup-children') as HTMLElement | null;
        const chv = sgNode.querySelector(':scope > .filter-subgroup-header > i.fa-solid') as HTMLElement | null;
        if (!ch || !chv) return;

        const isCurrentlyCollapsed = ch.classList.contains('collapsed');
        const shouldExpand = (force !== undefined) ? force : isCurrentlyCollapsed;

        if (shouldExpand) {
            ch.classList.remove('collapsed');
            chv.classList.remove('fa-chevron-right');
            chv.classList.add('fa-chevron-down');
            expandedSubgroups.add(sgKey);
        } else {
            ch.classList.add('collapsed');
            chv.classList.remove('fa-chevron-down');
            chv.classList.add('fa-chevron-right');
            expandedSubgroups.delete(sgKey);
        }
    };

    const toggleSectionCollapse = (sectionDiv: HTMLElement, sectionKey: string) => {
        const sHeader = sectionDiv.querySelector(':scope > .filter-section-header') as HTMLElement | null;
        const sContent = sectionDiv.querySelector(':scope > .filter-section-content') as HTMLElement | null;
        const sChevron = sHeader?.querySelector('i.fa-chevron-down, i.fa-chevron-right') as HTMLElement | null;
        if (!sContent) return;

        const isCurrentlyCollapsed = sContent.classList.contains('collapsed');
        if (isCurrentlyCollapsed) {
            sContent.classList.remove('collapsed');
            sHeader?.classList.remove('collapsed');
            if (sChevron) {
                sChevron.classList.remove('fa-chevron-right');
                sChevron.classList.add('fa-chevron-down');
            }
            collapsedSections.delete(sectionKey);
        } else {
            sContent.classList.add('collapsed');
            sHeader?.classList.add('collapsed');
            if (sChevron) {
                sChevron.classList.remove('fa-chevron-down');
                sChevron.classList.add('fa-chevron-right');
            }
            collapsedSections.add(sectionKey);
        }
    };

    // --- Selector de Modelos Federados ---
    if (uniqueModels.length > 0) {
        const modelSelectorBox = document.createElement('div');
        modelSelectorBox.className = 'filter-model-selector-box';
        modelSelectorBox.style.cssText = `
            background: rgba(30, 41, 59, 0.7);
            border: 1px solid rgba(59, 130, 246, 0.3);
            border-radius: 8px;
            padding: 8px 10px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.15);
        `;

        const modelSelectorHeader = document.createElement('div');
        modelSelectorHeader.style.cssText = 'display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 600; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.5px;';
        modelSelectorHeader.innerHTML = `
            <span style="display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-layer-group" style="color: #60a5fa;"></i> Modelo en Filtros</span>
            <span class="badge" style="background: rgba(96, 165, 250, 0.2); color: #60a5fa; padding: 2px 8px; border-radius: 12px; font-size: 10px;">${uniqueModels.length} ${uniqueModels.length === 1 ? 'modelo' : 'modelos'}</span>
        `;
        modelSelectorBox.appendChild(modelSelectorHeader);

        const modelSelect = document.createElement('select');
        modelSelect.className = 'filter-model-select';
        modelSelect.style.cssText = `
            width: 100%;
            background: #0f172a;
            color: #f8fafc;
            border: 1px solid #334155;
            border-radius: 6px;
            padding: 6px 8px;
            font-size: 11px;
            cursor: pointer;
            outline: none;
        `;

        const totalElemCount = uniqueModels.reduce((acc, m) => acc + m.elementCount, 0);
        const allOption = document.createElement('option');
        allOption.value = 'ALL';
        allOption.textContent = `🌐 Todos los modelos federados (${totalElemCount.toLocaleString()} elem)`;
        allOption.selected = (activeModelFilter === 'ALL');
        modelSelect.appendChild(allOption);

        for (const m of uniqueModels) {
            const opt = document.createElement('option');
            opt.value = m.uuid;
            opt.textContent = `📦 ${m.name} (${m.elementCount.toLocaleString()} elem)`;
            if (activeModelFilter === m.uuid || activeModelFilter === m.name) {
                opt.selected = true;
            }
            modelSelect.appendChild(opt);
        }

        modelSelect.addEventListener('change', async (e) => {
            activeModelFilter = (e.target as HTMLSelectElement).value;
            // Clear subcategory selections on model change
            selectedClassifications.clear();
            selectedCategories.clear();
            selectedLevels.clear();
            selectedMaterials.clear();
            selectedPilotes.clear();
            renderIntegratedClassificationUI(container);
            await applyFiltersToViewerGlobal();
        });
        modelSelectorBox.appendChild(modelSelect);

        if (uniqueModels.length > 1) {
            const isolateRow = document.createElement('label');
            isolateRow.style.cssText = 'display: flex; align-items: center; gap: 8px; font-size: 11px; color: #cbd5e1; cursor: pointer; user-select: none; padding-top: 2px;';

            const isolateCheckbox = document.createElement('input');
            isolateCheckbox.type = 'checkbox';
            isolateCheckbox.checked = isolateActiveModel;
            isolateCheckbox.style.cursor = 'pointer';
            isolateCheckbox.addEventListener('change', async (e) => {
                isolateActiveModel = (e.target as HTMLInputElement).checked;
                await applyFiltersToViewerGlobal();
            });

            const isolateLabel = document.createElement('span');
            isolateLabel.innerHTML = '<i class="fa-solid fa-crosshairs" style="color: #38bdf8; margin-right: 4px;"></i> Aislar modelo activo (ocultar los demás)';

            isolateRow.appendChild(isolateCheckbox);
            isolateRow.appendChild(isolateLabel);
            modelSelectorBox.appendChild(isolateRow);
        }

        wrapper.appendChild(modelSelectorBox);
    }

    const actionToolbar = document.createElement('div');
    actionToolbar.style.display = 'flex';
    actionToolbar.style.gap = '6px';
    actionToolbar.style.width = '100%';

    const resetBtn = document.createElement('button');
    resetBtn.className = 'filter-reset-btn';
    resetBtn.style.flex = '1';
    resetBtn.style.padding = '6px 4px';
    resetBtn.style.fontSize = '10px';
    resetBtn.innerHTML = '<i class="fa-solid fa-filter-circle-xmark"></i> Limpiar';
    resetBtn.title = 'Limpiar todos los filtros';
    resetBtn.addEventListener('click', async () => {
        resetFilters();
        await hider.set(true);
        await updateClassificationUI();
        await applyFiltersToViewerGlobal();
        window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
    });

    const expandAllBtn = document.createElement('button');
    expandAllBtn.className = 'filter-reset-btn';
    expandAllBtn.style.flex = '1';
    expandAllBtn.style.padding = '6px 4px';
    expandAllBtn.style.fontSize = '10px';
    expandAllBtn.innerHTML = '<i class="fa-solid fa-square-plus"></i> Expandir';
    expandAllBtn.title = 'Expandir todas las categorías (Instantáneo)';
    expandAllBtn.addEventListener('click', () => {
        const allTreeNodes = wrapper.querySelectorAll<HTMLElement>('.filter-tree-node');
        allTreeNodes.forEach(tn => {
            const catName = tn.dataset.classificationName;
            if (catName) toggleCategoryExpansion(tn, catName, true);
        });
        const allSubgroups = wrapper.querySelectorAll<HTMLElement>('.filter-subgroup-node');
        allSubgroups.forEach(sg => {
            const sgKey = sg.dataset.subgroupKey;
            if (sgKey) toggleSubgroupExpansion(sg, sgKey, true);
        });
    });

    const collapseAllBtn = document.createElement('button');
    collapseAllBtn.className = 'filter-reset-btn';
    collapseAllBtn.style.flex = '1';
    collapseAllBtn.style.padding = '6px 4px';
    collapseAllBtn.style.fontSize = '10px';
    collapseAllBtn.innerHTML = '<i class="fa-solid fa-square-minus"></i> Recoger';
    collapseAllBtn.title = 'Recoger todas las categorías (Instantáneo)';
    collapseAllBtn.addEventListener('click', () => {
        const allTreeNodes = wrapper.querySelectorAll<HTMLElement>('.filter-tree-node');
        allTreeNodes.forEach(tn => {
            const catName = tn.dataset.classificationName;
            if (catName) toggleCategoryExpansion(tn, catName, false);
        });
        const allSubgroups = wrapper.querySelectorAll<HTMLElement>('.filter-subgroup-node');
        allSubgroups.forEach(sg => {
            const sgKey = sg.dataset.subgroupKey;
            if (sgKey) toggleSubgroupExpansion(sg, sgKey, false);
        });
        expandedClassifications.clear();
        expandedSubgroups.clear();
    });

    actionToolbar.appendChild(resetBtn);
    actionToolbar.appendChild(expandAllBtn);
    actionToolbar.appendChild(collapseAllBtn);
    wrapper.appendChild(actionToolbar);

    const classSection = document.createElement('div');
    classSection.className = 'filter-section';

    const classHeader = document.createElement('div');
    classHeader.className = 'filter-section-header';
    const isClassCollapsed = collapsedSections.has('classification');
    if (isClassCollapsed) classHeader.classList.add('collapsed');

    const classTitleDiv = document.createElement('div');
    classTitleDiv.style.display = 'flex';
    classTitleDiv.style.alignItems = 'center';
    classTitleDiv.style.gap = '8px';

    const classSpan = document.createElement('span');
    classSpan.textContent = 'Clasificación / Categoría';
    classTitleDiv.appendChild(classSpan);

    const classColorBtn = document.createElement('button');
    classColorBtn.className = `filter-color-toggle-btn ${activeColorMode === 'classification' ? 'active' : ''}`;
    classColorBtn.title = 'Colorear modelo por Clasificación';
    classColorBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
    classColorBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (activeColorMode === 'classification') {
            activeColorMode = 'none';
            clearClassificationColorization();
        } else {
            activeColorMode = 'classification';
            applyClassificationColorizationToViewer();
        }
        renderIntegratedClassificationUI(container);
    });
    classTitleDiv.appendChild(classColorBtn);

    const classChevron = document.createElement('i');
    classChevron.className = isClassCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';

    classHeader.appendChild(classTitleDiv);
    classHeader.appendChild(classChevron);
    classHeader.addEventListener('click', () => {
        toggleSectionCollapse(classSection, 'classification');
    });
    classSection.appendChild(classHeader);

    const classContent = document.createElement('div');
    classContent.className = 'filter-section-content';
    if (isClassCollapsed) classContent.classList.add('collapsed');

    for (const node of tree) {
        const treeNode = document.createElement('div');
        treeNode.className = 'filter-tree-node';
        treeNode.dataset.classificationName = node.name;

        const allCatsSelected = node.categories.length > 0 && node.categories.every(cat => selectedCategories.has(cat));
        const someCatsSelected = node.categories.some(cat => selectedCategories.has(cat));
        const isClassSelected = selectedClassifications.has(node.name) || allCatsSelected;

        const isExpanded = expandedClassifications.has(node.name);
        const isCollapsed = !isExpanded;

        const nodeHeader = document.createElement('div');
        nodeHeader.className = 'filter-tree-header';

        const chevron = document.createElement('i');
        chevron.className = isCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';
        chevron.style.cursor = 'pointer';
        chevron.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleCategoryExpansion(treeNode, node.name);
        });
        nodeHeader.appendChild(chevron);

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = isClassSelected;
        checkbox.style.margin = '0 5px';
        // @ts-ignore
        checkbox.indeterminate = someCatsSelected && !allCatsSelected;
        nodeHeader.appendChild(checkbox);

        const labelText = document.createElement('span');
        labelText.textContent = node.name;
        labelText.style.flex = '1';
        labelText.addEventListener('click', () => {
            toggleCategoryExpansion(treeNode, node.name);
        });
        nodeHeader.appendChild(labelText);

        if (activeColorMode === 'classification' && currentClassificationColorsMap.has(node.name)) {
            const dot = document.createElement('span');
            dot.className = 'color-dot-indicator';
            dot.style.backgroundColor = currentClassificationColorsMap.get(node.name)!;
            nodeHeader.appendChild(dot);
        }

        treeNode.appendChild(nodeHeader);

        const childrenDiv = document.createElement('div');
        childrenDiv.className = 'filter-tree-children';
        if (isCollapsed) childrenDiv.classList.add('collapsed');

        const updateParentNodeCheckbox = () => {
            const allNowSelected = node.categories.length > 0 && node.categories.every(cat => selectedCategories.has(cat));
            const someNowSelected = node.categories.some(cat => selectedCategories.has(cat));
            if (allNowSelected) {
                selectedClassifications.add(node.name);
                checkbox.checked = true;
                checkbox.indeterminate = false;
            } else if (someNowSelected) {
                selectedClassifications.delete(node.name);
                checkbox.checked = false;
                checkbox.indeterminate = true;
            } else {
                selectedClassifications.delete(node.name);
                checkbox.checked = false;
                checkbox.indeterminate = false;
            }
        };

        checkbox.addEventListener('change', async (e) => {
            const checked = (e.target as HTMLInputElement).checked;
            checkbox.indeterminate = false;
            if (checked) {
                selectedClassifications.add(node.name);
                for (const cat of node.categories) {
                    selectedCategories.add(cat);
                }
            } else {
                selectedClassifications.delete(node.name);
                for (const cat of node.categories) {
                    selectedCategories.delete(cat);
                }
            }
            const childInputs = childrenDiv.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
            childInputs.forEach(ci => { 
                ci.checked = checked; 
                ci.indeterminate = false;
            });
            await applyFiltersToViewerGlobal();
        });

        // Segundo nivel: NOMBRE INTEGRADO
        for (const subgroup of node.subgroups) {
            const sgKey = `${node.name}:::${subgroup.nombre}`;
            const isSgExpanded = expandedSubgroups.has(sgKey);
            const isSgCollapsed = !isSgExpanded;

            const allSgSelected = subgroup.items.length > 0 && subgroup.items.every(cat => selectedCategories.has(cat));
            const someSgSelected = subgroup.items.some(cat => selectedCategories.has(cat));

            const subgroupDiv = document.createElement('div');
            subgroupDiv.className = 'filter-subgroup-node';
            subgroupDiv.dataset.subgroupKey = sgKey;

            const subgroupHeader = document.createElement('div');
            subgroupHeader.className = 'filter-subgroup-header';

            const sgChevron = document.createElement('i');
            sgChevron.className = isSgCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';
            sgChevron.style.cursor = 'pointer';
            sgChevron.style.fontSize = '9px';
            sgChevron.style.width = '12px';
            sgChevron.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleSubgroupExpansion(subgroupDiv, sgKey);
            });
            subgroupHeader.appendChild(sgChevron);

            const sgCheckbox = document.createElement('input');
            sgCheckbox.type = 'checkbox';
            sgCheckbox.checked = allSgSelected;
            // @ts-ignore
            sgCheckbox.indeterminate = someSgSelected && !allSgSelected;
            sgCheckbox.style.margin = '0 4px';
            subgroupHeader.appendChild(sgCheckbox);

            const sgLabel = document.createElement('span');
            sgLabel.innerHTML = `<span style="color: #60a5fa; font-weight: 600;">${subgroup.nombre}</span> <span style="font-size: 10px; opacity: 0.7;">(${subgroup.items.length})</span>`;
            sgLabel.style.flex = '1';
            sgLabel.style.cursor = 'pointer';
            sgLabel.addEventListener('click', () => {
                toggleSubgroupExpansion(subgroupDiv, sgKey);
            });
            subgroupHeader.appendChild(sgLabel);

            subgroupDiv.appendChild(subgroupHeader);

            const sgChildrenDiv = document.createElement('div');
            sgChildrenDiv.className = 'filter-subgroup-children';
            if (isSgCollapsed) sgChildrenDiv.classList.add('collapsed');

            sgCheckbox.addEventListener('change', async (e) => {
                const checked = (e.target as HTMLInputElement).checked;
                sgCheckbox.indeterminate = false;
                if (checked) {
                    for (const it of subgroup.items) {
                        selectedCategories.add(it);
                    }
                } else {
                    for (const it of subgroup.items) {
                        selectedCategories.delete(it);
                    }
                }
                const leafInputs = sgChildrenDiv.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
                leafInputs.forEach(li => { 
                    li.checked = checked; 
                    li.indeterminate = false;
                });
                updateParentNodeCheckbox();
                await applyFiltersToViewerGlobal();
            });

            // Tercer nivel: Elementos individuales bajo el NOMBRE INTEGRADO
            for (const category of subgroup.items) {
                const childItem = document.createElement('label');
                childItem.className = 'filter-checkbox-item';

                const childCheckbox = document.createElement('input');
                childCheckbox.type = 'checkbox';
                childCheckbox.checked = selectedCategories.has(category);
                childCheckbox.addEventListener('change', async (e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    if (checked) {
                        selectedCategories.add(category);
                    } else {
                        selectedCategories.delete(category);
                    }

                    // Update subgroup checkbox
                    const allNowSg = subgroup.items.every(cat => selectedCategories.has(cat));
                    const someNowSg = subgroup.items.some(cat => selectedCategories.has(cat));
                    sgCheckbox.checked = allNowSg;
                    // @ts-ignore
                    sgCheckbox.indeterminate = someNowSg && !allNowSg;

                    // Update parent node checkbox
                    updateParentNodeCheckbox();

                    await applyFiltersToViewerGlobal();
                });

                childItem.appendChild(childCheckbox);

                const childSpan = document.createElement('span');
                childSpan.textContent = category;
                childItem.appendChild(childSpan);

                sgChildrenDiv.appendChild(childItem);
            }

            subgroupDiv.appendChild(sgChildrenDiv);
            childrenDiv.appendChild(subgroupDiv);
        }

        treeNode.appendChild(childrenDiv);
        classContent.appendChild(treeNode);
    }
    classSection.appendChild(classContent);
    wrapper.appendChild(classSection);

    if (levels.length > 0 || uniqueModels.length > 0) {
        const levelsSection = document.createElement('div');
        levelsSection.className = 'filter-section';

        const levelsHeader = document.createElement('div');
        levelsHeader.className = 'filter-section-header';
        const isLevelsCollapsed = collapsedSections.has('levels');
        if (isLevelsCollapsed) levelsHeader.classList.add('collapsed');

        const levelsTitleDiv = document.createElement('div');
        levelsTitleDiv.style.display = 'flex';
        levelsTitleDiv.style.alignItems = 'center';
        levelsTitleDiv.style.gap = '8px';

        const levelsSpan = document.createElement('span');
        levelsSpan.textContent = 'Niveles';
        levelsTitleDiv.appendChild(levelsSpan);

        if (levels.length > 0) {
            const levelsColorBtn = document.createElement('button');
            levelsColorBtn.className = `filter-color-toggle-btn ${activeColorMode === 'levels' ? 'active' : ''}`;
            levelsColorBtn.title = 'Colorear modelo por Niveles';
            levelsColorBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
            levelsColorBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (activeColorMode === 'levels') {
                    activeColorMode = 'none';
                    clearClassificationColorization();
                } else {
                    activeColorMode = 'levels';
                    applyClassificationColorizationToViewer();
                }
                renderIntegratedClassificationUI(container);
            });
            levelsTitleDiv.appendChild(levelsColorBtn);
        }

        const levelsChevron = document.createElement('i');
        levelsChevron.className = isLevelsCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';

        levelsHeader.appendChild(levelsTitleDiv);
        levelsHeader.appendChild(levelsChevron);
        levelsHeader.addEventListener('click', () => {
            toggleSectionCollapse(levelsSection, 'levels');
        });
        levelsSection.appendChild(levelsHeader);

        const levelsContent = document.createElement('div');
        levelsContent.className = 'filter-section-content';
        if (isLevelsCollapsed) levelsContent.classList.add('collapsed');

        const levelsGrid = document.createElement('div');
        levelsGrid.className = 'levels-grid';

        if (levels.length === 0) {
            const emptyNotice = document.createElement('div');
            emptyNotice.style.fontSize = '11px';
            emptyNotice.style.color = '#888';
            emptyNotice.style.padding = '4px 6px';
            emptyNotice.textContent = 'Sin niveles detectados en el modelo';
            levelsGrid.appendChild(emptyNotice);
        } else {
            for (const level of levels) {
                const levelBtn = document.createElement('button');
                levelBtn.className = 'level-filter-btn';
                if (selectedLevels.has(level)) levelBtn.classList.add('active');

                if (activeColorMode === 'levels' && currentClassificationColorsMap.has(level)) {
                    const dot = document.createElement('span');
                    dot.className = 'level-color-bar';
                    dot.style.backgroundColor = currentClassificationColorsMap.get(level)!;
                    levelBtn.appendChild(dot);
                }

                const levelText = document.createTextNode(level);
                levelBtn.appendChild(levelText);
                levelBtn.title = level;
                levelBtn.addEventListener('click', async () => {
                    if (selectedLevels.has(level)) {
                        selectedLevels.delete(level);
                        levelBtn.classList.remove('active');
                    } else {
                        selectedLevels.add(level);
                        levelBtn.classList.add('active');
                    }
                    await applyFiltersToViewerGlobal();
                });
                levelsGrid.appendChild(levelBtn);
            }
        }

        levelsContent.appendChild(levelsGrid);
        levelsSection.appendChild(levelsContent);
        wrapper.appendChild(levelsSection);
    }

    if (materials.length > 0 || uniqueModels.length > 0) {
        const materialsSection = document.createElement('div');
        materialsSection.className = 'filter-section';

        const materialsHeader = document.createElement('div');
        materialsHeader.className = 'filter-section-header';
        const isMaterialsCollapsed = collapsedSections.has('materials');
        if (isMaterialsCollapsed) materialsHeader.classList.add('collapsed');

        const materialsTitleDiv = document.createElement('div');
        materialsTitleDiv.style.display = 'flex';
        materialsTitleDiv.style.alignItems = 'center';
        materialsTitleDiv.style.gap = '8px';

        const materialsSpan = document.createElement('span');
        materialsSpan.textContent = 'Material Integrado';
        materialsTitleDiv.appendChild(materialsSpan);

        if (materials.length > 0) {
            const materialsColorBtn = document.createElement('button');
            materialsColorBtn.className = `filter-color-toggle-btn ${activeColorMode === 'materials' ? 'active' : ''}`;
            materialsColorBtn.title = 'Colorear modelo por Material Integrado';
            materialsColorBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
            materialsColorBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (activeColorMode === 'materials') {
                    activeColorMode = 'none';
                    clearClassificationColorization();
                } else {
                    activeColorMode = 'materials';
                    applyClassificationColorizationToViewer();
                }
                renderIntegratedClassificationUI(container);
            });
            materialsTitleDiv.appendChild(materialsColorBtn);
        }

        const materialsChevron = document.createElement('i');
        materialsChevron.className = isMaterialsCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';

        materialsHeader.appendChild(materialsTitleDiv);
        materialsHeader.appendChild(materialsChevron);
        materialsHeader.addEventListener('click', () => {
            toggleSectionCollapse(materialsSection, 'materials');
        });
        materialsSection.appendChild(materialsHeader);

        const materialsContent = document.createElement('div');
        materialsContent.className = 'filter-section-content';
        if (isMaterialsCollapsed) materialsContent.classList.add('collapsed');

        const materialsGrid = document.createElement('div');
        materialsGrid.className = 'levels-grid';

        if (materials.length === 0) {
            const emptyNotice = document.createElement('div');
            emptyNotice.style.fontSize = '11px';
            emptyNotice.style.color = '#888';
            emptyNotice.style.padding = '4px 6px';
            emptyNotice.textContent = 'Sin materiales detectados en el modelo';
            materialsGrid.appendChild(emptyNotice);
        } else {
            for (const mat of materials) {
                const matBtn = document.createElement('button');
                matBtn.className = 'level-filter-btn';
                if (selectedMaterials.has(mat)) matBtn.classList.add('active');

                if (activeColorMode === 'materials' && currentClassificationColorsMap.has(mat)) {
                    const dot = document.createElement('span');
                    dot.className = 'level-color-bar';
                    dot.style.backgroundColor = currentClassificationColorsMap.get(mat)!;
                    matBtn.appendChild(dot);
                }

                const matText = document.createTextNode(mat);
                matBtn.appendChild(matText);
                matBtn.title = mat;
                matBtn.addEventListener('click', async () => {
                    if (selectedMaterials.has(mat)) {
                        selectedMaterials.delete(mat);
                        matBtn.classList.remove('active');
                    } else {
                        selectedMaterials.add(mat);
                        matBtn.classList.add('active');
                    }
                    await applyFiltersToViewerGlobal();
                });
                materialsGrid.appendChild(matBtn);
            }
        }

        materialsContent.appendChild(materialsGrid);
        materialsSection.appendChild(materialsContent);
        wrapper.appendChild(materialsSection);
    }

    // --- 4° Filtro: NOMBRE INTEGRADO únicamente ---
    if (nombresIntegrados.length > 0 || uniqueModels.length > 0) {
        const nombresSection = document.createElement('div');
        nombresSection.className = 'filter-section';

        const nombresHeader = document.createElement('div');
        nombresHeader.className = 'filter-section-header';
        const isNombresCollapsed = collapsedSections.has('nombres');
        if (isNombresCollapsed) nombresHeader.classList.add('collapsed');

        const nombresTitleDiv = document.createElement('div');
        nombresTitleDiv.style.display = 'flex';
        nombresTitleDiv.style.alignItems = 'center';
        nombresTitleDiv.style.gap = '8px';

        const nombresSpan = document.createElement('span');
        nombresSpan.textContent = 'Nombre Integrado';
        nombresTitleDiv.appendChild(nombresSpan);

        if (nombresIntegrados.length > 0) {
            const nombresColorBtn = document.createElement('button');
            nombresColorBtn.className = `filter-color-toggle-btn ${activeColorMode === 'nombres' ? 'active' : ''}`;
            nombresColorBtn.title = 'Colorear modelo por Nombre Integrado';
            nombresColorBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
            nombresColorBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (activeColorMode === 'nombres') {
                    activeColorMode = 'none';
                    clearClassificationColorization();
                } else {
                    activeColorMode = 'nombres';
                    applyClassificationColorizationToViewer();
                }
                renderIntegratedClassificationUI(container);
            });
            nombresTitleDiv.appendChild(nombresColorBtn);
        }

        const nombresChevron = document.createElement('i');
        nombresChevron.className = isNombresCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';

        nombresHeader.appendChild(nombresTitleDiv);
        nombresHeader.appendChild(nombresChevron);
        nombresHeader.addEventListener('click', () => {
            toggleSectionCollapse(nombresSection, 'nombres');
        });
        nombresSection.appendChild(nombresHeader);

        const nombresContent = document.createElement('div');
        nombresContent.className = 'filter-section-content';
        if (isNombresCollapsed) nombresContent.classList.add('collapsed');

        const nombresGrid = document.createElement('div');
        nombresGrid.className = 'levels-grid';

        if (nombresIntegrados.length === 0) {
            const emptyNotice = document.createElement('div');
            emptyNotice.style.fontSize = '11px';
            emptyNotice.style.color = '#888';
            emptyNotice.style.padding = '4px 6px';
            emptyNotice.textContent = 'Sin nombres integrados detectados en el modelo';
            nombresGrid.appendChild(emptyNotice);
        } else {
            for (const nom of nombresIntegrados) {
                const nomBtn = document.createElement('button');
                nomBtn.className = 'level-filter-btn';
                if (selectedNombresIntegrados.has(nom)) nomBtn.classList.add('active');

                if (activeColorMode === 'nombres' && currentClassificationColorsMap.has(nom)) {
                    const dot = document.createElement('span');
                    dot.className = 'level-color-bar';
                    dot.style.backgroundColor = currentClassificationColorsMap.get(nom)!;
                    nomBtn.appendChild(dot);
                }

                const nomText = document.createTextNode(nom);
                nomBtn.appendChild(nomText);
                nomBtn.title = nom;
                nomBtn.addEventListener('click', async () => {
                    if (selectedNombresIntegrados.has(nom)) {
                        selectedNombresIntegrados.delete(nom);
                        nomBtn.classList.remove('active');
                    } else {
                        selectedNombresIntegrados.add(nom);
                        nomBtn.classList.add('active');
                    }
                    await applyFiltersToViewerGlobal();
                });
                nombresGrid.appendChild(nomBtn);
            }
        }

        nombresContent.appendChild(nombresGrid);
        nombresSection.appendChild(nombresContent);
        wrapper.appendChild(nombresSection);
    }

    if (pilotes.length > 0) {
        const pilotesSection = document.createElement('div');
        pilotesSection.className = 'filter-section';

        const pilotesHeader = document.createElement('div');
        pilotesHeader.className = 'filter-section-header';
        const isPilotesCollapsed = collapsedSections.has('pilotes');
        if (isPilotesCollapsed) pilotesHeader.classList.add('collapsed');

        const pilotesTitleDiv = document.createElement('div');
        pilotesTitleDiv.style.display = 'flex';
        pilotesTitleDiv.style.alignItems = 'center';
        pilotesTitleDiv.style.gap = '8px';

        const pilotesSpan = document.createElement('span');
        pilotesSpan.textContent = 'Número de Pilote';
        pilotesTitleDiv.appendChild(pilotesSpan);

        const pilotesColorBtn = document.createElement('button');
        pilotesColorBtn.className = `filter-color-toggle-btn ${activeColorMode === 'pilotes' ? 'active' : ''}`;
        pilotesColorBtn.title = 'Colorear modelo por Número de Pilote';
        pilotesColorBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
        pilotesColorBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (activeColorMode === 'pilotes') {
                activeColorMode = 'none';
                clearClassificationColorization();
            } else {
                activeColorMode = 'pilotes';
                applyClassificationColorizationToViewer();
            }
            renderIntegratedClassificationUI(container);
        });
        pilotesTitleDiv.appendChild(pilotesColorBtn);

        const pilotesChevron = document.createElement('i');
        pilotesChevron.className = isPilotesCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';

        pilotesHeader.appendChild(pilotesTitleDiv);
        pilotesHeader.appendChild(pilotesChevron);
        pilotesHeader.addEventListener('click', () => {
            toggleSectionCollapse(pilotesSection, 'pilotes');
        });
        pilotesSection.appendChild(pilotesHeader);

        const pilotesContent = document.createElement('div');
        pilotesContent.className = 'filter-section-content';
        if (isPilotesCollapsed) pilotesContent.classList.add('collapsed');

        const pilotesGrid = document.createElement('div');
        pilotesGrid.className = 'levels-grid';

        for (const pil of pilotes) {
            const pilBtn = document.createElement('button');
            pilBtn.className = 'level-filter-btn';
            if (selectedPilotes.has(pil)) pilBtn.classList.add('active');

            if (activeColorMode === 'pilotes' && currentClassificationColorsMap.has(pil)) {
                const dot = document.createElement('span');
                dot.className = 'level-color-bar';
                dot.style.backgroundColor = currentClassificationColorsMap.get(pil)!;
                pilBtn.appendChild(dot);
            }

            const pilText = document.createTextNode(pil);
            pilBtn.appendChild(pilText);
            pilBtn.title = `Pilote ${pil}`;
            pilBtn.addEventListener('click', async () => {
                if (selectedPilotes.has(pil)) {
                    selectedPilotes.delete(pil);
                    pilBtn.classList.remove('active');
                } else {
                    selectedPilotes.add(pil);
                    pilBtn.classList.add('active');
                }
                await applyFiltersToViewerGlobal();
            });
            pilotesGrid.appendChild(pilBtn);
        }

        pilotesContent.appendChild(pilotesGrid);
        pilotesSection.appendChild(pilotesContent);
        wrapper.appendChild(pilotesSection);
    }

    if (isSanitary && diameters.length > 0) {
        const diameterSection = document.createElement('div');
        diameterSection.className = 'filter-section';

        const diameterHeader = document.createElement('div');
        diameterHeader.className = 'filter-section-header';
        const isDiameterCollapsed = collapsedSections.has('diameter');
        if (isDiameterCollapsed) diameterHeader.classList.add('collapsed');
        diameterHeader.innerHTML = `
            <span>Diámetros</span>
            <i class="fa-solid ${isDiameterCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}"></i>
        `;
        diameterHeader.addEventListener('click', () => {
            toggleSectionCollapse(diameterSection, 'diameter');
        });
        diameterSection.appendChild(diameterHeader);

        const diameterContent = document.createElement('div');
        diameterContent.className = 'filter-section-content';
        if (isDiameterCollapsed) diameterContent.classList.add('collapsed');

        const select = document.createElement('select');
        select.className = 'diameter-select';

        const allOption = document.createElement('option');
        allOption.value = 'Todos';
        allOption.textContent = 'Todos';
        allOption.selected = (selectedDiameter === 'Todos');
        select.appendChild(allOption);

        for (const d of diameters) {
            const opt = document.createElement('option');
            opt.value = d;
            opt.textContent = d;
            opt.selected = (selectedDiameter === d);
            select.appendChild(opt);
        }

        select.addEventListener('change', async (e) => {
            selectedDiameter = (e.target as HTMLSelectElement).value;
            await applyFiltersToViewerGlobal();
        });

        diameterContent.appendChild(select);
        diameterSection.appendChild(diameterContent);
        wrapper.appendChild(diameterSection);
    }

    // =========================================================================
    // SECCIÓN: CLASIFICACIONES PERSONALIZADAS (POR PARÁMETROS DEL MODELO)
    // =========================================================================
    const customSectionWrapper = document.createElement('div');
    customSectionWrapper.className = 'custom-classifications-section-wrapper';
    customSectionWrapper.style.cssText = 'margin-top: 14px; padding-top: 12px; border-top: 2px dashed rgba(2, 73, 89, 0.2); display: flex; flex-direction: column; gap: 8px;';

    // Header de la sección de clasificaciones personalizadas
    const customSectionTitleRow = document.createElement('div');
    customSectionTitleRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 0 2px;';

    const customTitleLabel = document.createElement('div');
    customTitleLabel.style.cssText = 'display: flex; align-items: center; gap: 6px; font-weight: 800; font-size: 11px; color: var(--primary-color, #024959); letter-spacing: 0.5px; text-transform: uppercase;';
    customTitleLabel.innerHTML = `<i class="fa-solid fa-sliders"></i> <span>Mis Clasificaciones</span> <span style="background: rgba(2, 73, 89, 0.12); color: var(--primary-color, #024959); font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 8px;">${customClassifications.length}</span>`;

    const addClassificationBtn = document.createElement('button');
    addClassificationBtn.className = 'filter-reset-btn';
    addClassificationBtn.style.cssText = 'padding: 4px 8px; font-size: 10px; font-weight: 700; background: var(--primary-color, #024959); color: #fff; border-color: var(--primary-color, #024959); display: flex; align-items: center; gap: 5px; border-radius: 4px; cursor: pointer;';
    addClassificationBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Nueva';
    addClassificationBtn.title = 'Crear nueva clasificación basada en parámetros del modelo';
    addClassificationBtn.addEventListener('click', () => {
        showCustomParamPicker = !showCustomParamPicker;
        renderIntegratedClassificationUI(container);
    });

    customSectionTitleRow.appendChild(customTitleLabel);
    customSectionTitleRow.appendChild(addClassificationBtn);
    customSectionWrapper.appendChild(customSectionTitleRow);

    if (showCustomParamPicker) {
        const pickerBox = document.createElement('div');
        pickerBox.className = 'custom-param-picker-box';
        pickerBox.style.cssText = 'background: #ffffff; border: 1px solid var(--border-color, #e2e8f0); border-radius: 6px; padding: 10px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); display: flex; flex-direction: column; gap: 8px;';

        const pickerHeader = document.createElement('div');
        pickerHeader.style.cssText = 'display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 700; color: #1e293b;';
        pickerHeader.innerHTML = `<span>Parámetros del modelo cargado</span>`;
        const closePickerBtn = document.createElement('button');
        closePickerBtn.style.cssText = 'border: none; background: transparent; font-size: 14px; cursor: pointer; color: #64748b; line-height: 1; padding: 0 2px;';
        closePickerBtn.innerHTML = '&times;';
        closePickerBtn.addEventListener('click', () => {
            showCustomParamPicker = false;
            renderIntegratedClassificationUI(container);
        });
        pickerHeader.appendChild(closePickerBtn);
        pickerBox.appendChild(pickerHeader);

        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.placeholder = 'Buscar parámetro (ej. EJECUTADO, 5D_COD...)...';
        searchInput.style.cssText = 'width: 100%; box-sizing: border-box; padding: 6px 8px; font-size: 11px; border: 1px solid #cbd5e1; border-radius: 4px; outline: none;';
        pickerBox.appendChild(searchInput);

        const paramsListContainer = document.createElement('div');
        paramsListContainer.style.cssText = 'max-height: 180px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px;';
        
        const availableParams = getAvailableModelParameters();
        const existingParamNames = new Set(customClassifications.map(c => c.paramName.toUpperCase()));

        const renderParamsList = (filterText: string) => {
            paramsListContainer.innerHTML = '';
            const filtered = availableParams.filter(p => !filterText || p.name.toLowerCase().includes(filterText.toLowerCase()));
            if (filtered.length === 0) {
                const empty = document.createElement('div');
                empty.style.cssText = 'font-size: 11px; color: #94a3b8; text-align: center; padding: 8px;';
                empty.textContent = availableParams.length === 0 ? 'No se detectaron parámetros en el modelo cargado' : 'Sin coincidencias';
                paramsListContainer.appendChild(empty);
                return;
            }

            for (const param of filtered) {
                const isAlreadyAdded = existingParamNames.has(param.name.toUpperCase());
                const item = document.createElement('div');
                item.style.cssText = `display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; border-radius: 4px; font-size: 11px; cursor: ${isAlreadyAdded ? 'default' : 'pointer'}; background: ${isAlreadyAdded ? '#f1f5f9' : '#f8fafc'}; border: 1px solid #e2e8f0; transition: background 0.15s;`;
                if (!isAlreadyAdded) {
                    item.addEventListener('mouseenter', () => item.style.background = '#e2e8f0');
                    item.addEventListener('mouseleave', () => item.style.background = '#f8fafc');
                    item.addEventListener('click', () => {
                        customClassifications.push({
                            id: 'custom_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                            paramName: param.name,
                            selectedValues: new Set<string>(),
                            isCollapsed: false
                        });
                        saveCustomClassificationsToStorage();
                        showCustomParamPicker = false;
                        renderIntegratedClassificationUI(container);
                    });
                }

                const nameDiv = document.createElement('div');
                nameDiv.style.cssText = 'display: flex; flex-direction: column; gap: 1px; overflow: hidden;';
                nameDiv.innerHTML = `<span style="font-weight: 600; color: ${isAlreadyAdded ? '#94a3b8' : '#0f172a'}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${param.name}</span><span style="font-size: 9px; color: #94a3b8;">${param.count} elementos</span>`;

                const actionDiv = document.createElement('div');
                if (isAlreadyAdded) {
                    actionDiv.innerHTML = '<i class="fa-solid fa-check" style="color: #10b981; font-size: 11px;" title="Ya agregada"></i>';
                } else {
                    actionDiv.innerHTML = '<i class="fa-solid fa-plus" style="color: var(--primary-color, #024959); font-size: 11px;"></i>';
                }

                item.appendChild(nameDiv);
                item.appendChild(actionDiv);
                paramsListContainer.appendChild(item);
            }
        };

        searchInput.addEventListener('input', () => {
            renderParamsList(searchInput.value.trim());
        });

        renderParamsList('');
        pickerBox.appendChild(paramsListContainer);
        customSectionWrapper.appendChild(pickerBox);

        setTimeout(() => searchInput.focus(), 50);
    }

    if (customClassifications.length === 0 && !showCustomParamPicker) {
        const emptyNotice = document.createElement('div');
        emptyNotice.style.cssText = 'font-size: 11px; color: #94a3b8; font-style: italic; padding: 8px 4px; text-align: center; background: rgba(0,0,0,0.02); border-radius: 4px; border: 1px dashed #cbd5e1;';
        emptyNotice.textContent = '+ Agrega clasificaciones personalizadas con cualquier parámetro del modelo (ej. EJECUTADO, 5D_COD_BIM-PPTO...)';
        customSectionWrapper.appendChild(emptyNotice);
    }

    for (const custom of customClassifications) {
        const distinctValues = getCustomClassificationDistinctValues(custom.paramName);
        const section = document.createElement('div');
        section.className = 'filter-section';
        section.style.marginBottom = '8px';

        const header = document.createElement('div');
        header.className = 'filter-section-header';
        if (custom.isCollapsed) header.classList.add('collapsed');

        const titleDiv = document.createElement('div');
        titleDiv.style.cssText = 'display: flex; align-items: center; gap: 6px; overflow: hidden;';

        const nameSpan = document.createElement('span');
        nameSpan.style.cssText = 'white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 130px;';
        nameSpan.textContent = custom.paramName;
        nameSpan.title = custom.paramName;
        titleDiv.appendChild(nameSpan);

        if (custom.selectedValues.size > 0) {
            const badge = document.createElement('span');
            badge.style.cssText = 'background: var(--primary-color, #024959); color: #fff; font-size: 9px; padding: 1px 5px; border-radius: 8px; font-weight: 700;';
            badge.textContent = `${custom.selectedValues.size}`;
            badge.title = `${custom.selectedValues.size} valor(es) seleccionado(s)`;
            titleDiv.appendChild(badge);
        }

        const actionsDiv = document.createElement('div');
        actionsDiv.style.cssText = 'display: flex; align-items: center; gap: 6px;';

        const isColorActive = activeColorMode === ('custom:' + custom.paramName);
        const colorBtn = document.createElement('button');
        colorBtn.className = `filter-color-toggle-btn ${isColorActive ? 'active' : ''}`;
        colorBtn.title = `Colorear modelo 3D por ${custom.paramName}`;
        colorBtn.innerHTML = '<i class="fa-solid fa-palette"></i>';
        colorBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (activeColorMode === ('custom:' + custom.paramName)) {
                activeColorMode = 'none';
                clearClassificationColorization();
            } else {
                activeColorMode = 'custom:' + custom.paramName;
                applyClassificationColorizationToViewer();
            }
            renderIntegratedClassificationUI(container);
        });
        actionsDiv.appendChild(colorBtn);

        const delBtn = document.createElement('button');
        delBtn.className = 'filter-color-toggle-btn';
        delBtn.style.cssText = 'padding: 2px 5px; color: #94a3b8; transition: color 0.15s;';
        delBtn.title = `Eliminar clasificación ${custom.paramName}`;
        delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
        delBtn.addEventListener('mouseenter', () => delBtn.style.color = '#ef4444');
        delBtn.addEventListener('mouseleave', () => delBtn.style.color = '#94a3b8');
        delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (activeColorMode === ('custom:' + custom.paramName)) {
                activeColorMode = 'none';
                clearClassificationColorization();
            }
            custom.selectedValues.clear();
            const idx = customClassifications.findIndex(c => c.id === custom.id);
            if (idx !== -1) customClassifications.splice(idx, 1);
            saveCustomClassificationsToStorage();
            await applyFiltersToViewerGlobal();
            renderIntegratedClassificationUI(container);
        });
        actionsDiv.appendChild(delBtn);

        const chevron = document.createElement('i');
        chevron.className = custom.isCollapsed ? 'fa-solid fa-chevron-right' : 'fa-solid fa-chevron-down';
        chevron.style.fontSize = '10px';
        chevron.style.color = '#64748b';
        actionsDiv.appendChild(chevron);

        header.appendChild(titleDiv);
        header.appendChild(actionsDiv);
        header.addEventListener('click', () => {
            custom.isCollapsed = !custom.isCollapsed;
            saveCustomClassificationsToStorage();
            renderIntegratedClassificationUI(container);
        });
        section.appendChild(header);

        const content = document.createElement('div');
        content.className = 'filter-section-content';
        if (custom.isCollapsed) content.classList.add('collapsed');

        if (distinctValues.length > 1) {
            const quickRow = document.createElement('div');
            quickRow.style.cssText = 'display: flex; justify-content: flex-end; gap: 8px; font-size: 10px; margin-bottom: 2px;';

            const selAllLink = document.createElement('span');
            selAllLink.style.cssText = 'color: var(--primary-color, #024959); cursor: pointer; text-decoration: underline;';
            selAllLink.textContent = 'Seleccionar todos';
            selAllLink.addEventListener('click', async () => {
                distinctValues.forEach(v => custom.selectedValues.add(v.value));
                await applyFiltersToViewerGlobal();
                renderIntegratedClassificationUI(container);
            });

            const clearLink = document.createElement('span');
            clearLink.style.cssText = 'color: #64748b; cursor: pointer; text-decoration: underline;';
            clearLink.textContent = 'Limpiar';
            clearLink.addEventListener('click', async () => {
                custom.selectedValues.clear();
                await applyFiltersToViewerGlobal();
                renderIntegratedClassificationUI(container);
            });

            quickRow.appendChild(selAllLink);
            quickRow.appendChild(clearLink);
            content.appendChild(quickRow);
        }

        const grid = document.createElement('div');
        grid.className = 'levels-grid';

        if (distinctValues.length === 0) {
            const noVal = document.createElement('div');
            noVal.style.cssText = 'font-size: 11px; color: #888; padding: 4px;';
            noVal.textContent = 'No hay valores para este parámetro en el modelo actual';
            grid.appendChild(noVal);
        } else {
            for (const item of distinctValues) {
                const valBtn = document.createElement('button');
                valBtn.className = 'level-filter-btn';
                valBtn.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 6px; font-size: 10px;';
                if (custom.selectedValues.has(item.value)) valBtn.classList.add('active');

                const leftSpan = document.createElement('span');
                leftSpan.style.cssText = 'display: flex; align-items: center; gap: 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';

                if (isColorActive && currentClassificationColorsMap.has(item.value)) {
                    const dot = document.createElement('span');
                    dot.className = 'level-color-bar';
                    dot.style.backgroundColor = currentClassificationColorsMap.get(item.value)!;
                    leftSpan.appendChild(dot);
                }

                const textSpan = document.createElement('span');
                textSpan.textContent = item.value;
                leftSpan.appendChild(textSpan);

                const countSpan = document.createElement('span');
                countSpan.style.cssText = 'font-size: 9px; opacity: 0.8; font-weight: normal;';
                countSpan.textContent = `(${item.count})`;

                valBtn.appendChild(leftSpan);
                valBtn.appendChild(countSpan);
                valBtn.title = `${item.value} (${item.count} elementos)`;

                valBtn.addEventListener('click', async () => {
                    if (custom.selectedValues.has(item.value)) {
                        custom.selectedValues.delete(item.value);
                    } else {
                        custom.selectedValues.add(item.value);
                    }
                    await applyFiltersToViewerGlobal();
                    renderIntegratedClassificationUI(container);
                });

                grid.appendChild(valBtn);
            }
        }

        content.appendChild(grid);
        section.appendChild(content);
        customSectionWrapper.appendChild(section);
    }

    wrapper.appendChild(customSectionWrapper);

    container.appendChild(wrapper);
}

const buildClassifierMap = (field: IntegratedClassificationField, order: IntegratedClassificationOrder) => {
    const raw = integratedIndex[field];
    const entries = Array.from(raw.entries()).map(([k, v]) => {
        let count = 0;
        for (const id in v) {
            const s = v[id];
            if (s instanceof Set) count += s.size;
        }
        return { key: k, map: v, count };
    });
    if (order === 'az') {
        entries.sort((a, b) => a.key.localeCompare(b.key, 'es'));
    } else {
        entries.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'es'));
    }
    const out = new Map<string, Record<string, Set<number>>>();
    for (const e of entries) out.set(e.key, e.map);
    return out;
};

async function applyIntegratedFilterFromClassification(classification: Map<string, any>) {
    if (activeIntegratedFilters.size === 0) {
        await hider.set(true);
        for (const k of Object.keys(hiddenItems)) hiddenItems[k].clear();
        return;
    }

    const unionMap: Record<string, Set<number>> = {};
    const allByModel: Record<string, Set<number>> = {};

    for (const [value, groupData] of classification) {
        if (!activeIntegratedFilters.has(value)) continue;
        const fragmentIdMap = (groupData as any).map || groupData;
        if (!fragmentIdMap) continue;
        for (const modelUUID in fragmentIdMap) {
            const items = fragmentIdMap[modelUUID];
            const iterable = items instanceof Set ? items : (Array.isArray(items) ? items : []);
            if (!unionMap[modelUUID]) unionMap[modelUUID] = new Set();
            if (!allByModel[modelUUID]) allByModel[modelUUID] = new Set();
            for (const id of iterable) {
                unionMap[modelUUID].add(id);
                allByModel[modelUUID].add(id);
            }
        }
    }

    for (const [value, groupData] of classification) {
        const fragmentIdMap = (groupData as any).map || groupData;
        if (!fragmentIdMap) continue;
        for (const modelUUID in fragmentIdMap) {
            const items = fragmentIdMap[modelUUID];
            const iterable = items instanceof Set ? items : (Array.isArray(items) ? items : []);
            if (!allByModel[modelUUID]) allByModel[modelUUID] = new Set();
            for (const id of iterable) allByModel[modelUUID].add(id);
        }
    }

    await hider.isolate(unionMap);

    for (const modelUUID of Object.keys(allByModel)) {
        const all = allByModel[modelUUID];
        const visible = unionMap[modelUUID] || new Set<number>();
        const hidden = new Set<number>();
        for (const id of all) {
            if (!visible.has(id)) hidden.add(id);
        }
        hiddenItems[modelUUID] = hidden;
    }
}

function updateHiddenItems(map: Record<string, any> | Map<string, any>, visible: boolean) {
    if (!map) return;
    const entries = map instanceof Map ? Array.from(map.entries()) : Object.entries(map);

    for (const [id, targetSet] of entries) {
        // Resolve Model UUID (id could be FragmentID or ModelUUID)
        let modelUUID = id;

        // If id is NOT a direct Model UUID, try to find which model it belongs to
        if (!fragments.list.has(id)) {
            for (const [uuid, model] of fragments.list) {
                if (model.items && Array.isArray(model.items) && model.items.some((f: any) => f.id === id)) {
                    modelUUID = uuid;
                    break;
                }
            }
        }

        if (!hiddenItems[modelUUID]) hiddenItems[modelUUID] = new Set();
        const currentSet = hiddenItems[modelUUID];

        // Iterate over Set or Array
        const items = targetSet instanceof Set ? Array.from(targetSet) : (Array.isArray(targetSet) ? targetSet : []);

        if (!visible) {
            for (const item of items) currentSet.add(Number(item));
        } else {
            for (const item of items) currentSet.delete(Number(item));
        }
    }
}

function isElementHidden(e: any): boolean {
    if (!e) return false;
    const expressID = Number(e.expressID !== undefined ? e.expressID : e.id);
    if (isNaN(expressID)) return false;

    // Check direct modelUUID
    if (e.modelUUID && hiddenItems[e.modelUUID]) {
        return hiddenItems[e.modelUUID].has(expressID);
    }
    // Check partial key match (path vs uuid vs name)
    for (const key in hiddenItems) {
        if (e.modelUUID && (key.includes(e.modelUUID) || e.modelUUID.includes(key))) {
            return hiddenItems[key].has(expressID);
        }
    }
    // Check across all models in hiddenItems
    for (const key in hiddenItems) {
        if (hiddenItems[key] && hiddenItems[key].has(expressID)) {
            return true;
        }
    }
    return false;
}

async function updateClassificationUI() {
    if (!customClassificationsLoaded) {
        loadCustomClassificationsFromStorage();
        customClassificationsLoaded = true;
    }
    const container = document.getElementById('classification-list');
    if (!container) return;

    container.innerHTML = '';

    let hasIntegrated = false;
    for (const field of Object.keys(integratedIndex) as IntegratedClassificationField[]) {
        if ((integratedIndex[field]?.size ?? 0) > 0) {
            hasIntegrated = true;
            break;
        }
    }

    const controls = document.getElementById('classification-controls');
    if (controls) {
        controls.style.display = hasIntegrated ? 'none' : 'block';
    }

    if (hasIntegrated) {
        renderIntegratedClassificationUI(container);
        return;
    }

    // Safety check for classifier list
    if (!classifier || !classifier.list) {
        console.warn('Classifier not ready');
        return;
    }

    // DEBUG LOGS
    console.log('[DEBUG] Classifier List Keys:', Array.from(classifier.list.keys()));

    // Iterate over ALL systems in the classifier
    let hasItems = false;
    for (const [systemName, classification] of classifier.list) {
        if (classification.size > 0) hasItems = true;
        console.log(`[DEBUG] Rendering system: ${systemName} with ${classification.size} groups`);
    }

    if (!hasItems) {
        container.innerHTML = '<div style="padding: 20px; text-align: center; color: #888;">No hay clasificación disponible</div>';
        return;
    }

    // Second pass to render
    for (const [systemName, classification] of classifier.list) {
        // Add Header
        const header = document.createElement('div');
        header.className = 'classification-header';
        header.style.padding = '10px 10px 5px 10px';
        header.style.fontWeight = 'bold';
        header.style.color = 'var(--primary-color)';
        header.style.borderBottom = '1px solid #eee';
        header.style.marginTop = '10px';
        header.innerHTML = `<i class="fa-solid fa-tags"></i> ${systemName}`;
        container.appendChild(header);

        const list = document.createElement('ul');
        list.className = 'folder-items';
        list.style.padding = '10px';

        for (const [type, groupData] of classification) {
            // FIX: Check if groupData has .map property, otherwise use groupData itself as the map
            // This handles different versions/structures of the classifier output
            const fragmentIdMap = (groupData as any).map || groupData;

            // Detailed Debug for map structure
            if (classification.size > 0 && !fragmentIdMap) {
                console.error(`[DEBUG] Missing map for ${type}`, groupData);
            }

            const li = document.createElement('li');
            li.className = 'model-item';
            li.style.display = 'flex';
            li.style.justifyContent = 'space-between';
            (li as any).dataset.group = String(type);

            let count = 0;
            if (fragmentIdMap) {
                for (const id in fragmentIdMap) {
                    const value = fragmentIdMap[id];
                    if (value instanceof Set) {
                        count += value.size;
                    } else if (Array.isArray(value)) {
                        count += value.length;
                    }
                }
            }

            // Log debug info for the first item found to see structure
            if (count === 0) {
                // console.warn(`[DEBUG] Category ${type} has count 0. Map keys: ${fragmentIdMap ? Object.keys(fragmentIdMap) : 'null'}`);
            }

            // Optional: Hide items with 0 count to clean up UI?
            // For now, let's keep them but gray them out
            const opacity = count > 0 ? '1' : '0.5'; // Increased opacity for visibility
            const pointer = 'pointer'; // Always allow pointer events to debug

            const isFilterMode = integratedClassificationMode === 'filtrar';
            const isChecked = isFilterMode ? activeIntegratedFilters.has(String(type)) : false;

            li.innerHTML = `
                <div style="display: flex; align-items: center; padding-right: 8px;">
                    <input type="checkbox" class="category-checkbox" style="cursor: pointer;" ${isChecked ? 'checked' : ''}>
                </div>
                <div class="model-name" style="cursor: ${pointer}; flex-grow: 1; opacity: ${opacity};"><i class="fa-solid fa-layer-group"></i> ${type} <span style="font-size: 0.8em; color: #888;">(${count})</span></div>
                <div class="visibility-toggle" style="cursor: ${pointer}; padding: 0 10px; opacity: ${opacity};" title="Toggle Visibility">
                    <i class="fa-regular fa-eye"></i>
                </div>
            `;

            const nameDiv = li.querySelector('.model-name');
            const toggleDiv = li.querySelector('.visibility-toggle');
            const toggleIcon = toggleDiv?.querySelector('i');
            const checkbox = li.querySelector('.category-checkbox') as HTMLInputElement;
            let isVisible = true;

            const handleSelection = async (allowMulti: boolean) => {
                console.log(`[DEBUG] Selecting category: ${type} (Count: ${count})`);

                if (integratedClassificationMode === 'filtrar') {
                    if (!allowMulti) {
                        if (activeIntegratedFilters.size === 1 && activeIntegratedFilters.has(String(type))) {
                            activeIntegratedFilters.clear();
                        } else {
                            activeIntegratedFilters.clear();
                            activeIntegratedFilters.add(String(type));
                        }
                    } else {
                        if (activeIntegratedFilters.has(String(type))) activeIntegratedFilters.delete(String(type));
                        else activeIntegratedFilters.add(String(type));
                    }

                    list.querySelectorAll('li.model-item').forEach((el) => {
                        const key = (el as any).dataset.group || '';
                        const isActive = activeIntegratedFilters.has(key);
                        el.classList.toggle('filter-active', isActive);
                        const cb = el.querySelector('.category-checkbox') as HTMLInputElement;
                        if (cb) cb.checked = isActive;
                    });

                    await applyIntegratedFilterFromClassification(classification);
                    return;
                }

                // Debug the map content
                console.log(`[DEBUG] FragmentIdMap for ${type}:`, fragmentIdMap);

                const highlighter = components.get(OBF.Highlighter);
                // ALLOW SELECTION even if count is 0 (to catch potential ghost items or map issues)
                if (fragmentIdMap && Object.keys(fragmentIdMap).length > 0) {
                    // Check keys in map
                    const mapKeys = Object.keys(fragmentIdMap || {});
                    console.log(`[DEBUG] Map keys: ${mapKeys.join(', ')}`);

                    try {
                        const removePrevious = !allowMulti;

                        // FILTER HIDDEN ITEMS
                        const filteredMap: Record<string, Set<number>> = {};
                        let hasVisibleItems = false;

                        console.log(`[DEBUG] Filtering selection for ${type}. Checking hidden items...`);

                        for (const id in fragmentIdMap) {
                            // Check Model Visibility first (id is modelUUID in this context)
                            const model = fragments.list.get(id);
                            if (model && !model.object.visible) {
                                console.log(`[DEBUG] Skipping hidden model: ${id}`);
                                continue;
                            }

                            const items = fragmentIdMap[id];
                            const visibleSet = new Set<number>();
                            const hiddenSet = hiddenItems[id]; // The set of hidden items for this model

                            if (hiddenSet) {
                                console.log(`[DEBUG] Model ${id} has ${hiddenSet.size} hidden items tracked.`);
                            } else {
                                console.warn(`[DEBUG] Model ${id} has NO hidden items tracked in hiddenItems map.`);
                                console.log(`[DEBUG] hiddenItems keys:`, Object.keys(hiddenItems));
                            }

                            const iterable = items instanceof Set ? items : (Array.isArray(items) ? items : []);

                            for (const item of iterable) {
                                if (!hiddenSet || !hiddenSet.has(item)) {
                                    visibleSet.add(item);
                                }
                            }

                            if (visibleSet.size > 0) {
                                filteredMap[id] = visibleSet;
                                hasVisibleItems = true;
                            }
                        }

                        if (hasVisibleItems) {
                            highlighter.highlightByID('select', filteredMap, removePrevious, true);
                            logToScreen(`Seleccionado ${type} (${count} total, selección filtrada por visibilidad)`);
                        } else {
                            logToScreen(`No hay elementos visibles para seleccionar en ${type}`);
                        }

                    } catch (err) {
                        logToScreen(`Error seleccionando ${type}: ${err}`, true);
                        console.error(err);
                    }
                } else {
                    logToScreen(`Cannot select ${type}: No items found (Map is empty)`, true);
                    console.warn(`[DEBUG] Map is empty for ${type}. GroupData:`, groupData);
                }
            };

            // SELECTION Handler (Clicking text)
            nameDiv?.addEventListener('click', (e) => {
                e.stopPropagation();
                handleSelection(e.ctrlKey || e.metaKey);
            });

            checkbox?.addEventListener('change', (e) => {
                e.stopPropagation();
                handleSelection(true);
            });

            // VISIBILITY Handler (Clicking eye)
            toggleDiv?.addEventListener('click', (e) => {
                e.stopPropagation();
                activeIntegratedFilters.clear();
                list.querySelectorAll('li.model-item').forEach((el) => el.classList.remove('filter-active'));
                isVisible = !isVisible;
                console.log(`[DEBUG] Toggling visibility for ${type}: ${isVisible}`);

                if (fragmentIdMap && Object.keys(fragmentIdMap).length > 0) {
                    hider.set(isVisible, fragmentIdMap);
                    // Update manual tracking
                    updateHiddenItems(fragmentIdMap, isVisible);
                } else {
                    console.warn(`[DEBUG] Skipping visibility toggle for ${type} - map is empty`);
                    // Try to toggle anyway if logic permits, but hider needs a map
                }

                if (isVisible) {
                    li.classList.add('visible');
                    toggleIcon?.classList.replace('fa-eye-slash', 'fa-eye');
                    li.style.opacity = '1';
                } else {
                    li.classList.remove('visible');
                    toggleIcon?.classList.replace('fa-eye', 'fa-eye-slash');
                    li.style.opacity = '0.5';
                }
            });

            list.appendChild(li);
        }
        container.appendChild(list);
    }
}

(window as any).__noraResetClassificationFilters = async () => {
    selectedClassifications.clear();
    selectedCategories.clear();
    await updateClassificationUI();
    await applyFiltersToViewerGlobal();
    window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
};

function initNavigationControls() {
    const backBtn = document.getElementById('back-btn');
    if (backBtn) {
        backBtn.addEventListener('click', () => {
            if (window.history.length > 1) window.history.back();
            else window.location.href = '../home.html';
        });
    }
}

function initClassificationControls() {
    const fieldSel = document.getElementById('classification-field') as HTMLSelectElement | null;
    const modeSel = document.getElementById('classification-mode') as HTMLSelectElement | null;
    const orderSel = document.getElementById('classification-order') as HTMLSelectElement | null;
    const clearBtn = document.getElementById('classification-clear') as HTMLButtonElement | null;

    const sync = () => {
        if (fieldSel && fieldSel.value) integratedClassificationField = fieldSel.value as IntegratedClassificationField;
        if (modeSel && modeSel.value) integratedClassificationMode = modeSel.value as IntegratedClassificationMode;
        if (orderSel && orderSel.value) integratedClassificationOrder = orderSel.value as IntegratedClassificationOrder;
        if (orderSel) orderSel.style.display = integratedClassificationMode === 'ordenar' ? 'block' : 'none';
        if (clearBtn) clearBtn.style.display = integratedClassificationMode === 'filtrar' ? 'block' : 'none';
    };

    const rebuild = async () => {
        if (!classifier || !classifier.list) return;
        const built = buildClassifierMap(integratedClassificationField, integratedClassificationOrder);
        setClassifierListSafe(integratedClassificationField, built);
        await updateClassificationUI();
    };

    fieldSel?.addEventListener('change', async () => {
        sync();
        activeIntegratedFilters.clear();
        await hider.set(true);
        for (const k of Object.keys(hiddenItems)) hiddenItems[k].clear();
        await rebuild();
    });
    modeSel?.addEventListener('change', async () => {
        sync();
        activeIntegratedFilters.clear();
        await hider.set(true);
        for (const k of Object.keys(hiddenItems)) hiddenItems[k].clear();
        await rebuild();
    });
    orderSel?.addEventListener('change', async () => {
        sync();
        await rebuild();
    });
    clearBtn?.addEventListener('click', async () => {
        activeIntegratedFilters.clear();
        await hider.set(true);
        for (const k of Object.keys(hiddenItems)) hiddenItems[k].clear();
        await rebuild();
    });

    sync();
}

function initSidebar() {
    const sidebar = document.getElementById('sidebar');
    const toggleBtn = document.getElementById('sidebar-toggle');
    const resizer = document.getElementById('sidebar-resizer');

    // Toggle Logic usando solo el botón de hamburguesa
    if (toggleBtn && sidebar) {
        toggleBtn.addEventListener('click', () => {
            const isClosed = sidebar.classList.toggle('closed');
            document.body.classList.toggle('sidebar-closed', isClosed);
        });
    }

    // Resize Logic
    if (resizer && sidebar) {
        let isResizing = false;

        resizer.addEventListener('mousedown', (e) => {
            isResizing = true;
            resizer.classList.add('resizing');
            document.body.style.cursor = 'ew-resize';
            e.preventDefault();
        });

        document.addEventListener('mousemove', (e) => {
            if (!isResizing) return;

            const newWidth = e.clientX;

            if (newWidth > 200 && newWidth < 800) {
                sidebar.style.width = `${newWidth}px`;
                document.documentElement.style.setProperty('--sidebar-width', `${newWidth}px`);
            }
        });

        document.addEventListener('mouseup', () => {
            if (isResizing) {
                isResizing = false;
                resizer.classList.remove('resizing');
                document.body.style.cursor = 'default';
            }
        });
    }

    if (sidebar && window.innerWidth < 768) {
        sidebar.classList.add('closed');
        document.body.classList.add('sidebar-closed');
    }

    // Setup file upload
    const fileInput = document.getElementById('file-input') as HTMLInputElement;
    if (fileInput) {
        fileInput.addEventListener('change', async (event) => {
            const target = event.target as HTMLInputElement;
            if (target.files && target.files.length > 0) {
                const overlay = document.getElementById('loading-overlay');
                if (overlay) {
                    overlay.style.display = 'flex';
                    const progressDiv = document.getElementById('loading-progress');
                    if (progressDiv) progressDiv.textContent = 'Procesando archivo...';
                }

                const fileList = Array.from(target.files || []) as File[];
                const fragFile = fileList.find(f => f.name.toLowerCase().endsWith('.frag')) || fileList[0];
                const jsonFile = fileList.find(f => f.name.toLowerCase().endsWith('.json'));

                let localPropsJson: any = null;
                if (jsonFile) {
                    try {
                        const jsonText = await jsonFile.text();
                        localPropsJson = JSON.parse(jsonText);
                        logToScreen(`Local JSON detected: ${jsonFile.name} (${Object.keys(localPropsJson).length} items)`);
                    } catch (jErr) {
                        console.warn('Error reading local JSON file:', jErr);
                    }
                }

                const file = fragFile;

                try {
                    if (file.name.toLowerCase().endsWith('.frag')) {
                        logToScreen(`Loading fragments: ${file.name}...`);

                        // Create a persistent URL for this session
                        const blobUrl = URL.createObjectURL(file);

                        // Save to IndexedDB for cross-session persistence
                        logToScreen(`Saving ${file.name} to local storage...`);
                        try {
                            // Clone buffer because core.load or others might detach/transfer it
                            const buffer = await file.arrayBuffer();
                            await saveToIndexedDB(file.name, buffer);
                            logToScreen(`Saved to local storage.`);
                        } catch (dbErr) {
                            console.warn('Failed to save to IDB:', dbErr);
                        }

                        // Use the centralized loadModel function with external properties
                        await loadModel(blobUrl, file.name, { propertiesJson: localPropsJson });

                        // Retrieve the model to perform post-load operations (dummy props, zoom)
                        const model = fragments.groups.get(file.name) ||
                            (fragments.groups as any)[file.name] ||
                            Array.from(fragments.groups.values()).find((m: any) => m.uuid === file.name);

                        if (model) {
                            // Ensure model has a valid UUID matching the filename for consistency
                            if (model.uuid !== file.name) {
                                model.uuid = file.name;
                            }

                            // Mark as local so we know to look in IDB later
                            if (!model.userData) model.userData = {};

                            // MODIFIED: Treat manual loads as deployed models if possible
                            // This allows Viewpoints to restore them from the server path
                            model.userData.isLocal = false;
                            model.userData.url = `models/${file.name}`;

                            console.log(`[Viewpoints] Manual load: Assigned URL ${model.userData.url} to ${model.uuid}`);
                            logToScreen(`Assigned persistence URL: ${model.userData.url}`);

                            model.useCamera(world.camera.three);
                            world.scene.three.add(model.object);
                            await fragments.core.update(true);

                            const bbox = new THREE.Box3().setFromObject(model.object);
                            const sphere = new THREE.Sphere();
                            bbox.getBoundingSphere(sphere);
                            world.camera.controls.fitToSphere(sphere, true);

                            // VERIFY PROPERTIES
                            const modelAny = model as any;
                            const hasProps = modelAny.properties && Object.keys(modelAny.properties).length > 0;
                            logToScreen(`Fragment loaded. Properties found: ${hasProps ? Object.keys(modelAny.properties).length : 0}`);

                            if (!hasProps) {
                                logToScreen('WARNING: No properties found in .frag file. Generating dummy properties...', true);

                                try {
                                    const ids = await model.getItemsIdsWithGeometry();
                                    const dummyProperties: Record<string, any> = {};

                                    for (const id of ids) {
                                        dummyProperties[id] = {
                                            expressID: id,
                                            type: 0, // Unknown type
                                            GlobalId: { type: 1, value: `generated-${id}` },
                                            Name: { type: 1, value: `Element ${id}` },
                                            Description: { type: 1, value: 'Generated Property' }
                                        };
                                    }

                                    modelAny.properties = dummyProperties;
                                    logToScreen(`Generated dummy properties for ${ids.length} elements.`);

                                    // Re-attempt classification with new properties
                                    logToScreen(`Attempting classification on dummy properties...`);
                                    await classifyModel(model);
                                    await updateClassificationUI();
                                    logToScreen(`Classification complete (fallback).`);

                                } catch (genErr) {
                                    logToScreen(`Error generating dummy properties: ${genErr}`, true);
                                }
                            } else {
                                // Classify only if properties exist
                                logToScreen(`Classifying fragments: ${file.name}...`);
                                try {
                                    await classifyModel(model);
                                    await updateClassificationUI();
                                    logToScreen(`Classification complete for ${file.name}`);
                                } catch (err) {
                                    logToScreen(`Classification failed: ${err}`, true);
                                }
                            }

                            // Add to loadedModels map for sidebar consistency if not already there
                            if (!loadedModels.has(file.name)) {
                                loadedModels.set(file.name, model);
                            }

                        } else {
                            throw new Error('Model loaded but not found in groups.');
                        }

                        logToScreen(`Loaded .frag: ${file.name}`);
                        logToScreen('Ready for Measurement.');
                    } else {
                        logToScreen(`Loading IFC: ${file.name}...`);
                        const data = new Uint8Array(buffer);
                        const model = await ifcLoader.load(data, true, file.name);

                        // CRITICAL: Register model in fragments list for tools to work
                        if (!fragments.list.has(model.uuid)) {
                            fragments.list.set(model.uuid, model);
                        }

                        // Ensure it's in the scene
                        if (!model.object.parent) {
                            world.scene.three.add(model.object);
                        }

                        // Classify and update UI
                        logToScreen(`IFC Loaded: ${file.name}. Classifying...`);
                        try {
                            // Ensure properties are available (IfcLoader usually loads them)
                            await classifyModel(model);
                            await updateClassificationUI();
                        } catch (e) {
                            logToScreen(`Classification warning: ${e}`, true);
                        }

                        // Fit camera
                        const bbox = new THREE.Box3().setFromObject(model.object);
                        const sphere = new THREE.Sphere();
                        bbox.getBoundingSphere(sphere);
                        world.camera.controls.fitToSphere(sphere, true);

                        logToScreen('Ready for Measurement.');
                    }
                } catch (e) {
                    logToScreen(`Error loading file: ${e}`, true);
                    alert(`Error loading file: ${e}`);
                } finally {
                    if (overlay) overlay.style.display = 'none';
                }

                // Reset input
                target.value = '';
            }
        });
    }
}

function initTheme() {
    const themeBtn = document.getElementById('theme-toggle');
    const icon = themeBtn?.querySelector('i');
    const logoImg = document.getElementById('logo-img') as HTMLImageElement;

    // Default to Light (false)
    let isDark = false;
    try {
        const savedTheme = typeof localStorage !== 'undefined' ? localStorage.getItem('theme') : null;
        isDark = savedTheme === 'dark';
    } catch (_) {}

    const updateThemeUI = (dark: boolean) => {
        if (dark) {
            document.body.classList.add('dark-mode');
            if (icon) icon.className = 'fa-solid fa-sun';
            if (logoImg) logoImg.src = 'https://i.postimg.cc/FFfBKzb8/LOGO-TEXTO-NORA-BLANCO.png';
            if (world && world.scene && world.scene.three) {
                world.scene.three.background = new THREE.Color(0x1e1e1e);
            }
        } else {
            document.body.classList.remove('dark-mode');
            if (icon) icon.className = 'fa-solid fa-moon';
            if (logoImg) logoImg.src = 'https://i.postimg.cc/L4r0gSvV/LOGO-TEXTO-NORA-NEGRO.png';
            if (world && world.scene && world.scene.three) {
                world.scene.three.background = new THREE.Color(0xf5f5f5);
            }
        }
    };

    // Initial set
    updateThemeUI(isDark);

    themeBtn?.addEventListener('click', () => {
        document.body.classList.toggle('dark-mode');
        // Force re-check of class because toggle returns boolean
        // But we want to be explicit
        const currentDark = document.body.classList.contains('dark-mode');
        localStorage.setItem('theme', currentDark ? 'dark' : 'light');
        updateThemeUI(currentDark);
    });
}

function initProjectionToggle() {
    const btn = document.getElementById('projection-toggle');
    if (!btn) return;

    const iconSpan = btn.querySelector('.material-symbols-outlined') || btn.querySelector('span');

    const updateUI = () => {
        const current = (world.camera as any).projection?.current as string | undefined;
        const isOrtho = current === 'Orthographic';
        btn.classList.toggle('active', isOrtho);
        btn.title = isOrtho
            ? 'Proyección Ortogonal (clic para Perspectiva)'
            : 'Proyección Perspectiva (clic para Ortogonal)';
        if (iconSpan) {
            iconSpan.textContent = isOrtho ? 'grid_view' : 'deployed_code';
        }
    };

    updateUI();

    let isTransitioning = false;

    btn.addEventListener('click', async () => {
        if (isTransitioning) return;
        const projectionApi = (world.camera as any).projection;
        if (!projectionApi || typeof projectionApi.set !== 'function') return;

        isTransitioning = true;
        const current = projectionApi.current as string;
        const next = current === 'Orthographic' ? 'Perspective' : 'Orthographic';

        try {
            await projectionApi.set(next);
        } catch (e) {
            console.warn("Projection set warning:", e);
        }

        const rendererAny: any = world.renderer as any;
        if (rendererAny?.postproduction?.updateCamera) {
            rendererAny.postproduction.updateCamera();
        }

        updateUI();

        // Wait a short moment to allow transition to finish before allowing another click
        setTimeout(() => {
            isTransitioning = false;
        }, 500);
    });
}

function initClipperTool() {
    const btn = document.getElementById('clipper-toggle');
    const controls = document.getElementById('clipper-controls');
    const viewer = document.getElementById('viewer-container');
    if (!btn || !viewer) return;

    const updateUI = () => {
        const active = clipper.enabled;
        btn.classList.toggle('active', active);
        if (controls) controls.style.display = active ? 'flex' : 'none';
    };

    updateUI();

    btn.addEventListener('click', () => {
        clipper.enabled = !clipper.enabled;
        updateUI();
    });

    viewer.addEventListener('dblclick', () => {
        if (clipper.enabled) {
            clipper.create(world);
        }
    });

    window.addEventListener('keydown', (event) => {
        if (event.code === 'Delete' || event.code === 'Backspace') {
            clipper.delete(world);
        }
    });

    // Clipper Controls
    const deleteAllBtn = document.getElementById('clipper-delete-all');
    if (deleteAllBtn) {
        deleteAllBtn.addEventListener('click', () => {
            clipper.deleteAll();
        });
    }

    const planeBtns = document.querySelectorAll('.clipper-plane-btn');
    planeBtns.forEach(pBtn => {
        pBtn.addEventListener('click', () => {
            if (!clipper.enabled) return;

            const axis = pBtn.getAttribute('data-axis');
            const center = getModelCenter();
            const normal = new THREE.Vector3();

            if (axis === 'x') normal.set(-1, 0, 0);
            else if (axis === 'y') normal.set(0, -1, 0);
            else if (axis === 'z') normal.set(0, 0, -1);

            clipper.createFromNormalAndCoplanarPoint(world, normal, center);
        });
    });
}

let multiSelectModeActive = false;

function initMultiSelectToggle() {
    const btn = document.getElementById('multiselect-toggle');
    if (!btn) return;

    btn.addEventListener('click', () => {
        multiSelectModeActive = !multiSelectModeActive;
        btn.classList.toggle('active', multiSelectModeActive);
    });

    if (container) {
        const overrideCtrlKey = (e: any) => {
            if (multiSelectModeActive) {
                if (container === e.target || container.contains(e.target)) {
                    try {
                        Object.defineProperty(e, 'ctrlKey', {
                            value: true,
                            configurable: true
                        });
                    } catch (err) {}
                }
            }
        };

        const events = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend'];
        events.forEach(evt => {
            window.addEventListener(evt, overrideCtrlKey, { capture: true });
        });
    }
}

function initGridToggle() {
    const btn = document.getElementById('grid-toggle');
    if (!btn) return;

    btn.addEventListener('click', () => {
        const grid = grids.list.get(world.uuid);
        if (grid) {
            grid.visible = !grid.visible;
            btn.classList.toggle('active', grid.visible);
        }
    });
}




// --- User Authentication and Security Enforcement ---
const LOGIN_URL = 'https://norabim.com/inse.html';

function getStoredUserAccount() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('forceLogin') === 'true') {
        return null;
    }
    const isPbiEmbed = params.get('embed') === 'true' || window !== window.parent;
    if (params.get('bypassAuth') === 'true' || isPbiEmbed) {
        const stored = sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount');
        if (stored) {
            try { return JSON.parse(stored); } catch (_) {}
        }
        return { name: 'PowerBI User', email: 'powerbi@nora.cde', role: 'Viewer' };
    }
    const userAccountStr = sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount');
    if (!userAccountStr) return null;
    try {
        const userAccount = JSON.parse(userAccountStr);
        if (!userAccount || typeof userAccount !== 'object') return null;
        return userAccount;
    } catch (e) {
        console.error('[Auth] Error parsing user account:', e);
        return null;
    }
}

function renderFloatingUserBadge(_userAccount: any) {
    const existing = document.getElementById('nora-floating-auth-badge');
    if (existing) existing.remove();
}

function setupUserAuthentication() {
    console.log('[Auth] Setting up user authentication...');
    const userAccount = getStoredUserAccount();
    renderFloatingUserBadge(userAccount);

    const userContainer = document.getElementById('user-profile-container');
    if (!userContainer) {
        return;
    }

    userContainer.innerHTML = '';

    if (userAccount) {
        try {
            console.log('[Auth] User found:', userAccount.name);

            const nameSpan = document.createElement('span');
            const firstName = userAccount.name ? userAccount.name.split(' ')[0] : 'Usuario';
            nameSpan.textContent = `Hola, ${firstName}`;
            nameSpan.style.fontSize = '14px';
            nameSpan.style.fontWeight = '500';
            nameSpan.style.color = 'var(--text-dark-gray)';

            const avatar = document.createElement('div');
            avatar.style.width = '32px';
            avatar.style.height = '32px';
            avatar.style.borderRadius = '50%';
            avatar.style.backgroundColor = 'var(--primary-color)';
            avatar.style.color = 'white';
            avatar.style.display = 'flex';
            avatar.style.alignItems = 'center';
            avatar.style.justifyContent = 'center';
            avatar.style.fontSize = '14px';
            avatar.style.fontWeight = 'bold';

            let initials = 'U';
            if (userAccount.name) {
                const parts = userAccount.name.split(' ');
                if (parts.length >= 2) {
                    initials = (parts[0][0] + parts[1][0]).toUpperCase();
                } else {
                    initials = parts[0][0].toUpperCase();
                }
            }
            avatar.textContent = initials;
            avatar.title = userAccount.name + (userAccount.role ? ` (${userAccount.role})` : '');

            const logoutBtn = document.createElement('button');
            logoutBtn.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i>';
            logoutBtn.title = "Cerrar Sesión";
            logoutBtn.style.background = 'none';
            logoutBtn.style.border = 'none';
            logoutBtn.style.cursor = 'pointer';
            logoutBtn.style.fontSize = '16px';
            logoutBtn.style.color = '#666';
            logoutBtn.style.marginLeft = '5px';

            logoutBtn.onmouseover = () => { logoutBtn.style.color = 'var(--primary-color)'; };
            logoutBtn.onmouseout = () => { logoutBtn.style.color = '#666'; };

            logoutBtn.onclick = () => {
                if (confirm('¿Cerrar sesión?')) {
                    sessionStorage.removeItem('userAccount');
                    localStorage.removeItem('userAccount');
                    activeSecurityContext = null;
                    setupUserAuthentication();
                    enforceAuthenticatedAccess(true);
                }
            };

            userContainer.appendChild(nameSpan);
            userContainer.appendChild(avatar);
            userContainer.appendChild(logoutBtn);

        } catch (e) {
            console.error('[Auth] Error rendering user account:', e);
            renderGuestMode(userContainer);
        }
    } else {
        console.log('[Auth] No user found. Rendering guest mode.');
        renderGuestMode(userContainer);
    }
}

function renderGuestMode(container: HTMLElement) {
    const loginLink = document.createElement('a');
    loginLink.href = LOGIN_URL;
    loginLink.innerHTML = '<i class="fa-solid fa-user"></i> <span style="margin-left:5px; font-size:14px;">Iniciar Sesión</span>';
    loginLink.style.textDecoration = "none";
    loginLink.style.color = "var(--primary-color)";
    loginLink.style.display = "flex";
    loginLink.style.alignItems = "center";
    loginLink.style.fontWeight = "500";
    loginLink.removeAttribute('target');
    loginLink.onclick = (e) => {
        e.preventDefault();
        enforceAuthenticatedAccess(true);
    };

    container.appendChild(loginLink);
}

function enforceAuthenticatedAccess(forcePrompt = false) {
    const app = document.getElementById('app');
    if (!app) return;
    const urlParams = new URLSearchParams(window.location.search);
    const isEmbedMode = urlParams.get('embed') === 'true' || window !== window.parent;
    if (isEmbedMode) {
        const existingGate = document.getElementById('auth-gate-overlay');
        existingGate?.remove();
        app.style.pointerEvents = '';
        app.style.userSelect = '';
        app.style.filter = '';
        document.body.style.overflow = '';
        return;
    }
    const userAccount = forcePrompt ? null : getStoredUserAccount();
    const existingGate = document.getElementById('auth-gate-overlay');

    if (userAccount && !forcePrompt) {
        existingGate?.remove();
        app.style.pointerEvents = '';
        app.style.userSelect = '';
        app.style.filter = '';
        document.body.style.overflow = '';
        return;
    }

    if (existingGate) return;

    app.style.pointerEvents = 'none';
    app.style.userSelect = 'none';
    app.style.filter = 'blur(6px)';
    document.body.style.overflow = 'hidden';

    const overlay = document.createElement('div');
    overlay.id = 'auth-gate-overlay';
    overlay.style.cssText = 'position:fixed; inset:0; z-index:999999999 !important; display:flex; align-items:center; justify-content:center; padding:16px; background:rgba(15, 23, 42, 0.88); backdrop-filter:blur(10px);';
    overlay.innerHTML = `
        <div style="width:min(440px, 94vw); background:#1e293b; border:1px solid rgba(148, 163, 184, 0.25); border-radius:20px; padding:32px 28px; box-shadow:0 25px 50px -12px rgba(0, 0, 0, 0.7); text-align:center; font-family:Inter, Segoe UI, sans-serif; color:#f8fafc;">
            <img src="https://i.postimg.cc/SQ6JTZqj/LOGO-NORA-BLANCO.png" alt="nora" style="height:38px; width:auto; margin:0 auto 16px; display:block;" />
            <h2 style="margin:0 0 6px; font-size:22px; font-weight:700; color:#ffffff;">Iniciar Sesión</h2>
            <p style="margin:0 0 20px; font-size:13px; color:#94a3b8; line-height:1.5;">
                Valida tus credenciales de <strong>nora BIM</strong> para visualizar los modelos 3D y datos autorizados.
            </p>
            <div id="nora-auth-error" style="display:none; padding:10px 14px; margin-bottom:16px; border-radius:8px; background:rgba(239, 68, 68, 0.2); border:1px solid #ef4444; color:#fca5a5; font-size:12px; text-align:left;"></div>
            <form id="nora-embedded-login-form" style="display:flex; flex-direction:column; gap:14px; text-align:left;">
                <div>
                    <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">Correo electrónico</label>
                    <input type="email" id="nora-login-email" required placeholder="tu@correo.com" style="width:100%; box-sizing:border-box; padding:11px 14px; border-radius:10px; border:1px solid #334155; background:#0f172a; color:#ffffff; font-size:14px; outline:none;" />
                </div>
                <div>
                    <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">Contraseña</label>
                    <input type="password" id="nora-login-password" required placeholder="••••••••" style="width:100%; box-sizing:border-box; padding:11px 14px; border-radius:10px; border:1px solid #334155; background:#0f172a; color:#ffffff; font-size:14px; outline:none;" />
                </div>
                <div style="display:flex; align-items:center; gap:8px; font-size:12px; color:#94a3b8; cursor:pointer;">
                    <input type="checkbox" id="nora-login-remember" checked style="cursor:pointer;" />
                    <label for="nora-login-remember" style="cursor:pointer; user-select:none;">Mantener sesión iniciada</label>
                </div>
                <button type="submit" id="nora-login-btn" style="margin-top:6px; padding:12px; border-radius:10px; border:none; background:#0284c7; color:#ffffff; font-weight:600; font-size:14px; cursor:pointer; transition:background 0.2s ease;">
                    Validar Acceso
                </button>
            </form>
            <div style="margin-top:16px; font-size:11px; color:#64748b;">
                Tus permisos de visualización de modelos se filtrarán según tu rol en nora CDE.
            </div>
        </div>
    `;
    document.body.appendChild(overlay);

    const form = document.getElementById('nora-embedded-login-form');
    const errBox = document.getElementById('nora-auth-error');
    const btn = document.getElementById('nora-login-btn') as HTMLButtonElement;

    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = (document.getElementById('nora-login-email') as HTMLInputElement)?.value.trim();
        const password = (document.getElementById('nora-login-password') as HTMLInputElement)?.value;
        const remember = (document.getElementById('nora-login-remember') as HTMLInputElement)?.checked;

        if (!email || !password) return;

        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Validando credenciales...';
            btn.style.opacity = '0.7';
        }
        if (errBox) {
            errBox.style.display = 'none';
            errBox.textContent = '';
        }

        try {
            const fbRes = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=AIzaSyBQIlXsDtDFlc6VqCfamJERBjTUcBTb2hA', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password, returnSecureToken: true })
            });

            const fbData = await fbRes.json();
            if (!fbRes.ok) {
                const code = fbData.error?.message || '';
                if (code.includes('INVALID_LOGIN_CREDENTIALS') || code.includes('EMAIL_NOT_FOUND') || code.includes('INVALID_PASSWORD')) {
                    throw new Error('Correo o contraseña incorrectos.');
                }
                throw new Error(code || 'No fue posible validar credenciales.');
            }

            const normalizedEmail = email.toLowerCase().trim();
            let userRole = 'INVITADO';
            let adminEmpresaId: string | null = null;
            let userName = fbData.displayName || email.split('@')[0];

            try {
                const configRes = await fetch('portal-config.json?t=' + Date.now());
                if (configRes.ok) {
                    const cfg = await configRes.json();
                    const supers = cfg.superAdmins || ['imagina3ddesign@gmail.com', 'mcmartinezg@unal.edu.co'];
                    if (supers.some((s: string) => s.toLowerCase() === normalizedEmail)) {
                        userRole = 'SUPER_ADMINISTRADOR';
                    }
                }
            } catch (_) {}

            if (userRole === 'INVITADO') {
                try {
                    const empRes = await fetch('empresas.json?t=' + Date.now());
                    if (empRes.ok) {
                        const emps = await empRes.json();
                        for (const emp of emps) {
                            if (emp.admins && emp.admins.some((a: string) => a.toLowerCase() === normalizedEmail)) {
                                userRole = 'ADMINISTRADOR_EMPRESA';
                                adminEmpresaId = emp.id;
                                break;
                            }
                            if (emp.members) {
                                const m = emp.members.find((x: any) => x.email && x.email.toLowerCase() === normalizedEmail);
                                if (m) {
                                    userRole = m.role || 'INVITADO';
                                    adminEmpresaId = emp.id;
                                    if (m.name) userName = m.name;
                                    break;
                                }
                            }
                        }
                    }
                } catch (_) {}
            }

            if (userRole === 'INVITADO') {
                try {
                    const rolesRes = await fetch('https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec');
                    const rData = await rolesRes.json();
                    if (Array.isArray(rData)) {
                        const match = rData.reverse().find((u: any) => u.email && u.email.trim().toLowerCase() === normalizedEmail);
                        if (match) {
                            userRole = match.rol || userRole;
                            if (match.nombre) userName = match.nombre;
                        }
                    }
                } catch (_) {}
            }

            const userProfile = {
                name: userName,
                username: normalizedEmail,
                email: normalizedEmail,
                role: userRole,
                adminEmpresaId: adminEmpresaId,
                picture: ''
            };

            if (remember) {
                localStorage.setItem('userAccount', JSON.stringify(userProfile));
            } else {
                sessionStorage.setItem('userAccount', JSON.stringify(userProfile));
            }

            overlay.remove();
            app.style.pointerEvents = '';
            app.style.userSelect = '';
            app.style.filter = '';
            document.body.style.overflow = '';

            const params = new URLSearchParams(window.location.search);
            const project = params.get('project') || '';
            const companyId = params.get('empresa') || '';
            activeSecurityContext = await loadSecurityContext(project, companyId);
            activeSecurityContext.currentUser = userProfile;
            setupUserAuthentication();

            (window as any)._directAutoLoadTriggered = false;
            await loadModelList();

        } catch (err: any) {
            console.error('[Nora Auth Error]:', err);
            if (errBox) {
                errBox.style.display = 'block';
                errBox.textContent = err?.message || 'Error al validar credenciales.';
            }
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Validar Acceso';
                btn.style.opacity = '1';
            }
        }
    });
}

// Add global state for folder open/close
const folderStates: Record<string, boolean> = {};

// Load models from JSON and populate sidebar
function fitModelToScreen() {
    try {
        if (!world || !world.camera || !world.camera.controls) return;
        if (world.renderer) {
            try { world.renderer.resize(); } catch (_) {}
        }
        try { world.camera.updateAspect(); } catch (_) {}

        world.scene.three.updateMatrixWorld(true);

        const box = new THREE.Box3();
        let meshCount = 0;
        for (const [, model] of loadedModels.entries()) {
            if (model && model.object) {
                model.object.updateMatrixWorld(true);
                box.expandByObject(model.object);
                meshCount++;
            }
            if (model && (model as any).box && !(model as any).box.isEmpty()) {
                box.union((model as any).box);
            }
        }

        if (box.isEmpty()) {
            const boxer = components.get(OBC.BoundingBoxer);
            boxer.list.clear();
            boxer.addFromModels();
            const b = boxer.get();
            if (!b.isEmpty()) box.copy(b);
            boxer.list.clear();
        }

        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);
        logToScreen(`Centrado 3D: ${meshCount} mallas, r=${sphere.radius.toFixed(1)}, c=(${sphere.center.x.toFixed(0)},${sphere.center.y.toFixed(0)},${sphere.center.z.toFixed(0)})`);

        if (sphere.radius > 0.05) {
            world.camera.controls.fitToSphere(sphere, true);
        }
    } catch (e) {
        console.warn('Auto fit failed:', e);
    }
}

function getPbiState(): {
    loads: Map<string, Promise<void>>;
    activeFragId: string;
    pendingFilter: any;
    isApplying: boolean;
    wasSubsetIsolated: boolean;
} {
    const w = window as any;
    if (!w.__noraPbiState) {
        w.__noraPbiState = {
            loads: new Map<string, Promise<void>>(),
            activeFragId: '',
            pendingFilter: null,
            isApplying: false,
            wasSubsetIsolated: false
        };
    }
    return w.__noraPbiState;
}

function cleanPowerBIDriveId(raw: any): string {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    const mFile = s.match(/\/file\/d\/([a-zA-Z0-9_-]{15,})/);
    if (mFile) return mFile[1];
    const mId = s.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
    if (mId) return mId[1];
    return s;
}

async function applyPowerBIFilter(data: any) {
    if (!data || typeof data !== 'object') return;
    const expressIds: number[] = Array.isArray(data.expressIds)
        ? data.expressIds.map(Number).filter((n: number) => !isNaN(n))
        : [];
    const shouldIsolate = data.isolate !== false && data.autoIsolate !== false;

    const st = getPbiState();
    const uniqueModels = getUniqueLoadedModels();
    if (uniqueModels.length === 0) {
        st.pendingFilter = data;
        return;
    }

    if (expressIds.length === 0) {
        st.isApplying = true;
        try {
            await hider.set(true);
            try { await highlighter.clear('select'); } catch (_) {}
            await fragments.core.update(true);
            if (st.wasSubsetIsolated) {
                st.wasSubsetIsolated = false;
                fitModelToScreen();
            }
        } finally {
            st.isApplying = false;
        }
        logToScreen('Power BI: Modelo completo visible');
        return;
    }

    const reqSet = new Set<number>(expressIds);
    const visibleMap: Record<string, Set<number>> = {};
    let totalGeomCount = 0;
    let totalMatchedCount = 0;

    for (const { uuid, model } of uniqueModels) {
        if (!model) continue;
        if (model.object) model.object.visible = true;

        let geomSet: Set<number> | undefined = (model as any)._geometryIdsSet;
        if (!geomSet || geomSet.size === 0) {
            try {
                const gIds = await model.getItemsIdsWithGeometry();
                geomSet = new Set(Array.from(gIds || []).map(Number));
                (model as any)._geometryIdsSet = geomSet;
            } catch (_) {
                geomSet = new Set<number>();
            }
        }

        totalGeomCount += geomSet.size;
        const matched = new Set<number>();

        for (const id of reqSet) {
            if (geomSet.has(id)) {
                matched.add(id);
            }
        }

        if (matched.size === 0 && (model as any).properties) {
            const props = (model as any).properties;
            for (const id of reqSet) {
                const ent = props[id] || props[String(id)];
                if (ent && typeof ent.localId === 'number' && geomSet.has(ent.localId)) {
                    matched.add(ent.localId);
                }
            }
        }

        const modelKey = (fragments.list && model.modelId && fragments.list.has(model.modelId))
            ? model.modelId
            : ((fragments.list && model.uuid && fragments.list.has(model.uuid)) ? model.uuid : (model.uuid || uuid));

        if (matched.size > 0) {
            visibleMap[modelKey] = matched;
            totalMatchedCount += matched.size;
        }
    }

    if (totalMatchedCount === 0) {
        st.isApplying = true;
        try {
            await hider.set(true);
            try { await highlighter.clear('select'); } catch (_) {}
            await fragments.core.update(true);
        } finally {
            st.isApplying = false;
        }
        logToScreen(`Modelo 3D activo (${totalGeomCount} elem)`);
        return;
    }

    if (totalGeomCount > 0 && totalMatchedCount >= totalGeomCount) {
        st.isApplying = true;
        try {
            await hider.set(true);
            try { await highlighter.clear('select'); } catch (_) {}
            await fragments.core.update(true);
            if (st.wasSubsetIsolated) {
                st.wasSubsetIsolated = false;
                fitModelToScreen();
            }
        } finally {
            st.isApplying = false;
        }
        logToScreen(`Conectado con Power BI (${totalMatchedCount} elementos 3D)`);
        return;
    }

    st.wasSubsetIsolated = true;
    st.isApplying = true;
    try {
        if (shouldIsolate) {
            await hider.isolate(visibleMap);
        } else {
            await hider.set(true);
        }
        await fragments.core.update(true);
        await highlighter.highlightByID('select', visibleMap as any, true, data.center !== false);
        await fragments.core.update(true);
    } catch (err) {
        console.warn('[PowerBI Integration] Filter/Highlight error:', err);
    } finally {
        st.isApplying = false;
    }

    logToScreen(`Filtro Power BI: ${totalMatchedCount} de ${totalGeomCount} elementos 3D`);
}

async function ensurePowerBIModelLoaded(rawFragId: any, rawJsonId?: any, rawName?: string): Promise<void> {
    const st = getPbiState();
    const fragId = cleanPowerBIDriveId(rawFragId);
    const jsonId = cleanPowerBIDriveId(rawJsonId) || null;
    if (!fragId) return;

    const canonicalPath = `models/pbi_${fragId}.frag`;
    const loadKey = `${fragId}|${jsonId || ''}`;

    if (st.activeFragId && st.activeFragId !== fragId) {
        for (const [k, m] of Array.from(loadedModels.entries())) {
            if (String(k).startsWith('models/pbi_') || (m && String(m.uuid || '').startsWith('models/pbi_'))) {
                try {
                    if (m?.object) {
                        m.object.visible = false;
                        world.scene.three.remove(m.object);
                    }
                } catch (_) {}
                loadedModels.delete(k);
                try { fragments.list.delete(k); } catch (_) {}
            }
        }
        st.loads.clear();
    }
    st.activeFragId = fragId;

    if (st.loads.has(loadKey)) {
        await st.loads.get(loadKey);
        const existing = loadedModels.get(canonicalPath);
        if (existing?.object) existing.object.visible = true;
        return;
    }

    const promise = (async () => {
        const displayName = rawName || 'ESTRUCTURAL.frag';
        const pbiModel: RemoteModelItem = {
            name: displayName,
            path: canonicalPath,
            driveFragId: fragId,
            driveJsonId: jsonId,
            status: 'EN_PROGRESO',
            changedBy: 'PowerBI',
            changedByEmail: '',
            fileId: fragId,
            filename: displayName,
            folder: 'General'
        };
        logToScreen(`Cargando modelo 3D (${fragId.slice(0, 8)}...)...`);
        await loadDriveModel(pbiModel);
        fitModelToScreen();

        try {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'NORA_VIEWER_READY', loaded: true, fragId }, '*');
            }
        } catch (_) {}

        if (st.pendingFilter) {
            const pending = st.pendingFilter;
            st.pendingFilter = null;
            await applyPowerBIFilter(pending);
        } else {
            const uModels = getUniqueLoadedModels();
            let count = 0;
            for (const um of uModels) count += ((um.model as any)?._geometryIdsSet?.size || 0);
            logToScreen(`Modelo 3D listo (${count} elementos)`);
        }
    })();

    st.loads.set(loadKey, promise);
    try {
        await promise;
    } catch (err) {
        st.loads.delete(loadKey);
        console.error('[PowerBI Integration] Model load failed:', err);
        logToScreen(`Error cargando FRAG: ${(err as any)?.message || err}`, true);
        throw err;
    }
}

// --- Model Lifecycle Status & Bottom Tabs Management (ISO 19650) ---
let currentModelStatusTab: 'EN_PROGRESO' | 'COMPARTIDO' | 'PUBLICADO' = 'EN_PROGRESO';
let allAuthorizedModelsCache: RemoteModelItem[] = [];

function applyModelSearchFilter() {
    const searchInput = document.getElementById("model-search-input") as HTMLInputElement | null;
    const clearBtn = document.getElementById("model-search-clear") as HTMLButtonElement | null;
    if (!searchInput) return;

    const query = searchInput.value.trim().toLowerCase();
    if (clearBtn) clearBtn.style.display = query ? "block" : "none";
    const groups = document.querySelectorAll("#model-list .folder-group");
    groups.forEach(group => {
        let hasVisible = false;
        const items = group.querySelectorAll(".model-item");
        items.forEach(item => {
            const text = (item.textContent || "").toLowerCase();
            const match = !query || text.includes(query);
            (item as HTMLElement).style.display = match ? "" : "none";
            if (match) hasVisible = true;
        });
        (group as HTMLElement).style.display = hasVisible ? "" : "none";
        if (query && hasVisible) {
            const itemsList = group.querySelector(".folder-items");
            if (itemsList) itemsList.classList.remove("collapsed");
            const icon = group.querySelector(".folder-header i.fa-solid");
            if (icon) {
                icon.classList.remove("fa-chevron-right");
                icon.classList.add("fa-chevron-down");
            }
        }
    });
}

function updateModelStatusTabsUI(
    effectivePerms: { canViewProgreso: boolean; canViewCompartido: boolean; canViewPublicado: boolean; isAdmin: boolean },
    allModels: RemoteModelItem[]
) {
    const tabProgreso = document.getElementById('mstatus-tab-progreso') as HTMLButtonElement | null;
    const tabCompartido = document.getElementById('mstatus-tab-compartido') as HTMLButtonElement | null;
    const tabPublicado = document.getElementById('mstatus-tab-publicado') as HTMLButtonElement | null;
    const countProgreso = document.getElementById('mcount-progreso');
    const countCompartido = document.getElementById('mcount-compartido');
    const countPublicado = document.getElementById('mcount-publicado');

    const numProgreso = allModels.filter(m => m.status === 'EN_PROGRESO').length;
    const numCompartido = allModels.filter(m => m.status === 'COMPARTIDO').length;
    const numPublicado = allModels.filter(m => m.status === 'PUBLICADO').length;

    if (countProgreso) countProgreso.textContent = String(numProgreso);
    if (countCompartido) countCompartido.textContent = String(numCompartido);
    if (countPublicado) countPublicado.textContent = String(numPublicado);

    // Show/hide based on effective permissions
    if (tabProgreso) tabProgreso.style.display = effectivePerms.canViewProgreso ? 'inline-flex' : 'none';
    if (tabCompartido) tabCompartido.style.display = effectivePerms.canViewCompartido ? 'inline-flex' : 'none';
    if (tabPublicado) tabPublicado.style.display = effectivePerms.canViewPublicado ? 'inline-flex' : 'none';

    // Verify currentModelStatusTab is permitted for this user
    const allowedMap: Record<string, boolean> = {
        'EN_PROGRESO': effectivePerms.canViewProgreso,
        'COMPARTIDO': effectivePerms.canViewCompartido,
        'PUBLICADO': effectivePerms.canViewPublicado
    };

    if (!allowedMap[currentModelStatusTab]) {
        if (effectivePerms.canViewPublicado && numPublicado > 0) {
            currentModelStatusTab = 'PUBLICADO';
        } else if (effectivePerms.canViewCompartido && numCompartido > 0) {
            currentModelStatusTab = 'COMPARTIDO';
        } else if (effectivePerms.canViewProgreso) {
            currentModelStatusTab = 'EN_PROGRESO';
        } else if (effectivePerms.canViewPublicado) {
            currentModelStatusTab = 'PUBLICADO';
        } else if (effectivePerms.canViewCompartido) {
            currentModelStatusTab = 'COMPARTIDO';
        }
    }

    // Auto-select tab with models if current tab has 0 models and no explicit status query param
    const currentTabCount = currentModelStatusTab === 'PUBLICADO' ? numPublicado : currentModelStatusTab === 'COMPARTIDO' ? numCompartido : numProgreso;
    const hasExplicitStatusParam = Boolean(new URLSearchParams(window.location.search).get('status'));
    if (!hasExplicitStatusParam && currentTabCount === 0) {
        if (numPublicado > 0 && effectivePerms.canViewPublicado) {
            currentModelStatusTab = 'PUBLICADO';
        } else if (numCompartido > 0 && effectivePerms.canViewCompartido) {
            currentModelStatusTab = 'COMPARTIDO';
        } else if (numProgreso > 0 && effectivePerms.canViewProgreso) {
            currentModelStatusTab = 'EN_PROGRESO';
        }
    }

    [
        { el: tabProgreso, status: 'EN_PROGRESO' },
        { el: tabCompartido, status: 'COMPARTIDO' },
        { el: tabPublicado, status: 'PUBLICADO' }
    ].forEach(({ el, status }) => {
        if (el) {
            if (status === currentModelStatusTab) el.classList.add('active');
            else el.classList.remove('active');
        }
    });
}

function renderActiveStatusModelTree(baseUrl: string) {
    const listContainer = document.getElementById('model-list');
    if (!listContainer) return;

    const visibleModels = allAuthorizedModelsCache.filter(m => m.status === currentModelStatusTab);

    // Group models by specialty
    const groups: Record<string, any[]> = {};
    visibleModels.forEach((m: { name: string; path: string; url?: string; folder?: string; deliveryTeams?: any }) => {
        const namePath = m.name || m.path || '';
        let specialty = getSpecialtyFromIfcPath(namePath);

        if (specialty === 'General') {
            if (m.folder && m.folder !== 'General' && m.folder !== '') {
                specialty = cleanSpecialty(m.folder);
            } else if (Array.isArray(m.deliveryTeams) && m.deliveryTeams.length > 0) {
                specialty = cleanSpecialty(m.deliveryTeams[0]);
            }
        }
        if (!groups[specialty]) groups[specialty] = [];
        groups[specialty].push(m);
    });

    listContainer.innerHTML = '';

    if (visibleModels.length === 0) {
        const stateName = currentModelStatusTab === 'PUBLICADO' ? 'publicados' : currentModelStatusTab === 'COMPARTIDO' ? 'compartidos' : 'en progreso';
        listContainer.innerHTML = `
            <div style="padding: 30px 15px; text-align: center; color: #94a3b8; font-size: 11px;">
                <span class="material-symbols-outlined" style="font-size: 28px; opacity: 0.5; display: block; margin-bottom: 6px;">inventory_2</span>
                No hay modelos ${stateName} disponibles para este proyecto.
            </div>
        `;
        return;
    }

    for (const [folder, items] of Object.entries(groups)) {
        const groupDiv = document.createElement('div');
        groupDiv.className = 'folder-group';

        const header = document.createElement('div');
        header.className = 'folder-header';
        header.innerHTML = `<span><i class="fa-regular fa-folder-open"></i> ${folder}</span> <i class="fa-solid fa-chevron-down"></i>`;

        const itemsList = document.createElement('ul');
        itemsList.className = 'folder-items'; // Open by default

        // Toggle logic
        header.addEventListener('click', () => {
            const isCollapsed = itemsList.classList.contains('collapsed');
            if (isCollapsed) {
                itemsList.classList.remove('collapsed');
                header.querySelector('.fa-chevron-right')?.classList.replace('fa-chevron-right', 'fa-chevron-down');
                header.querySelector('.fa-folder')?.classList.replace('fa-folder', 'fa-folder-open');
                folderStates[folder] = false;
            } else {
                itemsList.classList.add('collapsed');
                header.querySelector('.fa-chevron-down')?.classList.replace('fa-chevron-down', 'fa-chevron-right');
                header.querySelector('.fa-folder-open')?.classList.replace('fa-folder-open', 'fa-folder');
                folderStates[folder] = true;
            }
        });

        // Restore state
        if (folderStates[folder]) {
            itemsList.classList.add('collapsed');
            header.querySelector('.fa-chevron-down')?.classList.replace('fa-chevron-down', 'fa-chevron-right');
            header.querySelector('.fa-folder-open')?.classList.replace('fa-folder-open', 'fa-folder');
        }

        items.forEach((m) => {
            const li = document.createElement('li');
            li.className = 'model-item';
            li.dataset.path = m.path;

            if (loadedModels.has(m.path)) {
                li.classList.add('visible');
            }

            // Structure: Name + Visibility Toggle
            li.innerHTML = `
                <div class="model-name"><i class="fa-solid fa-cube"></i> ${m.name}</div>
                <div class="visibility-toggle" title="Alternar visibilidad">
                    <i class="fa-regular ${li.classList.contains('visible') ? 'fa-eye' : 'fa-eye-slash'}"></i>
                </div>
            `;

            li.addEventListener('click', async (e) => {
                e.stopPropagation();
                const target = e.target as HTMLElement;
                if (target.closest('.visibility-toggle')) {
                    await toggleModel(m, baseUrl, li);
                } else {
                    await selectModel(m.path);
                }
            });

            itemsList.appendChild(li);
        });

        groupDiv.appendChild(header);
        groupDiv.appendChild(itemsList);
        listContainer.appendChild(groupDiv);
    }

    applyModelSearchFilter();
}

function initModelStatusTabsListeners(baseUrl: string) {
    const tabsContainer = document.getElementById('model-status-tabs');
    if (!tabsContainer || (tabsContainer as any)._hasStatusListeners) return;
    (tabsContainer as any)._hasStatusListeners = true;

    const btns = tabsContainer.querySelectorAll<HTMLButtonElement>('.model-status-tab-btn');
    btns.forEach(btn => {
        btn.addEventListener('click', () => {
            const status = btn.getAttribute('data-status') as 'EN_PROGRESO' | 'COMPARTIDO' | 'PUBLICADO';
            if (!status || status === currentModelStatusTab) return;
            currentModelStatusTab = status;

            btns.forEach(b => {
                if (b.getAttribute('data-status') === status) b.classList.add('active');
                else b.classList.remove('active');
            });

            renderActiveStatusModelTree(baseUrl);
        });
    });
}

async function loadModelList(forceRefresh: boolean = false) {
    if (forceRefresh) {
        loadModelListInFlight = null;
        activeSecurityContext = null;
    }
    if (loadModelListInFlight) {
        return await loadModelListInFlight;
    }

    const initialParams = new URLSearchParams(window.location.search);
    const isPbiEmbed = initialParams.get('embed') === 'true' || window !== window.parent;
    const directFileId = initialParams.get('fileId');
    const directFilename = initialParams.get('file') || 'ESTRUCTURAL.frag';
    const directJsonId = initialParams.get('jsonId');

    if (isPbiEmbed && directFileId && !(window as any)._directAutoLoadTriggered) {
        (window as any)._directAutoLoadTriggered = true;
        setTimeout(() => {
            ensurePowerBIModelLoaded(directFileId, directJsonId ?? null, directFilename).catch(e => {
                console.error('Direct autoload error:', e);
            });
        }, 80);
    }

    const currentUser = getStoredUserAccount();
    if (!currentUser) {
        console.warn('[Nora Security] Esperando autenticación para listar modelos...');
        enforceAuthenticatedAccess(true);
        return;
    }

    loadModelListInFlight = (async () => {
        const listContainer = document.getElementById('model-list');
        if (!listContainer) {
            return;
        }

        try {
            let models: RemoteModelItem[] = [];
            
            // Load security context if not loaded yet
            if (!activeSecurityContext) {
                const params = new URLSearchParams(window.location.search);
                const project = params.get('project') || '';
                const companyId = params.get('empresa') || '';
                try {
                    activeSecurityContext = await loadSecurityContext(project, companyId);
                    if (activeSecurityContext?.activeProject?.slug) {
                        viewpointsManager?.setProjectId(activeSecurityContext.activeProject.slug);
                    }
                    updateTopBarProjectBadge();
                    try {
                        incidenciasPanelInstance?.updateContext(
                            companyId,
                            project,
                            currentParams.get('driveFolderName') || activeSecurityContext?.activeProject?.name,
                            activeSecurityContext?.currentUser || getStoredUserAccount()
                        );
                    } catch (_) {}
                } catch (se) {
                    console.warn('Error loading security context in loadModelList:', se);
                }
            }

            const params = new URLSearchParams(window.location.search);
            const companyId = params.get('empresa') || '';
            const statusParam = (params.get('status') || '').toUpperCase().trim();
            const statusEntries = activeSecurityContext?.statusEntries || [];

            if (shouldUseDriveModels()) {
                logToScreen('Loading models from Google Drive (Apps Script)...');
                try {
                    updateTopBarProjectBadge();
                    const driveModels = await listDriveModels(activeSecurityContext, forceRefresh);
                    const processed: RemoteModelItem[] = [];

                    driveModels
                        .filter((m) => String(m.name || '').toLowerCase().endsWith('.frag'))
                        .forEach((m) => {
                            const fname = m.name || '';
                            const fid = m.fragId || '';
                            const matches = getStatusMatchesForFile(fid, fname, statusEntries);

                            // 1. EN_PROGRESO (WIP)
                            const progItem: RemoteModelItem = {
                                name: m.name,
                                path: `models/${m.name}`,
                                driveFragId: m.fragId,
                                driveJsonId: m.jsonId ?? null,
                                status: 'EN_PROGRESO',
                                changedBy: matches.EN_PROGRESO?.changedBy || m.ownerName || 'UNASSIGNED',
                                changedByEmail: matches.EN_PROGRESO?.changedByEmail || m.ownerEmail || 'unassigned@nora.cde',
                                fileId: fid,
                                filename: fname,
                                folder: m.folder || 'General',
                                deliveryTeams: matches.EN_PROGRESO?.deliveryTeams || []
                            };
                            processed.push(progItem);

                            // 2. COMPARTIDO (SHARED)
                            if (matches.COMPARTIDO) {
                                const compItem: RemoteModelItem = {
                                    name: m.name,
                                    path: `models/${m.name}`,
                                    driveFragId: matches.COMPARTIDO.fileId || m.fragId,
                                    driveJsonId: matches.COMPARTIDO.jsonId || m.jsonId || null,
                                    status: 'COMPARTIDO',
                                    changedBy: matches.COMPARTIDO.changedBy || 'UNASSIGNED',
                                    changedByEmail: matches.COMPARTIDO.changedByEmail || 'unassigned@nora.cde',
                                    fileId: matches.COMPARTIDO.fileId || fid,
                                    filename: fname,
                                    folder: m.folder || 'General',
                                    deliveryTeams: matches.COMPARTIDO.deliveryTeams || []
                                };
                                processed.push(compItem);
                            }

                            // 3. PUBLICADO (PUBLISHED)
                            if (matches.PUBLICADO) {
                                const pubItem: RemoteModelItem = {
                                    name: m.name,
                                    path: `models/${m.name}`,
                                    driveFragId: matches.PUBLICADO.fileId || m.fragId,
                                    driveJsonId: matches.PUBLICADO.jsonId || m.jsonId || null,
                                    status: 'PUBLICADO',
                                    changedBy: matches.PUBLICADO.changedBy || 'UNASSIGNED',
                                    changedByEmail: matches.PUBLICADO.changedByEmail || 'unassigned@nora.cde',
                                    fileId: matches.PUBLICADO.fileId || fid,
                                    filename: fname,
                                    folder: m.folder || 'General',
                                    deliveryTeams: matches.PUBLICADO.deliveryTeams || []
                                };
                                processed.push(pubItem);
                            }
                        });

                    models = processed.filter(f => 
                        isUserAuthorizedForFile(
                            activeSecurityContext?.currentUser,
                            f,
                            activeSecurityContext?.activeProject,
                            activeSecurityContext?.currentCompany,
                            companyId,
                            'view'
                        )
                    );
                    logToScreen(`Drive Scan: ${models.length} authorized .frag model states found`);
                } catch (driveError) {
                    logToScreen(`Drive Scan failed, using published list: ${driveError}`, true);
                    const localModels = await loadPublishedModelList();
                    const processedLocal: RemoteModelItem[] = [];
                    localModels.forEach((m) => {
                        const fname = m.name || '';
                        const fid = m.driveFragId || '';
                        const matches = getStatusMatchesForFile(fid, fname, statusEntries);
                        processedLocal.push({
                            ...m,
                            status: matches.PUBLICADO ? 'PUBLICADO' : (matches.COMPARTIDO ? 'COMPARTIDO' : 'EN_PROGRESO'),
                            changedBy: m.changedBy || 'UNASSIGNED',
                            changedByEmail: m.changedByEmail || 'unassigned@nora.cde',
                            fileId: fid || undefined,
                            filename: fname,
                            folder: (m as any).folder || 'General'
                        });
                    });
                    models = processedLocal.filter(f => 
                        isUserAuthorizedForFile(
                            activeSecurityContext?.currentUser,
                            f,
                            activeSecurityContext?.activeProject,
                            activeSecurityContext?.currentCompany,
                            companyId,
                            'view'
                        )
                    );
                    logToScreen(`Published list: ${models.length} authorized .frag models found`);
                }
            } else {
                const GITHUB_API_URL = 'https://api.github.com/repos/camilomartg-svg/bim/contents/docs/VSR_IFCA/models';
                logToScreen('Scanning GitHub for models...');

                const response = await fetch(GITHUB_API_URL);
                if (!response.ok) throw new Error(`GitHub API Error: ${response.status}`);

                const data = await response.json();
                if (!Array.isArray(data)) throw new Error('Invalid GitHub response');

                const gitModels = data
                    .filter((item: any) => item.name.toLowerCase().endsWith('.frag'))
                    .map((item: any) => ({
                        name: item.name,
                        path: `models/${item.name}`,
                        url: item.download_url
                    }));
                
                const processedGit = gitModels.map((m) => {
                    const fname = m.name || '';
                    const rvtName = fname.toLowerCase().replace(/\.frag$/, '.rvt');
                    const ifcName = fname.toLowerCase().replace(/\.frag$/, '.ifc');
                    const match = activeSecurityContext?.statusMap?.[fname.toLowerCase()] ||
                                  activeSecurityContext?.statusMap?.[rvtName] ||
                                  activeSecurityContext?.statusMap?.[ifcName] ||
                                  null;
                    return {
                        ...m,
                        status: match?.status || 'EN_PROGRESO',
                        changedBy: match?.changedBy || 'UNASSIGNED',
                        changedByEmail: match?.changedByEmail || 'unassigned@nora.cde',
                        filename: fname,
                        folder: (m as any).folder || 'General'
                    };
                });
                
                models = processedGit.filter(f => 
                    isUserAuthorizedForFile(
                        activeSecurityContext?.currentUser,
                        f,
                        activeSecurityContext?.activeProject,
                        activeSecurityContext?.currentCompany,
                        companyId,
                        'view'
                    )
                );

                logToScreen(`GitHub Scan: ${models.length} authorized .frag models found`);
            }

            // Ensure autoloaded model from query params is present in the list
            const autoLoadFileId = params.get('fileId');
            const autoLoadFilename = params.get('file');
            const autoLoadJsonId = params.get('jsonId');

            if (autoLoadFileId || autoLoadFilename) {
                const normAutoName = autoLoadFilename ? autoLoadFilename.replace(/\.(rvt|ifc)$/i, '.frag') : '';
                let matchingItem = models.find((m) => 
                    (autoLoadFileId && (m.driveFragId === autoLoadFileId || m.fileId === autoLoadFileId)) ||
                    (autoLoadFilename && (m.name === autoLoadFilename || m.filename === autoLoadFilename)) ||
                    (normAutoName && (m.name === normAutoName || m.filename === normAutoName))
                );

                if (!matchingItem && autoLoadFileId) {
                    const rawName = normAutoName || autoLoadFilename || 'Modelo.frag';
                    const cleanName = rawName.endsWith('.frag') ? rawName : `${rawName.replace(/\.[^/.]+$/, '')}.frag`;
                    matchingItem = {
                        name: cleanName,
                        path: `models/${cleanName}`,
                        driveFragId: autoLoadFileId,
                        driveJsonId: autoLoadJsonId ?? null,
                        status: (statusParam === 'PUBLICADO' || statusParam === 'COMPARTIDO') ? statusParam as any : 'EN_PROGRESO',
                        changedBy: 'Revit Add-in',
                        changedByEmail: '',
                        fileId: autoLoadFileId,
                        filename: cleanName,
                        folder: 'General'
                    };
                    models.push(matchingItem);
                }
            }

            // Compute user effective permissions for lifecycle status tabs
            const effectivePerms = getUserEffectivePermissions(
                activeSecurityContext?.currentUser,
                activeSecurityContext?.activeProject,
                activeSecurityContext?.currentCompany,
                companyId
            );

            // Determine active status tab
            if (statusParam === 'PUBLICADO' && effectivePerms.canViewPublicado) {
                currentModelStatusTab = 'PUBLICADO';
            } else if (statusParam === 'COMPARTIDO' && effectivePerms.canViewCompartido) {
                currentModelStatusTab = 'COMPARTIDO';
            } else if (statusParam === 'EN_PROGRESO' && effectivePerms.canViewProgreso) {
                currentModelStatusTab = 'EN_PROGRESO';
            }

            allAuthorizedModelsCache = models;

            // Update status tabs UI (counts and visibility)
            updateModelStatusTabsUI(effectivePerms, models);
            initModelStatusTabsListeners(baseUrl);

            // Render models for the current active status tab
            renderActiveStatusModelTree(baseUrl);

            // Refresh button hookup
            const refreshBtn = document.getElementById('model-list-refresh-btn');
            if (refreshBtn && !(refreshBtn as any)._hasRefreshListener) {
                (refreshBtn as any)._hasRefreshListener = true;
                refreshBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const icon = refreshBtn.querySelector('.material-symbols-outlined') as HTMLElement | null;
                    if (icon) {
                        icon.style.transition = 'transform 0.8s ease-in-out';
                        icon.style.transform = 'rotate(360deg)';
                    }
                    loadModelList(true).finally(() => {
                        if (icon) {
                            setTimeout(() => {
                                icon.style.transition = 'none';
                                icon.style.transform = 'rotate(0deg)';
                            }, 800);
                        }
                    });
                });
            }

            // Auto-update setup
            if (!(window as any)._autoUpdateStarted) {
                (window as any)._autoUpdateStarted = true;
                modelListRefreshTimer = window.setInterval(() => {
                    void loadModelList();
                }, 60000);
                logToScreen('Auto-update enabled (60s).');
            }

            if ((autoLoadFileId || autoLoadFilename) && !(window as any)._autoLoadedModel) {
                (window as any)._autoLoadedModel = true;
                const normAutoName = autoLoadFilename ? autoLoadFilename.toLowerCase().trim() : '';
                const normAutoBase = normAutoName.replace(/\.(frag|rvt|ifc)$/i, '');

                let matchingItem = models.find((m) => {
                    const mNormName = (m.name || '').toLowerCase().trim();
                    const mNormBase = mNormName.replace(/\.(frag|rvt|ifc)$/i, '');
                    if (autoLoadFileId && (m.driveFragId === autoLoadFileId || m.fileId === autoLoadFileId)) return true;
                    if (normAutoName && (mNormName === normAutoName || (m.filename && m.filename.toLowerCase().trim() === normAutoName))) return true;
                    if (normAutoBase && mNormBase === normAutoBase) return true;
                    return false;
                });

                if (!matchingItem && autoLoadFileId) {
                    const cleanName = autoLoadFilename ? (autoLoadFilename.toLowerCase().endsWith('.frag') ? autoLoadFilename : autoLoadFilename.replace(/\.(rvt|ifc)$/i, '') + '.frag') : 'Modelo.frag';
                    matchingItem = {
                        name: cleanName,
                        path: 'models/' + cleanName,
                        driveFragId: autoLoadFileId,
                        driveJsonId: autoLoadJsonId ?? null,
                        status: 'EN_PROGRESO',
                        changedBy: 'Drive',
                        changedByEmail: '',
                        fileId: autoLoadFileId,
                        filename: cleanName,
                        folder: 'General'
                    };
                    models.push(matchingItem);
                }

                if (matchingItem) {
                    if (matchingItem.status && !statusParam && matchingItem.status !== currentModelStatusTab) {
                        currentModelStatusTab = matchingItem.status;
                        updateModelStatusTabsUI(effectivePerms, models);
                        renderActiveStatusModelTree(baseUrl);
                    }
                    if (autoLoadJsonId && !matchingItem.driveJsonId) {
                        matchingItem.driveJsonId = autoLoadJsonId;
                    }
                    const allLiElements = Array.from(listContainer.querySelectorAll('li.model-item'));
                    const targetLi = allLiElements.find((li) => (li as HTMLElement).dataset.path === matchingItem.path) as HTMLElement | null;
                    logToScreen(`Auto-loading model: ${matchingItem.name}`);
                    try {
                        await toggleModel(matchingItem, baseUrl, targetLi);
                        setTimeout(() => {
                            try { fitModelToScreen(); } catch (_) {}
                        }, 250);
                    } catch (err) {
                        console.error('Auto-load failed:', err);
                        logToScreen(`Auto-load error: ${err}`, true);
                    }
                }
            }

        } catch (err) {
            logToScreen(`Error loading model list: ${err}`, true);
        }
    })();

    try {
        await loadModelListInFlight;
    } finally {
        loadModelListInFlight = null;
    }
}

async function selectModel(path: string) {
    if (!loadedModels.has(path)) {
        logToScreen(`Model ${path} not loaded. Click the eye icon to load it first.`, true);
        return;
    }

    const model = loadedModels.get(path);
    if (!model) return;

    // Highlight the whole model
    // We create a selection map where the key is the model UUID (which is the path)
    // and the value is all expressIDs in the model
    try {
        const ids = await model.getItemsIdsWithGeometry();
        const selectionMap: Record<string, number[]> = {};
        selectionMap[path] = ids; // Use path as UUID since we forced it

        logToScreen(`Selecting model: ${model.name} (${ids.length} items)`);
        highlighter.highlightByID('select', selectionMap, true, true);

        // Also fit camera to model
        const bbox = new THREE.Box3().setFromObject(model.object);
        const sphere = new THREE.Sphere();
        bbox.getBoundingSphere(sphere);
        world.camera.controls.fitToSphere(sphere, true);

    } catch (e) {
        logToScreen(`Error selecting model: ${e}`, true);
    }
}

async function loadDriveModel(m: RemoteModelItem) {
    if (!m.driveFragId) throw new Error('Modelo Drive sin driveFragId');

    logToScreen(`[Drive] Cargando 3D primero (FRAG + índice caché + JSON en paralelo): ${m.name}`);

    const idxCacheKey = m.driveJsonId ? `drive:idx:v2:${m.driveFragId}:${m.driveJsonId}` : `drive:idx:v2:${m.driveFragId}`;

    // Descargar FRAG, leer índice pre-clasificado (21d) y descargar/parsear JSON en paralelo
    const fragPromise = loadDriveFragBuffer(m.driveFragId);
    const cachedIndexPromise = loadCachedModelIndex(idxCacheKey);
    const jsonPromise: Promise<any | null> = m.driveJsonId
        ? loadDriveJsonProps(String(m.driveJsonId)).catch((e) => {
            console.error('[Drive] Error cargando JSON:', e);
            return null;
        })
        : Promise.resolve(null);

    // Esperar SOLO la geometría 3D (.frag) para renderizar al instante sin esperar al JSON
    const buffer = await fragPromise;
    const blobUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/octet-stream' }));

    const sourceUrl = `drive://${encodeURIComponent(m.driveFragId)}${m.driveJsonId ? `?jsonId=${encodeURIComponent(String(m.driveJsonId))}` : ''}`;
    try {
        await loadModel(blobUrl, m.path, {
            sourceUrl,
            deferProperties: true,
            propertiesPromise: jsonPromise,
            cachedIndexPromise,
            indexCacheKey: idxCacheKey
        });
    } finally {
        try { URL.revokeObjectURL(blobUrl); } catch (_) {}
    }
}

async function toggleModel(m: RemoteModelItem, baseUrl: string, liElement?: HTMLElement | null) {
    const toggleIcon = liElement?.querySelector('.visibility-toggle i');
    const path = m.path;

    // Check if already loaded
    if (loadedModels.has(path)) {
        const model = loadedModels.get(path);

        // Toggle visibility
        const newVisible = !model.object.visible;
        model.object.visible = newVisible;

        // Also update culler
        if (newVisible) {
            // culler.add(model.mesh);
        } else {
            // There isn't a direct remove from culler in simple API sometimes, 
            // but hiding the mesh handles it visually. 
            // Culler updates based on scene visibility usually.
        }
        // culler.needsUpdate = true;

        // Update UI
        if (newVisible) {
            liElement?.classList.add('visible');
            toggleIcon?.classList.replace('fa-eye-slash', 'fa-eye');
        } else {
            liElement?.classList.remove('visible');
            toggleIcon?.classList.replace('fa-eye', 'fa-eye-slash');
        }
        updateProjectLinksBarVisibility();
        applyAdaptiveGpuQuality(false);
        scheduleFragmentsUpdate(60);

        logToScreen(`Toggled model visibility: ${path} -> ${newVisible}`);
        return;
    }

    // Not loaded, load it
    const overlay = document.getElementById('loading-overlay');
    const isEmbedForOverlay = window.location.search.includes('embed=true') || (window !== window.parent);
    if (overlay && !isEmbedForOverlay) overlay.style.display = 'flex';

    try {
        const hadModelsBefore = getVisibleFederatedModelCount() > 0;
        if (m.driveFragId) {
            await loadDriveModel(m);
        } else {
            let fullPath = path;
            if (m.url) {
                fullPath = m.url;
            } else if (!path.startsWith('http')) {
                const encodedPath = path.split('/').map(part => encodeURIComponent(part)).join('/');
                fullPath = `${baseUrl}${encodedPath}`;
            }
            const propertiesUrl = fullPath.replace(/\.frag(\?.*)?$/i, '.json$1');
            await loadModel(fullPath, path, { propertiesUrl, sourceUrl: fullPath });
        }

        // Update UI to loaded/visible state
        liElement?.classList.add('visible');
        toggleIcon?.classList.replace('fa-eye-slash', 'fa-eye');
        updateProjectLinksBarVisibility();
        applyAdaptiveGpuQuality(false);
        // Solo re-encuadrar automáticamente al cargar el primer modelo para no mover la cámara al federar 2do/3er modelo
        if (!hadModelsBefore) {
            try { fitModelToScreen(); } catch (_) {}
        }

    } catch (error) {
        const msg = (error instanceof Error) ? error.message : String(error);
        console.error('Error downloading model:', error);
        logToScreen(`Error downloading model: ${msg}`, true);
    } finally {
        if (overlay) overlay.style.display = 'none';
    }
}

function initInstantElementSearch() {
    const input = document.getElementById('element-instant-search') as HTMLInputElement | null;
    const clearBtn = document.getElementById('element-search-clear') as HTMLButtonElement | null;
    const resultsBox = document.getElementById('element-search-results') as HTMLDivElement | null;
    if (!input || !resultsBox) return;

    let searchTimer: number | null = null;
    let lastQueryId = 0;
    let latestHits: WorkerSearchHit[] = [];

    const esc = (s: string) => String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const closeResults = () => {
        resultsBox.style.display = 'none';
        resultsBox.innerHTML = '';
        if (clearBtn) clearBtn.style.display = input.value ? 'block' : 'none';
    };

    const runSearch = async () => {
        const q = input.value.trim();
        if (clearBtn) clearBtn.style.display = q ? 'block' : 'none';
        if (q.length < 2) {
            closeResults();
            return;
        }
        const qId = ++lastQueryId;
        const res = await searchElementsInWorker(q, { limit: 60 });
        if (qId !== lastQueryId) return; // stale response

        latestHits = res.hits;
        resultsBox.style.display = 'block';

        if (res.hits.length === 0) {
            resultsBox.innerHTML = `<div style="padding:10px;text-align:center;font-size:11px;color:#94a3b8;">Sin resultados para "${esc(q)}" (${res.durationMs} ms)</div>`;
            return;
        }

        const headerHtml = `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-bottom:1px solid var(--border-color,#e2e8f0);background:var(--bg-light-gray,#f8fafc);position:sticky;top:0;z-index:2;">
                <span style="font-size:10px;font-weight:700;color:#64748b;">⚡ ${res.totalMatches} elem. (${res.durationMs} ms)</span>
                <button type="button" id="btn-search-isolate-all" style="padding:2px 7px;border-radius:4px;border:1px solid #0284c7;background:#0284c7;color:#fff;font-size:10px;font-weight:700;cursor:pointer;">Aislar (${res.hits.length})</button>
            </div>
        `;

        const rowsHtml = res.hits.map((h, idx) => {
            const idBadge = h.idTipo ? `ID Tipo: ${esc(h.idTipo)}` : (h.tag ? `Tag: ${esc(h.tag)}` : `#${h.localId}`);
            const sub = [h.classification, h.level, h.material].filter(v => v && v !== 'SIN CLASIFICAR' && v !== 'SIN NIVEL' && v !== 'SIN MATERIAL').join(' · ');
            return `
                <div class="nora-search-hit" data-hit-idx="${idx}" style="padding:6px 8px;border-bottom:1px solid var(--border-color,#f1f5f9);cursor:pointer;transition:background 0.12s;"
                     onmouseenter="this.style.background='rgba(2,132,199,0.08)'" onmouseleave="this.style.background='transparent'">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                        <span style="font-size:11px;font-weight:700;color:var(--text-black,#0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(h.name)}</span>
                        <span style="font-size:9px;font-weight:700;padding:1px 5px;border-radius:4px;background:rgba(16,185,129,0.14);color:#059669;white-space:nowrap;flex-shrink:0;">${idBadge}</span>
                    </div>
                    ${sub ? `<div style="font-size:10px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;">${esc(sub)}</div>` : ''}
                </div>
            `;
        }).join('');

        resultsBox.innerHTML = headerHtml + rowsHtml;

        const isolateBtn = resultsBox.querySelector('#btn-search-isolate-all');
        isolateBtn?.addEventListener('click', async () => {
            if (!latestHits.length) return;
            const map: Record<string, Set<number>> = {};
            for (const h of latestHits) {
                if (!map[h.modelUUID]) map[h.modelUUID] = new Set<number>();
                map[h.modelUUID].add(h.localId);
            }
            try {
                await hider.isolate(map as any);
                highlighter.highlightByID('select', map as any, true, true);
                requestOnDemandRender(1000);
            } catch (e) {
                console.warn('[Search] Isolate error:', e);
            }
        });

        resultsBox.querySelectorAll('.nora-search-hit').forEach((el) => {
            el.addEventListener('click', () => {
                const idx = Number((el as HTMLElement).dataset.hitIdx);
                const hit = latestHits[idx];
                if (!hit) return;
                const selMap: Record<string, Set<number>> = { [hit.modelUUID]: new Set([hit.localId]) };
                try {
                    highlighter.highlightByID('select', selMap as any, true, true);
                    requestOnDemandRender(1000);
                } catch (e) {
                    console.warn('[Search] Select hit error:', e);
                }
            });
        });
    };

    input.addEventListener('input', () => {
        if (searchTimer !== null) window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(runSearch, 60);
    });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            input.value = '';
            closeResults();
        }
    });

    clearBtn?.addEventListener('click', () => {
        input.value = '';
        closeResults();
        input.focus();
    });
}

logToScreen('Inicializando motor 3D...');
try { initSidebar(); } catch (e) { console.warn('initSidebar error:', e); }
try { initSidebarTabs(); } catch (e) { console.warn('initSidebarTabs error:', e); }
try { initNavigationControls(); } catch (e) { console.warn('initNavigationControls error:', e); }
try { initClassificationControls(); } catch (e) { console.warn('initClassificationControls error:', e); }
try { initInstantElementSearch(); } catch (e) { console.warn('initInstantElementSearch error:', e); }
try { initTheme(); } catch (e) { console.warn('initTheme error:', e); }
try { initProjectionToggle(); } catch (e) { console.warn('initProjectionToggle error:', e); }
try { initGridToggle(); } catch (e) { console.warn('initGridToggle error:', e); }
try { initPerformanceModeToggle(); } catch (e) { console.warn('initPerformanceModeToggle error:', e); }
try { initMultiSelectToggle(); } catch (e) { console.warn('initMultiSelectToggle error:', e); }
try { initClipperTool(); } catch (e) { console.warn('initClipperTool error:', e); }
try { initFitModelTool(); } catch (e) { console.warn('initFitModelTool error:', e); }
try { setupUserAuthentication(); } catch (e) { console.warn('setupUserAuthentication error:', e); }
try { enforceAuthenticatedAccess(); } catch (e) { console.warn('enforceAuthenticatedAccess error:', e); }
try { initPropertiesPanel(); } catch (e) { console.warn('initPropertiesPanel error:', e); }
try { initQuantitiesPanel(); } catch (e) { console.warn('initQuantitiesPanel error:', e); }
try { initStatusPanel(); } catch (e) { console.warn('initStatusPanel error:', e); }
try { setupAnnotationTools(); } catch (e) { console.warn('setupAnnotationTools error:', e); }

// Auto-cargar modelo si fileId está presente en URL (Modo Power BI directo)
try {
    const urlParamsCheck = new URLSearchParams(window.location.search);
    const isPbiEmbed = urlParamsCheck.get('embed') === 'true' || window !== window.parent;
    const directFragId = urlParamsCheck.get('fileId');
    if (isPbiEmbed && directFragId) {
        const directName = urlParamsCheck.get('file') || 'ESTRUCTURAL.frag';
        const directJson = urlParamsCheck.get('jsonId');
        ensurePowerBIModelLoaded(directFragId, directJson ?? null, directName).catch(err => {
            console.error('Direct embed model load failed:', err);
            logToScreen('Error cargando modelo: ' + (err?.message || err), true);
        });
    } else {
        try { loadModelList(); } catch (e) { console.warn('loadModelList error:', e); }
    }
} catch (loadErr) {
    console.error('Autoload error:', loadErr);
}

// --- View Controls & Console Toggle ---

const consoleToggle = document.getElementById('console-toggle');
if (consoleToggle) {
    (consoleToggle as HTMLElement).style.display = 'none';
    consoleToggle.addEventListener('click', () => {
        const consoleEl = document.getElementById('debug-console');
        if (consoleEl) {
            const isVisible = consoleEl.style.display !== 'none';
            consoleEl.style.display = isVisible ? 'none' : 'block';
            consoleToggle.classList.toggle('active', !isVisible);
        }
    });
}

// Helper to get current model center using BoundingBoxer with fallback
function getModelBox() {
    const boxer = components.get(OBC.BoundingBoxer);
    boxer.list.clear();

    // Use addFromModels to automatically include all fragments registered in FragmentsManager
    boxer.addFromModels();

    let box = boxer.get();
    boxer.list.clear();

    // Fallback if BoundingBoxer returns empty (e.g. if models are not fragments)
    if (box.isEmpty()) {
        console.warn('BoundingBoxer empty, falling back to scene traversal');
        box = new THREE.Box3();
        let hasMeshes = false;
        world.scene.three.traverse((child: any) => {
            // Check if it's a mesh and part of a model (not grid/helper)
            // Simple check: isMesh and visible
            if (child.isMesh && child.visible) {
                box.expandByObject(child);
                hasMeshes = true;
            }
        });
    }

    return box;
}

function getModelCenter(): THREE.Vector3 {
    const box = getModelBox();
    if (box.isEmpty()) return new THREE.Vector3(0, 0, 0);

    const center = new THREE.Vector3();
    box.getCenter(center);
    return center;
}

// Helper to get model size (radius)
function getModelRadius(): number {
    const box = getModelBox();
    if (box.isEmpty()) return 10;

    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    return sphere.radius || 10;
}

function initFitModelTool() {
    const btn = document.getElementById('fit-model-btn');
    if (!btn) return;

    btn.addEventListener('click', () => {
        logToScreen('Fit Model clicked');
        // alert('Fit Model Clicked'); // Uncomment for forceful debug
        const box = getModelBox();
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);

        logToScreen(`Fit Radius: ${sphere.radius.toFixed(2)} Center: ${sphere.center.x.toFixed(1)},${sphere.center.y.toFixed(1)},${sphere.center.z.toFixed(1)}`);

        if (sphere.radius > 0.1) {
            world.camera.controls.fitToSphere(sphere, true);
        } else {
            logToScreen('Model bounds too small/empty', true);
            alert('No se pudo encontrar el modelo para ajustar. Intenta recargar.');
        }
    });
}

const viewDropdownBtn = document.getElementById('view-dropdown-btn');
const viewDropdownMenu = document.getElementById('view-dropdown-menu');

if (viewDropdownBtn && viewDropdownMenu) {
    // Toggle menu
    viewDropdownBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        viewDropdownMenu.classList.toggle('show');
    });

    // Close menu when clicking outside
    document.addEventListener('click', () => {
        viewDropdownMenu.classList.remove('show');
    });
}

(function initResponsivePcToolbarGrouping() {
    const topBar = document.querySelector('.top-bar') as HTMLElement | null;
    const topControls = document.querySelector('.top-controls') as HTMLElement | null;
    const measureGroup = document.querySelector('.toolbar-group.measure-group') as HTMLElement | null;
    const annotationGroup = document.querySelector('.toolbar-group.annotation-group') as HTMLElement | null;
    const measureToggle = document.getElementById('btn-measure-group-toggle');
    const annotationToggle = document.getElementById('btn-annotation-group-toggle');
    const measureItems = document.getElementById('measure-group-items');
    const annotationItems = document.getElementById('annotation-group-items');

    if (!topBar || !topControls) return;

    const positionPopup = (toggleBtn: HTMLElement | null, itemsEl: HTMLElement | null) => {
        if (!toggleBtn || !itemsEl || !topBar.classList.contains('pc-grouped-toolbar')) return;
        const rect = toggleBtn.getBoundingClientRect();
        itemsEl.style.top = `${Math.round(rect.bottom + 6)}px`;
        const popupW = itemsEl.offsetWidth || 260;
        const left = Math.max(8, Math.min(window.innerWidth - popupW - 8, rect.left));
        itemsEl.style.left = `${Math.round(left)}px`;
    };

    const closeAllGroups = () => {
        measureGroup?.classList.remove('is-open');
        annotationGroup?.classList.remove('is-open');
    };

    const syncToggleActiveStates = () => {
        if (measureToggle && measureItems) {
            const hasActive = Boolean(measureItems.querySelector('.projection-toggle-btn.active'));
            measureToggle.classList.toggle('active', hasActive);
        }
        if (annotationToggle && annotationItems) {
            const hasActive = Boolean(annotationItems.querySelector('.projection-toggle-btn.active'));
            annotationToggle.classList.toggle('active', hasActive);
        }
    };

    const evaluateToolbarLayout = () => {
        // Celulares y tablets (<= 1024px): nunca agrupar, se desplaza horizontalmente
        if (window.innerWidth <= 1024) {
            topBar.classList.remove('pc-grouped-toolbar', 'pc-ultra-compact');
            closeAllGroups();
            if (measureItems) { measureItems.style.left = ''; measureItems.style.top = ''; }
            if (annotationItems) { annotationItems.style.left = ''; annotationItems.style.top = ''; }
            return;
        }

        // 1. Probar estado expandido en PC
        topBar.classList.remove('pc-grouped-toolbar', 'pc-ultra-compact');
        const needsGrouping = window.innerWidth <= 1700
            || topControls.scrollWidth > topControls.clientWidth + 2
            || topBar.scrollWidth > topBar.clientWidth + 2;

        if (needsGrouping) {
            topBar.classList.add('pc-grouped-toolbar');
            // 2. Si aún con Medidas y Anotar agrupados no cabe en una ventana PC muy angosta, compactar textos
            if (topControls.scrollWidth > topControls.clientWidth + 2 || topBar.scrollWidth > topBar.clientWidth + 2) {
                topBar.classList.add('pc-ultra-compact');
            }
        } else {
            closeAllGroups();
        }

        if (measureGroup?.classList.contains('is-open')) positionPopup(measureToggle, measureItems);
        if (annotationGroup?.classList.contains('is-open')) positionPopup(annotationToggle, annotationItems);
    };

    measureToggle?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !measureGroup?.classList.contains('is-open');
        closeAllGroups();
        if (willOpen && measureGroup) {
            measureGroup.classList.add('is-open');
            positionPopup(measureToggle, measureItems);
        }
    });

    annotationToggle?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !annotationGroup?.classList.contains('is-open');
        closeAllGroups();
        if (willOpen && annotationGroup) {
            annotationGroup.classList.add('is-open');
            positionPopup(annotationToggle, annotationItems);
        }
    });

    // Cerrar desplegable al elegir herramienta (excepto imán de snap y paleta de color)
    measureItems?.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest('button');
        if (btn && btn.id !== 'btn-snap-config') {
            setTimeout(() => {
                measureGroup?.classList.remove('is-open');
                syncToggleActiveStates();
            }, 0);
        } else {
            setTimeout(syncToggleActiveStates, 0);
        }
    });

    annotationItems?.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest('button');
        if (btn && btn.id !== 'btn-annotation-color') {
            setTimeout(() => {
                annotationGroup?.classList.remove('is-open');
                syncToggleActiveStates();
            }, 0);
        } else {
            setTimeout(syncToggleActiveStates, 0);
        }
    });

    document.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        if (!t.closest('.toolbar-group.measure-group') && !t.closest('.toolbar-group.annotation-group')) {
            closeAllGroups();
        }
        setTimeout(syncToggleActiveStates, 0);
    });

    let rafId = 0;
    const scheduleEvaluate = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
            rafId = 0;
            evaluateToolbarLayout();
        });
    };

    window.addEventListener('resize', scheduleEvaluate);
    if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(scheduleEvaluate);
        ro.observe(topBar);
        ro.observe(topControls);
    }
    // Re-evaluar tras carga de badge de proyecto o perfil de usuario
    setTimeout(evaluateToolbarLayout, 150);
    setTimeout(evaluateToolbarLayout, 800);
})();

const viewButtons = document.querySelectorAll('.view-btn');
viewButtons.forEach(btn => {
    btn.addEventListener('click', async () => {
        const view = btn.getAttribute('data-view');

        // Update Main Button Text to show selected view
        if (viewDropdownBtn) {
            const icon = (btn.querySelector('span.material-symbols-outlined') || btn.querySelector('i'))?.cloneNode(true);
            let text = btn.textContent?.trim() || '';
            // Remove the icon name from text content if it's a material symbol icon
            if (btn.querySelector('span.material-symbols-outlined')) {
                const iconName = btn.querySelector('span.material-symbols-outlined')?.textContent?.trim() || '';
                if (iconName && text.startsWith(iconName)) {
                    text = text.substring(iconName.length).trim();
                }
            }
            const iconSpan = viewDropdownBtn.querySelector('span.material-symbols-outlined');
            if (iconSpan && icon) {
                iconSpan.replaceWith(icon);
            }
            viewDropdownBtn.title = text ? `Vista: ${text}` : 'Vistas predefinidas';
        }

        const center = getModelCenter();
        const radius = getModelRadius();
        const dist = radius * 2; // Distance factor

        // Ensure controls are enabled
        world.camera.controls.enabled = true;

        switch (view) {
            case 'top':
                await world.camera.controls.setLookAt(center.x, center.y + dist, center.z, center.x, center.y, center.z, true);
                break;
            case 'bottom':
                await world.camera.controls.setLookAt(center.x, center.y - dist, center.z, center.x, center.y, center.z, true);
                break;
            case 'front':
                await world.camera.controls.setLookAt(center.x, center.y, center.z + dist, center.x, center.y, center.z, true);
                break;
            case 'back':
                await world.camera.controls.setLookAt(center.x, center.y, center.z - dist, center.x, center.y, center.z, true);
                break;
            case 'left':
                await world.camera.controls.setLookAt(center.x - dist, center.y, center.z, center.x, center.y, center.z, true);
                break;
            case 'right':
                await world.camera.controls.setLookAt(center.x + dist, center.y, center.z, center.x, center.y, center.z, true);
                break;
            case 'iso':
                await world.camera.controls.setLookAt(center.x + dist, center.y + dist, center.z + dist, center.x, center.y, center.z, true);
                break;
        }
    });
});




// Listener moved to initSidebar to handle both IFC and Frag files centrally

// --- Highlighter & Properties Setup ---

const [propsTable] = CUI.tables.itemsData({
    components,
    modelIdMap: {},
});

propsTable.preserveStructureOnFilter = true;

highlighter.events.select.onHighlight.add(async (modelIdMap) => {
    console.log('[DEBUG] Highlight event:', modelIdMap);
    await renderPropertiesTable(modelIdMap as any);
    await centerCameraOnSelection(modelIdMap);
});

highlighter.events.select.onClear.add(async () => {
    await renderPropertiesTable({} as any);
});

async function centerCameraOnSelection(modelIdMap: any) {
    if (!modelIdMap || !world || !world.camera || !world.camera.controls) return;

    try {
        const box = new THREE.Box3();
        let hasPoint = false;

        const entries = modelIdMap instanceof Map
            ? Array.from(modelIdMap.entries())
            : Object.entries(modelIdMap);

        for (const [modelId, expressIdSet] of entries) {
            const ids = expressIdSet instanceof Set
                ? Array.from(expressIdSet)
                : (Array.isArray(expressIdSet) ? expressIdSet : []);

            if (ids.length === 0) continue;

            const model = (fragments.groups instanceof Map)
                ? fragments.groups.get(modelId)
                : (fragments.groups as any)?.[modelId] || Array.from(loadedModels.values()).find((m: any) => m.uuid === modelId || m.name === modelId || m.modelId === modelId);

            if (!model) continue;

            if (model.getFragmentMap && typeof model.getFragmentMap === 'function') {
                const fragmentIdMap = model.getFragmentMap(ids);
                if (fragmentIdMap) {
                    for (const [fragId, itemIds] of Object.entries(fragmentIdMap)) {
                        const fragment = model.items?.find((f: any) => f.id === fragId) || (model.keyFragments as any)?.[fragId];
                        if (fragment && fragment.mesh) {
                            const mesh = fragment.mesh as THREE.InstancedMesh;
                            const geom = mesh.geometry;
                            if (!geom) continue;

                            mesh.updateMatrixWorld();
                            if (!geom.boundingBox) geom.computeBoundingBox();
                            if (!geom.boundingBox) continue;

                            const itemIdsSet = itemIds as Set<number>;
                            for (const itemId of itemIdsSet) {
                                let instIndex = -1;
                                if (typeof fragment.getItemInstance === 'function') {
                                    instIndex = fragment.getItemInstance(itemId);
                                }
                                if (instIndex !== undefined && instIndex >= 0) {
                                    const matrix = new THREE.Matrix4();
                                    mesh.getMatrixAt(instIndex, matrix);
                                    matrix.premultiply(mesh.matrixWorld);

                                    const itemBox = geom.boundingBox.clone().applyMatrix4(matrix);
                                    box.union(itemBox);
                                    hasPoint = true;
                                }
                            }
                        }
                    }
                }
            }
        }

        if (hasPoint && !box.isEmpty()) {
            const sphere = new THREE.Sphere();
            box.getBoundingSphere(sphere);
            if (sphere.radius > 0.01) {
                // Instantly update orbit target without blocking or animations
                world.camera.controls.setTarget(sphere.center.x, sphere.center.y, sphere.center.z, false);
            }
        }
    } catch (e) {
        console.warn('Error centering camera target on selection:', e);
    }
}

// Model lookup helper ensuring properties are found across all registry keys
function findModel(id: string): any {
    if (!id) return Array.from(loadedModels.values())[0] || null;
    if (loadedModels.has(id)) return loadedModels.get(id);
    if ((fragments as any).list?.has?.(id)) return (fragments as any).list.get(id);
    if (fragments.groups instanceof Map && fragments.groups.has(id)) return fragments.groups.get(id);
    if ((fragments.groups as any)?.[id]) return (fragments.groups as any)[id];
    for (const m of loadedModels.values()) {
        if (m.uuid === id || m.id === id || m.modelId === id || m.name === id) return m;
    }
    return Array.from(loadedModels.values())[0] || null;
}

// Helper for deep property resolution
function resolveRemote(ref: any, model: any) {
    if (!ref || !model || !model.properties) return ref;
    if (typeof ref === 'number') return model.properties[ref];
    if (ref && typeof ref.value === 'number') return model.properties[ref.value];
    return ref;
}

async function renderPropertiesTable(modelIdMap: Record<string, Set<number>>) {
    const content = document.getElementById('properties-content');
    const panel = document.getElementById('properties-panel');
    const tabProp = document.getElementById('right-tab-properties');
    const tabNora = document.getElementById('right-tab-nora');
    const contentNora = document.getElementById('nora-ai-container');

    if (!content) return;
    content.innerHTML = '';

    const entries = modelIdMap instanceof Map
        ? Array.from(modelIdMap.entries())
        : Object.entries(modelIdMap);

    const tabInc = document.getElementById('right-tab-incidencias');
    if (panel && (!tabInc || !tabInc.classList.contains('active'))) {
        const wasInc = panel.classList.contains('incidencias-mode') || panel.classList.contains('incidencias-maximized');
        panel.classList.remove('incidencias-mode');
        panel.classList.remove('incidencias-expanded');
        panel.classList.remove('incidencias-maximized');
        if (wasInc) {
            panel.style.width = '';
            document.documentElement.style.setProperty('--properties-width', '340px');
        }
    }

    if (entries.length > 0 && panel) {
        panel.classList.remove('closed');
        if (tabProp && tabNora && contentNora) {
            const tabInc = document.getElementById('right-tab-incidencias');
            const contentInc = document.getElementById('incidencias-container');
            if (!tabNora.classList.contains('active') && !tabInc?.classList.contains('active')) {
                const wasInc = panel.classList.contains('incidencias-mode') || panel.classList.contains('incidencias-maximized');
                panel.classList.remove('incidencias-mode');
                panel.classList.remove('incidencias-expanded');
                panel.classList.remove('incidencias-maximized');
                if (wasInc) {
                    panel.style.width = '';
                    document.documentElement.style.setProperty('--properties-width', '340px');
                }
                tabProp.classList.add('active');
                tabNora.classList.remove('active');
                if (tabInc) tabInc.classList.remove('active');
                content.style.display = 'flex';
                contentNora.style.display = 'none';
                if (contentInc) contentInc.style.display = 'none';
            }
        }
    }

    if (entries.length === 0) {
        content.innerHTML = '<div style="padding: 15px; color: #666; text-align: center;">Selecciona un elemento para ver sus propiedades</div>';
        return;
    }

    const normalized: Record<string, number[]> = {};
    for (const [modelID, idsSet] of entries) {
        const ids = idsSet instanceof Set ? Array.from(idsSet) : (idsSet as any[]);
        if (!ids || ids.length === 0) continue;
        normalized[modelID] = ids as number[];
    }

    const modelIds = Object.keys(normalized);
    if (modelIds.length === 0) {
        content.innerHTML = '<div style="padding: 15px; color: #666; text-align: center;">Selecciona un elemento para ver sus propiedades</div>';
        return;
    }

    // Fast 0ms query: only request default attributes from worker (NO slow recursive relation graph)
    const dataByModel = await fragments.getData(normalized as any, {
        attributesDefault: true
    } as any);

    for (const modelID of modelIds) {
        const localIds = normalized[modelID] || [];
        const items = (dataByModel as any)[modelID] || [];
        const model = findModel(modelID);

        items.forEach((item: any, index: number) => {
            const localId = localIds[index];
            const raw = item as any;
            const attrs = raw?.data || raw?.attributes || raw || {};
            let levelName: string | null = null;
            let materialName: string | null = null;

            const tag = String(attrs.Tag?.value ?? attrs.Tag ?? '').trim();
            const guid = String(attrs.GlobalId?.value ?? attrs.GlobalId ?? attrs._guid?.value ?? attrs._guid ?? raw.guid ?? '').trim();
            const nameAttr = attrs.Name || attrs.name || attrs.IFCNAME || attrs.IfcName;
            const nameValue = typeof nameAttr === 'object' && nameAttr !== null && 'value' in nameAttr
                ? (nameAttr as any).value
                : nameAttr || `Elemento ${localId ?? ''}`;

            const category = raw.category || attrs.Category || attrs.category || attrs.type || attrs.ifcType;

            // Direct 0ms entity resolution across localId, Tag, GlobalId and Name
            let entity = model?.properties ? (
                model.properties[localId] ||
                model.properties[String(localId)] ||
                (tag && (model.properties[tag] || model._propertiesByTag?.get(tag))) ||
                (guid && (model.properties[guid] || model._propertiesByGuid?.get(guid))) ||
                (nameValue && model._propertiesByName?.get(String(nameValue).trim()))
            ) : null;

            if (entity && model?.properties) {
                model.properties[localId] = entity;
                model.properties[String(localId)] = entity;
            }

            if (entity) {
                const lvl = entity.level || entity.storey || entity['NIVEL INTEGRADO'] || entity['Nivel Integrado'];
                if (lvl) levelName = String(lvl);

                const mat = entity.material || entity['MATERIAL INTEGRADO'] || entity['Material Integrado'];
                if (mat) materialName = String(mat);
            }

            const container = document.createElement('div');
            container.className = 'prop-item';

            let html = `
                <div class="prop-header-info">
                    <strong>${nameValue}</strong>
                    <div style="font-size: 11px; color: #666;">
                        ID: ${localId ?? '-'} <span style="margin: 0 5px;">|</span> Modelo: ${modelID}
                        ${category ? `<span style="margin: 0 5px;">|</span> Tipo: ${category}</span>` : ''}
                        ${guid ? `<br/>GUID: ${guid}` : ''}
                    </div>
                </div>
            `;

            html += `<div class="prop-set-title">Atributos Base</div>`;
            html += `<table class="prop-table"><tbody>`;

            const ignoredKeys = new Set(['localId', 'category', 'guid', 'IsDefinedBy', 'isDefinedBy', 'relations', 'Relations', 'expressID', 'type', 'psets', 'typeCode', 'typeId', 'spatialStructureId', 'materialId']);

            for (const [key, attr] of Object.entries(attrs)) {
                if (!key || ignoredKeys.has(key)) continue;
                const val = (attr as any)?.value ?? attr;
                if (val === null || val === undefined) continue;
                if (Array.isArray(val) || typeof val === 'object') continue;
                html += `<tr><th>${key}</th><td>${val}</td></tr>`;
            }

            if (levelName) {
                html += `<tr><th>Nivel</th><td>${levelName}</td></tr>`;
            }
            if (materialName) {
                html += `<tr><th>Material</th><td>${materialName}</td></tr>`;
            }

            html += `</tbody></table>`;

            // --- Full Entity Properties & Psets from JSON ---
            if (entity) {
                const formatValue = (v: any, depth: number): string => {
                    if (depth > 2) return '...';
                    if (v === null || v === undefined) return '';
                    let val = v;
                    if (typeof v === 'object' && v !== null && v.value !== undefined) {
                        val = v.value;
                    }
                    if (Array.isArray(val)) {
                        if (val.length === 0) return '[]';
                        return `[${val.map((item: any) => formatValue(item, depth + 1)).join(', ')}]`;
                    }
                    if (typeof val === 'number' && Number.isInteger(val) && model?.properties?.[val]) {
                        const ref = model.properties[val];
                        const refName = (ref.Name && (ref.Name.value || ref.Name)) ||
                            (ref.NominalValue && (ref.NominalValue.value || ref.NominalValue)) ||
                            (ref.Description && (ref.Description.value || ref.Description));
                        return `<span title="ID: ${val}" style="color: #0056b3;">${refName ? refName : ref.type || 'Entity'} #${val}</span>`;
                    }
                    if (typeof val === 'object') {
                        try { return JSON.stringify(val); } catch { return '[Object]'; }
                    }
                    return String(val);
                };

                const renderSection = (sectionName: string, obj: any, depth: number = 0): string => {
                    if (!obj || typeof obj !== 'object') return '';
                    if (depth > 2) return '';
                    let out = `<div class="prop-set-title">${sectionName}</div><table class="prop-table"><tbody>`;
                    const seenInSection = new Set<string>();
                    for (const [sk, sv0] of Object.entries(obj)) {
                        const normSK = normalizePropKey(sk);
                        if (seenInSection.has(normSK)) continue;
                        seenInSection.add(normSK);
                        let sv: any = (sv0 as any)?.value ?? sv0;
                        if (sv === null || sv === undefined) continue;
                        if (Array.isArray(sv)) {
                            if (sv.length === 0) continue;
                            const first = sv[0];
                            if (first && typeof first === 'object' && !('value' in first)) {
                                let idx = 0;
                                for (const item of sv) {
                                    out += renderSection(`${sk}[${idx}]`, item, depth + 1);
                                    idx++;
                                }
                            } else {
                                out += `<tr><th>${cleanMojibake(sk)}</th><td>${formatValue(sv, depth)}</td></tr>`;
                            }
                            continue;
                        }
                        if (typeof sv === 'object') {
                            out += renderSection(sk, sv, depth + 1);
                            continue;
                        }
                        out += `<tr><th>${cleanMojibake(sk)}</th><td>${formatValue(sv, depth)}</td></tr>`;
                    }
                    out += `</tbody></table>`;
                    return out;
                };

                const alreadyRenderedNormalizedKeys = new Set<string>();

                // A. Render Psets if present
                if (entity.psets && typeof entity.psets === 'object') {
                    for (const [psetName, psetProps] of Object.entries(entity.psets)) {
                        if (psetProps && typeof psetProps === 'object') {
                            for (const pKey of Object.keys(psetProps)) {
                                alreadyRenderedNormalizedKeys.add(normalizePropKey(pKey));
                            }
                        }
                        html += renderSection(psetName, psetProps, 0);
                    }
                }

                // B. Render top-level custom properties (excluding internal / already rendered keys)
                const renderedTopKeys = new Set([
                    'expressID', 'type', 'GlobalId', 'Name', 'Description', 'Tag', 'ObjectType',
                    'ContainedInStructure', 'containedInStructure',
                    'IsDefinedBy', 'isDefinedBy',
                    'relations', 'Relations', 'localId', 'category', 'guid',
                    'spatialStructureId', 'materialId', 'typeId', 'typeCode', 'ifcType', 'typeName',
                    'psets', 'level', 'storey', 'material',
                    'classification', 'Classification', 'CLASIFICACION', 'clasificacion',
                    'CLASIFICACIÃ"N', 'CLASIFICACIÃ“N', 'CLASIFICACI\u00c3\u0093N', 'CLASIFICACI\u00c3"N'
                ]);

                let customTopHtml = '';
                for (const [k, v] of Object.entries(entity)) {
                    if (renderedTopKeys.has(k)) continue;
                    if (v === null || v === undefined) continue;

                    const normK = normalizePropKey(k);
                    if (alreadyRenderedNormalizedKeys.has(normK)) continue;
                    alreadyRenderedNormalizedKeys.add(normK);

                    if (typeof v === 'object' && !Array.isArray(v)) {
                        html += renderSection(cleanMojibake(k), v, 0);
                    } else {
                        customTopHtml += `<tr><th>${cleanMojibake(k)}</th><td>${formatValue(v, 0)}</td></tr>`;
                    }
                }

                if (customTopHtml) {
                    html += `<div class="prop-set-title">Propiedades del Elemento</div><table class="prop-table"><tbody>${customTopHtml}</tbody></table>`;
                }
            }

            container.innerHTML = html;
            content.appendChild(container);
        });
    }
}

function initPropertiesPanel() {
    const panel = document.getElementById('properties-panel');
    const toggleBtn = document.getElementById('properties-toggle');
    const resizer = document.getElementById('properties-resizer');

    if (toggleBtn && panel) {
        toggleBtn.addEventListener('click', () => {
            panel.classList.toggle('closed');
        });
    }

    if (resizer && panel) {
        let isResizing = false;

        resizer.addEventListener('mousedown', (e) => {
            isResizing = true;
            resizer.classList.add('resizing');
            document.body.style.cursor = 'ew-resize';
            document.body.style.userSelect = 'none';
            e.preventDefault();
        });

        document.addEventListener('mousemove', (e) => {
            if (!isResizing) return;
            const newWidth = Math.max(260, Math.min(window.innerWidth - 80, window.innerWidth - e.clientX));
            panel.style.width = `${newWidth}px`;
            document.documentElement.style.setProperty('--properties-width', `${newWidth}px`);
        });

        document.addEventListener('mouseup', () => {
            if (isResizing) {
                isResizing = false;
                resizer.classList.remove('resizing');
                document.body.style.cursor = 'default';
                document.body.style.userSelect = '';
            }
        });
    }

    if (panel && window.innerWidth < 768) {
        panel.classList.add('closed');
    }

    renderPropertiesTable({} as any);
}

function initQuantitiesPanel() {
    const panel = document.getElementById('quantities-panel');
    const toggleBtn = document.getElementById('quantities-toggle');
    const resizer = document.getElementById('quantities-resizer');
    const closeBtn = document.getElementById('btn-q-close');
    const csvBtn = document.getElementById('btn-q-csv');
    const contentArea = document.getElementById('quantities-content-area');
    const tabTuberias = document.getElementById('q-tab-tuberias');
    const tabUniones = document.getElementById('q-tab-uniones');
    const tabCortes = document.getElementById('q-tab-cortes');
    const tabDespiece = document.getElementById('q-tab-despiece');

    // Despiece configuration state
    let commercialSheetKey = '2440x1220';
    let commercialSheetW = 2440;
    let commercialSheetH = 1220;
    let sawKerfMm = 3;
    let sheetTrimMm = 0;
    let allowPieceRotation = true;
    let despieceScope: 'ALL' | 'SELECTED' = 'ALL';
    let despieceSelectedMaterial = 'TODOS';
    let despieceGridCols: 'grid' | 'single' = 'grid';
    let despieceColors3DEnabled: boolean = true;
    let despieceActiveSheet3D: string = 'ALL';
    let currentCutSheets: CutSheet[] = [];
    let cachedDespieceKey = '';
    let cachedDespieceCutSheets: CutSheet[] = [];

    if (!panel || !toggleBtn) return;
    const qPanel = panel;

    // Default configuration and keys
    const DEFAULT_CANTIDADES_SHEET_ID = '1GSaNTuafarE8l7VFlJNLJcu0GIXaNUS-VDwJ9UB9038';
    const DEFAULT_CANTIDADES_SHEET_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbz2Lqn_w3JFpcMjW1v7EwG5k7v9gpuQIxh5tdf4S-FXJjA-MZHFrdMeAGMVTQMZ9XQ/exec';

    const CANTIDADES_SHEET_ID = String(currentParams.get('cantidadesSheetId') || DEFAULT_CANTIDADES_SHEET_ID).trim();
    const CANTIDADES_SHEET_SCRIPT_URL = String(
        currentParams.get('cantidadesScriptUrl') || currentParams.get('driveScriptUrl') || DEFAULT_CANTIDADES_SHEET_SCRIPT_URL
    ).trim();
    const CANTIDADES_PROJECT_KEY = PROJECT_RUNTIME_KEY;

    // Storage Keys
    const elementStatusesLsKey = `cantidades:${CANTIDADES_PROJECT_KEY}:elementStatuses:v1`;
    const elementHistoryLsKey = `cantidades:${CANTIDADES_PROJECT_KEY}:elementHistory:v1`;
    const pipeAdditionsLsKey = `cantidades:${CANTIDADES_PROJECT_KEY}:pipeAdditions:v1`;
    const unionAdditionsLsKey = `cantidades:${CANTIDADES_PROJECT_KEY}:unionAdditions:v1`;
    const remoteQueueLsKey = `cantidades:${CANTIDADES_PROJECT_KEY}:remoteQueue:v1`;
    const extraQueueLsKey = `cantidades:${CANTIDADES_PROJECT_KEY}:extraQueue:v1`;

    // Local Storage Helpers
    const readStorageJson = <T,>(key: string, defaultValue: T): T => {
        try {
            const raw = localStorage.getItem(key);
            if (raw) return JSON.parse(raw) as T;
        } catch (e) {
            console.error(`Error reading key ${key} from localStorage:`, e);
        }
        return defaultValue;
    };

    const writeStorageJson = <T,>(key: string, value: T): void => {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (e) {
            console.error(`Error writing key ${key} to localStorage:`, e);
        }
    };

    // Types
    type PurchaseStatus = 'PENDIENTE' | 'PEDIDO' | 'COMPRADO' | 'ALMACEN' | 'INSTALADO';
    interface HistoryEntry { status: PurchaseStatus; at: string }
    interface QueuedStatusChange { id: string; status: PurchaseStatus; modelKey: string; at: string }
    interface QueuedExtraChange { modelKey: string; kind: 'pipeAddition' | 'unionAddition'; groupKey: string; value: number; at: string }

    const STATUS_ORDER: PurchaseStatus[] = ['PENDIENTE', 'PEDIDO', 'COMPRADO', 'ALMACEN', 'INSTALADO'];

    // State
    let isPanelOpen = false;
    let activeTab = 'detalle';
    let searchQuery = '';

    // Filters state
    let filterClassification = 'Todos';
    let filterLevel = 'Todos';
    let filterStatus = 'Todos';
    let filterDiameter = 'Todos';

    // Pipe configuration state
    let pipeCommercialLength = 6;
    let pipeGroupingMode = 'POR_NIVEL'; // 'POR_NIVEL' | 'TOTAL'
    let mergeUnionLengthsIntoPipes = false;

    // View colorization toggles (off by default — user can enable via 'Colores 3D' button)
    let statusColorsEnabled = false;

    // Selection state
    let selectedElementIds: number[] = [];

    // Expanded states for Cortes groups
    const expandedCortesGroups: Record<string, boolean> = {};

    // Loaded caches from Local Storage
    let elementStatuses = readStorageJson<Record<string, PurchaseStatus>>(elementStatusesLsKey, {}) || {};
    let elementHistory = readStorageJson<Record<string, HistoryEntry[]>>(elementHistoryLsKey, {}) || {};
    let pipeAdditionsByGroup = readStorageJson<Record<string, number>>(pipeAdditionsLsKey, {}) || {};
    let unionAdditionsByGroup = readStorageJson<Record<string, number>>(unionAdditionsLsKey, {}) || {};
    let remoteQueue = readStorageJson<QueuedStatusChange[]>(remoteQueueLsKey, []) || [];
    let extraQueue = readStorageJson<QueuedExtraChange[]>(extraQueueLsKey, []) || [];

    let syncState: { status: 'offline' | 'online' | 'syncing'; label: string } = { status: 'offline', label: 'Sin sincronizar' };
    let firstLoadDone = false;

    // Helper functions for parsing
    const getVal = (obj: any, ...keys: string[]): string | null => {
        if (!obj || typeof obj !== 'object') return null;

        // 1. Direct top-level match
        for (const k of keys) {
            const raw = obj[k];
            if (raw !== undefined && raw !== null) {
                const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
            }
        }

        // 1b. Normalized top-level search (matches CLASIFICACIÓN, CLASIFICACION, CLASIFICACIÃ"N, etc.)
        const normalizedTargets = new Set(keys.map(k => normalizePropKey(k)).filter(Boolean));
        for (const actualKey of Object.keys(obj)) {
            if (normalizedTargets.has(normalizePropKey(actualKey))) {
                const raw = obj[actualKey];
                if (raw !== undefined && raw !== null) {
                    const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                }
            }
        }

        // 2. Recursive deep search (BFS)
        const queue = [obj];
        const seen = new Set<any>();
        let steps = 0;
        const maxSteps = 1000;

        while (queue.length > 0 && steps < maxSteps) {
            const current = queue.shift();
            if (!current || typeof current !== 'object') continue;
            if (seen.has(current)) continue;
            seen.add(current);
            steps++;

            for (const k of keys) {
                const raw = current[k];
                if (raw !== undefined && raw !== null) {
                    const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                }
            }

            for (const actualKey of Object.keys(current)) {
                if (normalizedTargets.has(normalizePropKey(actualKey))) {
                    const raw = current[actualKey];
                    if (raw !== undefined && raw !== null) {
                        const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                        if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                    }
                }
            }

            for (const key in current) {
                if (key === 'ObjectPlacement' || key === 'Representation' || key === 'OwnerHistory') continue;
                const val = current[key];
                if (val && typeof val === 'object') {
                    queue.push(val);
                }
            }
        }

        return null;
    };

    const parseNum = (value: unknown): number => {
        if (value === undefined || value === null) return 0;
        if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
        const s = String(value).trim();
        if (!s || s === '-') return 0;
        const cleaned = s.replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : 0;
    };

    const stripModelExtension = (name: string | null | undefined) => String(name ?? '').replace(/\.(frag|ifc)$/i, '').trim();
    const normalizeRemoteModelKey = (value: string | null | undefined) => {
        const base = stripModelExtension(value);
        const normalized = String(base || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^A-Za-z0-9]+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+|_+$/g, '');
        return normalized ? normalized.slice(0, 70) : 'local';
    };

    function normalizePurchaseStatus(s: unknown): PurchaseStatus | null {
        if (!s) return null;
        const normalized = String(s).trim().toUpperCase();
        if (normalized === 'EN_BODEGA' || normalized === 'EN BODEGA') return 'ALMACEN';
        if (STATUS_ORDER.includes(normalized as PurchaseStatus)) return normalized as PurchaseStatus;
        return null;
    }

    function normalizeSharedAdditionMap(raw: unknown): Record<string, number> {
        const next: Record<string, number> = {};
        if (!raw || typeof raw !== 'object') return next;
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
            const val = parseInt(String(v), 10);
            if (Number.isFinite(val) && val > 0) next[k] = val;
        }
        return next;
    }

    // Maximize button handler
    const maxBtn = document.getElementById('btn-q-maximize');
    if (maxBtn) {
        maxBtn.addEventListener('click', () => {
            const isMaximized = qPanel.classList.toggle('maximized');
            const icon = maxBtn.querySelector('.material-symbols-outlined');
            if (icon) {
                icon.textContent = isMaximized ? 'fullscreen_exit' : 'fullscreen';
            }
            if (despieceLabelsUpdateFn) despieceLabelsUpdateFn();
        });
    }

    // Toggle button handler
    toggleBtn.addEventListener('click', () => {
        const currentlyClosed = qPanel.classList.contains('closed');
        isPanelOpen = currentlyClosed;

        if (currentlyClosed) {
            const sPanel = document.getElementById('status-panel');
            const sToggle = document.getElementById('status-toggle');
            if (sPanel && !sPanel.classList.contains('closed')) {
                sPanel.classList.add('closed');
                sPanel.classList.remove('maximized');
                const sMaxBtn = document.getElementById('btn-s-maximize');
                const sIcon = sMaxBtn?.querySelector('.material-symbols-outlined');
                if (sIcon) sIcon.textContent = 'fullscreen';
                if (sToggle) sToggle.classList.remove('active');
            }
            if (typeof (window as any).closeStatusCharts === 'function') {
                (window as any).closeStatusCharts();
            }

            qPanel.classList.remove('closed');
            toggleBtn.classList.add('active');
            renderQuantitiesContent();
            if (!firstLoadDone) {
                firstLoadDone = true;
                syncWithRemote();
            }
        } else {
            qPanel.classList.add('closed');
            qPanel.classList.remove('maximized');
            const icon = maxBtn?.querySelector('.material-symbols-outlined');
            if (icon) icon.textContent = 'fullscreen';
            toggleBtn.classList.remove('active');
        }
    });

    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            isPanelOpen = false;
            qPanel.classList.add('closed');
            qPanel.classList.remove('maximized');
            const icon = maxBtn?.querySelector('.material-symbols-outlined');
            if (icon) icon.textContent = 'fullscreen';
            toggleBtn.classList.remove('active');
            // Clear status highlighting when closed
            const currentColorsEnabled = statusColorsEnabled;
            statusColorsEnabled = false;
            applyStatusColorizationToViewer(extractAllElements());
            statusColorsEnabled = currentColorsEnabled;
        });
    }

    // Resizer logic
    if (resizer) {
        let isResizing = false;
        resizer.addEventListener('mousedown', (e) => {
            isResizing = true;
            resizer.classList.add('resizing');
            document.body.style.cursor = 'ns-resize';
            e.preventDefault();
        });
        document.addEventListener('mousemove', (e) => {
            if (!isResizing) return;
            const newHeight = window.innerHeight - e.clientY;
            if (newHeight > 100 && newHeight < window.innerHeight - 100) {
                qPanel.style.height = `${newHeight}px`;
                if (despieceLabelsUpdateFn) despieceLabelsUpdateFn();
            }
        });
        document.addEventListener('mouseup', () => {
            if (isResizing) {
                isResizing = false;
                resizer.classList.remove('resizing');
                document.body.style.cursor = 'default';
            }
        });
    }

    // Tab buttons
    const tabBtns = qPanel.querySelectorAll('.q-tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeTab = btn.getAttribute('data-tab') || 'detalle';
            if (activeTab === 'despiece') {
                const desiredH = Math.max(420, Math.round(window.innerHeight * 0.52));
                if (qPanel.offsetHeight < desiredH) {
                    qPanel.style.height = `${desiredH}px`;
                }
            }
            renderQuantitiesContent();
        });
    });

    let qFilterDebounce: number | null = null;
    window.addEventListener('classificationFilterChanged', () => {
        if (qPanel && !qPanel.classList.contains('closed')) {
            if (qFilterDebounce) cancelAnimationFrame(qFilterDebounce);
            qFilterDebounce = requestAnimationFrame(() => {
                renderQuantitiesContent();
            });
        }
    });

    // Extract elements from model
    function extractAllElements() {
        return extractAllElementsGlobal();
    }

    // Synchronization logic
    let isSyncing = false;
    async function syncWithRemote() {
        if (!CANTIDADES_SHEET_SCRIPT_URL || isSyncing) return;
        isSyncing = true;
        setSyncState('syncing', 'Sincronizando...');

        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';

        try {
            // 1. Flush local queues first
            await flushRemoteQueue();
            await flushExtraQueue();

            // 2. Fetch remote status updates
            await fetchRemoteStatuses(firstModelName);
            await fetchRemoteExtras(firstModelName);

            setSyncState('online', 'Sincronizado');
            renderQuantitiesContent();
        } catch (err) {
            console.error("Error during remote sync:", err);
            setSyncState('offline', 'Modo Local');
        } finally {
            isSyncing = false;
        }
    }

    async function flushRemoteQueue() {
        if (remoteQueue.length === 0) return;
        setSyncState('syncing', 'Subiendo cambios...');
        const batch = remoteQueue.slice(0, 25);

        try {
            for (const item of batch) {
                const url = new URL(CANTIDADES_SHEET_SCRIPT_URL);
                url.searchParams.set('action', 'status_set');
                url.searchParams.set('sheetId', CANTIDADES_SHEET_ID);
                url.searchParams.set('model', item.modelKey);
                url.searchParams.set('elementId', item.id);
                url.searchParams.set('status', item.status);
                url.searchParams.set('at', item.at);
                await jsonpRequest(url, 30000);
            }
            remoteQueue = remoteQueue.slice(batch.length);
            writeStorageJson(remoteQueueLsKey, remoteQueue);
        } catch (err) {
            console.warn("Failed to flush status queue:", err);
            throw err;
        }
    }

    async function flushExtraQueue() {
        if (extraQueue.length === 0) return;
        setSyncState('syncing', 'Subiendo adicionales...');
        const batch = extraQueue.slice(0, 25);

        try {
            for (const item of batch) {
                const url = new URL(CANTIDADES_SHEET_SCRIPT_URL);
                url.searchParams.set('action', 'extra_set');
                url.searchParams.set('sheetId', CANTIDADES_SHEET_ID);
                url.searchParams.set('model', item.modelKey);
                url.searchParams.set('kind', item.kind);
                url.searchParams.set('groupKey', item.groupKey);
                url.searchParams.set('value', String(item.value));
                url.searchParams.set('at', item.at);
                await jsonpRequest(url, 30000);
            }
            extraQueue = extraQueue.slice(batch.length);
            writeStorageJson(extraQueueLsKey, extraQueue);
        } catch (err) {
            console.warn("Failed to flush extra additions queue:", err);
            throw err;
        }
    }

    async function fetchRemoteStatuses(modelName: string) {
        const url = new URL(CANTIDADES_SHEET_SCRIPT_URL);
        url.searchParams.set('action', 'status_get');
        url.searchParams.set('sheetId', CANTIDADES_SHEET_ID);
        url.searchParams.set('model', normalizeRemoteModelKey(modelName));

        const data = await jsonpRequestWithRetry<{
            ok?: boolean;
            error?: string;
            statuses?: Record<string, string>;
            history?: Record<string, Array<{ status: string; at: string }>>;
        }>(url, { timeoutMs: 30000, retries: 3 });

        if (data && data.ok !== false) {
            if (data.statuses && typeof data.statuses === 'object') {
                for (const [id, st] of Object.entries(data.statuses)) {
                    const statusVal = normalizePurchaseStatus(st);
                    if (statusVal) {
                        elementStatuses[id] = statusVal;
                    }
                }
                writeStorageJson(elementStatusesLsKey, elementStatuses);
            }
            if (data.history && typeof data.history === 'object') {
                for (const [id, entries] of Object.entries(data.history)) {
                    if (Array.isArray(entries)) {
                        elementHistory[id] = entries.map(e => ({
                            status: normalizePurchaseStatus(e.status) || 'PENDIENTE',
                            at: String(e.at || '')
                        })).filter(h => h.at);
                    }
                }
                writeStorageJson(elementHistoryLsKey, elementHistory);
            }
            bridgePurchaseStatusesToTags(extractAllElements());
        }
    }

    async function fetchRemoteExtras(modelName: string) {
        const url = new URL(CANTIDADES_SHEET_SCRIPT_URL);
        url.searchParams.set('action', 'extras_get');
        url.searchParams.set('sheetId', CANTIDADES_SHEET_ID);
        url.searchParams.set('model', normalizeRemoteModelKey(modelName));

        const data = await jsonpRequestWithRetry<{
            ok?: boolean;
            error?: string;
            pipeAdditionsByGroup?: Record<string, unknown>;
            unionAdditionsByGroup?: Record<string, unknown>;
        }>(url, { timeoutMs: 30000, retries: 3 });

        if (data && data.ok !== false) {
            const remotePipe = normalizeSharedAdditionMap(data.pipeAdditionsByGroup);
            const remoteUnion = normalizeSharedAdditionMap(data.unionAdditionsByGroup);

            // Apply queued extras overrides
            const modelKey = normalizeRemoteModelKey(modelName);
            for (const item of extraQueue) {
                if (item.modelKey !== modelKey) continue;
                if (item.kind === 'pipeAddition') remotePipe[item.groupKey] = item.value;
                if (item.kind === 'unionAddition') remoteUnion[item.groupKey] = item.value;
            }

            pipeAdditionsByGroup = remotePipe;
            unionAdditionsByGroup = remoteUnion;

            writeStorageJson(pipeAdditionsLsKey, pipeAdditionsByGroup);
            writeStorageJson(unionAdditionsLsKey, unionAdditionsByGroup);
        }
    }

    function setSyncState(status: 'offline' | 'online' | 'syncing', label: string) {
        syncState = { status, label };
        const badge = qPanel?.querySelector('.q-sync-badge');
        if (badge) {
            badge.className = `q-sync-badge ${status}`;
            badge.textContent = label;
        }
    }

    function getCandidatePurchaseKeys(idOrEl: any): string[] {
        let el = typeof idOrEl === 'object' && idOrEl !== null ? idOrEl : null;
        let id = '';
        if (el) {
            id = String(el.id || el.expressID || '');
        } else {
            id = String(idOrEl ?? '');
            const all = extractAllElements();
            el = all.find(e => String(e.id) === id || String(e.expressID) === id || (e.tag && String(e.tag) === id) || (e.guid && String(e.guid) === id));
        }

        const tag = el?.tag ? String(el.tag) : '';
        const guid = el?.guid ? String(el.guid) : '';

        const keys: string[] = [];
        if (tag) {
            keys.push(`tag:${tag}`);
            keys.push(tag);
        }
        if (guid) {
            keys.push(`guid:${guid}`);
            keys.push(guid);
        }
        if (id) {
            keys.push(id);
        }
        return Array.from(new Set(keys));
    }

    function bridgePurchaseStatusesToTags(elements: any[]) {
        if (!elements || elements.length === 0) return;
        let changedStatus = false;
        let changedHistory = false;

        for (const el of elements) {
            const id = String(el.id || el.expressID || '');
            const tag = el.tag ? String(el.tag) : '';
            const guid = el.guid ? String(el.guid) : '';
            if (!tag && !guid) continue;

            const candidateKeys: string[] = [];
            if (tag) {
                candidateKeys.push(`tag:${tag}`);
                candidateKeys.push(tag);
            }
            if (guid) {
                candidateKeys.push(`guid:${guid}`);
                candidateKeys.push(guid);
            }
            if (id) {
                candidateKeys.push(id);
            }

            // Find current status from candidate keys
            let curSt: PurchaseStatus | undefined = undefined;
            for (const k of candidateKeys) {
                if (elementStatuses[k]) {
                    curSt = elementStatuses[k];
                    break;
                }
            }
            if (curSt) {
                for (const k of candidateKeys) {
                    if (!elementStatuses[k]) {
                        elementStatuses[k] = curSt;
                        changedStatus = true;
                    }
                }
            }

            // Find history from candidate keys
            let curHist: HistoryEntry[] | undefined = undefined;
            for (const k of candidateKeys) {
                if (elementHistory[k] && elementHistory[k].length > 0) {
                    curHist = elementHistory[k];
                    break;
                }
            }
            if (curHist) {
                for (const k of candidateKeys) {
                    if (!elementHistory[k] || elementHistory[k].length === 0) {
                        elementHistory[k] = curHist;
                        changedHistory = true;
                    }
                }
            }
        }

        if (changedStatus) writeStorageJson(elementStatusesLsKey, elementStatuses);
        if (changedHistory) writeStorageJson(elementHistoryLsKey, elementHistory);
    }

    // Status change handlers anchored to Revit Tag / GUID / ID
    function handleChangeStatus(idOrEl: any, newStatus: PurchaseStatus) {
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();
        const candidateKeys = getCandidatePurchaseKeys(idOrEl);

        candidateKeys.forEach(k => {
            elementStatuses[k] = newStatus;
            if (!elementHistory[k]) elementHistory[k] = [];
            elementHistory[k].push({ status: newStatus, at });

            remoteQueue = remoteQueue.filter((q) => q.id !== k);
            remoteQueue.push({ id: k, status: newStatus, modelKey, at });
        });

        writeStorageJson(elementStatusesLsKey, elementStatuses);
        writeStorageJson(elementHistoryLsKey, elementHistory);
        writeStorageJson(remoteQueueLsKey, remoteQueue);

        // Sync updates
        syncWithRemote().catch(console.error);

        // Visual refresh
        renderQuantitiesContent();
    }

    function handleChangeStatusMany(idsOrEls: any[], newStatus: PurchaseStatus) {
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();

        idsOrEls.forEach(idOrEl => {
            const candidateKeys = getCandidatePurchaseKeys(idOrEl);
            candidateKeys.forEach(k => {
                elementStatuses[k] = newStatus;
                if (!elementHistory[k]) elementHistory[k] = [];
                elementHistory[k].push({ status: newStatus, at });

                remoteQueue = remoteQueue.filter((q) => q.id !== k);
                remoteQueue.push({ id: k, status: newStatus, modelKey, at });
            });
        });

        writeStorageJson(elementStatusesLsKey, elementStatuses);
        writeStorageJson(elementHistoryLsKey, elementHistory);
        writeStorageJson(remoteQueueLsKey, remoteQueue);

        selectedElementIds = [];
        syncWithRemote().catch(console.error);

        renderQuantitiesContent();
    }

    function handlePipeAdditionChange(groupKey: string, value: number) {
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();

        pipeAdditionsByGroup[groupKey] = value;
        writeStorageJson(pipeAdditionsLsKey, pipeAdditionsByGroup);

        extraQueue = extraQueue.filter((q) => q.kind !== 'pipeAddition' || q.groupKey !== groupKey);
        extraQueue.push({ modelKey, kind: 'pipeAddition', groupKey, value, at });
        writeStorageJson(extraQueueLsKey, extraQueue);

        syncWithRemote().catch(console.error);
        renderQuantitiesContent();
    }

    function handleUnionAdditionChange(groupKey: string, value: number) {
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();

        unionAdditionsByGroup[groupKey] = value;
        writeStorageJson(unionAdditionsLsKey, unionAdditionsByGroup);

        extraQueue = extraQueue.filter((q) => q.kind !== 'unionAddition' || q.groupKey !== groupKey);
        extraQueue.push({ modelKey, kind: 'unionAddition', groupKey, value, at });
        writeStorageJson(extraQueueLsKey, extraQueue);

        syncWithRemote().catch(console.error);
        renderQuantitiesContent();
    }

    // 3D Highlighter integration
    const prevStatusApplied: Record<string, boolean> = {};

    function applyStatusColorizationToViewer(elements: any[]) {
        if (activeTab === 'despiece') return;
        const highlighter = components.get(OBF.Highlighter);
        if (!highlighter) return;

        const statusStyles = [
            'status_PENDIENTE',
            'status_PEDIDO',
            'status_COMPRADO',
            'status_ALMACEN',
            'status_INSTALADO'
        ];

        if (!statusColorsEnabled) {
            statusStyles.forEach(style => {
                try {
                    highlighter.clear(style);
                } catch { }
                prevStatusApplied[style] = false;
            });
            return;
        }

        const styleToElements: Record<string, any[]> = {
            status_PENDIENTE: [],
            status_PEDIDO: [],
            status_COMPRADO: [],
            status_ALMACEN: [],
            status_INSTALADO: []
        };

        elements.forEach(el => {
            const st = elementStatuses[el.id] || 'PENDIENTE';
            const style = `status_${st}`;
            if (styleToElements[style]) {
                styleToElements[style].push(el);
            } else {
                styleToElements.status_PENDIENTE.push(el);
            }
        });

        statusStyles.forEach(style => {
            const els = styleToElements[style] || [];
            if (els.length > 0) {
                const map: Record<string, number[]> = {};
                els.forEach(el => {
                    if (!map[el.modelUUID]) map[el.modelUUID] = [];
                    map[el.modelUUID].push(el.expressID);
                });
                try {
                    highlighter.highlightByID(style, map as any, true, false);
                    prevStatusApplied[style] = true;
                } catch (err) {
                    console.error("Error highlighting style:", style, err);
                }
            } else {
                if (prevStatusApplied[style]) {
                    try {
                        highlighter.clear(style);
                    } catch { }
                    prevStatusApplied[style] = false;
                }
            }
        });
    }

    function highlightSelectionInViewer(elements: any[]) {
        const highlighter = components.get(OBF.Highlighter);
        if (!highlighter) return;

        if (selectedElementIds.length === 0) {
            highlighter.clear('select');
            return;
        }

        const map: Record<string, number[]> = {};
        elements.forEach(el => {
            if (selectedElementIds.includes(el.expressID)) {
                if (!map[el.modelUUID]) map[el.modelUUID] = [];
                map[el.modelUUID].push(el.expressID);
            }
        });

        try {
            highlighter.highlightByID('select', map as any, true, true);
        } catch (err) {
            console.error("Error setting viewer selection:", err);
        }
    }

    // Two-way selection listeners
    const onHighlightCallback = (modelIdMap: any) => {
        const ids: number[] = [];
        const entries = modelIdMap instanceof Map ? Array.from(modelIdMap.entries()) : (typeof modelIdMap === 'object' ? Object.entries(modelIdMap) : []);
        for (const [, set] of entries) {
            if (set instanceof Set) {
                set.forEach((id) => ids.push(Number(id)));
            } else if (Array.isArray(set)) {
                (set as any[]).forEach((id) => ids.push(Number(id)));
            }
        }
        selectedElementIds = ids;
        (window as any).__noraCurrentSelectedIds = new Set(ids);
        const all = extractAllElements();
        (window as any).__noraCurrentSelectedElements = all.filter(e => ids.includes(Number(e.expressID || e.id)));
        updateSelectedRowsInUI();
        updateBulkActionBar();
        renderTableData(all);
    };

    const onClearCallback = () => {
        selectedElementIds = [];
        (window as any).__noraCurrentSelectedIds = new Set();
        (window as any).__noraCurrentSelectedElements = [];
        updateSelectedRowsInUI();
        updateBulkActionBar();
        renderTableData(extractAllElements());
    };

    highlighter.events.select.onHighlight.add(onHighlightCallback);
    highlighter.events.select.onClear.add(onClearCallback);

    function updateSelectedRowsInUI() {
        const rows = contentArea?.querySelectorAll('tbody tr[data-id]');
        if (rows) {
            rows.forEach((row) => {
                const idStr = row.getAttribute('data-id');
                const id = idStr ? parseInt(idStr, 10) : NaN;
                if (!isNaN(id) && selectedElementIds.includes(id)) {
                    row.classList.add('q-table-row-selected');
                } else {
                    row.classList.remove('q-table-row-selected');
                }
            });
        }
    }

    function updateBulkActionBar() {
        let bulkBar = qPanel.querySelector('.q-bulk-bar') as HTMLElement;
        if (selectedElementIds.length === 0) {
            if (bulkBar) bulkBar.remove();
            return;
        }

        if (!bulkBar) {
            bulkBar = document.createElement('div');
            bulkBar.className = 'q-bulk-bar';
            qPanel.insertBefore(bulkBar, contentArea);
        }

        bulkBar.innerHTML = `
            <div class="q-bulk-bar-left" style="display: flex; align-items: center; gap: 8px;">
                <span>${selectedElementIds.length} seleccionado(s)</span>
                <button type="button" class="q-btn-xs" id="q-btn-clear-selection-filter" style="padding: 2px 8px; font-size: 11px; background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3); border-radius: 4px; color: #fff; cursor: pointer;">Mostrar todos</button>
            </div>
            <div class="q-bulk-bar-right">
                <button type="button" class="q-btn-xs" data-status="PENDIENTE">Pendiente</button>
                <button type="button" class="q-btn-xs" data-status="PEDIDO" style="background: #3b82f6; color: white;">Pedido</button>
                <button type="button" class="q-btn-xs" data-status="COMPRADO" style="background: #333333; color: white;">Comprado</button>
                <button type="button" class="q-btn-xs" data-status="ALMACEN" style="background: #a78bfa; color: white;">Almacén</button>
                <button type="button" class="q-btn-xs" data-status="INSTALADO" style="background: #22c55e; color: white;">Instalado</button>
            </div>
        `;

        bulkBar.querySelector('#q-btn-clear-table-sel')?.addEventListener('click', () => {
            selectedElementIds = [];
            (window as any).__noraCurrentSelectedIds = new Set();
            (window as any).__noraCurrentSelectedElements = [];
            highlighter.clear('select');
            updateSelectedRowsInUI();
            updateBulkActionBar();
            renderTableData(extractAllElements());
        });

        bulkBar.querySelector('#q-btn-clear-selection-filter')?.addEventListener('click', () => {
            selectedElementIds = [];
            (window as any).__noraCurrentSelectedIds = new Set();
            (window as any).__noraCurrentSelectedElements = [];
            const highlighter = components.get(OBF.Highlighter);
            if (highlighter) highlighter.clear('select');
            updateSelectedRowsInUI();
            updateBulkActionBar();
            renderTableData(extractAllElements());
        });

        bulkBar.querySelectorAll('.q-btn-xs[data-status]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const targetStatus = btn.getAttribute('data-status') as PurchaseStatus;
                if (targetStatus) {
                    const stringIds = selectedElementIds.map(id => String(id));
                    handleChangeStatusMany(stringIds, targetStatus);
                }
            });
        });
    }

    // Cutting plan optimization logic
    interface PipeCutPiece { id: string; length: number; scaled: number }
    interface PipeCutTube { tubeNumber: number; pieces: PipeCutPiece[]; usedLength: number; waste: number }

    function buildBestFitPlan(items: PipeCutPiece[], commercialLength: number): PipeCutTube[] {
        const tubes: PipeCutTube[] = [];
        const sorted = items.slice().sort((a, b) => b.length - a.length || a.id.localeCompare(b.id, 'es'));
        for (const item of sorted) {
            let bestIndex = -1;
            let bestRemaining = Infinity;
            for (let i = 0; i < tubes.length; i++) {
                const tube = tubes[i];
                const remaining = commercialLength - tube.usedLength;
                if (item.length <= remaining + 1e-9) {
                    const nextRemaining = remaining - item.length;
                    if (nextRemaining < bestRemaining) {
                        bestRemaining = nextRemaining;
                        bestIndex = i;
                    }
                }
            }
            if (bestIndex === -1) {
                tubes.push({
                    tubeNumber: tubes.length + 1,
                    pieces: [item],
                    usedLength: item.length,
                    waste: Math.max(0, commercialLength - item.length),
                });
                continue;
            }
            const target = tubes[bestIndex];
            target.pieces.push(item);
            target.usedLength += item.length;
            target.waste = Math.max(0, commercialLength - target.usedLength);
        }
        return tubes.map((tube, index) => ({
            ...tube,
            tubeNumber: index + 1,
            pieces: tube.pieces.slice().sort((a, b) => b.length - a.length || a.id.localeCompare(b.id, 'es')),
            usedLength: Number(tube.usedLength.toFixed(6)),
            waste: Number(Math.max(0, commercialLength - tube.usedLength).toFixed(6)),
        }));
    }

    function pickBestSubsetIndices(items: PipeCutPiece[], capacityScaled: number): number[] {
        const reachable = new Uint8Array(capacityScaled + 1);
        const prevSum = new Int32Array(capacityScaled + 1);
        const prevIdx = new Int32Array(capacityScaled + 1);
        prevSum.fill(-1);
        prevIdx.fill(-1);
        reachable[0] = 1;

        for (let idx = 0; idx < items.length; idx++) {
            const weight = items[idx].scaled;
            for (let sum = capacityScaled; sum >= weight; sum--) {
                if (!reachable[sum] && reachable[sum - weight]) {
                    reachable[sum] = 1;
                    prevSum[sum] = sum - weight;
                    prevIdx[sum] = idx;
                }
            }
        }

        let best = capacityScaled;
        while (best > 0 && !reachable[best]) best -= 1;
        if (best <= 0) return [];

        const picked: number[] = [];
        let current = best;
        while (current > 0) {
            const idx = prevIdx[current];
            if (idx < 0) break;
            picked.push(idx);
            current = prevSum[current];
        }
        return picked;
    }

    function buildKnapsackPlan(items: PipeCutPiece[], commercialLength: number): PipeCutTube[] {
        const capacityScaled = Math.max(1, Math.round(commercialLength * 100));
        const remaining = items
            .slice()
            .sort((a, b) => b.length - a.length || a.id.localeCompare(b.id, 'es'));
        const tubes: PipeCutTube[] = [];

        while (remaining.length > 0) {
            let picked = pickBestSubsetIndices(remaining, capacityScaled);
            if (!picked.length) picked = [0];
            picked.sort((a, b) => b - a);
            const pieces = picked.map((idx) => remaining[idx]).sort((a, b) => b.length - a.length || a.id.localeCompare(b.id, 'es'));
            let usedLength = 0;
            for (const piece of pieces) usedLength += piece.length;
            tubes.push({
                tubeNumber: tubes.length + 1,
                pieces,
                usedLength: Number(usedLength.toFixed(6)),
                waste: Number(Math.max(0, commercialLength - usedLength).toFixed(6)),
            });
            for (const idx of picked) remaining.splice(idx, 1);
        }

        return tubes;
    }

    function chooseBetterCutPlan(items: PipeCutPiece[], commercialLength: number): PipeCutTube[] {
        const knapsack = buildKnapsackPlan(items, commercialLength);
        const bestFit = buildBestFitPlan(items, commercialLength);
        const score = (plan: PipeCutTube[]) => {
            const totalWaste = plan.reduce((sum, tube) => sum + tube.waste, 0);
            return { units: plan.length, waste: Number(totalWaste.toFixed(6)) };
        };
        const a = score(knapsack);
        const b = score(bestFit);
        if (a.units !== b.units) return a.units < b.units ? knapsack : bestFit;
        return a.waste <= b.waste ? knapsack : bestFit;
    }

    interface PipeCutPlanGroup {
        groupKey: string;
        tipo: string;
        diameter: string;
        totalLength: number;
        minimumUnits: number;
        actualUnits: number;
        totalWaste: number;
        pieces: PipeCutPiece[];
        tubes: PipeCutTube[];
    }

    function generatePipeCutPlans(elements: any[]): PipeCutPlanGroup[] {
        const plans: PipeCutPlanGroup[] = [];

        const pipeGroups: Record<string, { tipo: string; diameter: string; elements: any[] }> = {};
        elements.forEach(el => {
            const includeAsPipe = el.isPipe || (mergeUnionLengthsIntoPipes && el.isUnion);
            if (!includeAsPipe) return;
            if (!(el.length > 0)) return;

            const tipo = el.material && el.material !== 'SIN MATERIAL' && el.material !== '' ? el.material : el.name;
            const diameter = el.diameter || 'SIN DIÁMETRO';
            const level = el.level || 'SIN NIVEL';

            const key = pipeGroupingMode === 'TOTAL'
                ? `${tipo}||${diameter}`
                : `${tipo}||${diameter}||${level}`;

            if (!pipeGroups[key]) {
                pipeGroups[key] = { tipo, diameter, elements: [] };
            }
            pipeGroups[key].elements.push(el);
        });

        for (const [groupKey, group] of Object.entries(pipeGroups)) {
            const pieces: PipeCutPiece[] = group.elements.map(el => ({
                id: el.id,
                length: el.length,
                scaled: Math.max(1, Math.round(el.length * 100))
            }));

            if (pieces.length === 0) continue;

            const totalLength = pieces.reduce((sum, p) => sum + p.length, 0);
            const minimumUnits = Math.ceil(totalLength / pipeCommercialLength);
            const tubes = chooseBetterCutPlan(pieces, pipeCommercialLength);
            const actualUnits = tubes.length;
            const totalWaste = tubes.reduce((sum, t) => sum + t.waste, 0);

            plans.push({
                groupKey,
                tipo: group.tipo,
                diameter: group.diameter,
                totalLength,
                minimumUnits,
                actualUnits,
                totalWaste,
                pieces,
                tubes
            });
        }

        return plans.sort((a, b) => a.tipo.localeCompare(b.tipo) || a.diameter.localeCompare(b.diameter));
    }

    // Render logic
    // --- 3D Colorization and Filtering for Despiece ---
    let despieceLabelsUpdateFn: (() => void) | null = null;

    interface CachedElement3DInfo {
        widthM: number;
        heightM: number;
        depthM: number;
        box: THREE.Box3;
        center: THREE.Vector3;
        profile2D?: WallFaceProfile2D | null;
        profileFetched?: boolean;
    }

    // Cache de dimensiones y perfiles 2D exactos por (modelKey::expressID)
    const element3DBoundsCache = new Map<string, CachedElement3DInfo>();
    let lastBoundsModelsSignature = '';

    function getModelCacheId(model: any, idxFallback: number = 0): string {
        return String(model?.modelId || model?.uuid || model?.object?.uuid || `model_${idxFallback}`);
    }

    function getActiveModelsForBounds(): any[] {
        const uniqueModels = getUniqueLoadedModels();
        const modelsToCheck: any[] = [];
        uniqueModels.forEach(m => { if (m.model && !modelsToCheck.includes(m.model)) modelsToCheck.push(m.model); });
        for (const [, m] of loadedModels.entries()) {
            if (m && !modelsToCheck.includes(m)) modelsToCheck.push(m);
        }
        if ((fragments as any)?.list && typeof (fragments as any).list.values === 'function') {
            for (const m of (fragments as any).list.values()) {
                if (m && !modelsToCheck.includes(m)) modelsToCheck.push(m);
            }
        }
        return modelsToCheck;
    }

    function getPieceShapeBadgeHtml(piece: ModularPiece): string {
        if ((piece.holeCount || 0) > 0) {
            const label = piece.holeCount === 1 ? '1 Perforación' : `${piece.holeCount} Perforaciones`;
            return ` <span style="font-size: 9px; background: rgba(220, 38, 38, 0.12); color: #dc2626; border: 1px solid rgba(220, 38, 38, 0.3); padding: 1px 5px; border-radius: 4px; font-weight: bold;" title="Muro con abertura o perforación interna exacta">&#9678; ${label}</span>`;
        }
        if (piece.isIrregular) {
            const label = piece.hasCurvedEdges ? 'Corte Curvo' : 'Perfil Especial';
            return ` <span style="font-size: 9px; background: rgba(14, 165, 233, 0.12); color: #0369a1; border: 1px solid rgba(14, 165, 233, 0.3); padding: 1px 5px; border-radius: 4px; font-weight: bold;" title="Pieza con geometría no rectangular extraída del modelo 3D">&#9706; ${label}</span>`;
        }
        return '';
    }

    async function prefetchElements3DBounds(ids: number[], includeProfiles: boolean = false): Promise<void> {
        if (!ids || ids.length === 0) return;
        const cleanIds = Array.from(new Set(ids.map(Number).filter(id => !isNaN(id) && id > 0)));
        if (cleanIds.length === 0) return;

        const modelsToCheck = getActiveModelsForBounds();
        const sig = modelsToCheck.map((m, idx) => getModelCacheId(m, idx)).sort().join('|');
        if (sig !== lastBoundsModelsSignature) {
            element3DBoundsCache.clear();
            lastBoundsModelsSignature = sig;
        }

        for (let mIdx = 0; mIdx < modelsToCheck.length; mIdx++) {
            const model = modelsToCheck[mIdx];
            if (!model) continue;
            const mKey = getModelCacheId(model, mIdx);

            try {
                if (model.object) model.object.updateMatrixWorld(true);

                const missingBoxIds = cleanIds.filter(id => !element3DBoundsCache.has(`${mKey}::${id}`));

                // 1. Obtener cajas en lote con model.getBoxes(missingBoxIds)
                if (missingBoxIds.length > 0 && typeof model.getBoxes === 'function') {
                    const boxes: THREE.Box3[] = await model.getBoxes(missingBoxIds);
                    if (boxes && Array.isArray(boxes) && boxes.length === missingBoxIds.length) {
                        for (let i = 0; i < missingBoxIds.length; i++) {
                            const id = missingBoxIds[i];
                            const box = boxes[i];
                            if (box && !box.isEmpty() && isFinite(box.min.x) && isFinite(box.max.x)) {
                                const dx = Math.abs(box.max.x - box.min.x);
                                const dy = Math.abs(box.max.y - box.min.y);
                                const dz = Math.abs(box.max.z - box.min.z);

                                const heightM = dy;
                                const widthM = Math.max(dx, dz);
                                const depthM = Math.min(dx, dz);

                                const center = new THREE.Vector3();
                                box.getCenter(center);
                                center.y = Math.max(center.y, box.max.y) + 0.20;

                                element3DBoundsCache.set(`${mKey}::${id}`, { widthM, heightM, depthM, box, center });
                            }
                        }
                    }
                }

                // 2. Respaldo getMergedBox individual si quedan pendientes
                const stillMissing = missingBoxIds.filter(id => !element3DBoundsCache.has(`${mKey}::${id}`));
                if (stillMissing.length > 0 && typeof model.getMergedBox === 'function') {
                    for (const id of stillMissing) {
                        try {
                            const box: THREE.Box3 = await model.getMergedBox([id]);
                            if (box && !box.isEmpty() && isFinite(box.min.x) && isFinite(box.max.x)) {
                                const dx = Math.abs(box.max.x - box.min.x);
                                const dy = Math.abs(box.max.y - box.min.y);
                                const dz = Math.abs(box.max.z - box.min.z);

                                const heightM = dy;
                                const widthM = Math.max(dx, dz);
                                const depthM = Math.min(dx, dz);

                                const center = new THREE.Vector3();
                                box.getCenter(center);
                                center.y = Math.max(center.y, box.max.y) + 0.20;

                                element3DBoundsCache.set(`${mKey}::${id}`, { widthM, heightM, depthM, box, center });
                            }
                        } catch (_) {}
                    }
                }

                // 3. Extraer malla 3D exacta y perfil 2D real (contornos L/curvos + perforaciones internas)
                if (includeProfiles && typeof model.getItemsGeometry === 'function') {
                    const missingProfileIds = cleanIds.filter(id => {
                        const entry = element3DBoundsCache.get(`${mKey}::${id}`);
                        return entry ? !entry.profileFetched : true;
                    });

                    if (missingProfileIds.length > 0) {
                        const geomBatch: any[][] = await model.getItemsGeometry(missingProfileIds);
                        if (Array.isArray(geomBatch)) {
                            for (let i = 0; i < geomBatch.length; i++) {
                                const meshList = geomBatch[i];
                                if (!Array.isArray(meshList) || meshList.length === 0) continue;
                                const resolvedId = Number(meshList[0]?.localId ?? missingProfileIds[i]);
                                if (!resolvedId || isNaN(resolvedId)) continue;

                                const cacheKey = `${mKey}::${resolvedId}`;
                                const profile = extractWallFaceProfileFromMeshes(meshList);
                                const existing = element3DBoundsCache.get(cacheKey);

                                if (profile) {
                                    let center = existing?.center || new THREE.Vector3();
                                    if (profile.topCenter3D) {
                                        const tc = new THREE.Vector3(profile.topCenter3D.x, profile.topCenter3D.y, profile.topCenter3D.z);
                                        if (existing?.box && Math.abs(tc.y - (existing.box.max.y + 0.20)) > 0.5 && model.object?.matrixWorld) {
                                            tc.applyMatrix4(model.object.matrixWorld);
                                        }
                                        center = tc;
                                    }
                                    element3DBoundsCache.set(cacheKey, {
                                        widthM: profile.widthMm / 1000,
                                        heightM: profile.heightMm / 1000,
                                        depthM: profile.thicknessMm / 1000,
                                        box: existing?.box || new THREE.Box3(),
                                        center,
                                        profile2D: profile,
                                        profileFetched: true
                                    });
                                } else if (existing) {
                                    existing.profileFetched = true;
                                }
                            }
                        }
                    }
                }
            } catch (err) {
                console.warn('[BoundsCache] Error fetching batch boxes/profiles for model:', err);
            }
        }
    }

    function findCachedElement3D(expressID: number, modelUUID?: string): CachedElement3DInfo | null {
        if (modelUUID) {
            const direct = element3DBoundsCache.get(`${modelUUID}::${expressID}`);
            if (direct) return direct;
        }
        const suffix = `::${expressID}`;
        for (const [k, val] of element3DBoundsCache.entries()) {
            if (k.endsWith(suffix)) return val;
        }
        return null;
    }

    function getElement3DBounds(expressID: number, modelUUID?: string): CachedElement3DInfo | null {
        return findCachedElement3D(expressID, modelUUID);
    }

    function getElementCenter(expressID: number, modelUUID: string): THREE.Vector3 | null {
        return findCachedElement3D(expressID, modelUUID)?.center || null;
    }

    function clearDespiece3DLabels() {
        const container = document.getElementById('despiece-3d-labels-container');
        if (container) container.remove();
        if (despieceLabelsUpdateFn) {
            if (world?.camera?.controls) {
                world.camera.controls.removeEventListener('update', despieceLabelsUpdateFn);
                world.camera.controls.removeEventListener('rest', despieceLabelsUpdateFn);
            }
            window.removeEventListener('resize', despieceLabelsUpdateFn);
            despieceLabelsUpdateFn = null;
        }
    }

    function renderDespiece3DLabels(sheets: CutSheet[]) {
        clearDespiece3DLabels();
        if (!despieceColors3DEnabled || activeTab !== 'despiece') return;

        // Montar contenedor flotante confinado al espacio de trabajo 3D (dentro de viewer-container)
        // con z-index: 10 para quedar estrictamente por debajo de los menús, barras y paneles (z-index: 1000)
        const viewerContainer = document.getElementById('viewer-container') || document.body;
        const labelsContainer = document.createElement('div');
        labelsContainer.id = 'despiece-3d-labels-container';
        labelsContainer.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; z-index: 10; overflow: hidden;';
        viewerContainer.appendChild(labelsContainer);

        const markers: Array<{ element: HTMLElement; pos3D: THREE.Vector3 }> = [];
        const uniqueModels = getUniqueLoadedModels();
        const fallbackUUID = uniqueModels[0]?.uuid || Array.from(fragments.list.keys())[0] || 'local';

        // Agrupar piezas por expressID para manejar muros subdivididos (ej: #2 y #4)
        const elementPiecesMap = new Map<number, { pieces: Array<{ piece: any; orderIndex: number; color: string; sheetIndex: number }>; modelUUID: string }>();

        sheets.forEach(sheet => {
            sheet.placedPieces.forEach(p => {
                const expressID = Number(p.piece.expressID || p.piece.id);
                if (!expressID) return;
                const mUUID = p.piece.elementRef?.modelUUID || fallbackUUID;
                if (!elementPiecesMap.has(expressID)) {
                    elementPiecesMap.set(expressID, { pieces: [], modelUUID: mUUID });
                }
                elementPiecesMap.get(expressID)!.pieces.push({
                    piece: p.piece,
                    orderIndex: p.orderIndex,
                    color: p.color,
                    sheetIndex: sheet.sheetIndex
                });
            });
        });

        const onlySelected = selectedElementIds.length > 0;
        const selSet = new Set(selectedElementIds.map(Number));

        elementPiecesMap.forEach(({ pieces: pList, modelUUID }, expressID) => {
            // Si el usuario tiene un elemento seleccionado, mostrar únicamente la etiqueta de ese elemento
            if (onlySelected && !selSet.has(expressID)) return;

            const centerPos = getElementCenter(expressID, modelUUID);
            if (!centerPos) return;

            const first = pList[0];
            const marker = document.createElement('div');
            marker.className = 'despiece-3d-marker';

            // Construir texto de corte (ej: '#1' o '#2 y #4' si está subdividido)
            const orderLabels = pList.map(item => `#${item.orderIndex}`).join(' & ');
            const tagText = first.piece.tag || String(expressID);
            const isSplitWall = pList.length > 1 || first.piece.isSplit;

            marker.style.cssText = `
                position: absolute;
                transform: translate(-50%, -50%);
                background: ${first.color};
                color: #0f172a;
                border: 2px solid #0f172a;
                border-radius: 14px;
                padding: 4px 9px;
                font-size: 12px;
                font-weight: 900;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                box-shadow: 0 4px 12px rgba(0,0,0,0.5);
                cursor: pointer;
                pointer-events: auto;
                user-select: none;
                white-space: nowrap;
                transition: transform 0.1s ease, box-shadow 0.1s ease;
                display: none;
            `;

            marker.innerHTML = `<strong>${escapeDespieceHtml(orderLabels)}</strong> <span style="font-size: 10px; font-weight: bold; opacity: 0.9; margin-left: 3px;">${escapeDespieceHtml(tagText)}</span>${isSplitWall ? ' <span style="font-size: 9px; background: rgba(0,0,0,0.15); padding: 1px 4px; border-radius: 4px; margin-left: 3px;">✂ Subdividido</span>' : ''}`;
            marker.title = `${first.piece.name}\nCortes asignados: ${orderLabels}\nTag: ${tagText}\nClick para enfocar en la tabla de despiece`;

            marker.addEventListener('mouseenter', () => {
                marker.style.transform = 'translate(-50%, -50%) scale(1.15)';
                marker.style.boxShadow = '0 6px 18px rgba(0,0,0,0.6)';
            });
            marker.addEventListener('mouseleave', () => {
                marker.style.transform = 'translate(-50%, -50%) scale(1.0)';
                marker.style.boxShadow = '0 4px 12px rgba(0,0,0,0.5)';
            });

            marker.addEventListener('click', (e) => {
                e.stopPropagation();
                try {
                    const highlighter = components.get(OBF.Highlighter);
                    if (typeof (window as any).highlightElementById === 'function') {
                        (window as any).highlightElementById(expressID);
                    } else if (highlighter) {
                        highlighter.highlightByID('select', [expressID]);
                    }
                    // Resaltar en la tabla 2D
                    const rowEl = document.querySelector(`.q-despiece-row[data-id="${expressID}"]`) as HTMLElement;
                    if (rowEl) {
                        rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        rowEl.style.backgroundColor = 'rgba(59, 130, 246, 0.2)';
                        setTimeout(() => { rowEl.style.backgroundColor = ''; }, 1800);
                    }
                } catch (_) {}
            });

            labelsContainer.appendChild(marker);
            markers.push({ element: marker, pos3D: centerPos });
        });

        let cachedLimits = { minTop: 60, minLeft: 0, maxRight: window.innerWidth, maxBottom: window.innerHeight };
        function updateLimits() {
            const topBar = document.querySelector('.top-bar') as HTMLElement | null;
            const sidebar = document.getElementById('sidebar') as HTMLElement | null;
            const propertiesPanel = document.getElementById('properties-panel') as HTMLElement | null;
            const quantitiesPanel = document.getElementById('quantities-panel') as HTMLElement | null;

            cachedLimits = {
                minTop: (topBar && topBar.offsetHeight) ? topBar.getBoundingClientRect().bottom : 60,
                minLeft: (sidebar && !sidebar.classList.contains('closed')) ? sidebar.getBoundingClientRect().right : 0,
                maxRight: (propertiesPanel && !propertiesPanel.classList.contains('closed')) ? propertiesPanel.getBoundingClientRect().left : window.innerWidth,
                maxBottom: (quantitiesPanel && !quantitiesPanel.classList.contains('closed')) ? quantitiesPanel.getBoundingClientRect().top : window.innerHeight
            };
        }
        updateLimits();

        let updateRafId = 0;
        const updatePositions = () => {
            if (updateRafId) return;
            updateRafId = requestAnimationFrame(() => {
                updateRafId = 0;
                if (!world?.camera?.three) return;
                const width = window.innerWidth;
                const height = window.innerHeight;
                const { minTop, minLeft, maxRight, maxBottom } = cachedLimits;
                const marginX = 25;
                const marginY = 18;

                markers.forEach(({ element, pos3D }) => {
                    const projected = pos3D.clone().project(world.camera.three);
                    if (projected.z > 1 || projected.z < -1) {
                        element.style.display = 'none';
                        return;
                    }

                    const x = (projected.x * 0.5 + 0.5) * width;
                    const y = (-projected.y * 0.5 + 0.5) * height;

                    if (x < minLeft + marginX || x > maxRight - marginX || y < minTop + marginY || y > maxBottom - marginY) {
                        element.style.display = 'none';
                    } else {
                        element.style.display = 'block';
                        element.style.left = `${x}px`;
                        element.style.top = `${y}px`;
                    }
                });
            });
        };

        despieceLabelsUpdateFn = updatePositions;
        if (world?.camera?.controls) {
            world.camera.controls.addEventListener('update', updatePositions);
            world.camera.controls.addEventListener('rest', updatePositions);
        }
        window.addEventListener('resize', updatePositions);
        updatePositions();
    }

    function applyDespieceColorization(sheets: CutSheet[], targetSheetIndex: string = 'ALL') {
        const highlighter = components.get(OBF.Highlighter);
        if (!highlighter) return;

        // Limpiar estilos anteriores
        PIECE_COLORS.forEach((_, idx) => {
            try { highlighter.clear('despiece_col_' + idx); } catch (_) {}
        });

        // Asegurar que los estilos existan en highlighter
        PIECE_COLORS.forEach((hex, idx) => {
            const sName = 'despiece_col_' + idx;
            if (!highlighter.styles.has(sName)) {
                highlighter.styles.set(sName, {
                    color: new THREE.Color(hex),
                    opacity: 0.95,
                    transparent: false,
                    depthTest: true,
                    depthWrite: true,
                    renderedFaces: (FRAGS as any).RenderedFaces?.ONE ?? 1
                });
            }
        });

        // Limpiar HUD y etiquetas si está deshabilitado o fuera de despiece
        let hud = document.getElementById('despiece-3d-hud');
        if (!despieceColors3DEnabled || activeTab !== 'despiece') {
            if (hud) hud.remove();
            clearDespiece3DLabels();
            return;
        }

        const isSpecific = targetSheetIndex !== 'ALL';
        const targetSheet = isSpecific ? sheets.find(s => String(s.sheetIndex) === targetSheetIndex) : null;
        const activeSheets = (isSpecific && targetSheet) ? [targetSheet] : sheets;

        const isolationMap: Record<string, Set<number>> = {};
        const colorMaps: Record<number, Record<string, number[]>> = {};
        const uniqueModels = getUniqueLoadedModels();
        const fallbackUUID = uniqueModels[0]?.uuid || Array.from(fragments.list.keys())[0] || 'local';

        activeSheets.forEach(sheet => {
            sheet.placedPieces.forEach(p => {
                const elem = p.piece.elementRef;
                const expressID = Number(p.piece.expressID || p.piece.id);
                if (!expressID) return;

                const modelUUID = elem?.modelUUID || fallbackUUID;

                let colorIdx = PIECE_COLORS.indexOf(p.color);
                if (colorIdx < 0) colorIdx = (p.orderIndex - 1) % PIECE_COLORS.length;

                if (!colorMaps[colorIdx]) colorMaps[colorIdx] = {};
                if (!colorMaps[colorIdx][modelUUID]) colorMaps[colorIdx][modelUUID] = [];
                colorMaps[colorIdx][modelUUID].push(expressID);

                if (!isolationMap[modelUUID]) isolationMap[modelUUID] = new Set();
                isolationMap[modelUUID].add(expressID);
            });
        });

        // Convertir Sets a arrays para hider.isolate
        const isoObj: Record<string, number[]> = {};
        for (const [uuid, idsSet] of Object.entries(isolationMap)) {
            isoObj[uuid] = Array.from(idsSet);
        }

        // 1. Aislar los muros ÚNICAMENTE si el usuario eligió ver una lámina específica en 3D
        if (isSpecific && targetSheet && Object.keys(isoObj).length > 0) {
            try {
                hider.isolate(isoObj as any);
            } catch (err) {
                console.warn('[Despiece] Error al aislar muros:', err);
            }
        }

        // Si es una lámina específica, enfocar suavemente abarcando todos los elementos (muros y zócalos)
        if (isSpecific && targetSheet && world?.camera?.controls) {
            try {
                const targetBox = new THREE.Box3();
                let pointsCount = 0;
                targetSheet.placedPieces.forEach(p => {
                    const expressID = Number(p.piece.expressID || p.piece.id);
                    const mUUID = p.piece.elementRef?.modelUUID || fallbackUUID;
                    const center = getElementCenter(expressID, mUUID);
                    if (center && isFinite(center.x) && isFinite(center.y) && isFinite(center.z)) {
                        targetBox.expandByPoint(center);
                        pointsCount++;
                    }
                });

                if (pointsCount > 0 && !targetBox.isEmpty()) {
                    const sphere = new THREE.Sphere();
                    targetBox.getBoundingSphere(sphere);
                    if (sphere.radius >= 0.1 && isFinite(sphere.radius) && isFinite(sphere.center.x)) {
                        sphere.radius = Math.max(sphere.radius * 1.45, 1.8);
                        world.camera.controls.fitToSphere(sphere, true);
                    }
                }
            } catch (cameraErr) {
                console.warn('[Despiece] Error en centrado seguro de cámara:', cameraErr);
            }
        }

        // 2. Colorear con Highlighter
        Object.keys(colorMaps).forEach(idxStr => {
            const idx = parseInt(idxStr, 10);
            const styleName = 'despiece_col_' + idx;
            const map = colorMaps[idx];
            try {
                highlighter.highlightByID(styleName, map as any, true, false);
            } catch (err) {
                console.warn('[Despiece] Error al aplicar color:', styleName, err);
            }
        });

        // 3. Renderizar las etiquetas 3D con los números y tags sobre el modelo
        renderDespiece3DLabels(activeSheets);

        // 4. Actualizar HUD informativo
        if (!hud) {
            hud = document.createElement('div');
            hud.id = 'despiece-3d-hud';
            hud.className = 'despiece-3d-hud';
            document.body.appendChild(hud);
        }
        if (isSpecific && targetSheet) {
            hud.innerHTML = `<span class="badge-dot" style="background: #22c55e;"></span> Despiece 3D: Lámina #${targetSheet.sheetIndex} &bull; ${targetSheet.placedPieces.length} cortes (${escapeDespieceHtml(targetSheet.material)})`;
        } else {
            const totalPieces = sheets.reduce((sum, s) => sum + s.placedPieces.length, 0);
            hud.innerHTML = `<span class="badge-dot" style="background: var(--primary-color);"></span> Despiece 3D: Todas las Láminas &bull; ${sheets.length} láminas (${totalPieces} cortes)`;
        }
    }
    // Modal para ver lámina a pantalla completa
    function openSheetModal(sheetIndex: number, sheets: CutSheet[]) {
        const sheet = sheets.find(s => s.sheetIndex === sheetIndex);
        if (!sheet) return;

        let modal = document.getElementById('q-despiece-modal');
        if (modal) modal.remove();

        modal = document.createElement('div');
        modal.id = 'q-despiece-modal';
        modal.className = 'q-despiece-modal';

        const prevIndex = sheetIndex > 1 ? sheetIndex - 1 : sheets.length;
        const nextIndex = sheetIndex < sheets.length ? sheetIndex + 1 : 1;

        modal.innerHTML = `
            <div class="q-despiece-modal-content q-despiece-print-area">
                <div class="q-despiece-modal-header">
                    <div class="q-despiece-modal-title">
                        <i class="fa-solid fa-sheet-plastic" style="color: var(--primary-color);"></i>
                        Lámina #${sheet.sheetIndex} de ${sheets.length} &bull; ${escapeDespieceHtml(sheet.material)} (${(sheet.sheetWidth / 1000).toFixed(2)} &times; ${(sheet.sheetHeight / 1000).toFixed(2)} m)
                        <span class="q-despiece-badge green" style="margin-left: 10px;">${sheet.efficiencyPercent}% Usado</span>
                        <span class="q-despiece-badge orange">${sheet.wastePercent}% Sobrante (${sheet.wasteAreaM2} m&sup2;)</span>
                    </div>
                    <div class="q-despiece-modal-nav">
                        <button type="button" class="q-btn-sheet-action" id="modal-btn-isolate-3d">
                            <i class="fa-solid fa-cube"></i> Ver en 3D
                        </button>
                        <button type="button" class="q-btn-sheet-action" id="modal-btn-prev">
                            <i class="fa-solid fa-chevron-left"></i> Anterior
                        </button>
                        <button type="button" class="q-btn-sheet-action" id="modal-btn-next">
                            Siguiente <i class="fa-solid fa-chevron-right"></i>
                        </button>
                        <button type="button" class="q-btn-sheet-action" id="modal-btn-print" title="Imprimir esta lámina">
                            <i class="fa-solid fa-print"></i> Imprimir
                        </button>
                        <button type="button" class="q-btn-sheet-action" id="modal-btn-close" style="background: #f1f5f9; font-size: 14px; font-weight: bold;">
                            &times;
                        </button>
                    </div>
                </div>
                <div class="q-despiece-modal-body">
                    <div class="q-despiece-modal-canvas">
                        ${generateSheetSvg(sheet)}
                    </div>
                    <div class="q-despiece-modal-table-pane">
                        <div style="font-weight: 800; font-size: 12px; margin-bottom: 8px; color: #334155;">
                            TABLA DE CORTES (${sheet.placedPieces.length} ${sheet.placedPieces.length === 1 ? 'corte' : 'cortes'})
                        </div>
                        <table class="q-despiece-table" style="font-size: 11px;">
                            <thead>
                                <tr>
                                    <th>Corte</th>
                                    <th>Tag / ID</th>
                                    <th>Nombre Muro</th>
                                    <th style="text-align: right;">Medidas (m)</th>
                                    <th style="text-align: center;">Giro</th>
                                    <th style="text-align: right;">Área (m&sup2;)</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${sheet.placedPieces.map(p => `
                                    <tr class="q-despiece-row" data-id="${escapeDespieceHtml(p.piece.expressID || p.piece.id)}">
                                        <td>
                                            <span style="display: inline-block; width: 12px; height: 12px; border-radius: 2px; background: ${p.color}; margin-right: 4px; vertical-align: middle;"></span>
                                            <strong>#${p.orderIndex}</strong>
                                        </td>
                                        <td style="font-family: monospace; font-weight: bold;">
                                            ${escapeDespieceHtml(p.piece.tag)}${p.piece.isSplit ? ` <span style="font-size: 10px; color: #f59e0b; background: rgba(245, 158, 11, 0.15); padding: 1px 4px; border-radius: 3px;" title="Muro modular seccionado en módulos para optimizar el tablero">[P${p.piece.partIndex || 1}/${p.piece.totalParts || 2}]</span>` : ''}
                                        </td>
                                        <td title="${escapeDespieceHtml(p.piece.name)}">
                                            ${escapeDespieceHtml(p.piece.nombreIntegrado)}${getPieceShapeBadgeHtml(p.piece)}
                                        </td>
                                        <td style="text-align: right; font-family: monospace; font-weight: bold; color: var(--primary-color);">${(p.w / 1000).toFixed(2)} &times; ${(p.h / 1000).toFixed(2)} m</td>
                                        <td style="text-align: center;">${p.rotated ? '<span style="color: #6366f1; font-weight: bold;">⟳ 90&deg;</span>' : '-'}</td>
                                        <td style="text-align: right; font-family: monospace;">${p.piece.areaM2 != null ? Number(p.piece.areaM2).toFixed(3) : ((p.w * p.h) / 1000000).toFixed(3)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        modal.querySelector('#modal-btn-close')?.addEventListener('click', () => modal.remove());
        modal.querySelector('#modal-btn-prev')?.addEventListener('click', () => { modal.remove(); openSheetModal(prevIndex, sheets); });
        modal.querySelector('#modal-btn-next')?.addEventListener('click', () => { modal.remove(); openSheetModal(nextIndex, sheets); });
        modal.querySelector('#modal-btn-print')?.addEventListener('click', () => window.print());
        modal.querySelector('#modal-btn-isolate-3d')?.addEventListener('click', () => {
            despieceActiveSheet3D = String(sheet.sheetIndex);
            applyDespieceColorization(sheets, despieceActiveSheet3D);
            modal.remove();
            renderToolbar(extractAllElements());
            renderTableData(extractAllElements());
        });

        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                modal.remove();
                window.removeEventListener('keydown', handleKey);
            }
        };
        window.addEventListener('keydown', handleKey);
    }

    async function renderQuantitiesContent() {
        if (!contentArea) return;
        const elements = extractAllElements();
        bridgePurchaseStatusesToTags(elements);

        if (elements.length === 0) {
            contentArea.innerHTML = '<div class="q-empty-msg">No hay datos de cantidades. Asegúrate de cargar un modelo IFC con propiedades.</div>';
            if (tabTuberias) tabTuberias.style.display = 'none';
            if (tabUniones) tabUniones.style.display = 'none';
            if (tabCortes) tabCortes.style.display = 'none';
            const totalsEl = document.getElementById('q-header-totals');
            if (totalsEl) totalsEl.innerHTML = '';
            return;
        }

        // Show/hide sanitary tabs
        const hasSanitary = elements.some(el => el.isPipe || el.isUnion);
        if (tabTuberias) tabTuberias.style.display = hasSanitary ? 'inline-block' : 'none';
        if (tabUniones) tabUniones.style.display = hasSanitary ? 'inline-block' : 'none';
        if (tabCortes) tabCortes.style.display = hasSanitary ? 'inline-block' : 'none';

        // La pestaña de despiece SOLO debe aparecer si al menos un elemento en el modelo tiene el parámetro MODULAR en true
        const hasModularElement = elements.some(el => {
            return Boolean(el.isModular) || checkIsModular(el) || checkIsModular(el.elementRef);
        });
        if (tabDespiece) {
            tabDespiece.style.display = hasModularElement ? 'inline-block' : 'none';
            if (!hasModularElement && activeTab === 'despiece') {
                activeTab = 'detalle';
                const tabDetalle = document.getElementById('q-tab-detalle');
                tabDespiece.classList.remove('active');
                if (tabDetalle) tabDetalle.classList.add('active');
            }
        }

        // Apply status highlighting in viewer (only if not on despiece tab)
        if (activeTab !== 'despiece') {
            applyStatusColorizationToViewer(elements);
            clearDespiece3DLabels();
            const hud = document.getElementById('despiece-3d-hud');
            if (hud) hud.remove();
        } else {
            // Limpiar estilos de status para que no interfieran con el despiece
            const highlighter = components.get(OBF.Highlighter);
            if (highlighter) {
                ['status_PENDIENTE', 'status_PEDIDO', 'status_COMPRADO', 'status_ALMACEN', 'status_INSTALADO'].forEach(st => {
                    try { highlighter.clear(st); } catch (_) {}
                });
            }
        }

        // Render toolbar first
        renderToolbar(elements);

        // Render the active tab content
        renderTableData(elements);

        // Update bulk action status bar
        updateBulkActionBar();
    }

    function renderToolbar(elements: any[]) {
        let toolbar = qPanel.querySelector('.q-toolbar');
        if (!toolbar) {
            toolbar = document.createElement('div');
            toolbar.className = 'q-toolbar';
            qPanel.insertBefore(toolbar, contentArea);
        }

        const classifications = Array.from(new Set(elements.map(e => e.classification))).sort();
        const levels = Array.from(new Set(elements.map(e => e.level))).sort();
        const diameters = Array.from(new Set(elements.map(e => e.diameter).filter(d => d))).sort();

        toolbar.innerHTML = `
            <div class="q-toolbar-left">
                <div class="q-control-group">
                    Buscar
                    <input type="text" id="q-search" class="q-input" value="${searchQuery}" placeholder="ID o nombre..." style="width: 140px;" />
                </div>
                <div class="q-control-group">
                    Clasificación
                    <select id="q-filter-class" class="q-select">
                        <option value="Todos">Todos</option>
                        ${classifications.map(c => `<option value="${c}" ${filterClassification === c ? 'selected' : ''}>${c}</option>`).join('')}
                    </select>
                </div>
                <div class="q-control-group">
                    Nivel
                    <select id="q-filter-level" class="q-select">
                        <option value="Todos">Todos</option>
                        ${levels.map(l => `<option value="${l}" ${filterLevel === l ? 'selected' : ''}>${l}</option>`).join('')}
                    </select>
                </div>
                ${diameters.length > 0 ? `
                <div class="q-control-group">
                    Diámetro
                    <select id="q-filter-diameter" class="q-select">
                        <option value="Todos">Todos</option>
                        ${diameters.map(d => `<option value="${d}" ${filterDiameter === d ? 'selected' : ''}>${d}</option>`).join('')}
                    </select>
                </div>
                ` : ''}
                <div class="q-control-group">
                    Estado
                    <select id="q-filter-status" class="q-select">
                        <option value="Todos">Todos</option>
                        ${STATUS_ORDER.map(s => `<option value="${s}" ${filterStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                </div>
                ${activeTab === 'despiece' ? `
                <div class="q-control-group" style="border-left: 1px solid var(--border-color); padding-left: 10px;">
                    Lámina Comercial
                    <select id="q-sheet-preset" class="q-select" style="max-width: 220px;">
                        ${COMMERCIAL_SHEET_PRESETS.map(p => `<option value="${p.key}" ${commercialSheetKey === p.key ? 'selected' : ''}>${p.label}</option>`).join('')}
                    </select>
                </div>
                <div id="q-custom-sheet-dims" class="q-control-group" style="${commercialSheetKey === 'custom' ? 'display: flex;' : 'display: none;'} gap: 4px;">
                    <span>Largo(m):</span>
                    <input type="number" id="q-custom-sheet-w" class="q-input-number" value="${(commercialSheetW / 1000).toFixed(2)}" step="0.05" min="0.5" max="10" style="width: 55px;" />
                    <span>Ancho(m):</span>
                    <input type="number" id="q-custom-sheet-h" class="q-input-number" value="${(commercialSheetH / 1000).toFixed(2)}" step="0.05" min="0.5" max="10" style="width: 55px;" />
                </div>
                <div class="q-control-group">
                    Sierra
                    <input type="number" id="q-sheet-kerf" class="q-input-number" value="${sawKerfMm}" step="1" min="0" max="10" style="width: 40px;" title="Espesor de la hoja de corte (kerf) en mm" /> mm
                </div>
                <div class="q-control-group">
                    <label style="display: flex; align-items: center; gap: 4px; cursor: pointer; text-transform: none;" title="Permite rotar las piezas 90 grados para reducir el desperdicio">
                        <input type="checkbox" id="q-sheet-rotation" ${allowPieceRotation ? 'checked' : ''} />
                        Rotar 90°
                    </label>
                </div>
                <div class="q-control-group">
                    Alcance
                    <select id="q-despiece-scope" class="q-select">
                        <option value="ALL" ${despieceScope === 'ALL' ? 'selected' : ''}>Muros Modulares (MODULAR = true)</option>
                        <option value="ALL_WALLS" ${despieceScope === 'ALL_WALLS' ? 'selected' : ''}>Todos los Muros Filtrados</option>
                        <option value="SELECTED" ${despieceScope === 'SELECTED' ? 'selected' : ''}>Solo Seleccionados (${selectedElementIds.length})</option>
                    </select>
                </div>
                <div class="q-control-group" style="border-left: 1px solid var(--border-color); padding-left: 10px;">
                    Vista
                    <select id="q-despiece-grid-view" class="q-select">
                        <option value="grid" ${despieceGridCols === 'grid' ? 'selected' : ''}>Cuadrícula</option>
                        <option value="single" ${despieceGridCols === 'single' ? 'selected' : ''}>1 Lámina Grande</option>
                    </select>
                </div>
                <div class="q-control-group" style="border-left: 1px solid var(--border-color); padding-left: 10px;">
                    Filtrar en 3D
                    <select id="q-despiece-sheet-3d-filter" class="q-select" style="max-width: 175px; font-weight: bold;">
                        <option value="ALL" ${despieceActiveSheet3D === 'ALL' ? 'selected' : ''}>🌐 Todas las Láminas</option>
                        ${currentCutSheets.map(s => `<option value="${s.sheetIndex}" ${despieceActiveSheet3D === String(s.sheetIndex) ? 'selected' : ''}>📄 Lámina #${s.sheetIndex} (${s.placedPieces.length} pzas)</option>`).join('')}
                    </select>
                </div>
                <button type="button" id="q-btn-toggle-despiece-3d" class="q-btn-xs ${despieceColors3DEnabled ? 'active' : ''}" style="background: var(--card-bg); border: 1px solid var(--border-color); font-weight: bold; cursor: pointer;" title="Alternar coloreado 3D del despiece">
                    <i class="fa-solid fa-cube"></i> Colores 3D
                </button>
                <button type="button" id="q-btn-print-despiece" class="q-btn-xs" style="background: var(--card-bg); border: 1px solid var(--border-color); font-weight: bold; cursor: pointer;" title="Imprimir plano de taller">
                    <i class="fa-solid fa-print"></i> Imprimir Plano
                </button>
                ` : ''}
                
                ${activeTab === 'tuberias' || activeTab === 'cortes' ? `
                <div class="q-control-group" style="border-left: 1px solid var(--border-color); padding-left: 10px;">
                    Comercial (m)
                    <input type="number" id="q-pipe-len" class="q-input-number" value="${pipeCommercialLength}" step="1" min="1" max="12" />
                </div>
                <div class="q-control-group">
                    Agrupación
                    <select id="q-pipe-group" class="q-select">
                        <option value="POR_NIVEL" ${pipeGroupingMode === 'POR_NIVEL' ? 'selected' : ''}>Por Nivel</option>
                        <option value="TOTAL" ${pipeGroupingMode === 'TOTAL' ? 'selected' : ''}>Total General</option>
                    </select>
                </div>
                <div class="q-control-group">
                    <label style="display: flex; align-items: center; gap: 4px; cursor: pointer; text-transform: none;">
                        <input type="checkbox" id="q-merge-unions" ${mergeUnionLengthsIntoPipes ? 'checked' : ''} />
                        Sumar accesorios
                    </label>
                </div>
                ` : ''}
            </div>
            <div class="q-toolbar-right">
                <button type="button" id="q-toggle-colors" class="q-btn-xs ${(activeTab === 'despiece' ? despieceColors3DEnabled : statusColorsEnabled) ? 'active' : ''}">Colores 3D</button>
                <button type="button" id="q-btn-sync" class="q-btn-xs"><i class="fa-solid fa-rotate"></i> Sync</button>
                <span class="q-sync-badge ${syncState.status}">${syncState.label}</span>
            </div>
        `;

        const searchInput = toolbar.querySelector('#q-search') as HTMLInputElement;
        searchInput?.addEventListener('input', (e) => {
            searchQuery = (e.target as HTMLInputElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-filter-class')?.addEventListener('change', (e) => {
            filterClassification = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-filter-level')?.addEventListener('change', (e) => {
            filterLevel = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-filter-diameter')?.addEventListener('change', (e) => {
            filterDiameter = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-filter-status')?.addEventListener('change', (e) => {
            filterStatus = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });
        const sheetPresetSelect = toolbar.querySelector('#q-sheet-preset') as HTMLSelectElement;
        sheetPresetSelect?.addEventListener('change', (e) => {
            const key = (e.target as HTMLSelectElement).value;
            commercialSheetKey = key;
            const preset = COMMERCIAL_SHEET_PRESETS.find(p => p.key === key);
            if (preset && preset.key !== 'custom') {
                commercialSheetW = preset.w;
                commercialSheetH = preset.h;
            }
            renderQuantitiesContent();
        });

        toolbar.querySelector('#q-custom-sheet-w')?.addEventListener('change', (e) => {
            const val = parseFloat((e.target as HTMLInputElement).value) || 2.44;
            commercialSheetW = Math.max(100, Math.round(val * 1000));
            renderTableData(elements);
        });

        toolbar.querySelector('#q-custom-sheet-h')?.addEventListener('change', (e) => {
            const val = parseFloat((e.target as HTMLInputElement).value) || 1.22;
            commercialSheetH = Math.max(100, Math.round(val * 1000));
            renderTableData(elements);
        });

        const kerfInput = toolbar.querySelector('#q-sheet-kerf') as HTMLInputElement;
        const updateKerf = (e: Event) => {
            sawKerfMm = Math.max(0, parseInt((e.target as HTMLInputElement).value, 10) || 0);
            renderTableData(elements);
        };
        kerfInput?.addEventListener('change', updateKerf);
        kerfInput?.addEventListener('input', updateKerf);

        toolbar.querySelector('#q-sheet-rotation')?.addEventListener('change', (e) => {
            allowPieceRotation = (e.target as HTMLInputElement).checked;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-despiece-scope')?.addEventListener('change', (e) => {
            despieceScope = (e.target as HTMLSelectElement).value as 'ALL' | 'SELECTED';
            renderTableData(elements);
        });

        toolbar.querySelector('#q-despiece-grid-view')?.addEventListener('change', (e) => {
            despieceGridCols = (e.target as HTMLSelectElement).value as 'grid' | 'single';
            renderTableData(elements);
        });

        toolbar.querySelector('#q-despiece-sheet-3d-filter')?.addEventListener('change', (e) => {
            despieceActiveSheet3D = (e.target as HTMLSelectElement).value;
            applyDespieceColorization(currentCutSheets, despieceActiveSheet3D);
            renderTableData(elements);
        });

        toolbar.querySelector('#q-btn-toggle-despiece-3d')?.addEventListener('click', (e) => {
            despieceColors3DEnabled = !despieceColors3DEnabled;
            const btn = e.currentTarget as HTMLElement;
            if (despieceColors3DEnabled) btn.classList.add('active');
            else btn.classList.remove('active');
            const bColors = toolbar.querySelector('#q-toggle-colors');
            if (bColors) {
                if (despieceColors3DEnabled) bColors.classList.add('active');
                else bColors.classList.remove('active');
            }
            applyDespieceColorization(currentCutSheets, despieceActiveSheet3D);
        });

        toolbar.querySelector('#q-btn-print-despiece')?.addEventListener('click', () => {
            window.print();
        });

        toolbar.querySelector('#q-pipe-len')?.addEventListener('change', (e) => {
            pipeCommercialLength = Math.max(1, parseInt((e.target as HTMLInputElement).value, 10) || 6);
            renderTableData(elements);
        });

        toolbar.querySelector('#q-pipe-group')?.addEventListener('change', (e) => {
            pipeGroupingMode = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-merge-unions')?.addEventListener('change', (e) => {
            mergeUnionLengthsIntoPipes = (e.target as HTMLInputElement).checked;
            renderTableData(elements);
        });

        toolbar.querySelector('#q-toggle-colors')?.addEventListener('click', (e) => {
            if (activeTab === 'despiece') {
                despieceColors3DEnabled = !despieceColors3DEnabled;
                const btn = e.currentTarget as HTMLElement;
                if (despieceColors3DEnabled) btn.classList.add('active');
                else btn.classList.remove('active');
                const dBtn = toolbar.querySelector('#q-btn-toggle-despiece-3d');
                if (dBtn) {
                    if (despieceColors3DEnabled) dBtn.classList.add('active');
                    else dBtn.classList.remove('active');
                }
                applyDespieceColorization(currentCutSheets, despieceActiveSheet3D);
                return;
            }
            statusColorsEnabled = !statusColorsEnabled;
            const btn = e.currentTarget as HTMLElement;
            if (statusColorsEnabled) btn.classList.add('active');
            else btn.classList.remove('active');
            applyStatusColorizationToViewer(elements);
        });

        toolbar.querySelector('#q-btn-sync')?.addEventListener('click', () => {
            syncWithRemote().catch(console.error);
        });
    }

    async function renderTableData(elements: any[]) {
        if (!contentArea) return;

        let filtered = elements;

        // 1. Filtrado prioritario por selección activa en 3D (Requerimiento 3)
        if (selectedElementIds.length > 0) {
            const selSet = new Set(selectedElementIds.map(Number));
            filtered = filtered.filter(e => selSet.has(Number(e.expressID !== undefined ? e.expressID : e.id)));
        } else if ((window as any).__noraIsolatedVisibleIds instanceof Set) {
            // 2. Filtrado por aislamiento activo en 3D (Requerimiento 2)
            const visSet: Set<number> = (window as any).__noraIsolatedVisibleIds;
            filtered = filtered.filter(e => visSet.has(Number(e.expressID !== undefined ? e.expressID : e.id)));
        } else {
            // Excluir elementos apagados en 3D (via Apagar / hiddenItems)
            filtered = filtered.filter(e => !isElementHidden(e));

            // Aplicar filtros globales del árbol de clasificación
            const isTreeFilterActive = selectedClassifications.size > 0 || selectedCategories.size > 0;
            if (isTreeFilterActive) {
                filtered = filtered.filter(e => selectedCategories.has(e.category) || selectedCategories.has(e.name) || selectedClassifications.has(e.classification));
            }
            if (selectedLevels.size > 0) {
                filtered = filtered.filter(e => selectedLevels.has(e.level));
            }
            if (selectedMaterials.size > 0) {
                filtered = filtered.filter(e => selectedMaterials.has(e.material));
            }
            if (selectedPilotes.size > 0) {
                filtered = filtered.filter(e => selectedPilotes.has(e.pilote));
            }
            for (const c of customClassifications) {
                if (c.selectedValues.size > 0) {
                    filtered = filtered.filter(e => c.selectedValues.has(getCustomParamValueForElement(e, c.paramName)));
                }
            }
        }

        if (searchQuery.trim() !== '') {
            const q = searchQuery.toLowerCase();
            filtered = filtered.filter(e => e.id.includes(q) || e.name.toLowerCase().includes(q));
        }
        if (filterClassification !== 'Todos') {
            filtered = filtered.filter(e => e.classification === filterClassification);
        }
        if (filterLevel !== 'Todos') {
            filtered = filtered.filter(e => e.level === filterLevel);
        }
        if (filterStatus !== 'Todos') {
            filtered = filtered.filter(e => (elementStatuses[e.id] || 'PENDIENTE') === filterStatus);
        }
        if (filterDiameter !== 'Todos') {
            filtered = filtered.filter(e => e.diameter === filterDiameter);
        }

        // Calculate totals on the filtered subset
        let totalCount = 0;
        let totalArea = 0;
        let totalLength = 0;
        let totalVolume = 0;
        filtered.forEach(el => {
            totalCount++;
            totalArea += el.area || 0;
            totalLength += el.length || 0;
            totalVolume += el.volume || 0;
        });

        const formatNumber = (n: number) => n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const formatInt = (n: number) => n.toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 });

        const totalsEl = document.getElementById('q-header-totals');
        if (totalsEl) {
            totalsEl.innerHTML = `
                <span>Elementos: ${formatInt(totalCount)}</span>
                <span>Área: ${formatNumber(totalArea)} m²</span>
                <span>Longitud: ${formatNumber(totalLength)} m</span>
                <span>Volumen: ${formatNumber(totalVolume)} m³</span>
            `;
        }

        if (activeTab === 'detalle') {
            const shownElements = filtered;

            let html = `
                <div style="font-size: 11px; margin-bottom: 6px; font-weight: 600; color: var(--text-med-gray); text-transform: uppercase;">
                    Mostrando ${shownElements.length} elementos filtrados
                </div>
                <table class="q-table">
                    <thead>
                        <tr>
                            <th style="width: 110px;">Estado</th>
                            <th>Clasificación</th>
                            <th>Tipo</th>
                            <th>Categoría</th>
                            <th>Elemento</th>
                            <th>Detalle</th>
                            <th>Material</th>
                            <th>Ubicación</th>
                            <th style="text-align: right;">Área (m²)</th>
                            <th style="text-align: right;">Longitud (m)</th>
                            <th style="text-align: right;">Volumen (m³)</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            if (shownElements.length === 0) {
                html += `<tr><td colspan="11" style="text-align: center; color: var(--text-med-gray); padding: 20px; font-style: italic;">No se encontraron elementos.</td></tr>`;
            } else {
                shownElements.forEach(el => {
                    const st = elementStatuses[el.id] || 'PENDIENTE';
                    const isSelected = selectedElementIds.includes(el.expressID);

                    html += `
                        <tr class="status-row-${st.toLowerCase()} ${isSelected ? 'q-table-row-selected' : ''}" data-id="${el.id}" data-model="${el.modelUUID}">
                            <td class="px-2 py-1">
                                <select class="q-select q-row-status-select" data-id="${el.id}" style="width: 100%;">
                                    <option value="PENDIENTE" ${st === 'PENDIENTE' ? 'selected' : ''}>Pendiente</option>
                                    <option value="PEDIDO" ${st === 'PEDIDO' ? 'selected' : ''}>Pedido</option>
                                    <option value="COMPRADO" ${st === 'COMPRADO' ? 'selected' : ''}>Comprado</option>
                                    <option value="ALMACEN" ${st === 'ALMACEN' ? 'selected' : ''}>Almacén</option>
                                    <option value="INSTALADO" ${st === 'INSTALADO' ? 'selected' : ''}>Instalado</option>
                                </select>
                            </td>
                            <td>${escapeDespieceHtml(el.classification)}</td>
                            <td>${escapeDespieceHtml(el.name)}</td>
                            <td>${escapeDespieceHtml(el.category)}</td>
                            <td>${escapeDespieceHtml(el.name)}</td>
                            <td>${escapeDespieceHtml(el.detail)}</td>
                            <td>${escapeDespieceHtml(el.material)}</td>
                            <td>${escapeDespieceHtml(el.level)}</td>
                            <td style="text-align: right; font-family: monospace;">${el.area > 0 ? el.area.toFixed(2) : '-'}</td>
                            <td style="text-align: right; font-family: monospace;">${el.length > 0 ? el.length.toFixed(2) : '-'}</td>
                            <td style="text-align: right; font-family: monospace; font-weight: bold;">${el.volume > 0 ? el.volume.toFixed(3) : '-'}</td>
                        </tr>
                    `;
                });
            }

            html += `
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;

            contentArea.querySelectorAll('tbody tr[data-id]').forEach(row => {
                row.addEventListener('click', (e: Event) => {
                    const me = e as MouseEvent;
                    if ((e.target as HTMLElement).classList.contains('q-row-status-select')) return;

                    const idStr = row.getAttribute('data-id') || '';
                    const id = parseInt(idStr, 10);

                    if (me.ctrlKey || multiSelectModeActive) {
                        if (selectedElementIds.includes(id)) {
                            selectedElementIds = selectedElementIds.filter(x => x !== id);
                        } else {
                            selectedElementIds.push(id);
                        }
                    } else {
                        if (selectedElementIds.length === 1 && selectedElementIds[0] === id) {
                            selectedElementIds = [];
                        } else {
                            selectedElementIds = [id];
                        }
                    }

                    (window as any).__noraCurrentSelectedIds = new Set(selectedElementIds);
                    const all = extractAllElements();
                    (window as any).__noraCurrentSelectedElements = all.filter(el => selectedElementIds.includes(Number(el.expressID || el.id)));

                    updateSelectedRowsInUI();
                    updateBulkActionBar();
                    highlightSelectionInViewer(all);
                });
            });

            contentArea.querySelectorAll('.q-row-status-select').forEach((sel) => {
                sel.addEventListener('change', (e) => {
                    const id = (e.target as HTMLSelectElement).getAttribute('data-id') || '';
                    const nextSt = (e.target as HTMLSelectElement).value as PurchaseStatus;
                    if (id && nextSt) handleChangeStatus(id, nextSt);
                });
            });

        } else if (activeTab === 'estados') {
            const statusTotals: Record<PurchaseStatus, { count: number; length: number; area: number; volume: number }> = {
                PENDIENTE: { count: 0, length: 0, area: 0, volume: 0 },
                PEDIDO: { count: 0, length: 0, area: 0, volume: 0 },
                COMPRADO: { count: 0, length: 0, area: 0, volume: 0 },
                ALMACEN: { count: 0, length: 0, area: 0, volume: 0 },
                INSTALADO: { count: 0, length: 0, area: 0, volume: 0 }
            };

            let grandTotal = { count: 0, length: 0, area: 0, volume: 0 };

            filtered.forEach(el => {
                const st = elementStatuses[el.id] || 'PENDIENTE';
                if (statusTotals[st]) {
                    statusTotals[st].count++;
                    statusTotals[st].length += el.length;
                    statusTotals[st].area += el.area;
                    statusTotals[st].volume += el.volume;

                    grandTotal.count++;
                    grandTotal.length += el.length;
                    grandTotal.area += el.area;
                    grandTotal.volume += el.volume;
                }
            });

            let html = `
                <table class="q-table">
                    <thead>
                        <tr>
                            <th>Estado de Adquisición</th>
                            <th style="text-align: right;">Cantidad</th>
                            <th style="text-align: right;">Longitud Total (m)</th>
                            <th style="text-align: right;">Área Total (m²)</th>
                            <th style="text-align: right;">Volumen Total (m³)</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            STATUS_ORDER.forEach(st => {
                const vals = statusTotals[st];
                html += `
                    <tr class="status-row-${st.toLowerCase()}" data-status-row="${st}">
                        <td>
                            <span class="status-pill-${st.toLowerCase()}" style="padding: 2px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; text-transform: uppercase;">
                                ${st}
                            </span>
                        </td>
                        <td style="text-align: right; font-weight: bold;">${vals.count}</td>
                        <td style="text-align: right; font-family: monospace;">${vals.length > 0 ? vals.length.toFixed(2) : '-'}</td>
                        <td style="text-align: right; font-family: monospace;">${vals.area > 0 ? vals.area.toFixed(2) : '-'}</td>
                        <td style="text-align: right; font-family: monospace;">${vals.volume > 0 ? vals.volume.toFixed(3) : '-'}</td>
                    </tr>
                `;
            });

            html += `
                <tr style="background: #e2e8f0; font-weight: bold; border-top: 2px solid var(--border-color);">
                    <td>TOTAL GENERAL</td>
                    <td style="text-align: right;">${grandTotal.count}</td>
                    <td style="text-align: right; font-family: monospace;">${grandTotal.length.toFixed(2)}</td>
                    <td style="text-align: right; font-family: monospace;">${grandTotal.area.toFixed(2)}</td>
                    <td style="text-align: right; font-family: monospace;">${grandTotal.volume.toFixed(3)}</td>
                </tr>
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;

            contentArea.querySelectorAll('tbody tr[data-status-row]').forEach(row => {
                row.addEventListener('click', () => {
                    const st = row.getAttribute('data-status-row') || '';
                    const matchElements = filtered.filter(el => (elementStatuses[el.id] || 'PENDIENTE') === st);

                    const map: Record<string, number[]> = {};
                    matchElements.forEach(el => {
                        if (!map[el.modelUUID]) map[el.modelUUID] = [];
                        map[el.modelUUID].push(el.expressID);
                    });

                    const highlighter = components.get(OBF.Highlighter);
                    if (highlighter) {
                        highlighter.highlightByID('select', map as any, true, true);
                    }
                });
            });

        } else if (activeTab === 'historial') {
            let html = `
                <table class="q-table">
                    <thead>
                        <tr>
                            <th>ID Express</th>
                            <th>Nombre</th>
                            <th>Pendiente</th>
                            <th>Pedido</th>
                            <th>Comprado</th>
                            <th>Almacén</th>
                            <th>Instalado</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            if (filtered.length === 0) {
                html += `<tr><td colspan="7" style="text-align: center; color: var(--text-med-gray); padding: 20px;">No hay datos de historial.</td></tr>`;
            } else {
                const maxRows = 200;
                const pageHist = filtered.slice(0, maxRows);

                pageHist.forEach(el => {
                    const hist = elementHistory[el.id] || [];
                    const dates: Record<string, string> = {};
                    hist.forEach(h => {
                        if (h.at) {
                            const d = new Date(h.at);
                            dates[h.status] = d.toLocaleString('es-CO', { hour12: false }).split(',')[0];
                        }
                    });

                    html += `
                        <tr data-id="${el.id}">
                            <td><strong>${el.expressID}</strong></td>
                            <td>${el.name}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #64748b;">${dates.PENDIENTE || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #2563eb;">${dates.PEDIDO || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #d97706;">${dates.COMPRADO || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #7c3aed;">${dates.ALMACEN || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #16a34a;">${dates.INSTALADO || '-'}</td>
                        </tr>
                    `;
                });
            }

            html += `
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;

        } else if (activeTab === 'tuberias') {
            const pipeSummaryMap = new Map<string, { tipo: string; diameter: string; level: string; totalLength: number; statusLength: Record<PurchaseStatus, number>; elements: any[] }>();

            filtered.forEach(el => {
                const includeAsPipe = el.isPipe || (mergeUnionLengthsIntoPipes && el.isUnion);
                if (!includeAsPipe) return;
                if (!(el.length > 0)) return;

                const st = elementStatuses[el.id] || 'PENDIENTE';
                const tipo = el.material && el.material !== 'SIN MATERIAL' && el.material !== '' ? el.material : el.name;
                const diameter = el.diameter || 'SIN DIÁMETRO';
                const level = el.level || 'SIN NIVEL';

                const key = pipeGroupingMode === 'TOTAL'
                    ? `${tipo}||${diameter}`
                    : `${tipo}||${diameter}||${level}`;

                const cur = pipeSummaryMap.get(key) || {
                    tipo,
                    diameter,
                    level,
                    totalLength: 0,
                    statusLength: { PENDIENTE: 0, PEDIDO: 0, COMPRADO: 0, ALMACEN: 0, INSTALADO: 0 },
                    elements: [] as any[]
                };

                cur.totalLength += el.length;
                cur.statusLength[st] += el.length;
                cur.elements.push(el);
                pipeSummaryMap.set(key, cur);
            });

            let html = `
                <table class="q-table">
                    <thead>
                        <tr>
                            <th>Tipo de Tubería</th>
                            <th>Diámetro</th>
                            ${pipeGroupingMode === 'POR_NIVEL' ? '<th>Nivel</th>' : ''}
                            <th style="text-align: right; width: 110px;">Adicional (m)</th>
                            <th style="text-align: right; width: 90px;">Tramos (6m)</th>
                            <th style="text-align: right;">Pendiente</th>
                            <th style="text-align: right;">Pedido</th>
                            <th style="text-align: right;">Comprado</th>
                            <th style="text-align: right;">Almacén</th>
                            <th style="text-align: right;">Instalado</th>
                            <th style="text-align: right; font-weight: bold;">Long. Total (m)</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            if (pipeSummaryMap.size === 0) {
                html += `<tr><td colspan="${pipeGroupingMode === 'POR_NIVEL' ? 11 : 10}" style="text-align: center; color: var(--text-med-gray); padding: 20px;">No hay tuberías con los filtros actuales.</td></tr>`;
            } else {
                Array.from(pipeSummaryMap.entries())
                    .sort((a, b) => a[1].tipo.localeCompare(b[1].tipo) || a[1].diameter.localeCompare(b[1].diameter))
                    .forEach(([groupKey, v]) => {
                        const addition = pipeAdditionsByGroup[groupKey] || 0;
                        const totalLengthWithAdd = v.totalLength + addition;
                        const units = Math.ceil(totalLengthWithAdd / pipeCommercialLength);

                        html += `
                        <tr class="pipe-summary-row" data-key="${groupKey}">
                            <td><strong>${v.tipo}</strong></td>
                            <td>${v.diameter}</td>
                            ${pipeGroupingMode === 'POR_NIVEL' ? `<td>${v.level}</td>` : ''}
                            <td style="text-align: right;">
                                <input type="number" class="q-input-number q-input-addition" data-key="${groupKey}" value="${addition}" min="0" step="1" style="width: 70px;" />
                            </td>
                            <td style="text-align: right; font-weight: bold; color: var(--primary-color);">${units}</td>
                            <td style="text-align: right; color: #64748b; font-family: monospace;">${v.statusLength.PENDIENTE.toFixed(2)}</td>
                            <td style="text-align: right; color: #2563eb; font-family: monospace;">${v.statusLength.PEDIDO.toFixed(2)}</td>
                            <td style="text-align: right; color: #d97706; font-family: monospace;">${v.statusLength.COMPRADO.toFixed(2)}</td>
                            <td style="text-align: right; color: #7c3aed; font-family: monospace;">${v.statusLength.ALMACEN.toFixed(2)}</td>
                            <td style="text-align: right; color: #16a34a; font-family: monospace;">${v.statusLength.INSTALADO.toFixed(2)}</td>
                            <td style="text-align: right; font-weight: 800; font-family: monospace;">${totalLengthWithAdd.toFixed(2)}</td>
                        </tr>
                    `;
                    });
            }

            html += `
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;

            contentArea.querySelectorAll('.pipe-summary-row').forEach(row => {
                row.addEventListener('click', (e) => {
                    if ((e.target as HTMLElement).classList.contains('q-input-addition')) return;

                    const key = row.getAttribute('data-key') || '';
                    const group = pipeSummaryMap.get(key);
                    if (group) {
                        const map: Record<string, number[]> = {};
                        group.elements.forEach(el => {
                            if (!map[el.modelUUID]) map[el.modelUUID] = [];
                            map[el.modelUUID].push(el.expressID);
                        });

                        const highlighter = components.get(OBF.Highlighter);
                        if (highlighter) {
                            highlighter.highlightByID('select', map as any, true, true);
                        }
                    }
                });
            });

            contentArea.querySelectorAll('.q-input-addition').forEach(inp => {
                inp.addEventListener('change', (e) => {
                    const key = (e.target as HTMLInputElement).getAttribute('data-key') || '';
                    const val = Math.max(0, parseFloat((e.target as HTMLInputElement).value) || 0);
                    if (key) handlePipeAdditionChange(key, val);
                });
            });

        } else if (activeTab === 'uniones') {
            const unionSummaryMap = new Map<string, { tipo: string; diameter: string; level: string; count: number; statusCount: Record<PurchaseStatus, number>; elements: any[] }>();

            filtered.forEach(el => {
                if (!el.isUnion) return;

                const st = elementStatuses[el.id] || 'PENDIENTE';
                const tipo = el.material && el.material !== 'SIN MATERIAL' && el.material !== '' ? el.material : el.name;
                const diameter = el.diameter || 'SIN DIÁMETRO';
                const level = el.level || 'SIN NIVEL';

                const key = pipeGroupingMode === 'TOTAL'
                    ? `${tipo}||${diameter}`
                    : `${tipo}||${diameter}||${level}`;

                const cur = unionSummaryMap.get(key) || {
                    tipo,
                    diameter,
                    level,
                    count: 0,
                    statusCount: { PENDIENTE: 0, PEDIDO: 0, COMPRADO: 0, ALMACEN: 0, INSTALADO: 0 },
                    elements: [] as any[]
                };

                cur.count++;
                cur.statusCount[st]++;
                cur.elements.push(el);
                unionSummaryMap.set(key, cur);
            });

            let html = `
                <table class="q-table">
                    <thead>
                        <tr>
                            <th>Unión / Accesorio</th>
                            <th>Diámetro</th>
                            ${pipeGroupingMode === 'POR_NIVEL' ? '<th>Nivel</th>' : ''}
                            <th style="text-align: right; width: 110px;">Adicional (u)</th>
                            <th style="text-align: right;">Pendiente</th>
                            <th style="text-align: right;">Pedido</th>
                            <th style="text-align: right;">Comprado</th>
                            <th style="text-align: right;">Almacén</th>
                            <th style="text-align: right;">Instalado</th>
                            <th style="text-align: right; font-weight: bold;">Cantidad Total</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            if (unionSummaryMap.size === 0) {
                html += `<tr><td colspan="${pipeGroupingMode === 'POR_NIVEL' ? 10 : 9}" style="text-align: center; color: var(--text-med-gray); padding: 20px;">No hay uniones con los filtros actuales.</td></tr>`;
            } else {
                Array.from(unionSummaryMap.entries())
                    .sort((a, b) => a[1].tipo.localeCompare(b[1].tipo) || a[1].diameter.localeCompare(b[1].diameter))
                    .forEach(([groupKey, v]) => {
                        const addition = unionAdditionsByGroup[groupKey] || 0;
                        const totalCountWithAdd = v.count + addition;

                        html += `
                        <tr class="union-summary-row" data-key="${groupKey}">
                            <td><strong>${v.tipo}</strong></td>
                            <td>${v.diameter}</td>
                            ${pipeGroupingMode === 'POR_NIVEL' ? `<td>${v.level}</td>` : ''}
                            <td style="text-align: right;">
                                <input type="number" class="q-input-number q-input-union-addition" data-key="${groupKey}" value="${addition}" min="0" step="1" style="width: 70px;" />
                            </td>
                            <td style="text-align: right; color: #64748b;">${v.statusCount.PENDIENTE}</td>
                            <td style="text-align: right; color: #2563eb;">${v.statusCount.PEDIDO}</td>
                            <td style="text-align: right; color: #d97706;">${v.statusCount.COMPRADO}</td>
                            <td style="text-align: right; color: #7c3aed;">${v.statusCount.ALMACEN}</td>
                            <td style="text-align: right; color: #16a34a;">${v.statusCount.INSTALADO}</td>
                            <td style="text-align: right; font-weight: 800;">${totalCountWithAdd}</td>
                        </tr>
                    `;
                    });
            }

            html += `
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;

            contentArea.querySelectorAll('.union-summary-row').forEach(row => {
                row.addEventListener('click', (e) => {
                    if ((e.target as HTMLElement).classList.contains('q-input-union-addition')) return;

                    const key = row.getAttribute('data-key') || '';
                    const group = unionSummaryMap.get(key);
                    if (group) {
                        const map: Record<string, number[]> = {};
                        group.elements.forEach(el => {
                            if (!map[el.modelUUID]) map[el.modelUUID] = [];
                            map[el.modelUUID].push(el.expressID);
                        });

                        const highlighter = components.get(OBF.Highlighter);
                        if (highlighter) {
                            highlighter.highlightByID('select', map as any, true, true);
                        }
                    }
                });
            });

            contentArea.querySelectorAll('.q-input-union-addition').forEach(inp => {
                inp.addEventListener('change', (e) => {
                    const key = (e.target as HTMLInputElement).getAttribute('data-key') || '';
                    const val = Math.max(0, parseInt((e.target as HTMLInputElement).value, 10) || 0);
                    if (key) handleUnionAdditionChange(key, val);
                });
            });


        } else if (activeTab === 'despiece') {
            // PLAN MAESTRO DE CORTE FIJO Y PERMANENTE:
            // La optimización de corte comercial (#1..#N) representa el cálculo maestro del proyecto para el modelo.
            // Para mantener los números de lámina (#1..#N) y números de corte (#1..#M) fijos y estables,
            // la optimización base no se trunca a 1 sola lámina cuando el usuario hace clic o aísla elementos en 3D
            // (a menos que se seleccione explícitamente el alcance 'Solo Seleccionados').
            const despieceBaseElements = (despieceScope === 'SELECTED')
                ? filtered
                : elements.filter(el => {
                    if (searchQuery.trim() !== '') {
                        const q = searchQuery.toLowerCase();
                        if (!el.id.includes(q) && !(el.name || '').toLowerCase().includes(q)) return false;
                    }
                    if (filterStatus !== 'Todos') {
                        if ((elementStatuses[el.id] || 'PENDIENTE') !== filterStatus) return false;
                    }
                    return true;
                });

            const wallTargetIds = despieceBaseElements
                .filter(el => {
                    const cls = String(el.classification || '').toUpperCase();
                    const cat = String(el.category || '').toUpperCase();
                    return cls.includes('MURO') || cat.includes('WALL') || cat.includes('MURO');
                })
                .map(el => Number(el.expressID || el.id))
                .filter(id => !isNaN(id) && id > 0);
            if (wallTargetIds.length > 0) {
                await prefetchElements3DBounds(wallTargetIds, true);
            }
            const scopeMode = despieceScope === 'SELECTED' ? 'SELECTED' : (despieceScope === 'ALL_WALLS' ? 'ALL_WALLS' : 'ALL_MODULAR');
            const modularPieces = extractModularWallPieces(despieceBaseElements, despieceScope === 'SELECTED', selectedElementIds, scopeMode, getElement3DBounds);

            if (modularPieces.length === 0) {
                contentArea.innerHTML = `
                    <div style="text-align: center; color: var(--text-med-gray); padding: 40px; font-style: italic; background: white; border: 1px solid var(--border-color); border-radius: 8px;">
                        <i class="fa-solid fa-shapes" style="font-size: 24px; color: var(--primary-color); margin-bottom: 8px; display: block;"></i>
                        No se encontraron muros con el parámetro <strong>MODULAR en true</strong> con los filtros actuales.<br>
                        ${despieceScope === 'SELECTED' ? 'Selecciona uno o más muros modulares en el visor 3D o cambia el Alcance a "Todos los Muros Modulares".' : 'Asegúrate de que los muros tengan MODULAR=true en sus propiedades.'}
                    </div>
                `;
            } else {
                const materials = Array.from(new Set(modularPieces.map(p => p.material))).sort();
                let activePieces = modularPieces;
                if (despieceSelectedMaterial !== 'TODOS' && materials.includes(despieceSelectedMaterial)) {
                    activePieces = modularPieces.filter(p => p.material === despieceSelectedMaterial);
                }

                const despieceCacheKey = `${activePieces.length}::${commercialSheetW}x${commercialSheetH}::k${sawKerfMm}::t${sheetTrimMm}::r${allowPieceRotation ? 1 : 0}::m${despieceSelectedMaterial}::s${despieceScope}::${activePieces.map(p => `${p.id}_${p.width}x${p.height}`).join(',')}`;

                let cutSheets: CutSheet[];
                if (despieceCacheKey === cachedDespieceKey && cachedDespieceCutSheets.length > 0) {
                    cutSheets = cachedDespieceCutSheets;
                } else {
                    cutSheets = optimizeSheetCutting(
                        activePieces,
                        commercialSheetW,
                        commercialSheetH,
                        sawKerfMm,
                        sheetTrimMm,
                        allowPieceRotation
                    );
                    cachedDespieceKey = despieceCacheKey;
                    cachedDespieceCutSheets = cutSheets;
                }

                currentCutSheets = cutSheets;

                if (despieceActiveSheet3D !== 'ALL' && !cutSheets.some(s => String(s.sheetIndex) === despieceActiveSheet3D)) {
                    despieceActiveSheet3D = 'ALL';
                }

                // Sincronizar selector de láminas en la barra superior
                const sheet3dSelect = qPanel.querySelector('#q-despiece-sheet-3d-filter') as HTMLSelectElement | null;
                if (sheet3dSelect) {
                    sheet3dSelect.innerHTML = `
                        <option value="ALL" ${despieceActiveSheet3D === 'ALL' ? 'selected' : ''}>🌐 Todas las Láminas (${cutSheets.length})</option>
                        ${cutSheets.map(s => `<option value="${s.sheetIndex}" ${despieceActiveSheet3D === String(s.sheetIndex) ? 'selected' : ''}>📄 Lámina #${s.sheetIndex} (${s.placedPieces.length} cortes)</option>`).join('')}
                    `;
                }

                const totalSheets = cutSheets.length;
                const totalPiecesCount = cutSheets.reduce((sum, s) => sum + s.placedPieces.length, 0);
                const totalSheetsArea = cutSheets.reduce((sum, s) => sum + s.sheetAreaM2, 0);
                const totalUsedArea = cutSheets.reduce((sum, s) => sum + s.usedAreaM2, 0);
                const totalWasteAreaNum = Math.max(0, totalSheetsArea - totalUsedArea);
                const effRatio = totalSheetsArea > 0 ? Math.min(100, (totalUsedArea / totalSheetsArea) * 100) : 0;
                const wasteRatio = totalSheetsArea > 0 ? Math.max(0, 100 - effRatio) : 0;
                const globalEfficiency = effRatio.toFixed(1);
                const globalWaste = wasteRatio.toFixed(1);
                const globalWasteArea = totalWasteAreaNum.toFixed(2);

                let filteredSheets = cutSheets;
                if (despieceActiveSheet3D !== 'ALL') {
                    filteredSheets = cutSheets.filter(s => String(s.sheetIndex) === despieceActiveSheet3D);
                } else if (selectedElementIds.length > 0 && despieceScope !== 'SELECTED') {
                    // Si el usuario seleccionó uno o más muros en el visor 3D, filtramos la vista
                    // para mostrar únicamente las láminas maestras donde se ubican esos muros,
                    // PRESERVANDO FIJOS sus números de lámina (ej: Lámina #14) y de corte (ej: Corte #50).
                    const selSet = new Set(selectedElementIds.map(Number));
                    const matchingSheets = cutSheets.filter(s =>
                        s.placedPieces.some(p => selSet.has(Number(p.piece.expressID || p.piece.id)))
                    );
                    if (matchingSheets.length > 0) {
                        filteredSheets = matchingSheets;
                    }
                }

                const gridLayoutClass = despieceGridCols === 'single'
                    ? 'single-col'
                    : (filteredSheets.length === 1 ? 'one-sheet' : (filteredSheets.length === 2 ? 'two-sheets' : 'multi-sheets'));

                let html = `
                    <div class="q-despiece-container q-despiece-print-area">
                        <div class="q-despiece-summary-header">
                            <div class="q-despiece-title">
                                <i class="fa-solid fa-layer-group"></i> Optimización de Despiece Comercial (2D Nesting)
                                ${despieceActiveSheet3D !== 'ALL' ? `
                                    <button type="button" id="q-btn-reset-sheet-3d" class="q-btn-xs" style="margin-left: 12px; background: #3b82f6; color: white; border: none; border-radius: 4px; cursor: pointer; padding: 4px 10px; font-weight: bold; font-size: 11px;">
                                        <i class="fa-solid fa-layer-group"></i> Mostrando solo Lámina #${escapeDespieceHtml(despieceActiveSheet3D)} &bull; Ver Todas (${cutSheets.length})
                                    </button>
                                ` : (selectedElementIds.length > 0 && despieceScope !== 'SELECTED' && filteredSheets.length < cutSheets.length ? `
                                    <button type="button" id="q-btn-reset-sel-despiece" class="q-btn-xs" style="margin-left: 12px; background: #8b5cf6; color: white; border: none; border-radius: 4px; cursor: pointer; padding: 4px 10px; font-weight: bold; font-size: 11px;">
                                        <i class="fa-solid fa-filter"></i> Mostrando ${filteredSheets.length} de ${cutSheets.length} láminas con muros seleccionados &bull; Ver Todas
                                    </button>
                                ` : '')}
                                ${materials.length > 1 ? `
                                    <select id="q-despiece-material-filter" class="q-select" style="margin-left: 14px; font-weight: normal; text-transform: none;">
                                        <option value="TODOS" ${despieceSelectedMaterial === 'TODOS' ? 'selected' : ''}>Todos los Materiales (${modularPieces.length} muros)</option>
                                        ${materials.map(m => `<option value="${escapeDespieceHtml(m)}" ${despieceSelectedMaterial === m ? 'selected' : ''}>${escapeDespieceHtml(m)} (${modularPieces.filter(p => p.material === m).length} muros)</option>`).join('')}
                                    </select>
                                ` : ''}
                            </div>
                            <div class="q-despiece-stats">
                                <div class="q-despiece-stat-box">
                                    <span class="q-despiece-stat-label">Láminas Requeridas</span>
                                    <span class="q-despiece-stat-val" style="color: var(--primary-color);">${totalSheets} ${totalSheets === 1 ? 'lámina' : 'láminas'}</span>
                                </div>
                                <div class="q-despiece-stat-box">
                                    <span class="q-despiece-stat-label">Cortes / Piezas</span>
                                    <span class="q-despiece-stat-val">${totalPiecesCount}</span>
                                </div>
                                <div class="q-despiece-stat-box">
                                    <span class="q-despiece-stat-label">Área Muros</span>
                                    <span class="q-despiece-stat-val">${totalUsedArea.toFixed(2)} m²</span>
                                </div>
                                <div class="q-despiece-stat-box">
                                    <span class="q-despiece-stat-label">Área Láminas</span>
                                    <span class="q-despiece-stat-val">${totalSheetsArea.toFixed(2)} m²</span>
                                </div>
                                <div class="q-despiece-stat-box">
                                    <span class="q-despiece-stat-label">Aprovechamiento</span>
                                    <span class="q-despiece-stat-val efficiency">${globalEfficiency}%</span>
                                </div>
                                <div class="q-despiece-stat-box">
                                    <span class="q-despiece-stat-label">Desperdicio / Merma</span>
                                    <span class="q-despiece-stat-val waste">${globalWaste}% (${globalWasteArea} m²)</span>
                                </div>
                            </div>
                        </div>

                        <div class="q-despiece-grid ${gridLayoutClass}">
                            ${filteredSheets.map(sheet => `
                                <div class="q-despiece-sheet-card" data-sheet-index="${sheet.sheetIndex}">
                                    <div class="q-despiece-sheet-header">
                                        <div class="q-despiece-sheet-title">
                                            <i class="fa-solid fa-sheet-plastic" style="color: var(--primary-color);"></i>
                                            Lámina #${sheet.sheetIndex} &bull; ${escapeDespieceHtml(sheet.material || "Tablero Comercial")} (${(sheet.sheetWidth / 1000).toFixed(2)} &times; ${(sheet.sheetHeight / 1000).toFixed(2)} m)
                                        </div>
                                        <div class="q-despiece-sheet-badges">
                                            <span class="q-despiece-badge green" title="Área aprovechada en cortes">
                                                ✓ ${sheet.efficiencyPercent}% Usado
                                            </span>
                                            <span class="q-despiece-badge orange" title="Área de retazo sobrante">
                                                ${sheet.wastePercent}% Sobrante (${sheet.wasteAreaM2} m²)
                                            </span>
                                            <span class="q-despiece-badge blue">
                                                ${sheet.placedPieces.length} ${sheet.placedPieces.length === 1 ? 'corte' : 'cortes'}
                                            </span>
                                        </div>
                                        <div class="q-sheet-action-btns">
                                            <button type="button" class="q-btn-sheet-action q-btn-sheet-expand" data-sheet-index="${sheet.sheetIndex}" title="Maximizar Lámina (Ver en Grande)">
                                                <i class="fa-solid fa-maximize"></i> Ampliar
                                            </button>
                                            <button type="button" class="q-btn-sheet-action q-btn-sheet-3d ${despieceActiveSheet3D === String(sheet.sheetIndex) ? 'active' : ''}" data-sheet-index="${sheet.sheetIndex}" title="Aislar y ver esta lámina en 3D">
                                                <i class="fa-solid fa-cube"></i> Ver en 3D
                                            </button>
                                        </div>
                                    </div>

                                    <div class="q-despiece-canvas-container">
                                        ${generateSheetSvg(sheet)}
                                    </div>

                                    <div class="q-despiece-sheet-table">
                                        <table class="q-despiece-table">
                                            <thead>
                                                <tr>
                                                    <th>Corte</th>
                                                    <th>Tag / ID</th>
                                                    <th>Nombre Muro</th>
                                                    <th style="text-align: right;">Medidas (m)</th>
                                                    <th style="text-align: center;">Giro</th>
                                                    <th style="text-align: right;">Área (m²)</th>
                                                    <th>Nivel</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                ${sheet.placedPieces.map(p => `
                                                    <tr class="q-despiece-row" data-id="${escapeDespieceHtml(p.piece.expressID || p.piece.id)}">
                                                        <td>
                                                            <span style="display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: ${p.color}; margin-right: 4px; vertical-align: middle;"></span>
                                                            <strong>#${p.orderIndex}</strong>
                                                        </td>
                                                        <td style="font-family: monospace; font-weight: bold;">
                                                            ${escapeDespieceHtml(p.piece.tag)}${p.piece.isSplit ? ` <span style="font-size: 10px; color: #f59e0b; background: rgba(245, 158, 11, 0.15); padding: 1px 4px; border-radius: 3px;" title="Muro modular seccionado en módulos para optimizar el tablero">[P${p.piece.partIndex || 1}/${p.piece.totalParts || 2}]</span>` : ''}
                                                        </td>
                                                        <td title="${escapeDespieceHtml(p.piece.name)}">
                                                            ${escapeDespieceHtml(p.piece.nombreIntegrado)}${getPieceShapeBadgeHtml(p.piece)}
                                                        </td>
                                                        <td style="text-align: right; font-family: monospace; font-weight: bold; color: var(--primary-color);">${(p.w / 1000).toFixed(2)} &times; ${(p.h / 1000).toFixed(2)} m</td>
                                                        <td style="text-align: center;">${p.rotated ? '<span style="color: #6366f1; font-weight: bold;" title="Rotado 90°">⟳ 90°</span>' : '<span style="color: #94a3b8;">-</span>'}</td>
                                                        <td style="text-align: right; font-family: monospace;">${p.piece.areaM2 != null ? Number(p.piece.areaM2).toFixed(3) : ((p.w * p.h) / 1000000).toFixed(3)}</td>
                                                        <td>${escapeDespieceHtml(p.piece.level)}</td>
                                                    </tr>
                                                `).join('')}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;

                contentArea.innerHTML = html;

                contentArea.querySelector('#q-btn-reset-sheet-3d')?.addEventListener('click', () => {
                    despieceActiveSheet3D = 'ALL';
                    applyDespieceColorization(cutSheets, 'ALL');
                    renderToolbar(elements);
                    renderTableData(elements);
                });
                contentArea.querySelector('#q-btn-reset-sel-despiece')?.addEventListener('click', () => {
                    selectedElementIds = [];
                    (window as any).__noraCurrentSelectedIds = new Set();
                    (window as any).__noraCurrentSelectedElements = [];
                    const hl = components.get(OBF.Highlighter);
                    if (hl) {
                        try { hl.clear('select'); } catch (_) {}
                    }
                    renderTableData(elements);
                });
                contentArea.querySelector('#q-despiece-material-filter')?.addEventListener('change', (e) => {
                    despieceSelectedMaterial = (e.target as HTMLSelectElement).value;
                    renderTableData(elements);
                });

                // Botones para ampliar lámina
                contentArea.querySelectorAll('.q-btn-sheet-expand').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const sIdx = parseInt((btn as HTMLElement).getAttribute('data-sheet-index') || '1', 10);
                        openSheetModal(sIdx, cutSheets);
                    });
                });

                // Botones para aislar lámina en 3D
                contentArea.querySelectorAll('.q-btn-sheet-3d').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const sIdx = (btn as HTMLElement).getAttribute('data-sheet-index') || 'ALL';
                        if (despieceActiveSheet3D === sIdx) {
                            despieceActiveSheet3D = 'ALL';
                        } else {
                            despieceActiveSheet3D = sIdx;
                        }
                        applyDespieceColorization(cutSheets, despieceActiveSheet3D);
                        renderToolbar(elements);
                        renderTableData(elements);
                    });
                });

                // Aplicar coloreado 3D automáticamente si está habilitado
                if (despieceColors3DEnabled) {
                    applyDespieceColorization(cutSheets, despieceActiveSheet3D);
                }

                contentArea.querySelectorAll('.q-despiece-piece-group, .q-despiece-row').forEach(el => {
                    el.addEventListener('click', () => {
                        const idStr = el.getAttribute('data-id');
                        if (!idStr) return;
                        const numId = parseInt(idStr, 10);
                        if (isNaN(numId)) return;

                        try {
                            if (typeof (window as any).highlightElementById === 'function') {
                                (window as any).highlightElementById(numId);
                            } else if (highlighter) {
                                highlighter.highlightByID('select', [numId]);
                            }
                        } catch (err) {
                            console.warn('No se pudo enfocar en 3D:', err);
                        }
                    });
                });
            }
        } else if (activeTab === 'cortes') {
            const pipeCutPlans = generatePipeCutPlans(filtered);
            const totalPiecesCount = pipeCutPlans.reduce((sum, p) => sum + p.pieces.length, 0);
            const totalTubesCount = pipeCutPlans.reduce((sum, p) => sum + p.actualUnits, 0);
            const totalLengthSum = pipeCutPlans.reduce((sum, p) => sum + p.totalLength, 0);
            const totalWasteSum = pipeCutPlans.reduce((sum, p) => sum + p.totalWaste, 0);

            let html = '';

            if (pipeCutPlans.length > 0) {
                const allExpanded = pipeCutPlans.every(p => expandedCortesGroups[p.groupKey] !== false);
                html += `
                    <div class="q-cortes-summary-header">
                        <div class="q-cortes-title">
                            Total General de Cortes
                            <button type="button" id="q-btn-expand-all" class="q-btn-xs" style="margin-left: 12px;">
                                ${allExpanded ? 'Recoger Todos' : 'Expandir Todos'}
                            </button>
                        </div>
                        <div class="q-cortes-stats">
                            <span class="q-stat-col">
                                <span class="q-stat-label">Tramos Totales</span>
                                <span class="q-stat-val">${totalPiecesCount}</span>
                            </span>
                            <span class="q-stat-col">
                                <span class="q-stat-label">Tubos Totales</span>
                                <span class="q-stat-val">${totalTubesCount}</span>
                            </span>
                            <span class="q-stat-col">
                                <span class="q-stat-label">Longitud Total</span>
                                <span class="q-stat-val">${totalLengthSum.toFixed(2)} m</span>
                            </span>
                            <span class="q-stat-col">
                                <span class="q-stat-label">Sobrante Total</span>
                                <span class="q-stat-val">${totalWasteSum.toFixed(2)} m</span>
                            </span>
                        </div>
                    </div>
                    <div class="q-cortes-cards-container">
                `;

                pipeCutPlans.forEach(plan => {
                    const isExpanded = expandedCortesGroups[plan.groupKey] !== false;
                    html += `
                        <div class="q-cortes-card" data-key="${plan.groupKey}">
                            <div class="q-cortes-card-header" data-key="${plan.groupKey}">
                                <div class="q-cortes-card-header-left">
                                    <span class="q-expand-arrow ${isExpanded ? 'expanded' : ''}">
                                        <i class="fa-solid fa-chevron-right"></i>
                                    </span>
                                    <div>
                                        <div class="q-cortes-card-title">${plan.tipo}</div>
                                        <div class="q-cortes-card-subtitle">Diámetro: ${plan.diameter}</div>
                                    </div>
                                </div>
                                <div class="q-cortes-card-header-right">
                                    <span>Tramos: ${plan.pieces.length}</span>
                                    <span>Tubos: ${plan.actualUnits}</span>
                                    <span>Longitud: ${plan.totalLength.toFixed(2)} m</span>
                                    <span style="color: var(--primary-color);">Sobrante: ${plan.totalWaste.toFixed(2)} m</span>
                                </div>
                            </div>
                            ${isExpanded ? `
                                <div class="q-cortes-card-details">
                                    <div class="q-cortes-details-meta">
                                        <span>Mínimo teórico: ${plan.minimumUnits} tubos</span>
                                        <span>Plan actual: ${plan.actualUnits} tubos</span>
                                    </div>
                                    <div class="q-cortes-table-wrapper">
                                        <table class="q-table q-cortes-table">
                                            <thead>
                                                <tr>
                                                    <th>Tubo</th>
                                                    <th style="text-align: right;">Tramos</th>
                                                    <th>Cortes</th>
                                                    <th style="text-align: right;">Usado (m)</th>
                                                    <th style="text-align: right;">Sobrante (m)</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                ${plan.tubes.map(tube => `
                                                    <tr>
                                                        <td><strong>Tubo ${tube.tubeNumber}</strong></td>
                                                        <td style="text-align: right; font-family: monospace;">${tube.pieces.length}</td>
                                                        <td style="font-family: monospace;">${tube.pieces.map(piece => piece.length.toFixed(2)).join(' + ')}</td>
                                                        <td style="text-align: right; font-family: monospace;">${tube.usedLength.toFixed(2)} m</td>
                                                        <td style="text-align: right; font-weight: bold; font-family: monospace;">${tube.waste.toFixed(2)} m</td>
                                                    </tr>
                                                `).join('')}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            ` : ''}
                        </div>
                    `;
                });

                html += `</div>`;
            } else {
                html += `
                    <div style="text-align: center; color: var(--text-med-gray); padding: 40px; font-style: italic; background: white; border: 1px solid var(--border-color); border-radius: 8px;">
                        No hay tramos de tubería aptos para generar un plan de cortes con los filtros actuales.
                    </div>
                `;
            }

            contentArea.innerHTML = html;

            const expandAllBtn = contentArea.querySelector('#q-btn-expand-all');
            expandAllBtn?.addEventListener('click', () => {
                const allExpanded = pipeCutPlans.every(p => expandedCortesGroups[p.groupKey] !== false);
                pipeCutPlans.forEach(p => {
                    expandedCortesGroups[p.groupKey] = !allExpanded;
                });
                renderTableData(elements);
            });

            contentArea.querySelectorAll('.q-cortes-card-header').forEach(header => {
                header.addEventListener('click', () => {
                    const key = header.getAttribute('data-key') || '';
                    expandedCortesGroups[key] = expandedCortesGroups[key] === false;
                    renderTableData(elements);
                });
            });
        }
    }

    function exportCurrentTabToCsv() {
        const elements = extractAllElements();
        let csvContent = '';
        let filename = `cantidades_${activeTab}.csv`;

        let filtered = elements;
        if (searchQuery.trim() !== '') {
            const q = searchQuery.toLowerCase();
            filtered = filtered.filter(e => e.id.includes(q) || e.name.toLowerCase().includes(q));
        }
        if (filterClassification !== 'Todos') {
            filtered = filtered.filter(e => e.classification === filterClassification);
        }
        if (filterLevel !== 'Todos') {
            filtered = filtered.filter(e => e.level === filterLevel);
        }
        if (filterStatus !== 'Todos') {
            filtered = filtered.filter(e => (elementStatuses[e.id] || 'PENDIENTE') === filterStatus);
        }
        if (filterDiameter !== 'Todos') {
            filtered = filtered.filter(e => e.diameter === filterDiameter);
        }

        const escapeCsvValue = (val: any) => {
            const str = val === undefined || val === null ? '' : String(val);
            if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
                return `"${str.replace(/"/g, '""')}"`;
            }
            return str;
        };

        if (activeTab === 'detalle') {
            const headers = ['Estado', 'ID Express', 'Nombre', 'Clasificacion', 'Nivel', 'Material', 'Medicion'];
            csvContent += headers.join(',') + '\r\n';
            filtered.forEach(el => {
                const st = elementStatuses[el.id] || 'PENDIENTE';
                let measurement = '-';
                if (el.length > 0) measurement = `${el.length.toFixed(2)} m`;
                else if (el.area > 0) measurement = `${el.area.toFixed(2)} m²`;
                else if (el.volume > 0) measurement = `${el.volume.toFixed(3)} m³`;

                const row = [st, el.expressID, el.name, el.classification, el.level, el.material, measurement];
                csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
            });
        } else if (activeTab === 'estados') {
            const headers = ['Estado de Adquisicion', 'Cantidad', 'Longitud Total (m)', 'Area Total (m2)', 'Volumen Total (m3)'];
            csvContent += headers.join(',') + '\r\n';

            const statusTotals: Record<PurchaseStatus, { count: number; length: number; area: number; volume: number }> = {
                PENDIENTE: { count: 0, length: 0, area: 0, volume: 0 },
                PEDIDO: { count: 0, length: 0, area: 0, volume: 0 },
                COMPRADO: { count: 0, length: 0, area: 0, volume: 0 },
                ALMACEN: { count: 0, length: 0, area: 0, volume: 0 },
                INSTALADO: { count: 0, length: 0, area: 0, volume: 0 }
            };
            let grandTotal = { count: 0, length: 0, area: 0, volume: 0 };

            filtered.forEach(el => {
                const st = elementStatuses[el.id] || 'PENDIENTE';
                if (statusTotals[st]) {
                    statusTotals[st].count++;
                    statusTotals[st].length += el.length;
                    statusTotals[st].area += el.area;
                    statusTotals[st].volume += el.volume;

                    grandTotal.count++;
                    grandTotal.length += el.length;
                    grandTotal.area += el.area;
                    grandTotal.volume += el.volume;
                }
            });

            STATUS_ORDER.forEach(st => {
                const vals = statusTotals[st];
                const row = [
                    st,
                    vals.count,
                    vals.length > 0 ? vals.length.toFixed(2) : '0.00',
                    vals.area > 0 ? vals.area.toFixed(2) : '0.00',
                    vals.volume > 0 ? vals.volume.toFixed(3) : '0.000'
                ];
                csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
            });
            const totalRow = [
                'TOTAL GENERAL',
                grandTotal.count,
                grandTotal.length.toFixed(2),
                grandTotal.area.toFixed(2),
                grandTotal.volume.toFixed(3)
            ];
            csvContent += totalRow.map(escapeCsvValue).join(',') + '\r\n';

        } else if (activeTab === 'historial') {
            const headers = ['ID Express', 'Nombre', 'Pendiente', 'Pedido', 'Comprado', 'Almacen', 'Instalado'];
            csvContent += headers.join(',') + '\r\n';

            filtered.forEach(el => {
                const hist = elementHistory[el.id] || [];
                const dates: Record<string, string> = {};
                hist.forEach(h => {
                    if (h.at) {
                        const d = new Date(h.at);
                        dates[h.status] = d.toLocaleString('es-CO', { hour12: false });
                    }
                });
                const row = [
                    el.expressID,
                    el.name,
                    dates.PENDIENTE || '',
                    dates.PEDIDO || '',
                    dates.COMPRADO || '',
                    dates.ALMACEN || '',
                    dates.INSTALADO || ''
                ];
                csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
            });
        } else if (activeTab === 'tuberias') {
            const headers = [
                'Tipo de Tuberia',
                'Diametro',
                ...(pipeGroupingMode === 'POR_NIVEL' ? ['Nivel'] : []),
                'Adicional (m)',
                'Tramos (6m)',
                'Pendiente (m)',
                'Pedido (m)',
                'Comprado (m)',
                'Almacen (m)',
                'Instalado (m)',
                'Long. Total (m)'
            ];
            csvContent += headers.join(',') + '\r\n';

            const pipeSummaryMap = new Map<string, { tipo: string; diameter: string; level: string; totalLength: number; statusLength: Record<PurchaseStatus, number> }>();
            filtered.forEach(el => {
                const includeAsPipe = el.isPipe || (mergeUnionLengthsIntoPipes && el.isUnion);
                if (!includeAsPipe) return;
                if (!(el.length > 0)) return;

                const st = elementStatuses[el.id] || 'PENDIENTE';
                const tipo = el.material && el.material !== 'SIN MATERIAL' && el.material !== '' ? el.material : el.name;
                const diameter = el.diameter || 'SIN DIÁMETRO';
                const level = el.level || 'SIN NIVEL';

                const key = pipeGroupingMode === 'TOTAL'
                    ? `${tipo}||${diameter}`
                    : `${tipo}||${diameter}||${level}`;

                const cur = pipeSummaryMap.get(key) || {
                    tipo,
                    diameter,
                    level,
                    totalLength: 0,
                    statusLength: { PENDIENTE: 0, PEDIDO: 0, COMPRADO: 0, ALMACEN: 0, INSTALADO: 0 }
                };
                cur.totalLength += el.length;
                cur.statusLength[st] += el.length;
                pipeSummaryMap.set(key, cur);
            });

            Array.from(pipeSummaryMap.entries())
                .sort((a, b) => a[1].tipo.localeCompare(b[1].tipo) || a[1].diameter.localeCompare(b[1].diameter))
                .forEach(([groupKey, v]) => {
                    const addition = pipeAdditionsByGroup[groupKey] || 0;
                    const totalLengthWithAdd = v.totalLength + addition;
                    const units = Math.ceil(totalLengthWithAdd / pipeCommercialLength);

                    const row = [
                        v.tipo,
                        v.diameter,
                        ...(pipeGroupingMode === 'POR_NIVEL' ? [v.level] : []),
                        addition,
                        units,
                        v.statusLength.PENDIENTE.toFixed(2),
                        v.statusLength.PEDIDO.toFixed(2),
                        v.statusLength.COMPRADO.toFixed(2),
                        v.statusLength.ALMACEN.toFixed(2),
                        v.statusLength.INSTALADO.toFixed(2),
                        totalLengthWithAdd.toFixed(2)
                    ];
                    csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                });
        } else if (activeTab === 'uniones') {
            const headers = [
                'Union / Accesorio',
                'Diametro',
                ...(pipeGroupingMode === 'POR_NIVEL' ? ['Nivel'] : []),
                'Adicional (u)',
                'Pendiente',
                'Pedido',
                'Comprado',
                'Almacen',
                'Instalado',
                'Cantidad Total'
            ];
            csvContent += headers.join(',') + '\r\n';

            const unionSummaryMap = new Map<string, { tipo: string; diameter: string; level: string; count: number; statusCount: Record<PurchaseStatus, number> }>();
            filtered.forEach(el => {
                if (!el.isUnion) return;

                const st = elementStatuses[el.id] || 'PENDIENTE';
                const tipo = el.material && el.material !== 'SIN MATERIAL' && el.material !== '' ? el.material : el.name;
                const diameter = el.diameter || 'SIN DIÁMETRO';
                const level = el.level || 'SIN NIVEL';

                const key = pipeGroupingMode === 'TOTAL'
                    ? `${tipo}||${diameter}`
                    : `${tipo}||${diameter}||${level}`;

                const cur = unionSummaryMap.get(key) || {
                    tipo,
                    diameter,
                    level,
                    count: 0,
                    statusCount: { PENDIENTE: 0, PEDIDO: 0, COMPRADO: 0, ALMACEN: 0, INSTALADO: 0 }
                };
                cur.count++;
                cur.statusCount[st]++;
                unionSummaryMap.set(key, cur);
            });

            Array.from(unionSummaryMap.entries())
                .sort((a, b) => a[1].tipo.localeCompare(b[1].tipo) || a[1].diameter.localeCompare(b[1].diameter))
                .forEach(([groupKey, v]) => {
                    const addition = unionAdditionsByGroup[groupKey] || 0;
                    const totalCountWithAdd = v.count + addition;

                    const row = [
                        v.tipo,
                        v.diameter,
                        ...(pipeGroupingMode === 'POR_NIVEL' ? [v.level] : []),
                        addition,
                        v.statusCount.PENDIENTE,
                        v.statusCount.PEDIDO,
                        v.statusCount.COMPRADO,
                        v.statusCount.ALMACEN,
                        v.statusCount.INSTALADO,
                        totalCountWithAdd
                    ];
                    csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                });
        } else if (activeTab === 'cortes') {
            filename = `cantidades_plan_de_cortes.csv`;
            const headers = ['Tipo de Tuberia', 'Diametro', 'Nivel/Grupo', 'Tubo Nro', 'Tramos', 'Cortes', 'Usado (m)', 'Sobrante (m)'];
            csvContent += headers.join(',') + '\r\n';

            const pipeCutPlans = generatePipeCutPlans(filtered);
            pipeCutPlans.forEach(plan => {
                const parts = plan.groupKey.split('||');
                const level = parts.length > 2 ? parts[2] : 'General';
                plan.tubes.forEach(tube => {
                    const row = [
                        plan.tipo,
                        plan.diameter,
                        level,
                        `Tubo ${tube.tubeNumber}`,
                        tube.pieces.length,
                        tube.pieces.map(piece => piece.length.toFixed(2)).join(' + '),
                        tube.usedLength.toFixed(2),
                        tube.waste.toFixed(2)
                    ];
                    csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                });
            });
        } else if (activeTab === 'despiece') {
            filename = 'despiece_laminas_modulares.csv';
            const headers = ['Lamina Nro', 'Material', 'Espesor (mm)', 'Tamano Lamina (m)', 'Pieza Nro', 'ID Elemento', 'Tag Revit', 'Nombre Muro', 'Largo Corte (m)', 'Ancho Corte (m)', 'Rotado', 'Area (m2)', 'Nivel'];
            csvContent += headers.join(',') + '\r\n';

            const scopeMode = despieceScope === 'SELECTED' ? 'SELECTED' : (despieceScope === 'ALL_WALLS' ? 'ALL_WALLS' : 'ALL_MODULAR');
            const pieces = extractModularWallPieces(filtered, despieceScope === 'SELECTED', selectedElementIds, scopeMode, getElement3DBounds);
            const sheets = optimizeSheetCutting(pieces, commercialSheetW, commercialSheetH, sawKerfMm, sheetTrimMm, allowPieceRotation);

            sheets.forEach(sheet => {
                sheet.placedPieces.forEach(p => {
                    const row = [
                        `Lamina ${sheet.sheetIndex}`,
                        sheet.material,
                        sheet.thicknessMm,
                        `${sheet.sheetWidth}x${sheet.sheetHeight}`,
                        `#${p.orderIndex}`,
                        p.piece.id,
                        p.piece.tag,
                        p.piece.name,
                        Math.round(p.w),
                        Math.round(p.h),
                        p.rotated ? 'SI' : 'NO',
                        p.piece.areaM2,
                        p.piece.level
                    ];
                    csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                });
            });
        }

        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        if (link.download !== undefined) {
            const url = URL.createObjectURL(blob);
            link.setAttribute('href', url);
            link.setAttribute('download', filename);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    }

    if (csvBtn) {
        csvBtn.addEventListener('click', () => {
            exportCurrentTabToCsv();
        });
    }

    (window as any).refreshQuantitiesUI = renderQuantitiesContent;
}

function initStatusPanel() {
    const panel = document.getElementById('status-panel');
    const toggleBtn = document.getElementById('status-toggle');
    const resizer = document.getElementById('status-resizer');
    const closeBtn = document.getElementById('btn-s-close');
    const csvBtn = document.getElementById('btn-s-csv');
    const contentArea = document.getElementById('status-content-area');

    if (!panel || !toggleBtn) return;
    const sPanel = panel;

    // Default configuration and keys
    const DEFAULT_STATUS_SHEET_ID = '1GSaNTuafarE8l7VFlJNLJcu0GIXaNUS-VDwJ9UB9038';
    const DEFAULT_STATUS_SHEET_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwz1XYlqzxUCLLsTeXsxW7uNzRiqRhT82OC_Y1dSt4iOvaWNFpAPWAZc74UE28iiwI/exec';

    const STATUS_SHEET_ID = String(currentParams.get('statusSheetId') || DEFAULT_STATUS_SHEET_ID).trim();
    const STATUS_SHEET_SCRIPT_URL = String(
        currentParams.get('statusScriptUrl') || currentParams.get('driveScriptUrl') || DEFAULT_STATUS_SHEET_SCRIPT_URL
    ).trim();

    const STATUS_PROJECT_KEY = PROJECT_RUNTIME_KEY;

    // Status states
    type ConstructionStatus = 'NINGUNO' | 'EN PROGRESO' | 'PARA INSPECCIÓN' | 'APROBADO' | 'CERRADO' | 'RECHAZADO';
    const STATUS_ORDER: ConstructionStatus[] = [
        'NINGUNO',
        'EN PROGRESO',
        'PARA INSPECCIÓN',
        'APROBADO',
        'CERRADO',
        'RECHAZADO'
    ];

    const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
    const modelNameLower = firstModelName.toLowerCase();

    const elementStatusesLsKey = `status:${STATUS_PROJECT_KEY}:statuses:${modelNameLower}`;
    const elementHistoryLsKey = `status:${STATUS_PROJECT_KEY}:history:${modelNameLower}`;
    const remoteQueueLsKey = `status:${STATUS_PROJECT_KEY}:queue:${modelNameLower}`;
    const elementPartialsLsKey = `status:${STATUS_PROJECT_KEY}:partials:${modelNameLower}`;

    // Helper functions for reading/writing storage
    const readStorageJson = <T,>(key: string, defaultValue: T): T => {
        try {
            const raw = localStorage.getItem(key);
            if (raw) return JSON.parse(raw) as T;
        } catch (e) {
            console.error(`Error reading key ${key} from localStorage:`, e);
        }
        return defaultValue;
    };

    const writeStorageJson = <T,>(key: string, value: T): void => {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (e) {
            console.error(`Error writing key ${key} to localStorage:`, e);
        }
    };

    let elementStatuses = readStorageJson<Record<string, ConstructionStatus>>(elementStatusesLsKey, {}) || {};
    let elementHistory = readStorageJson<Record<string, Array<{ status: ConstructionStatus; at: string }>>>(elementHistoryLsKey, {}) || {};
    let remoteQueue = readStorageJson<Array<{ id: string; status: ConstructionStatus; modelKey: string; at: string }>>(remoteQueueLsKey, []) || [];
    let partialRecords = readStorageJson<PartialProgressRecord[]>(elementPartialsLsKey, []) || [];
    if (!Array.isArray(partialRecords)) partialRecords = [];

    const savePartialsToStorage = () => {
        writeStorageJson(elementPartialsLsKey, partialRecords);
    };

    let isPanelOpen = false;
    let activeTab: 'detalle' | 'estados' | 'historial' = 'detalle';
    const estadosAnalyticsState: EstadosAnalyticsState = {
        groupTab: 'categoria',
        metric: 'volume',
        sortBy: 'total',
        search: ''
    };
    type TimelineFrequency = 'diario' | 'semanal' | 'catorcenal' | 'quincenal' | 'mensual' | 'bimestral' | 'trimestral' | 'semestral';
    let timelineFrequency: TimelineFrequency = 'diario';
    let timelineCollapsed = false;
    let timelineZoomStartIdx = 0;
    let timelineZoomEndIdx = -1;
    let estadosSummaryCollapsed = false;
    let estadosAnalyticsCollapsed = false;
    const calendarConfigLsKey = `status:${STATUS_PROJECT_KEY}:calendar_config`;
    let workCalendarConfig: WorkCalendarConfig = readStorageJson<WorkCalendarConfig>(
        calendarConfigLsKey,
        buildDefaultCalendarConfig('calendario')
    ) || buildDefaultCalendarConfig('calendario');
    const canConfigureCalendar = (() => {
        try {
            const sec = loadSecurityContext();
            const r = String(sec?.userRole || '').toUpperCase();
            return Boolean(
                sec?.isSuperAdmin ||
                r.includes('SUPER') ||
                r.includes('ADMINISTRADOR') ||
                r.includes('ADMIN')
            );
        } catch {
            return false;
        }
    })();
    let searchQuery = '';

    // Filters state
    let filterClassification = 'Todos';
    let filterLevel = 'Todos';
    let filterStatus = 'Todos';

    // View colorization toggles (off by default — user can enable via 'Colores 3D' button)
    let statusColorsEnabled = false;

    // Selection state
    let selectedElementIds: number[] = [];
    let syncState: { status: 'offline' | 'online' | 'syncing'; label: string } = { status: 'offline', label: 'Sin sincronizar' };
    let firstLoadDone = false;

    // Helper functions for parsing
    const getVal = (obj: any, ...keys: string[]): string | null => {
        if (!obj || typeof obj !== 'object') return null;

        // 1. Direct top-level match
        for (const k of keys) {
            const raw = obj[k];
            if (raw !== undefined && raw !== null) {
                const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
            }
        }

        // 1b. Normalized top-level search (matches CLASIFICACIÓN, CLASIFICACION, CLASIFICACIÃ"N, etc.)
        const normalizedTargets = new Set(keys.map(k => normalizePropKey(k)).filter(Boolean));
        for (const actualKey of Object.keys(obj)) {
            if (normalizedTargets.has(normalizePropKey(actualKey))) {
                const raw = obj[actualKey];
                if (raw !== undefined && raw !== null) {
                    const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                }
            }
        }

        // 2. Recursive deep search (BFS)
        const queue = [obj];
        const seen = new Set<any>();
        let steps = 0;
        const maxSteps = 1000;

        while (queue.length > 0 && steps < maxSteps) {
            const current = queue.shift();
            if (!current || typeof current !== 'object') continue;
            if (seen.has(current)) continue;
            seen.add(current);
            steps++;

            for (const k of keys) {
                const raw = current[k];
                if (raw !== undefined && raw !== null) {
                    const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                }
            }

            for (const actualKey of Object.keys(current)) {
                if (normalizedTargets.has(normalizePropKey(actualKey))) {
                    const raw = current[actualKey];
                    if (raw !== undefined && raw !== null) {
                        const v = (raw && typeof raw === 'object' && 'value' in raw) ? raw.value : raw;
                        if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
                    }
                }
            }

            for (const key in current) {
                if (key === 'ObjectPlacement' || key === 'Representation' || key === 'OwnerHistory') continue;
                const val = current[key];
                if (val && typeof val === 'object') {
                    queue.push(val);
                }
            }
        }

        return null;
    };

    const parseNum = (value: unknown): number => {
        if (value === undefined || value === null) return 0;
        if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
        const s = String(value).trim();
        if (!s || s === '-') return 0;
        const cleaned = s.replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : 0;
    };

    const stripModelExtension = (name: string | null | undefined) => String(name ?? '').replace(/\.(frag|ifc)$/i, '').trim();
    const normalizeRemoteModelKey = (value: string | null | undefined) => {
        const base = stripModelExtension(value);
        const normalized = String(base || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^A-Za-z0-9]+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+|_+$/g, '');
        return normalized ? normalized.slice(0, 70) : 'local';
    };

    function normalizeConstructionStatus(val: string | null | undefined): ConstructionStatus {
        if (!val) return 'NINGUNO';
        const norm = val.trim().toUpperCase()
            .normalize("NFD").replace(/[\u0300-\u036f]/g, ""); // strip accents
        if (norm === 'NINGUNO' || norm === 'NONE' || norm === 'PENDIENTE') return 'NINGUNO';
        if (norm === 'EN PROGRESO' || norm === 'PROGRESO' || norm === 'IN PROGRESS') return 'EN PROGRESO';
        if (norm === 'PARA INSPECCION' || norm === 'INSPECCION' || norm === 'INSPECCIÓN' || norm === 'PARA INSPECCIÓN') return 'PARA INSPECCIÓN';
        if (norm === 'APROBADO' || norm === 'APROBADA' || norm === 'APPROVED') return 'APROBADO';
        if (norm === 'CERRADO' || norm === 'CERRADA' || norm === 'CLOSED') return 'CERRADO';
        if (norm === 'RECHAZADO' || norm === 'RECHAZADA' || norm === 'REJECTED') return 'RECHAZADO';
        return 'NINGUNO';
    }

    function nextStatus(st: ConstructionStatus): ConstructionStatus {
        const idx = STATUS_ORDER.indexOf(st);
        if (idx === -1 || idx === STATUS_ORDER.length - 1) return STATUS_ORDER[0];
        return STATUS_ORDER[idx + 1];
    }

    let timelineDays: string[] = [];
    let timelineIndex: number | null = null;
    let selectedTimelineDate: string | null = null;
    let timelinePlayInterval: any = null;

    function getCandidateKeys(idOrEl: any): string[] {
        let el = typeof idOrEl === 'object' && idOrEl !== null ? idOrEl : null;
        let id = '';
        if (el) {
            id = String(el.id || el.expressID || '');
        } else {
            id = String(idOrEl ?? '');
            const all = extractAllElements();
            el = all.find(e => String(e.id) === id || String(e.expressID) === id || (e.tag && String(e.tag) === id) || (e.guid && String(e.guid) === id));
        }

        const tag = el?.tag ? String(el.tag) : '';
        const guid = el?.guid ? String(el.guid) : '';

        const keys: string[] = [];
        if (tag) {
            keys.push(`tag:${tag}`);
            keys.push(tag);
        }
        if (guid) {
            keys.push(`guid:${guid}`);
            keys.push(guid);
        }
        if (id) {
            keys.push(id);
        }
        return Array.from(new Set(keys));
    }

    function bridgeStatusesToTags(elements: any[]) {
        if (!elements || elements.length === 0) return;
        let changedStatus = false;
        let changedHistory = false;

        for (const el of elements) {
            const id = String(el.id || el.expressID || '');
            const tag = el.tag ? String(el.tag) : '';
            const guid = el.guid ? String(el.guid) : '';
            if (!tag && !guid) continue;

            const candidateKeys: string[] = [];
            if (tag) {
                candidateKeys.push(`tag:${tag}`);
                candidateKeys.push(tag);
            }
            if (guid) {
                candidateKeys.push(`guid:${guid}`);
                candidateKeys.push(guid);
            }
            if (id) {
                candidateKeys.push(id);
            }

            // Find current status from candidate keys
            let curSt: ConstructionStatus | undefined = undefined;
            for (const k of candidateKeys) {
                if (elementStatuses[k]) {
                    curSt = elementStatuses[k];
                    break;
                }
            }
            if (curSt) {
                for (const k of candidateKeys) {
                    if (!elementStatuses[k]) {
                        elementStatuses[k] = curSt;
                        changedStatus = true;
                    }
                }
            }

            // Find history from candidate keys
            let curHist: Array<{ status: ConstructionStatus; at: string }> | undefined = undefined;
            for (const k of candidateKeys) {
                if (elementHistory[k] && elementHistory[k].length > 0) {
                    curHist = elementHistory[k];
                    break;
                }
            }
            if (curHist) {
                for (const k of candidateKeys) {
                    if (!elementHistory[k] || elementHistory[k].length === 0) {
                        elementHistory[k] = curHist;
                        changedHistory = true;
                    }
                }
            }
        }

        if (changedStatus) writeStorageJson(elementStatusesLsKey, elementStatuses);
        if (changedHistory) writeStorageJson(elementHistoryLsKey, elementHistory);
    }

    function checkElementIsEjecutado(el: any): boolean {
        if (!el) return false;

        // 1. Buscar directamente en las propiedades del modelo cargado (m.properties)
        for (const model of loadedModels.values()) {
            const m = model as any;
            if (!m?.properties) continue;
            const id = el.expressID !== undefined ? el.expressID : el.id;
            const tag = el.tag;
            const guid = el.guid;
            const propEntry = (id !== undefined && id !== null ? (m.properties[id] || m.properties[String(id)]) : null) ||
                              (tag ? (m.properties[tag] || m._propertiesByTag?.get(String(tag))) : null) ||
                              (guid ? (m.properties[guid] || m._propertiesByGuid?.get(String(guid))) : null);
            if (propEntry) {
                return checkIsEjecutado(propEntry);
            }
        }

        if (el.rawAttrs) {
            return checkIsEjecutado(el.rawAttrs);
        }

        if (el.elementRef) {
            return checkIsEjecutado(el.elementRef);
        }

        return checkIsEjecutado(el);
    }

    function applyEjecutadoStatus(elements: any[], notify: boolean = false): number {
        if (!elements || elements.length === 0) return 0;
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();
        let updatedCount = 0;

        for (const el of elements) {
            const isEj = checkElementIsEjecutado(el);
            const candidateKeys = getCandidateKeys(el);

            if (isEj) {
                let curSt: ConstructionStatus = 'NINGUNO';
                for (const k of candidateKeys) {
                    if (elementStatuses[k]) {
                        curSt = elementStatuses[k];
                        break;
                    }
                }

                if (curSt !== 'APROBADO') {
                    for (const k of candidateKeys) {
                        elementStatuses[k] = 'APROBADO';
                        if (!elementHistory[k]) elementHistory[k] = [];
                        elementHistory[k].push({ status: 'APROBADO', at });
                        remoteQueue = remoteQueue.filter((q) => q.id !== k);
                        remoteQueue.push({ id: k, status: 'APROBADO', modelKey, at });
                    }
                    updatedCount++;
                }
            }
        }

        if (updatedCount > 0) {
            writeStorageJson(elementStatusesLsKey, elementStatuses);
            writeStorageJson(elementHistoryLsKey, elementHistory);
            writeStorageJson(remoteQueueLsKey, remoteQueue);
            syncWithRemote().catch(console.error);
            if (notify) {
                alert(`Actualización completada: ${updatedCount} elemento(s) aprobados por parámetro EJECUTADO.`);
            }
        } else if (notify) {
            alert('No se encontraron nuevos elementos con parámetro EJECUTADO pendiente por aprobar.');
        }

        return updatedCount;
    }

    function getElementStatusAtDate(idOrEl: any, dateStr: string | null): ConstructionStatus {
        const candidateKeys = getCandidateKeys(idOrEl);

        if (!dateStr) {
            for (const k of candidateKeys) {
                if (elementStatuses[k]) return elementStatuses[k];
            }
            return 'NINGUNO';
        }

        const target = new Date(dateStr + 'T23:59:59.999Z').getTime();
        let chosenHist: Array<{ status: ConstructionStatus; at: string }> | null = null;
        for (const k of candidateKeys) {
            if (elementHistory[k] && elementHistory[k].length > 0) {
                chosenHist = elementHistory[k];
                break;
            }
        }
        if (!chosenHist || chosenHist.length === 0) return 'NINGUNO';

        let chosen: ConstructionStatus = 'NINGUNO';
        for (const entry of chosenHist) {
            const t = new Date(entry.at).getTime();
            if (!isNaN(t) && t <= target) {
                chosen = entry.status;
            }
        }
        return chosen;
    }

    function getPartialsForElement(idOrEl: any, dateStr: string | null): PartialProgressRecord[] {
        if (partialRecords.length === 0) return [];
        const keys = new Set(getCandidateKeys(idOrEl));
        const rawId = (idOrEl && typeof idOrEl === 'object')
            ? String(idOrEl.expressID ?? idOrEl.id ?? '')
            : String(idOrEl ?? '');
        if (rawId) keys.add(rawId);

        return partialRecords.filter((rec) => {
            if (dateStr && rec.date && rec.date > dateStr) return false;
            if (keys.has(String(rec.elementId)) || keys.has(String(rec.expressID))) return true;
            if (Array.isArray(rec.elementKeys)) {
                for (const k of rec.elementKeys) {
                    if (keys.has(k)) return true;
                }
            }
            return false;
        });
    }

    function getElementStatusBreakdownForEl(el: any, dateStr: string | null = selectedTimelineDate): ElementStatusSlice[] {
        let baseStatus = getElementStatusAtDate(el, dateStr);
        if (baseStatus === 'NINGUNO' && !dateStr && el?.isEjecutado) baseStatus = 'APROBADO';
        const partials = getPartialsForElement(el, dateStr);
        return computeElementStatusBreakdown(el, baseStatus, partials);
    }

    function getVisibleActivePartials(elements: any[], dateStr: string | null): PartialProgressRecord[] {
        if (partialRecords.length === 0) return [];
        const visibleKeySet = new Set<string>();
        const visibleExpressIds = new Set<number>();
        const isoSet: Set<number> | null = (window as any).__noraIsolatedVisibleIds instanceof Set
            ? (window as any).__noraIsolatedVisibleIds
            : null;
        for (const el of elements) {
            const eid = Number(el.expressID !== undefined ? el.expressID : el.id);
            if (isoSet && !isoSet.has(eid)) continue;
            if (!isoSet && isElementHidden(el)) continue;
            visibleExpressIds.add(eid);
            for (const k of getCandidateKeys(el)) visibleKeySet.add(k);
        }
        return partialRecords.filter((rec) => {
            if (dateStr && rec.date && rec.date > dateStr) return false;
            if (visibleExpressIds.has(Number(rec.expressID))) return true;
            if (visibleKeySet.has(String(rec.elementId))) return true;
            if (Array.isArray(rec.elementKeys)) {
                for (const k of rec.elementKeys) {
                    if (visibleKeySet.has(k)) return true;
                }
            }
            return false;
        });
    }

    function toPartialElementInfo(el: any): PartialElementInfo {
        return {
            id: String(el.id),
            expressID: Number(el.expressID !== undefined ? el.expressID : el.id),
            modelUUID: String(el.modelUUID || ''),
            name: String(el.nombreIntegrado || el.name || `Elemento ${el.expressID || el.id}`),
            classification: String(el.classification || 'SIN CLASIFICACIÓN'),
            level: String(el.level || 'SIN NIVEL'),
            area: Number(el.area) || 0,
            volume: Number(el.volume) || 0,
            length: Number(el.length) || 0,
            candidateKeys: getCandidateKeys(el)
        };
    }

    function resolveElementFromRaycastHit(hit: SnappedHit): PartialElementInfo | null {
        const all = extractAllElements();
        const obj = hit.object as any;
        const fragment = obj?.fragment;
        let hitExpressID: number | null = null;
        const hitModelUUID: string = hit.modelId || fragment?.group?.uuid || obj?.parent?.uuid || '';

        // 1. Primary: Fragments v3 RaycastResult carries localId / itemId directly!
        if (typeof hit.localId === 'number' && Number.isFinite(hit.localId)) {
            hitExpressID = hit.localId;
        } else if (typeof hit.itemId === 'number' && Number.isFinite(hit.itemId)) {
            hitExpressID = hit.itemId;
        }

        // 2. Fallback: legacy InstancedMesh fragment.getItemID(instanceId)
        if (hitExpressID === null && fragment && typeof fragment.getItemID === 'function' && typeof hit.instanceId === 'number') {
            try {
                const rawItemId = fragment.getItemID(hit.instanceId);
                if (rawItemId !== null && rawItemId !== undefined) {
                    const num = Number(rawItemId);
                    if (Number.isFinite(num)) hitExpressID = num;
                }
            } catch { /* ignore */ }
        }
        if (hitExpressID === null && fragment?.ids && fragment.ids.size === 1) {
            const firstId = Number(Array.from(fragment.ids)[0]);
            if (Number.isFinite(firstId)) hitExpressID = firstId;
        }

        if (hitExpressID !== null) {
            const exact = all.find(
                (e) =>
                    (Number(e.expressID) === hitExpressID || String(e.id) === String(hitExpressID)) &&
                    (!hitModelUUID || e.modelUUID === hitModelUUID || e.modelName === hitModelUUID)
            ) || all.find((e) => Number(e.expressID) === hitExpressID || String(e.id) === String(hitExpressID));
            if (exact) return toPartialElementInfo(exact);
        }
        return null;
    }

    function getPreferredSelectedElementForPartial(): PartialElementInfo | null {
        const all = extractAllElements();
        if (selectedElementIds.length === 1) {
            const found = all.find((e) => Number(e.expressID) === Number(selectedElementIds[0]));
            if (found) return toPartialElementInfo(found);
        }
        const isoSet: Set<number> | null = (window as any).__noraIsolatedVisibleIds instanceof Set
            ? (window as any).__noraIsolatedVisibleIds
            : null;
        if (isoSet && isoSet.size === 1) {
            const onlyId = Array.from(isoSet)[0];
            const found = all.find((e) => Number(e.expressID) === Number(onlyId));
            if (found) return toPartialElementInfo(found);
        }
        return null;
    }

    const partialProgressManager = new PartialProgressManager({
        scene: world.scene.three,
        camera: world.camera.three,
        canvas: (world.renderer?.three?.domElement as HTMLElement) || container,
        getSnappedPoint: getSnappedPointForMouse,
        resolveElementFromHit: resolveElementFromRaycastHit,
        getPreferredSelectedElement: getPreferredSelectedElementForPartial,
        getCandidateElements: () => {
            const all = extractAllElements();
            const isoSet: Set<number> | null = (window as any).__noraIsolatedVisibleIds instanceof Set
                ? (window as any).__noraIsolatedVisibleIds
                : null;
            const visible = all.filter((e) => {
                const eid = Number(e.expressID !== undefined ? e.expressID : e.id);
                if (isoSet) return isoSet.has(eid);
                return !isElementHidden(e);
            });
            return visible.slice(0, 200).map(toPartialElementInfo);
        },
        getExistingRatioForElement: (el) => {
            const existing = getPartialsForElement(el, null);
            return existing.reduce((acc, r) => acc + (Number(r.ratio) || 0), 0);
        },
        setDrawingActiveFlags: (active) => {
            partialProgressSnapEnabled = active;
            const hl = components.get(OBF.Highlighter);
            if (hl) hl.enabled = !active;
            if (!active) updateSnapIndicator(null);
        },
        requestRender: (wakeMs = 700) => requestOnDemandRender(wakeMs),
        focusPoint: (center, radius = 8) => {
            const dist = Math.max(4, Math.min(40, radius));
            world.camera.controls?.setLookAt(
                center.x + dist * 0.55,
                center.y + dist * 0.85,
                center.z + dist * 0.55,
                center.x,
                center.y,
                center.z,
                true
            );
            requestOnDemandRender(1000);
        },
        onSaveRecord: (record) => {
            partialRecords.push(record);
            savePartialsToStorage();
            renderStatusContent();
            if (typeof (window as any).refreshStatusCharts === 'function') {
                (window as any).refreshStatusCharts();
            } else if (typeof (window as any).renderStatusCharts === 'function') {
                (window as any).renderStatusCharts(extractAllElements());
            }
        }
    });

    function changePartialStatus(partialId: string, nextSt: ConstructionStatus) {
        const rec = partialRecords.find((r) => r.id === partialId);
        if (!rec) return;
        rec.status = nextSt;
        savePartialsToStorage();
        renderStatusContent();
        if (typeof (window as any).refreshStatusCharts === 'function') {
            (window as any).refreshStatusCharts();
        } else if (typeof (window as any).renderStatusCharts === 'function') {
            (window as any).renderStatusCharts(extractAllElements());
        }
    }

    function deletePartialRecord(partialId: string) {
        partialRecords = partialRecords.filter((r) => r.id !== partialId);
        savePartialsToStorage();
        renderStatusContent();
        if (typeof (window as any).refreshStatusCharts === 'function') {
            (window as any).refreshStatusCharts();
        } else if (typeof (window as any).renderStatusCharts === 'function') {
            (window as any).renderStatusCharts(extractAllElements());
        }
    }

    function updateTimelineData() {
        const set = new Set<string>();
        for (const arr of Object.values(elementHistory)) {
            if (!Array.isArray(arr)) continue;
            for (const it of arr) {
                if (it && it.at) {
                    const d = new Date(it.at);
                    if (!isNaN(d.getTime())) {
                        const key = d.toISOString().slice(0, 10);
                        set.add(key);
                    }
                }
            }
        }
        for (const rec of partialRecords) {
            if (rec && rec.date && /^\d{4}-\d{2}-\d{2}$/.test(rec.date)) {
                set.add(rec.date);
            }
        }
        const timelinePoints = Array.from(set).sort((a, b) => a.localeCompare(b));

        if (timelinePoints.length === 0) {
            timelineDays = [];
            timelineIndex = null;
            selectedTimelineDate = null;
            return;
        }

        const minKey = timelinePoints[0];
        const maxKey = timelinePoints[timelinePoints.length - 1];
        const minT = Date.parse(minKey + 'T00:00:00Z');
        const maxTHistory = Date.parse(maxKey + 'T00:00:00Z');
        const todayKey = new Date().toISOString().slice(0, 10);
        const maxTToday = Date.parse(todayKey + 'T00:00:00Z');
        const maxT = Math.max(maxTHistory, maxTToday);

        if (!Number.isFinite(minT) || !Number.isFinite(maxT) || maxT < minT) {
            timelineDays = [];
            timelineIndex = null;
            selectedTimelineDate = null;
            return;
        }

        const days: string[] = [];
        const addMonthsUtc = (ts: number, months: number) => {
            const d = new Date(ts);
            const origDay = d.getUTCDate();
            d.setUTCDate(1);
            d.setUTCMonth(d.getUTCMonth() + months);
            const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
            d.setUTCDate(Math.min(origDay, lastDay));
            return d.getTime();
        };

        const stepMsByFreq: Record<string, number> = {
            diario: 1 * 86400000,
            semanal: 7 * 86400000,
            catorcenal: 14 * 86400000,
            quincenal: 15 * 86400000
        };
        const monthsByFreq: Record<string, number> = {
            mensual: 1,
            bimestral: 2,
            trimestral: 3,
            semestral: 6
        };

        let cur = minT;
        let guard = 0;
        while (cur <= maxT && guard < 5000) {
            const ds = new Date(cur).toISOString().slice(0, 10);
            if (timelineFrequency !== 'diario' || isWorkingDateStr(ds, workCalendarConfig)) {
                days.push(ds);
            }
            if (monthsByFreq[timelineFrequency]) {
                cur = addMonthsUtc(cur, monthsByFreq[timelineFrequency]);
            } else {
                cur += stepMsByFreq[timelineFrequency] || 86400000;
            }
            guard++;
        }
        const maxDateStr = new Date(maxT).toISOString().slice(0, 10);
        if (days.length === 0 || days[days.length - 1] !== maxDateStr) {
            days.push(maxDateStr);
        }
        timelineDays = days;
    }

    function stopTimelinePlayback() {
        if (timelinePlayInterval !== null) {
            clearInterval(timelinePlayInterval);
            timelinePlayInterval = null;
        }
    }

    function toggleTimelinePlayback(elements: any[]) {
        if (timelinePlayInterval !== null) {
            stopTimelinePlayback();
            renderStatusContent();
            return;
        }

        updateTimelineData();
        if (timelineDays.length === 0) return;

        let currentIdx = timelineIndex !== null ? timelineIndex : timelineDays.length - 1;
        if (currentIdx >= timelineDays.length - 1) {
            currentIdx = 0;
        }

        timelineIndex = currentIdx;
        selectedTimelineDate = timelineDays[currentIdx];
        renderStatusContent();

        timelinePlayInterval = setInterval(() => {
            currentIdx++;
            if (currentIdx >= timelineDays.length) {
                stopTimelinePlayback();
                selectedTimelineDate = null;
                timelineIndex = null;
                renderStatusContent();
            } else {
                timelineIndex = currentIdx;
                selectedTimelineDate = timelineDays[currentIdx];
                renderStatusContent();
            }
        }, 1000);
    }

    function renderTimelineBar(elements: any[]) {
        let timelineBar = sPanel.querySelector('.q-timeline-bar') as HTMLElement;
        if (!timelineBar) {
            timelineBar = document.createElement('div');
            timelineBar.className = 'q-timeline-bar';

            const toolbar = sPanel.querySelector('.q-toolbar');
            if (toolbar) {
                sPanel.insertBefore(timelineBar, toolbar.nextSibling);
            } else {
                sPanel.insertBefore(timelineBar, contentArea);
            }
        }

        updateTimelineData();

        if (timelineDays.length === 0) {
            timelineBar.innerHTML = `
                <div class="q-timeline-empty" style="padding: 10px; text-align: center; color: var(--text-med-gray); font-size: 11px; font-style: italic; background: #f8fafc; border: 1px dashed var(--border-color); border-radius: 6px; margin: 0 10px 10px 10px;">
                    <i class="fa-solid fa-clock-rotate-left"></i> No hay historial registrado para mostrar la línea de tiempo de avance de obra.
                </div>
            `;
            return;
        }

        const activeIndex = timelineIndex !== null ? timelineIndex : timelineDays.length - 1;
        const activeDateStr = timelineDays[activeIndex];
        const formattedDate = new Date(activeDateStr + 'T00:00:00Z').toLocaleDateString('es-CO', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC'
        });

        const isPlaying = timelinePlayInterval !== null;
        const freqOptions: Array<{ v: TimelineFrequency; l: string }> = [
            { v: 'diario', l: 'Diario' },
            { v: 'semanal', l: 'Semanal' },
            { v: 'catorcenal', l: 'Catorcenal' },
            { v: 'quincenal', l: 'Quincenal' },
            { v: 'mensual', l: 'Mensual' },
            { v: 'bimestral', l: 'Bimestral' },
            { v: 'trimestral', l: 'Trimestral' },
            { v: 'semestral', l: 'Semestral' }
        ];

        const calModeShort = workCalendarConfig.mode === 'oficina' ? 'L-V' : workCalendarConfig.mode === 'obra' ? 'L-S' : 'L-D';
        const activeSchedLabel = getDayScheduleLabel(activeDateStr, workCalendarConfig);
        const maxTimelineIdx = Math.max(0, timelineDays.length - 1);
        const zStart = Math.max(0, Math.min(maxTimelineIdx, timelineZoomStartIdx));
        const zEnd = timelineZoomEndIdx < 0 || timelineZoomEndIdx > maxTimelineIdx
            ? maxTimelineIdx
            : Math.max(zStart, timelineZoomEndIdx);
        timelineZoomStartIdx = zStart;
        timelineZoomEndIdx = zEnd;

        const zoomSliderHtml = !timelineCollapsed
            ? renderTimelineZoomSliderHtml(timelineDays, zStart, zEnd)
            : '';
        const calendarRulerHtml = !timelineCollapsed
            ? renderCalendarRulerHtml(timelineDays, activeIndex, workCalendarConfig, zStart, zEnd)
            : '';

        timelineBar.innerHTML = `
            <div class="q-timeline-wrap" style="background: var(--bg-hover); padding: 6px 15px 8px 15px; border-bottom: 1px solid var(--border-color); margin-bottom: ${timelineCollapsed ? '4px' : '10px'};">
                <div class="q-timeline-row" style="display: flex; align-items: center; justify-content: space-between; gap: 10px;">
                    <div class="q-timeline-left" style="display: flex; align-items: center; gap: 6px;">
                        <button type="button" id="s-timeline-collapse-btn" class="q-btn-xs" title="${timelineCollapsed ? 'Abrir línea de tiempo' : 'Recoger línea de tiempo'}" style="display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 4px; border: 1px solid var(--border-color); background: var(--card-bg); font-weight: bold; cursor: pointer;">
                            <i class="fa-solid ${timelineCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}"></i>
                            <span style="font-size:10px;">Línea de tiempo</span>
                        </button>
                        ${!timelineCollapsed ? `
                            <button type="button" id="s-timeline-play-btn" class="q-btn-xs ${isPlaying ? 'active' : ''}" style="display: flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 4px; border: 1px solid var(--border-color); background: var(--card-bg); font-weight: bold; cursor: pointer;">
                                <i class="fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}"></i> ${isPlaying ? 'Pausar' : 'Simular'}
                            </button>
                            <button type="button" id="s-timeline-today-btn" class="q-btn-xs" style="padding: 4px 10px; border-radius: 4px; border: 1px solid var(--border-color); background: ${selectedTimelineDate === null ? 'var(--primary-color)' : 'var(--card-bg)'}; color: ${selectedTimelineDate === null ? '#fff' : 'inherit'}; font-weight: bold; cursor: pointer;">
                                Hoy
                            </button>
                            <select id="s-timeline-freq" class="q-select" title="Frecuencia de avance automático" style="font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 4px; border: 1px solid var(--border-color); background: var(--card-bg);">
                                ${freqOptions.map(o => `<option value="${o.v}" ${timelineFrequency === o.v ? 'selected' : ''}>${o.l}</option>`).join('')}
                            </select>
                            ${canConfigureCalendar ? `
                                <button type="button" id="s-timeline-cal-btn" class="q-btn-xs" title="Configurar días hábiles y jornada horaria" style="display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 4px; border: 1px solid var(--border-color); background: var(--card-bg); font-weight: 700; cursor: pointer;">
                                    <i class="fa-solid fa-calendar-days" style="color: var(--primary-color);"></i>
                                    <span style="font-size:10px;">Calendario (${calModeShort})</span>
                                </button>
                            ` : ''}
                        ` : ''}
                    </div>
                    ${!timelineCollapsed ? `
                        <div class="q-timeline-center" style="flex: 1; display: flex; align-items: center;">
                            <input type="range" id="s-timeline-range-input" min="0" max="${timelineDays.length - 1}" value="${activeIndex}" style="width: 100%; cursor: pointer;" />
                        </div>
                    ` : '<div style="flex:1;"></div>'}
                    <div class="q-timeline-right">
                        <span class="q-timeline-date-text" style="font-size: 11px; font-weight: bold; color: var(--text-dark-gray); display: flex; align-items: center; gap: 6px;">
                            <i class="fa-solid fa-calendar-alt" style="color: var(--primary-color);"></i> ${selectedTimelineDate ? formattedDate : 'Hoy (Actual)'}${activeSchedLabel ? ` <span style="font-size:10px; font-weight:600; opacity:0.75;">(${activeSchedLabel})</span>` : ''}
                        </span>
                    </div>
                </div>
                ${zoomSliderHtml}
                ${calendarRulerHtml}
            </div>
        `;

        timelineBar.querySelector('#s-timeline-cal-btn')?.addEventListener('click', () => {
            openWorkCalendarModal(workCalendarConfig, (nextCfg) => {
                workCalendarConfig = nextCfg;
                writeStorageJson(calendarConfigLsKey, workCalendarConfig);
                updateTimelineData();
                renderStatusContent();
            });
        });

        timelineBar.querySelectorAll('.s-cal-day-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = parseInt((btn as HTMLElement).getAttribute('data-cal-idx') || '-1', 10);
                if (idx < 0 || idx >= timelineDays.length) return;
                stopTimelinePlayback();
                timelineIndex = idx;
                selectedTimelineDate = idx === timelineDays.length - 1 ? null : timelineDays[idx];
                renderStatusContent();
                if (typeof (window as any).refreshStatusCharts === 'function') {
                    (window as any).refreshStatusCharts();
                }
            });
        });

        timelineBar.querySelector('#s-zoom-reset-btn')?.addEventListener('click', () => {
            timelineZoomStartIdx = 0;
            timelineZoomEndIdx = Math.max(0, timelineDays.length - 1);
            renderTimelineBar(elements);
        });

        const zoomTrack = timelineBar.querySelector('#s-zoom-track') as HTMLElement | null;
        const bindZoomDrag = (mode: 'start' | 'end' | 'range', el: Element | null) => {
            if (!el || !zoomTrack || timelineDays.length < 2) return;
            el.addEventListener('pointerdown', (ev: Event) => {
                const pe = ev as PointerEvent;
                pe.preventDefault();
                pe.stopPropagation();
                const rect = zoomTrack.getBoundingClientRect();
                if (!rect.width) return;
                const initStart = timelineZoomStartIdx;
                const initEnd = timelineZoomEndIdx;
                const span = initEnd - initStart;
                const downX = pe.clientX;
                const maxIdx = timelineDays.length - 1;

                const onMove = (me: PointerEvent) => {
                    const ratioDelta = (me.clientX - downX) / rect.width;
                    const idxDelta = Math.round(ratioDelta * maxIdx);
                    if (mode === 'start') {
                        timelineZoomStartIdx = Math.max(0, Math.min(timelineZoomEndIdx - 1, initStart + idxDelta));
                    } else if (mode === 'end') {
                        timelineZoomEndIdx = Math.min(maxIdx, Math.max(timelineZoomStartIdx + 1, initEnd + idxDelta));
                    } else {
                        let nextStart = Math.max(0, Math.min(maxIdx - span, initStart + idxDelta));
                        timelineZoomStartIdx = nextStart;
                        timelineZoomEndIdx = nextStart + span;
                    }
                    // Live visual update of track handles
                    const lPct = (timelineZoomStartIdx / maxIdx) * 100;
                    const rPct = (timelineZoomEndIdx / maxIdx) * 100;
                    const hS = timelineBar.querySelector('#s-zoom-handle-start') as HTMLElement | null;
                    const hE = timelineBar.querySelector('#s-zoom-handle-end') as HTMLElement | null;
                    const bar = timelineBar.querySelector('#s-zoom-range-bar') as HTMLElement | null;
                    if (hS) hS.style.left = `${lPct.toFixed(2)}%`;
                    if (hE) hE.style.left = `${rPct.toFixed(2)}%`;
                    if (bar) {
                        bar.style.left = `${lPct.toFixed(2)}%`;
                        bar.style.width = `${Math.max(0, rPct - lPct).toFixed(2)}%`;
                    }
                };
                const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    renderTimelineBar(elements);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            });
        };
        bindZoomDrag('start', timelineBar.querySelector('#s-zoom-handle-start'));
        bindZoomDrag('end', timelineBar.querySelector('#s-zoom-handle-end'));
        bindZoomDrag('range', timelineBar.querySelector('#s-zoom-range-bar'));

        timelineBar.querySelector('#s-timeline-collapse-btn')?.addEventListener('click', () => {
            timelineCollapsed = !timelineCollapsed;
            renderTimelineBar(elements);
        });

        const freqSel = timelineBar.querySelector('#s-timeline-freq') as HTMLSelectElement | null;
        freqSel?.addEventListener('change', () => {
            stopTimelinePlayback();
            timelineFrequency = (freqSel.value as TimelineFrequency) || 'diario';
            updateTimelineData();
            if (selectedTimelineDate && timelineDays.length > 0) {
                let nearestIdx = 0;
                for (let i = 0; i < timelineDays.length; i++) {
                    if (timelineDays[i] <= selectedTimelineDate) nearestIdx = i;
                }
                timelineIndex = nearestIdx;
                selectedTimelineDate = timelineDays[nearestIdx];
            } else {
                timelineIndex = null;
                selectedTimelineDate = null;
            }
            renderStatusContent();
            if (typeof (window as any).refreshStatusCharts === 'function') {
                (window as any).refreshStatusCharts();
            }
        });

        const playBtn = timelineBar.querySelector('#s-timeline-play-btn');
        playBtn?.addEventListener('click', () => {
            toggleTimelinePlayback(elements);
        });

        const todayBtn = timelineBar.querySelector('#s-timeline-today-btn');
        todayBtn?.addEventListener('click', () => {
            stopTimelinePlayback();
            selectedTimelineDate = null;
            timelineIndex = null;
            renderStatusContent();
            if (typeof (window as any).refreshStatusCharts === 'function') {
                (window as any).refreshStatusCharts();
            }
        });

        const slider = timelineBar.querySelector('#s-timeline-range-input') as HTMLInputElement;
        slider?.addEventListener('input', (e) => {
            stopTimelinePlayback();
            const val = parseInt((e.target as HTMLInputElement).value, 10);
            timelineIndex = val;
            if (val === timelineDays.length - 1) {
                selectedTimelineDate = null;
            } else {
                selectedTimelineDate = timelineDays[val];
            }
            renderStatusContent();
            if (typeof (window as any).refreshStatusCharts === 'function') {
                (window as any).refreshStatusCharts();
            }
        });
    }

    function extractAllElements() {
        return extractAllElementsGlobal();
    }

    // Synchronization logic
    let isSyncing = false;
    async function syncWithRemote() {
        if (!STATUS_SHEET_SCRIPT_URL || isSyncing) return;
        isSyncing = true;
        setSyncState('syncing', 'Sincronizando...');

        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';

        try {
            // 1. Flush local queues first
            await flushRemoteQueue();

            // 2. Fetch remote status updates
            await fetchRemoteStatuses(firstModelName);

            setSyncState('online', 'Sincronizado');
            renderStatusContent();
        } catch (err) {
            console.error("Error during remote sync:", err);
            setSyncState('offline', 'Error de sincronización');
        } finally {
            isSyncing = false;
        }
    }

    async function flushRemoteQueue() {
        if (remoteQueue.length === 0) return;
        setSyncState('syncing', 'Subiendo cambios...');

        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);

        const payload = {
            action: 'status_set',
            sheetId: STATUS_SHEET_ID,
            model: modelKey,
            updates: remoteQueue.map(q => ({ id: q.id, status: q.status, at: q.at }))
        };

        try {
            await fetch(STATUS_SHEET_SCRIPT_URL, {
                method: 'POST',
                mode: 'no-cors',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify(payload)
            });
            remoteQueue = [];
            writeStorageJson(remoteQueueLsKey, remoteQueue);
        } catch (err) {
            console.warn("Failed to flush status queue:", err);
            throw err;
        }
    }

    async function fetchRemoteStatuses(modelName: string) {
        const url = new URL(STATUS_SHEET_SCRIPT_URL);
        url.searchParams.set('action', 'status_get');
        url.searchParams.set('sheetId', STATUS_SHEET_ID);
        url.searchParams.set('model', normalizeRemoteModelKey(modelName));

        const data = await jsonpRequestWithRetry<{
            ok?: boolean;
            error?: string;
            statuses?: Record<string, string>;
            history?: Record<string, Array<{ status: string; at: string }>>;
        }>(url, { timeoutMs: 30000, retries: 3 });

        if (data && data.ok !== false) {
            if (data.statuses && typeof data.statuses === 'object') {
                for (const [id, st] of Object.entries(data.statuses)) {
                    const statusVal = normalizeConstructionStatus(st);
                    if (statusVal) {
                        elementStatuses[id] = statusVal;
                    }
                }
                writeStorageJson(elementStatusesLsKey, elementStatuses);
            }
            if (data.history && typeof data.history === 'object') {
                for (const [id, entries] of Object.entries(data.history)) {
                    if (Array.isArray(entries)) {
                        elementHistory[id] = entries.map(e => ({
                            status: normalizeConstructionStatus(e.status) || 'NINGUNO',
                            at: String(e.at || '')
                        })).filter(h => h.at);
                    }
                }
                writeStorageJson(elementHistoryLsKey, elementHistory);
            }
            bridgeStatusesToTags(extractAllElements());
        }
    }

    function setSyncState(status: 'offline' | 'online' | 'syncing', label: string) {
        syncState = { status, label };
        const badge = sPanel.querySelector('.q-sync-badge');
        if (badge) {
            badge.className = `q-sync-badge ${status}`;
            badge.textContent = label;
        }
    }

    // Status change handlers anchored to Revit Tag / GUID / ID
    function handleChangeStatus(idOrEl: any, newStatus: ConstructionStatus) {
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();
        const candidateKeys = getCandidateKeys(idOrEl);

        candidateKeys.forEach(k => {
            elementStatuses[k] = newStatus;
            if (!elementHistory[k]) elementHistory[k] = [];
            elementHistory[k].push({ status: newStatus, at });

            remoteQueue = remoteQueue.filter((q) => q.id !== k);
            remoteQueue.push({ id: k, status: newStatus, modelKey, at });
        });

        writeStorageJson(elementStatusesLsKey, elementStatuses);
        writeStorageJson(elementHistoryLsKey, elementHistory);
        writeStorageJson(remoteQueueLsKey, remoteQueue);

        // Sync updates
        syncWithRemote().catch(console.error);

        // Visual refresh
        renderStatusContent();
        if (typeof (window as any).refreshStatusCharts === 'function') {
            (window as any).refreshStatusCharts();
        }
    }

    function handleChangeStatusMany(idsOrEls: any[], newStatus: ConstructionStatus) {
        const firstModelName = Array.from(loadedModels.keys())[0] || 'local';
        const modelKey = normalizeRemoteModelKey(firstModelName);
        const at = new Date().toISOString();

        idsOrEls.forEach(idOrEl => {
            const candidateKeys = getCandidateKeys(idOrEl);
            candidateKeys.forEach(k => {
                elementStatuses[k] = newStatus;
                if (!elementHistory[k]) elementHistory[k] = [];
                elementHistory[k].push({ status: newStatus, at });

                remoteQueue = remoteQueue.filter((q) => q.id !== k);
                remoteQueue.push({ id: k, status: newStatus, modelKey, at });
            });
        });

        writeStorageJson(elementStatusesLsKey, elementStatuses);
        writeStorageJson(elementHistoryLsKey, elementHistory);
        writeStorageJson(remoteQueueLsKey, remoteQueue);

        syncWithRemote().catch(console.error);

        renderStatusContent();
        if (typeof (window as any).refreshStatusCharts === 'function') {
            (window as any).refreshStatusCharts();
        }
    }

    // 3D Highlighter integration
    const prevStatusApplied: Record<string, boolean> = {};

    function applyStatusColorizationToViewer(elements: any[]) {
        // Sync 3D differential partial progress surface patches (visible whenever Avance panel or Colores 3D is active)
        const showPartials = isPanelOpen || statusColorsEnabled;
        const activePartials = showPartials ? getVisibleActivePartials(elements, selectedTimelineDate) : [];
        partialProgressManager.syncRecordsToScene(activePartials, showPartials && activePartials.length > 0);

        const highlighter = components.get(OBF.Highlighter);
        if (!highlighter) return;

        const statusStyles = [
            'status_const_NINGUNO',
            'status_const_EN_PROGRESO',
            'status_const_PARA_INSPECCION',
            'status_const_APROBADO',
            'status_const_CERRADO',
            'status_const_RECHAZADO'
        ];

        if (!statusColorsEnabled) {
            statusStyles.forEach(style => {
                try {
                    highlighter.clear(style);
                } catch { }
                prevStatusApplied[style] = false;
            });
            return;
        }

        const styleToElements: Record<string, any[]> = {
            status_const_NINGUNO: [],
            status_const_EN_PROGRESO: [],
            status_const_PARA_INSPECCION: [],
            status_const_APROBADO: [],
            status_const_CERRADO: [],
            status_const_RECHAZADO: []
        };

        elements.forEach(el => {
            const st = getElementStatusAtDate(el.id, selectedTimelineDate);
            const style = `status_const_${st.replace(/ /g, '_').normalize("NFD").replace(/[\u0300-\u036f]/g, "")}`;
            if (styleToElements[style]) {
                styleToElements[style].push(el);
            } else {
                styleToElements.status_const_NINGUNO.push(el);
            }
        });

        statusStyles.forEach(style => {
            const els = styleToElements[style] || [];
            if (els.length > 0) {
                const map: Record<string, number[]> = {};
                els.forEach(el => {
                    if (!map[el.modelUUID]) map[el.modelUUID] = [];
                    map[el.modelUUID].push(el.expressID);
                });
                try {
                    highlighter.highlightByID(style, map as any, true, false);
                    prevStatusApplied[style] = true;
                } catch (err) {
                    console.error("Error highlighting style:", style, err);
                }
            } else {
                if (prevStatusApplied[style]) {
                    try {
                        highlighter.clear(style);
                    } catch { }
                    prevStatusApplied[style] = false;
                }
            }
        });
    }

    function highlightSelectionInViewer(elements: any[]) {
        const highlighter = components.get(OBF.Highlighter);
        if (!highlighter) return;

        if (selectedElementIds.length === 0) {
            highlighter.clear('select');
            return;
        }

        const map: Record<string, number[]> = {};
        elements.forEach(el => {
            if (selectedElementIds.includes(el.expressID)) {
                if (!map[el.modelUUID]) map[el.modelUUID] = [];
                map[el.modelUUID].push(el.expressID);
            }
        });

        try {
            highlighter.highlightByID('select', map as any, true, true);
        } catch (err) {
            console.error("Error setting viewer selection:", err);
        }
    }

    // Two-way selection listeners
    const onHighlightCallback = (modelIdMap: any) => {
        if (!isPanelOpen) return;
        const ids: number[] = [];
        for (const set of Object.values(modelIdMap)) {
            if (set instanceof Set) {
                set.forEach((id) => ids.push(Number(id)));
            } else if (Array.isArray(set)) {
                (set as any[]).forEach((id) => ids.push(Number(id)));
            }
        }
        selectedElementIds = ids;
        (window as any).__noraCurrentSelectedIds = new Set(ids);
        const all = extractAllElements();
        (window as any).__noraCurrentSelectedElements = all.filter(e => ids.includes(Number(e.expressID || e.id)));
        updateSelectedRowsInUI();
        updateBulkActionBar();
        renderTableData(all);
    };

    const onClearCallback = () => {
        if (!isPanelOpen) return;
        selectedElementIds = [];
        (window as any).__noraCurrentSelectedIds = new Set();
        (window as any).__noraCurrentSelectedElements = [];
        updateSelectedRowsInUI();
        updateBulkActionBar();
        renderTableData(extractAllElements());
    };

    const highlighter = components.get(OBF.Highlighter);
    if (highlighter) {
        highlighter.events.select.onHighlight.add(onHighlightCallback);
        highlighter.events.select.onClear.add(onClearCallback);
    }

    function updateSelectedRowsInUI() {
        const rows = contentArea?.querySelectorAll('tbody tr[data-id]');
        if (rows) {
            rows.forEach((row) => {
                const idStr = row.getAttribute('data-id');
                const id = idStr ? parseInt(idStr, 10) : NaN;
                if (!isNaN(id) && selectedElementIds.includes(id)) {
                    row.classList.add('q-table-row-selected');
                } else {
                    row.classList.remove('q-table-row-selected');
                }
            });
        }
    }

    function updateBulkActionBar() {
        let bulkBar = sPanel.querySelector('.q-bulk-bar') as HTMLElement;
        if (selectedElementIds.length === 0) {
            if (bulkBar) bulkBar.remove();
            return;
        }

        if (!bulkBar) {
            bulkBar = document.createElement('div');
            bulkBar.className = 'q-bulk-bar';
            sPanel.insertBefore(bulkBar, contentArea);
        }

        bulkBar.innerHTML = `
            <div class="q-bulk-bar-left" style="display: flex; align-items: center; gap: 8px;">
                <span>${selectedElementIds.length} seleccionado(s)</span>
                <button type="button" class="q-btn-xs" id="q-btn-clear-selection-filter" style="padding: 2px 8px; font-size: 11px; background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3); border-radius: 4px; color: #fff; cursor: pointer;">Mostrar todos</button>
            </div>
            <div class="q-bulk-bar-right">
                <button type="button" class="q-btn-xs" data-status="NINGUNO">Ninguno</button>
                <button type="button" class="q-btn-xs" data-status="EN PROGRESO" style="background: #fde68a; color: #78350f;">En Progreso</button>
                <button type="button" class="q-btn-xs" data-status="PARA INSPECCIÓN" style="background: #bfdbfe; color: #1e3a8a;">Para Inspección</button>
                <button type="button" class="q-btn-xs" data-status="APROBADO" style="background: #a7f3d0; color: #064e3b;">Aprobado</button>
                <button type="button" class="q-btn-xs" data-status="CERRADO" style="background: #bbf7d0; color: #14532d;">Cerrado</button>
                <button type="button" class="q-btn-xs" data-status="RECHAZADO" style="background: #fecaca; color: #7f1d1d;">Rechazado</button>
            </div>
        `;

        bulkBar.querySelector('#q-btn-clear-table-sel')?.addEventListener('click', () => {
            selectedElementIds = [];
            (window as any).__noraCurrentSelectedIds = new Set();
            (window as any).__noraCurrentSelectedElements = [];
            highlighter.clear('select');
            updateSelectedRowsInUI();
            updateBulkActionBar();
            renderTableData(extractAllElements());
        });

        bulkBar.querySelector('#q-btn-clear-selection-filter')?.addEventListener('click', () => {
            selectedElementIds = [];
            (window as any).__noraCurrentSelectedIds = new Set();
            (window as any).__noraCurrentSelectedElements = [];
            const highlighter = components.get(OBF.Highlighter);
            if (highlighter) highlighter.clear('select');
            updateSelectedRowsInUI();
            updateBulkActionBar();
            renderTableData(extractAllElements());
        });

        bulkBar.querySelectorAll('.q-btn-xs[data-status]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const targetStatus = btn.getAttribute('data-status') as ConstructionStatus;
                if (targetStatus) {
                    const stringIds = selectedElementIds.map(id => String(id));
                    handleChangeStatusMany(stringIds, targetStatus);
                }
            });
        });
    }

    // Maximize button handler
    const maxBtn = document.getElementById('btn-s-maximize');
    if (maxBtn) {
        maxBtn.addEventListener('click', () => {
            const isMaximized = sPanel.classList.toggle('maximized');
            const icon = maxBtn.querySelector('.material-symbols-outlined');
            if (icon) {
                icon.textContent = isMaximized ? 'fullscreen_exit' : 'fullscreen';
            }
        });
    }

    // Toggle button handler
    toggleBtn.addEventListener('click', () => {
        const currentlyClosed = sPanel.classList.contains('closed');
        isPanelOpen = currentlyClosed;

        if (currentlyClosed) {
            // Close quantities panel if open
            const qPanel = document.getElementById('quantities-panel');
            const qToggle = document.getElementById('quantities-toggle');
            if (qPanel && !qPanel.classList.contains('closed')) {
                qPanel.classList.add('closed');
                qPanel.classList.remove('maximized');
                const qMaxBtn = document.getElementById('btn-q-maximize');
                const qIcon = qMaxBtn?.querySelector('.material-symbols-outlined');
                if (qIcon) qIcon.textContent = 'fullscreen';
                if (qToggle) qToggle.classList.remove('active');
            }

            sPanel.classList.remove('closed');
            toggleBtn.classList.add('active');
            statusColorsEnabled = true;
            renderStatusContent();
            if (typeof (window as any).openStatusCharts === 'function') {
                (window as any).openStatusCharts(extractAllElements());
            }
            if (!firstLoadDone) {
                firstLoadDone = true;
                syncWithRemote();
            }
        } else {
            sPanel.classList.add('closed');
            sPanel.classList.remove('maximized');
            const icon = maxBtn?.querySelector('.material-symbols-outlined');
            if (icon) icon.textContent = 'fullscreen';
            toggleBtn.classList.remove('active');
            if (typeof (window as any).closeStatusCharts === 'function') {
                (window as any).closeStatusCharts();
            }
            stopTimelinePlayback();
            partialProgressManager.stopDrawing();
            selectedTimelineDate = null;
            timelineIndex = null;
            // Clear status highlighting when closed
            statusColorsEnabled = false;
            applyStatusColorizationToViewer(extractAllElements());
        }
    });

    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            isPanelOpen = false;
            sPanel.classList.add('closed');
            sPanel.classList.remove('maximized');
            const icon = maxBtn?.querySelector('.material-symbols-outlined');
            if (icon) icon.textContent = 'fullscreen';
            toggleBtn.classList.remove('active');
            if (typeof (window as any).closeStatusCharts === 'function') {
                (window as any).closeStatusCharts();
            }
            stopTimelinePlayback();
            partialProgressManager.stopDrawing();
            selectedTimelineDate = null;
            timelineIndex = null;
            // Clear status highlighting when closed
            statusColorsEnabled = false;
            applyStatusColorizationToViewer(extractAllElements());
        });
    }

    // Resizer logic
    if (resizer) {
        let isResizing = false;
        resizer.addEventListener('mousedown', (e) => {
            isResizing = true;
            resizer.classList.add('resizing');
            document.body.style.cursor = 'ns-resize';
            e.preventDefault();
        });
        document.addEventListener('mousemove', (e) => {
            if (!isResizing) return;
            const newHeight = window.innerHeight - e.clientY;
            if (newHeight > 150 && newHeight < window.innerHeight - 100) {
                sPanel.style.height = `${newHeight}px`;
            }
        });
        document.addEventListener('mouseup', () => {
            if (isResizing) {
                isResizing = false;
                resizer.classList.remove('resizing');
                document.body.style.cursor = 'default';
            }
        });
    }

    const tabBtns = sPanel.querySelectorAll('.q-tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeTab = btn.getAttribute('data-tab') as 'detalle' | 'estados' | 'historial';
            renderStatusContent();
        });
    });

    let sFilterDebounce: number | null = null;
    window.addEventListener('classificationFilterChanged', () => {
        if (sPanel && !sPanel.classList.contains('closed')) {
            if (sFilterDebounce) cancelAnimationFrame(sFilterDebounce);
            sFilterDebounce = requestAnimationFrame(() => {
                renderStatusContent();
            });
        }
        if (typeof (window as any).refreshStatusCharts === 'function') {
            (window as any).refreshStatusCharts();
        } else if (typeof (window as any).renderStatusCharts === 'function') {
            (window as any).renderStatusCharts((window as any).__noraExtractAllElements ? (window as any).__noraExtractAllElements() : []);
        }
    });

    // Render logic
    function renderStatusContent() {
        if (!contentArea) return;
        const elements = extractAllElements();
        bridgeStatusesToTags(elements);

        if (elements.length === 0) {
            contentArea.innerHTML = '<div class="q-empty-msg">No hay datos de avance. Asegúrate de cargar un modelo IFC con propiedades.</div>';
            const totalsEl = document.getElementById('s-header-totals');
            if (totalsEl) totalsEl.innerHTML = '';
            return;
        }

        // Apply status highlighting in viewer
        applyStatusColorizationToViewer(elements);

        // Render toolbar first
        renderToolbar(elements);

        // Render timeline bar second
        renderTimelineBar(elements);

        // Render the active tab content
        renderTableData(elements);

        // Update bulk action status bar
        updateBulkActionBar();
    }

    function renderToolbar(elements: any[]) {
        let toolbar = sPanel.querySelector('.q-toolbar');
        if (!toolbar) {
            toolbar = document.createElement('div');
            toolbar.className = 'q-toolbar';
            sPanel.insertBefore(toolbar, contentArea);
        }

        const classifications = Array.from(new Set(elements.map(e => e.classification))).sort();
        const levels = Array.from(new Set(elements.map(e => e.level))).sort();

        toolbar.innerHTML = `
            <div class="q-toolbar-left">
                <div class="q-control-group">
                    Buscar
                    <input type="text" id="s-search" class="q-input" value="${searchQuery}" placeholder="ID o nombre..." style="width: 140px;" />
                </div>
                <div class="q-control-group">
                    Clasificación
                    <select id="s-filter-class" class="q-select">
                        <option value="Todos">Todos</option>
                        ${classifications.map(c => `<option value="${c}" ${filterClassification === c ? 'selected' : ''}>${c}</option>`).join('')}
                    </select>
                </div>
                <div class="q-control-group">
                    Nivel
                    <select id="s-filter-level" class="q-select">
                        <option value="Todos">Todos</option>
                        ${levels.map(l => `<option value="${l}" ${filterLevel === l ? 'selected' : ''}>${l}</option>`).join('')}
                    </select>
                </div>
                <div class="q-control-group">
                    Estado
                    <select id="s-filter-status" class="q-select">
                        <option value="Todos">Todos</option>
                        ${STATUS_ORDER.map(s => `<option value="${s}" ${filterStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="q-toolbar-right">
                <button type="button" id="s-btn-partial-draw" class="q-btn-xs ${partialProgressManager.isDrawing ? 'active' : ''}" style="background: ${partialProgressManager.isDrawing ? '#0f766e' : 'rgba(13, 148, 136, 0.14)'}; border: 1px solid #0d9488; color: ${partialProgressManager.isDrawing ? '#ffffff' : '#0f766e'}; font-weight: bold; cursor: pointer;" title="Dibujar avance parcial a mano alzada o con snaps sobre la superficie 3D (placas, muros, vigas)">
                    <i class="fa-solid fa-draw-polygon"></i> ${partialProgressManager.isDrawing ? 'Dibujando Parcial…' : 'Avance Parcial'}${partialRecords.length > 0 ? ` (${partialRecords.length})` : ''}
                </button>
                <button type="button" id="s-btn-ejecutado" class="q-btn-xs" style="background: rgba(39, 174, 96, 0.15); border: 1px solid #27ae60; color: #27ae60; font-weight: bold; cursor: pointer;" title="Cargar y sincronizar elementos con EJECUTADO=true a estado APROBADO"><i class="fa-solid fa-check-double"></i> EJECUTADO → Aprobado</button>
                <button type="button" id="s-toggle-colors" class="q-btn-xs ${statusColorsEnabled ? 'active' : ''}">Colores 3D</button>
                <button type="button" id="s-btn-sync" class="q-btn-xs"><i class="fa-solid fa-rotate"></i> Sync</button>
                <span class="q-sync-badge ${syncState.status}">${syncState.label}</span>
            </div>
        `;

        toolbar.querySelector('#s-btn-partial-draw')?.addEventListener('click', () => {
            if (selectedTimelineDate !== null) {
                alert('Vuelve a "Hoy" en la línea de tiempo para dibujar un nuevo avance parcial.');
                return;
            }
            if (partialProgressManager.isDrawing) {
                partialProgressManager.stopDrawing();
            } else {
                partialProgressManager.startDrawing('polygon');
            }
            renderToolbar(elements);
        });

        const searchInput = toolbar.querySelector('#s-search') as HTMLInputElement;
        searchInput?.addEventListener('input', (e) => {
            searchQuery = (e.target as HTMLInputElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#s-filter-class')?.addEventListener('change', (e) => {
            filterClassification = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
            if (typeof (window as any).refreshStatusCharts === 'function') {
                (window as any).refreshStatusCharts();
            } else if (typeof (window as any).renderStatusCharts === 'function') {
                (window as any).renderStatusCharts(elements);
            }
        });

        toolbar.querySelector('#s-filter-level')?.addEventListener('change', (e) => {
            filterLevel = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#s-filter-status')?.addEventListener('change', (e) => {
            filterStatus = (e.target as HTMLSelectElement).value;
            renderTableData(elements);
        });

        toolbar.querySelector('#s-btn-ejecutado')?.addEventListener('click', () => {
            const updated = applyEjecutadoStatus(elements, true);
            if (updated > 0) {
                renderStatusContent();
            }
        });

        toolbar.querySelector('#s-toggle-colors')?.addEventListener('click', (e) => {
            statusColorsEnabled = !statusColorsEnabled;
            const btn = e.currentTarget as HTMLElement;
            if (statusColorsEnabled) btn.classList.add('active');
            else btn.classList.remove('active');
            applyStatusColorizationToViewer(elements);
        });

        toolbar.querySelector('#s-btn-sync')?.addEventListener('click', () => {
            syncWithRemote().catch(console.error);
        });
    }

    function renderTableData(elements: any[]) {
        if (!contentArea) return;

        (window as any).__noraExtractAllElements = extractAllElements;
        (window as any).applyStatusColorizationToViewerGlobal = (els: any[]) => applyStatusColorizationToViewer(els);
        (window as any).__noraHighlighter = highlighter;

        let filtered = elements;

        // 1. Filtrado prioritario por selección activa en 3D
        if (selectedElementIds.length > 0) {
            const selSet = new Set(selectedElementIds.map(Number));
            filtered = filtered.filter(e => selSet.has(Number(e.expressID !== undefined ? e.expressID : e.id)));
        } else if ((window as any).__noraIsolatedVisibleIds instanceof Set) {
            // 2. Filtrado por aislamiento activo en 3D (cuando el usuario aísla en el visor)
            const visSet: Set<number> = (window as any).__noraIsolatedVisibleIds;
            filtered = filtered.filter(e => visSet.has(Number(e.expressID !== undefined ? e.expressID : e.id)));
        } else {
            // Excluir elementos que están apagados en 3D (via Apagar / hiddenItems)
            filtered = filtered.filter(e => !isElementHidden(e));

            // Aplicar filtros globales del árbol de clasificación
            const isTreeFilterActive = selectedClassifications.size > 0 || selectedCategories.size > 0;
            if (isTreeFilterActive) {
                filtered = filtered.filter(e => selectedCategories.has(e.category) || selectedCategories.has(e.name) || selectedClassifications.has(e.classification));
            }
            if (selectedLevels.size > 0) {
                filtered = filtered.filter(e => selectedLevels.has(e.level));
            }
            if (selectedMaterials.size > 0) {
                filtered = filtered.filter(e => selectedMaterials.has(e.material));
            }
            if (selectedPilotes.size > 0) {
                filtered = filtered.filter(e => selectedPilotes.has(e.pilote));
            }
            for (const c of customClassifications) {
                if (c.selectedValues.size > 0) {
                    filtered = filtered.filter(e => c.selectedValues.has(getCustomParamValueForElement(e, c.paramName)));
                }
            }
        }

        if (searchQuery.trim() !== '') {
            const q = searchQuery.toLowerCase();
            filtered = filtered.filter(e => e.id.includes(q) || e.name.toLowerCase().includes(q));
        }
        if (filterClassification !== 'Todos') {
            filtered = filtered.filter(e => e.classification === filterClassification);
        }
        if (filterLevel !== 'Todos') {
            filtered = filtered.filter(e => e.level === filterLevel);
        }
        if (filterStatus !== 'Todos') {
            filtered = filtered.filter(e =>
                getElementStatusBreakdownForEl(e, selectedTimelineDate).some(sl => sl.status === filterStatus)
            );
        }

        // Calculate totals on the filtered subset (when filtering by a specific status, sum only slices in that status!)
        let totalCount = 0;
        let totalArea = 0;
        let totalLength = 0;
        let totalVolume = 0;
        filtered.forEach(el => {
            if (filterStatus !== 'Todos') {
                const slices = getElementStatusBreakdownForEl(el, selectedTimelineDate).filter(sl => sl.status === filterStatus);
                slices.forEach(sl => {
                    totalCount += sl.fraction;
                    totalArea += sl.area;
                    totalLength += sl.length;
                    totalVolume += sl.volume;
                });
            } else {
                totalCount++;
                totalArea += el.area || 0;
                totalLength += el.length || 0;
                totalVolume += el.volume || 0;
            }
        });

        const formatNumber = (n: number) => n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const formatCount = (n: number) => Math.abs(n - Math.round(n)) < 1e-3
            ? Math.round(n).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
            : n.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        const totalsEl = document.getElementById('s-header-totals');
        if (totalsEl) {
            totalsEl.innerHTML = `
                <span>Elementos: ${formatCount(totalCount)}</span>
                <span>Área: ${formatNumber(totalArea)} m²</span>
                <span>Longitud: ${formatNumber(totalLength)} m</span>
                <span>Volumen: ${formatNumber(totalVolume)} m³</span>
            `;
        }

        if (activeTab === 'detalle') {
            const shownElements = filtered;

            let html = `
                <div style="font-size: 11px; margin-bottom: 6px; font-weight: 600; color: var(--text-med-gray); text-transform: uppercase;">
                    Mostrando ${shownElements.length} elementos filtrados
                </div>
                <table class="q-table">
                    <thead>
                        <tr>
                            <th style="width: 160px;">Estado</th>
                            <th>Clasificación</th>
                            <th>Tipo</th>
                            <th>Categoría</th>
                            <th>Elemento</th>
                            <th>Detalle</th>
                            <th>Material</th>
                            <th>Ubicación</th>
                            <th style="text-align: right;">Área (m²)</th>
                            <th style="text-align: right;">Longitud (m)</th>
                            <th style="text-align: right;">Volumen (m³)</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            if (shownElements.length === 0) {
                html += `<tr><td colspan="11" style="text-align: center; color: var(--text-med-gray); padding: 20px; font-style: italic;">No se encontraron elementos.</td></tr>`;
            } else {
                shownElements.forEach(el => {
                    const st = getElementStatusAtDate(el.id, selectedTimelineDate);
                    const elPartials = getPartialsForElement(el, selectedTimelineDate);
                    const hasPartials = elPartials.length > 0;
                    const summary = hasPartials ? computeElementPartialSummary(el, elPartials) : null;
                    const remPct = summary ? Math.round(summary.remRatio * 1000) / 10 : 100;
                    const dispArea = summary ? summary.remArea : (el.area || 0);
                    const dispLen = summary ? summary.remLength : (el.length || 0);
                    const dispVol = summary ? summary.remVolume : (el.volume || 0);
                    const isSelected = selectedElementIds.includes(el.expressID);
                    const cleanStKey = st.toLowerCase().replace(/ /g, '-').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                    const remMatchesFilter = filterStatus === 'Todos' || st === filterStatus;

                    const formatDimCell = (val: number, orig: number, decimals: number, bold = false) => {
                        if (orig <= 0 && val <= 0) return '-';
                        const mainTxt = val.toFixed(decimals);
                        if (!hasPartials) return mainTxt;
                        return `<div style="line-height:1.15;">
                            <div style="${bold ? 'font-weight:bold;' : ''}">${mainTxt}</div>
                            <div style="font-size:9px; color:#64748b; font-weight:normal;">de ${orig.toFixed(decimals)}</div>
                        </div>`;
                    };

                    html += `
                        <tr class="status-row-${cleanStKey} ${isSelected ? 'q-table-row-selected' : ''}" data-id="${el.id}" data-model="${el.modelUUID}" style="${!remMatchesFilter ? 'opacity: 0.45;' : ''}">
                            <td class="px-2 py-1">
                                <div style="display:flex; align-items:center; gap:4px;">
                                    <button type="button" class="status-pill-${cleanStKey} q-row-status-btn" data-id="${el.id}" style="padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: bold; border: none; cursor: pointer; text-transform: uppercase; flex: 1;" title="${hasPartials ? `Estado del saldo restante (${remPct}%) — los cortes parciales se descuentan en todas sus dimensiones` : 'Cambiar estado del elemento'}">
                                        ${hasPartials ? `${st} (${remPct}%)` : st}
                                    </button>
                                    <button type="button" class="q-row-partial-btn" data-id="${el.id}" title="Dibujar avance parcial en este elemento" style="padding:2px 5px; border-radius:4px; border:1px solid #0d9488; background:rgba(13,148,136,0.12); color:#0f766e; font-size:10px; cursor:pointer; flex-shrink:0;">
                                        <i class="fa-solid fa-draw-polygon"></i>
                                    </button>
                                </div>
                            </td>
                            <td>${el.classification}</td>
                            <td>${el.name}</td>
                            <td>${el.category}</td>
                            <td>${el.name}${hasPartials ? ' <span style="font-size:9px; font-weight:700; color:#0f766e; background:rgba(13,148,136,0.12); padding:1px 5px; border-radius:4px; margin-left:4px;">RESTO</span>' : ''}</td>
                            <td>${el.detail}</td>
                            <td>${el.material}</td>
                            <td>${el.level}</td>
                            <td style="text-align: right; font-family: monospace;">${formatDimCell(dispArea, el.area || 0, 2)}</td>
                            <td style="text-align: right; font-family: monospace;">${formatDimCell(dispLen, el.length || 0, 2)}</td>
                            <td style="text-align: right; font-family: monospace; font-weight: bold;">${formatDimCell(dispVol, el.volume || 0, 3, true)}</td>
                        </tr>
                    `;

                    // Sub-rows for each partial zone on this element (using normalized non-overflowing quantities)
                    if (summary) {
                        summary.normalizedPartials.forEach((item) => {
                            const p = item.record;
                            const pCleanKey = p.status.toLowerCase().replace(/ /g, '-').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                            const pPct = Math.round(item.ratio * 1000) / 10;
                            const pMatchesFilter = filterStatus === 'Todos' || p.status === filterStatus;
                            html += `
                                <tr class="q-partial-subrow" data-partial-id="${p.id}" style="background: rgba(13, 148, 136, 0.06); font-size: 11px; ${!pMatchesFilter ? 'opacity: 0.45;' : ''}">
                                    <td class="px-2 py-1" style="padding-left: 14px;">
                                        <button type="button" class="status-pill-${pCleanKey} q-partial-status-btn" data-partial-id="${p.id}" style="padding: 2px 6px; border-radius: 4px; font-size: 9px; font-weight: bold; border: none; cursor: pointer; text-transform: uppercase; width: 100%;" title="Cambiar estado de este corte parcial">
                                            ${p.status} (${pPct}%)
                                        </button>
                                    </td>
                                    <td colspan="5" style="color: #0f766e; font-weight: 600;">
                                        <i class="fa-solid fa-turn-up" style="transform: rotate(90deg); margin-right: 5px; opacity: 0.7;"></i>
                                        ${p.label} <span style="color:#64748b; font-weight:500; font-family:monospace; margin-left:6px;">[${p.date}]</span>
                                    </td>
                                    <td colspan="2" style="text-align: right;">
                                        <button type="button" class="q-partial-focus-btn" data-partial-id="${p.id}" title="Enfocar zona parcial en 3D" style="padding:2px 6px; border:1px solid #cbd5e1; background:#fff; color:#0f172a; border-radius:4px; cursor:pointer; font-size:10px; margin-right:4px;">
                                            <i class="fa-solid fa-crosshairs"></i> Ver
                                        </button>
                                        <button type="button" class="q-partial-del-btn" data-partial-id="${p.id}" title="Eliminar corte parcial" style="padding:2px 6px; border:1px solid #fecaca; background:#fef2f2; color:#dc2626; border-radius:4px; cursor:pointer; font-size:10px;">
                                            <i class="fa-solid fa-trash"></i>
                                        </button>
                                    </td>
                                    <td style="text-align: right; font-family: monospace; color: #0f766e; font-weight: 700;">${item.area > 0 ? item.area.toFixed(2) : '-'}</td>
                                    <td style="text-align: right; font-family: monospace; color: #0f766e; font-weight: 700;">${item.length > 0 ? item.length.toFixed(2) : '-'}</td>
                                    <td style="text-align: right; font-family: monospace; color: #0f766e; font-weight: 700;">${item.volume > 0 ? item.volume.toFixed(3) : '-'}</td>
                                </tr>
                            `;
                        });
                    }
                });
            }

            html += `
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;

            contentArea.querySelectorAll('tbody tr[data-id]').forEach(row => {
                row.addEventListener('click', (e: Event) => {
                    const me = e as MouseEvent;
                    if ((e.target as HTMLElement).closest('.q-row-status-btn, .q-row-partial-btn')) return;

                    const idStr = row.getAttribute('data-id') || '';
                    const id = parseInt(idStr, 10);

                    if (me.ctrlKey || multiSelectModeActive) {
                        if (selectedElementIds.includes(id)) {
                            selectedElementIds = selectedElementIds.filter(x => x !== id);
                        } else {
                            selectedElementIds.push(id);
                        }
                    } else {
                        if (selectedElementIds.length === 1 && selectedElementIds[0] === id) {
                            selectedElementIds = [];
                        } else {
                            selectedElementIds = [id];
                        }
                    }

                    (window as any).__noraCurrentSelectedIds = new Set(selectedElementIds);
                    const all = extractAllElements();
                    (window as any).__noraCurrentSelectedElements = all.filter(el => selectedElementIds.includes(Number(el.expressID || el.id)));

                    updateSelectedRowsInUI();
                    updateBulkActionBar();
                    highlightSelectionInViewer(all);
                });
            });

            contentArea.querySelectorAll('.q-row-status-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (selectedTimelineDate !== null) {
                        alert('No se pueden modificar estados al visualizar el historial de la línea de tiempo.');
                        return;
                    }
                    const id = (e.currentTarget as HTMLElement).getAttribute('data-id') || '';
                    const curSt = getElementStatusAtDate(id, null);
                    const nextSt = nextStatus(curSt);
                    if (id && nextSt) handleChangeStatus(id, nextSt);
                });
            });

            contentArea.querySelectorAll('.q-row-partial-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (selectedTimelineDate !== null) {
                        alert('Vuelve a "Hoy" en la línea de tiempo para dibujar un avance parcial.');
                        return;
                    }
                    const id = parseInt((e.currentTarget as HTMLElement).getAttribute('data-id') || '', 10);
                    if (Number.isFinite(id)) {
                        selectedElementIds = [id];
                    }
                    partialProgressManager.startDrawing('polygon');
                    renderToolbar(elements);
                });
            });

            contentArea.querySelectorAll('.q-partial-status-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (selectedTimelineDate !== null) {
                        alert('Vuelve a "Hoy" en la línea de tiempo para modificar el estado del corte parcial.');
                        return;
                    }
                    const pid = (e.currentTarget as HTMLElement).getAttribute('data-partial-id') || '';
                    const rec = partialRecords.find(r => r.id === pid);
                    if (rec) changePartialStatus(pid, nextStatus(rec.status));
                });
            });

            contentArea.querySelectorAll('.q-partial-focus-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const pid = (e.currentTarget as HTMLElement).getAttribute('data-partial-id') || '';
                    const rec = partialRecords.find(r => r.id === pid);
                    if (rec) partialProgressManager.focusOnRecord(rec);
                });
            });

            contentArea.querySelectorAll('.q-partial-del-btn').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const pid = (e.currentTarget as HTMLElement).getAttribute('data-partial-id') || '';
                    if (pid && confirm('¿Eliminar este corte de avance parcial?')) {
                        deletePartialRecord(pid);
                    }
                });
            });

        } else if (activeTab === 'estados') {
            const statusTotals: Record<ConstructionStatus, { count: number; length: number; area: number; volume: number }> = {
                'NINGUNO': { count: 0, length: 0, area: 0, volume: 0 },
                'EN PROGRESO': { count: 0, length: 0, area: 0, volume: 0 },
                'PARA INSPECCIÓN': { count: 0, length: 0, area: 0, volume: 0 },
                'APROBADO': { count: 0, length: 0, area: 0, volume: 0 },
                'CERRADO': { count: 0, length: 0, area: 0, volume: 0 },
                'RECHAZADO': { count: 0, length: 0, area: 0, volume: 0 }
            };

            let grandTotal = { count: 0, length: 0, area: 0, volume: 0 };

            filtered.forEach(el => {
                const slices = getElementStatusBreakdownForEl(el, selectedTimelineDate);
                slices.forEach(sl => {
                    const st = sl.status;
                    if (statusTotals[st]) {
                        statusTotals[st].count += sl.fraction;
                        statusTotals[st].length += sl.length;
                        statusTotals[st].area += sl.area;
                        statusTotals[st].volume += sl.volume;

                        grandTotal.count += sl.fraction;
                        grandTotal.length += sl.length;
                        grandTotal.area += sl.area;
                        grandTotal.volume += sl.volume;
                    }
                });
            });

            let html = `
                <div class="s-collapsible-segment" style="border: 1px solid var(--border-color); border-radius: 10px; overflow: hidden; margin-bottom: 12px; background: var(--card-bg);">
                    <button type="button" id="s-seg-summary-toggle" style="width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: var(--bg-hover); border: none; border-bottom: ${estadosSummaryCollapsed ? 'none' : '1px solid var(--border-color)'}; cursor: pointer; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; color: var(--text-dark-gray);">
                        <span><i class="fa-solid ${estadosSummaryCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}" style="margin-right: 6px;"></i> Resumen por Estado de Construcción</span>
                        <span style="font-family: monospace; font-weight: 700; font-size: 10px; opacity: 0.8;">${formatCount(grandTotal.count)} elem · ${grandTotal.area.toFixed(2)} m² · ${grandTotal.volume.toFixed(3)} m³</span>
                    </button>
                    <div id="s-seg-summary-body" style="display: ${estadosSummaryCollapsed ? 'none' : 'block'};">
                        <table class="q-table" style="margin: 0;">
                            <thead>
                                <tr>
                                    <th>Estado de Construcción</th>
                                    <th style="text-align: right;">Cantidad</th>
                                    <th style="text-align: right;">Área Total (m²)</th>
                                    <th style="text-align: right;">Longitud Total (m)</th>
                                    <th style="text-align: right;">Volumen Total (m³)</th>
                                </tr>
                            </thead>
                            <tbody>
            `;

            STATUS_ORDER.forEach(st => {
                const vals = statusTotals[st];
                const cleanStKey = st.toLowerCase().replace(/ /g, '-').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                html += `
                    <tr class="status-row-${cleanStKey}" data-status-row="${st}">
                        <td>
                            <span class="status-pill-${cleanStKey}" style="padding: 2px 8px; border-radius: 4px; font-size: 10px; font-weight: bold; text-transform: uppercase;">
                                ${st}
                            </span>
                        </td>
                        <td style="text-align: right; font-weight: bold;">${formatCount(vals.count)}</td>
                        <td style="text-align: right; font-family: monospace;">${vals.area > 0 ? vals.area.toFixed(2) : '-'}</td>
                        <td style="text-align: right; font-family: monospace;">${vals.length > 0 ? vals.length.toFixed(2) : '-'}</td>
                        <td style="text-align: right; font-family: monospace; font-weight: bold;">${vals.volume > 0 ? vals.volume.toFixed(3) : '-'}</td>
                    </tr>
                `;
            });

            html += `
                <tr style="background: #e2e8f0; font-weight: bold; border-top: 2px solid var(--border-color);">
                    <td>TOTAL GENERAL</td>
                    <td style="text-align: right;">${formatCount(grandTotal.count)}</td>
                    <td style="text-align: right; font-family: monospace;">${grandTotal.area.toFixed(2)}</td>
                    <td style="text-align: right; font-family: monospace;">${grandTotal.length.toFixed(2)}</td>
                    <td style="text-align: right; font-family: monospace;">${grandTotal.volume.toFixed(3)}</td>
                </tr>
                    </tbody>
                </table>
                    </div>
                </div>
                <div class="s-collapsible-segment" style="border: 1px solid var(--border-color); border-radius: 10px; overflow: hidden; background: var(--card-bg);">
                    <button type="button" id="s-seg-analytics-toggle" style="width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: var(--bg-hover); border: none; border-bottom: ${estadosAnalyticsCollapsed ? 'none' : '1px solid var(--border-color)'}; cursor: pointer; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; color: var(--text-dark-gray);">
                        <span><i class="fa-solid ${estadosAnalyticsCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}" style="margin-right: 6px;"></i> Estadísticas por Categoría, Nivel, Material y Nombre</span>
                        <span style="font-size: 10px; font-weight: 700; opacity: 0.75;">${estadosAnalyticsCollapsed ? 'Abrir' : 'Recoger'}</span>
                    </button>
                    <div id="s-seg-analytics-body" style="display: ${estadosAnalyticsCollapsed ? 'none' : 'block'}; padding: 10px;">
                        <div id="s-estados-analytics-host"></div>
                    </div>
                </div>
            `;

            contentArea.innerHTML = html;

            contentArea.querySelector('#s-seg-summary-toggle')?.addEventListener('click', () => {
                estadosSummaryCollapsed = !estadosSummaryCollapsed;
                renderTableData(elements);
            });
            contentArea.querySelector('#s-seg-analytics-toggle')?.addEventListener('click', () => {
                estadosAnalyticsCollapsed = !estadosAnalyticsCollapsed;
                renderTableData(elements);
            });

            contentArea.querySelectorAll('tbody tr[data-status-row]').forEach(row => {
                row.addEventListener('click', () => {
                    const st = row.getAttribute('data-status-row') || '';
                    const matchElements = filtered.filter(el =>
                        getElementStatusBreakdownForEl(el, selectedTimelineDate).some(sl => sl.status === st)
                    );

                    const map: Record<string, number[]> = {};
                    matchElements.forEach(el => {
                        if (!map[el.modelUUID]) map[el.modelUUID] = [];
                        map[el.modelUUID].push(el.expressID);
                    });

                    const highlighter = components.get(OBF.Highlighter);
                    if (highlighter) {
                        highlighter.highlightByID('select', map as any, true, true);
                    }
                });
            });

            const analyticsHost = contentArea.querySelector('#s-estados-analytics-host') as HTMLElement | null;
            const renderAnalyticsHost = (restoreSearchFocus = false) => {
                if (!analyticsHost) return;
                const prevSearchEl = analyticsHost.querySelector('#s-est-search') as HTMLInputElement | null;
                const prevCaret = prevSearchEl ? prevSearchEl.selectionStart : null;

                const { html: analyticsHtml, groups } = renderEstadosAnalyticsHtml(
                    filtered,
                    estadosAnalyticsState,
                    (el) => getElementStatusBreakdownForEl(el, selectedTimelineDate)
                );
                analyticsHost.innerHTML = analyticsHtml;

                analyticsHost.querySelectorAll('.s-est-subtab').forEach((btn) => {
                    btn.addEventListener('click', () => {
                        const tab = btn.getAttribute('data-est-tab') as EstadosGroupTab;
                        if (tab) {
                            estadosAnalyticsState.groupTab = tab;
                            estadosAnalyticsState.search = '';
                            renderAnalyticsHost(false);
                        }
                    });
                });

                analyticsHost.querySelectorAll('.s-est-metric-btn').forEach((btn) => {
                    btn.addEventListener('click', () => {
                        const mk = btn.getAttribute('data-est-metric') as EstadosMetricKey;
                        if (mk) {
                            estadosAnalyticsState.metric = mk;
                            renderAnalyticsHost(false);
                        }
                    });
                });

                const sortSel = analyticsHost.querySelector('#s-est-sort') as HTMLSelectElement | null;
                sortSel?.addEventListener('change', () => {
                    estadosAnalyticsState.sortBy = (sortSel.value as EstadosSortKey) || 'total';
                    renderAnalyticsHost(false);
                });

                const estSearchInput = analyticsHost.querySelector('#s-est-search') as HTMLInputElement | null;
                estSearchInput?.addEventListener('input', () => {
                    estadosAnalyticsState.search = estSearchInput.value;
                    renderAnalyticsHost(true);
                });
                if (restoreSearchFocus && estSearchInput) {
                    estSearchInput.focus();
                    const pos = prevCaret !== null ? prevCaret : estSearchInput.value.length;
                    estSearchInput.setSelectionRange(pos, pos);
                }

                analyticsHost.querySelectorAll('tr.s-est-group-row').forEach((row) => {
                    row.addEventListener('click', () => {
                        const idx = parseInt(row.getAttribute('data-est-group-idx') || '-1', 10);
                        const grp = groups[idx];
                        if (!grp || !grp.elements.length) return;
                        const map: Record<string, number[]> = {};
                        grp.elements.forEach((el) => {
                            if (!map[el.modelUUID]) map[el.modelUUID] = [];
                            map[el.modelUUID].push(el.expressID);
                        });
                        const hl = components.get(OBF.Highlighter);
                        if (hl) {
                            hl.highlightByID('select', map as any, true, true);
                        }
                    });
                });
            };
            renderAnalyticsHost(false);

        } else if (activeTab === 'historial') {
            let html = `
                <table class="q-table">
                    <thead>
                        <tr>
                            <th>ID Express</th>
                            <th>Nombre</th>
                            <th>Ninguno</th>
                            <th>En Progreso</th>
                            <th>Para Inspección</th>
                            <th>Aprobado</th>
                            <th>Cerrado</th>
                            <th>Rechazado</th>
                        </tr>
                    </thead>
                    <tbody>
            `;

            if (filtered.length === 0) {
                html += `<tr><td colspan="8" style="text-align: center; color: var(--text-med-gray); padding: 20px;">No hay datos de historial.</td></tr>`;
            } else {
                const maxRows = 200;
                const pageHist = filtered.slice(0, maxRows);

                pageHist.forEach(el => {
                    const hist = elementHistory[el.id] || [];
                    const dates: Record<string, string> = {};
                    hist.forEach(h => {
                        if (h.at) {
                            const d = new Date(h.at);
                            dates[h.status] = d.toLocaleString('es-CO', { hour12: false }).split(',')[0];
                        }
                    });
                    const elPartials = getPartialsForElement(el, selectedTimelineDate);
                    elPartials.forEach(p => {
                        const pct = Math.round((Number(p.ratio) || 0) * 100);
                        const label = `${p.date} (${pct}%)`;
                        dates[p.status] = dates[p.status] ? `${dates[p.status]} · ${label}` : label;
                    });

                    html += `
                        <tr data-id="${el.id}">
                            <td><strong>${el.expressID}</strong></td>
                            <td>${el.name}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #64748b;">${dates.NINGUNO || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #b45309;">${dates['EN PROGRESO'] || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #1d4ed8;">${dates['PARA INSPECCIÓN'] || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #047857;">${dates.APROBADO || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #15803d;">${dates.CERRADO || '-'}</td>
                            <td style="font-family: monospace; font-size: 10px; color: #b91c1c;">${dates.RECHAZADO || '-'}</td>
                        </tr>
                    `;
                });
            }

            html += `
                    </tbody>
                </table>
            `;

            contentArea.innerHTML = html;
        }
    }

    function exportCurrentTabToCsv() {
        const elements = extractAllElements();
        let csvContent = '';
        let filename = `avance_${activeTab}.csv`;

        let filtered = elements;
        if (searchQuery.trim() !== '') {
            const q = searchQuery.toLowerCase();
            filtered = filtered.filter(e => e.id.includes(q) || e.name.toLowerCase().includes(q));
        }
        if (filterClassification !== 'Todos') {
            filtered = filtered.filter(e => e.classification === filterClassification);
        }
        if (filterLevel !== 'Todos') {
            filtered = filtered.filter(e => e.level === filterLevel);
        }
        if (filterStatus !== 'Todos') {
            filtered = filtered.filter(e =>
                getElementStatusBreakdownForEl(e, selectedTimelineDate).some(sl => sl.status === filterStatus)
            );
        }

        const escapeCsvValue = (val: any) => {
            const str = val === undefined || val === null ? '' : String(val);
            if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
                return `"${str.replace(/"/g, '""')}"`;
            }
            return str;
        };

        if (activeTab === 'detalle') {
            const headers = ['Estado', 'Tipo Registro', 'Corte / Nota', 'Fecha Corte', 'Porcentaje (%)', 'Clasificacion', 'Tipo', 'Categoria', 'Elemento', 'Detalle', 'Material', 'Ubicacion', 'Area M2', 'Longitud M', 'Volumen M3'];
            csvContent += headers.join(',') + '\r\n';
            filtered.forEach(el => {
                const elPartials = getPartialsForElement(el, selectedTimelineDate);
                if (elPartials.length === 0) {
                    const st = getElementStatusAtDate(el.id, selectedTimelineDate);
                    const row = [st, 'COMPLETO', '', '', '100', el.classification, el.name, el.category, el.name, el.detail, el.material, el.level, el.area.toFixed(2), el.length.toFixed(2), el.volume.toFixed(3)];
                    csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                } else {
                    const st = getElementStatusAtDate(el.id, selectedTimelineDate);
                    const summary = computeElementPartialSummary(el, elPartials);
                    if (summary.remRatio > 1e-4 || summary.remArea > 1e-4 || summary.remVolume > 1e-4 || summary.remLength > 1e-4) {
                        const row = [
                            st, 'SALDO / RESTO', 'Resto del elemento', '', (summary.remRatio * 100).toFixed(1),
                            el.classification, el.name, el.category, el.name, el.detail, el.material, el.level,
                            summary.remArea.toFixed(2), summary.remLength.toFixed(2), summary.remVolume.toFixed(3)
                        ];
                        csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                    }
                    summary.normalizedPartials.forEach(item => {
                        const p = item.record;
                        const row = [
                            p.status, 'PARCIAL', p.label, p.date, (item.ratio * 100).toFixed(1),
                            el.classification, el.name, el.category, el.name, el.detail, el.material, el.level,
                            item.area.toFixed(2), item.length.toFixed(2), item.volume.toFixed(3)
                        ];
                        csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
                    });
                }
            });
        } else if (activeTab === 'estados') {
            const headers = ['Estado de Construccion', 'Cantidad', 'Area Total (m2)', 'Longitud Total (m)', 'Volumen Total (m3)'];
            csvContent += headers.join(',') + '\r\n';

            const statusTotals: Record<ConstructionStatus, { count: number; length: number; area: number; volume: number }> = {
                'NINGUNO': { count: 0, length: 0, area: 0, volume: 0 },
                'EN PROGRESO': { count: 0, length: 0, area: 0, volume: 0 },
                'PARA INSPECCIÓN': { count: 0, length: 0, area: 0, volume: 0 },
                'APROBADO': { count: 0, length: 0, area: 0, volume: 0 },
                'CERRADO': { count: 0, length: 0, area: 0, volume: 0 },
                'RECHAZADO': { count: 0, length: 0, area: 0, volume: 0 }
            };
            let grandTotal = { count: 0, length: 0, area: 0, volume: 0 };

            filtered.forEach(el => {
                const slices = getElementStatusBreakdownForEl(el, selectedTimelineDate);
                slices.forEach(sl => {
                    const st = sl.status;
                    if (statusTotals[st]) {
                        statusTotals[st].count += sl.fraction;
                        statusTotals[st].length += sl.length;
                        statusTotals[st].area += sl.area;
                        statusTotals[st].volume += sl.volume;

                        grandTotal.count += sl.fraction;
                        grandTotal.length += sl.length;
                        grandTotal.area += sl.area;
                        grandTotal.volume += sl.volume;
                    }
                });
            });

            STATUS_ORDER.forEach(st => {
                const vals = statusTotals[st];
                const row = [
                    st,
                    vals.count.toFixed(2),
                    vals.area.toFixed(2),
                    vals.length.toFixed(2),
                    vals.volume.toFixed(3)
                ];
                csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
            });
            const totalRow = [
                'TOTAL GENERAL',
                grandTotal.count.toFixed(2),
                grandTotal.area.toFixed(2),
                grandTotal.length.toFixed(2),
                grandTotal.volume.toFixed(3)
            ];
            csvContent += totalRow.map(escapeCsvValue).join(',') + '\r\n';

            // Append active ESTADOS breakdown sub-tab (Categoría / Nivel / Material / Nombre) in active metric only
            const tabMeta = GROUP_TAB_LABELS[estadosAnalyticsState.groupTab];
            const activeM = estadosAnalyticsState.metric;
            const mInfo = METRIC_LABELS[activeM];
            const { groups: groupedExport } = computeGroupedEstadosStats(
                filtered,
                estadosAnalyticsState.groupTab,
                activeM,
                (el) => getElementStatusBreakdownForEl(el, selectedTimelineDate),
                { sortBy: estadosAnalyticsState.sortBy, search: estadosAnalyticsState.search }
            );
            csvContent += '\r\n';
            csvContent += [
                tabMeta.colTitle,
                '% Avance Ejecutado',
                `Ninguno (${mInfo.unit})`,
                `En Progreso (${mInfo.unit})`,
                `Para Inspeccion (${mInfo.unit})`,
                `Aprobado (${mInfo.unit})`,
                `Cerrado (${mInfo.unit})`,
                `Rechazado (${mInfo.unit})`,
                `Total (${mInfo.unit})`
            ].map(escapeCsvValue).join(',') + '\r\n';

            groupedExport.forEach((g) => {
                csvContent += [
                    g.key,
                    g.pctExecuted.toFixed(1),
                    g.byStatus['NINGUNO'][activeM].toFixed(mInfo.decimals),
                    g.byStatus['EN PROGRESO'][activeM].toFixed(mInfo.decimals),
                    g.byStatus['PARA INSPECCIÓN'][activeM].toFixed(mInfo.decimals),
                    g.byStatus['APROBADO'][activeM].toFixed(mInfo.decimals),
                    g.byStatus['CERRADO'][activeM].toFixed(mInfo.decimals),
                    g.byStatus['RECHAZADO'][activeM].toFixed(mInfo.decimals),
                    g.totals[activeM].toFixed(mInfo.decimals)
                ].map(escapeCsvValue).join(',') + '\r\n';
            });

        } else if (activeTab === 'historial') {
            const headers = ['ID Express', 'Nombre', 'Ninguno', 'En Progreso', 'Para Inspeccion', 'Aprobado', 'Cerrado', 'Rechazado'];
            csvContent += headers.join(',') + '\r\n';

            filtered.forEach(el => {
                const hist = elementHistory[el.id] || [];
                const dates: Record<string, string> = {};
                hist.forEach(h => {
                    if (h.at) {
                        const d = new Date(h.at);
                        dates[h.status] = d.toLocaleString('es-CO', { hour12: false });
                    }
                });
                const row = [
                    el.expressID,
                    el.name,
                    dates.NINGUNO || '',
                    dates['EN PROGRESO'] || '',
                    dates['PARA INSPECCIÓN'] || '',
                    dates.APROBADO || '',
                    dates.CERRADO || '',
                    dates.RECHAZADO || ''
                ];
                csvContent += row.map(escapeCsvValue).join(',') + '\r\n';
            });
        }

        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        if (link.download !== undefined) {
            const url = URL.createObjectURL(blob);
            link.setAttribute('href', url);
            link.setAttribute('download', filename);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    }

    if (csvBtn) {
        csvBtn.addEventListener('click', () => {
            exportCurrentTabToCsv();
        });
    }

    (window as any).refreshStatusUI = renderStatusContent;

    // =========================================================================
    // nora AI — API DE ANÁLISIS DE ESTADOS (lectura de los estados reales del
    // módulo Control de Avance para que el Copilot pueda consultarlos/aislarlos)
    // =========================================================================
    const AI_STATUS_WEIGHTS: Record<ConstructionStatus, number> = {
        'NINGUNO': 0,
        'EN PROGRESO': 0.4,
        'PARA INSPECCIÓN': 0.8,
        'APROBADO': 1,
        'CERRADO': 1,
        'RECHAZADO': 0
    };
    const aiNorm = (s: any) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const aiRound = (n: number, d = 2) => Math.round((n || 0) * Math.pow(10, d)) / Math.pow(10, d);
    const aiPct = (part: number, total: number) => total > 0 ? aiRound((part / total) * 100, 1) : 0;
    const getCriticalDays = () => {
        const cfg = (window as any).NORA_STATUS_CRITICAL_DAYS || {};
        return {
            inspeccion: Number(cfg.inspeccion) > 0 ? Number(cfg.inspeccion) : 7,
            progreso: Number(cfg.progreso) > 0 ? Number(cfg.progreso) : 15
        };
    };

    function aiGetStatus(el: any, dateStr: string | null = null): ConstructionStatus {
        let st = getElementStatusAtDate(el, dateStr);
        if (st === 'NINGUNO' && !dateStr && el?.isEjecutado) st = 'APROBADO';
        return st;
    }

    function aiGetLastChange(el: any): string | null {
        for (const k of getCandidateKeys(el)) {
            const h = elementHistory[k];
            if (h && h.length > 0) return h[h.length - 1].at || null;
        }
        return null;
    }

    type AIStatusFilters = {
        statuses?: string[];
        classifications?: string[];
        levels?: string[];
        models?: string[];
        criticalOnly?: boolean;
        date?: string | null;
    };

    const matchesLoose = (value: string, targets: string[]) => {
        const v = aiNorm(value);
        return targets.some(t => {
            const n = aiNorm(t);
            return !!n && !!v && (v === n || v.includes(n) || n.includes(v));
        });
    };

    function aiDescribeElement(el: any, dateStr: string | null) {
        const status = aiGetStatus(el, dateStr);
        const slices = getElementStatusBreakdownForEl(el, dateStr);
        const lastChange = aiGetLastChange(el);
        const days = lastChange ? Math.floor((Date.now() - new Date(lastChange).getTime()) / 86400000) : null;
        const lim = getCriticalDays();
        let critical = false;
        let reason = '';
        if (status === 'RECHAZADO') { critical = true; reason = 'Rechazado — requiere reproceso'; }
        else if (status === 'PARA INSPECCIÓN' && days !== null && days > lim.inspeccion) { critical = true; reason = `Inspección pendiente hace ${days} días`; }
        else if (status === 'EN PROGRESO' && days !== null && days > lim.progreso) { critical = true; reason = `En progreso sin cambios hace ${days} días`; }
        return {
            modelUUID: el.modelUUID,
            modelName: el.modelName,
            expressID: el.expressID,
            id: el.id,
            name: el.nombreIntegrado || el.name || '',
            classification: el.classification || 'SIN CLASIFICACIÓN',
            level: el.level || 'SIN NIVEL',
            volume: el.volume || 0,
            area: el.area || 0,
            length: el.length || 0,
            status,
            slices,
            hasPartials: slices.some(s => s.isPartial),
            lastChange,
            daysInStatus: days,
            critical,
            reason
        };
    }

    function aiGetElements(filters: AIStatusFilters = {}) {
        const dateStr = filters.date === undefined ? null : filters.date;
        const wanted = (filters.statuses || []).map(s => s === 'CRITICO' ? s : normalizeConstructionStatus(s));
        const wantsCritical = !!filters.criticalOnly || wanted.includes('CRITICO' as any);
        const realStatuses = wanted.filter(s => s !== ('CRITICO' as any));
        const out: ReturnType<typeof aiDescribeElement>[] = [];
        const all = extractAllElements();
        const resolveTargets = (field: 'classification' | 'level' | 'modelName', targets?: string[]) => {
            if (!targets || targets.length === 0) return null;
            const values = Array.from(new Set(all.map(e => String(e[field] || ''))));
            const accepted = new Set<string>();
            for (const t of targets) {
                const exact = values.filter(v => aiNorm(v) === aiNorm(t));
                (exact.length > 0 ? exact : values.filter(v => matchesLoose(v, [t]))).forEach(v => accepted.add(v));
            }
            return accepted;
        };
        const clsSet = resolveTargets('classification', filters.classifications);
        const lvlSet = resolveTargets('level', filters.levels);
        const mdlSet = resolveTargets('modelName', filters.models);
        for (const el of all) {
            if (mdlSet && !mdlSet.has(String(el.modelName || ''))) continue;
            if (clsSet && !clsSet.has(String(el.classification || ''))) continue;
            if (lvlSet && !lvlSet.has(String(el.level || ''))) continue;
            const d = aiDescribeElement(el, dateStr);
            const statusOk = realStatuses.length === 0 || realStatuses.includes(d.status) || d.slices.some(s => realStatuses.includes(s.status));
            const criticalOk = d.critical;
            if (wantsCritical && realStatuses.length > 0) { if (!(statusOk || criticalOk)) continue; }
            else if (wantsCritical) { if (!criticalOk) continue; }
            else if (!statusOk) continue;
            out.push(d);
        }
        return out;
    }

    function aiSummarize(rows: ReturnType<typeof aiDescribeElement>[]) {
        const counts: Record<string, number> = {};
        const volumes: Record<string, number> = {};
        const areas: Record<string, number> = {};
        STATUS_ORDER.forEach(s => { counts[s] = 0; volumes[s] = 0; areas[s] = 0; });
        let totalVol = 0, totalArea = 0, weighted = 0, weightedVol = 0, critical = 0;
        for (const r of rows) {
            const slices = Array.isArray(r.slices) && r.slices.length > 0
                ? r.slices
                : [{ status: r.status, fraction: 1, area: r.area, volume: r.volume, length: r.length }];
            for (const sl of slices) {
                counts[sl.status] = (counts[sl.status] || 0) + sl.fraction;
                volumes[sl.status] = (volumes[sl.status] || 0) + sl.volume;
                areas[sl.status] = (areas[sl.status] || 0) + sl.area;
                weighted += (AI_STATUS_WEIGHTS[sl.status] || 0) * sl.fraction;
                weightedVol += (AI_STATUS_WEIGHTS[sl.status] || 0) * sl.volume;
            }
            totalVol += r.volume;
            totalArea += r.area;
            if (r.critical) critical++;
        }
        const total = rows.length;
        const aprob = counts['APROBADO'] + counts['CERRADO'];
        const prog = counts['EN PROGRESO'] + counts['PARA INSPECCIÓN'];
        return {
            total,
            counts,
            volumes: Object.fromEntries(Object.entries(volumes).map(([k, v]) => [k, aiRound(v)])),
            areas: Object.fromEntries(Object.entries(areas).map(([k, v]) => [k, aiRound(v)])),
            totalVol: aiRound(totalVol),
            totalArea: aiRound(totalArea),
            pct: Object.fromEntries(STATUS_ORDER.map(s => [s, aiPct(counts[s], total)])),
            pctAprobado: aiPct(aprob, total),
            pctEnProgreso: aiPct(prog, total),
            pctPendiente: aiPct(counts['NINGUNO'], total),
            pctRechazado: aiPct(counts['RECHAZADO'], total),
            pctAprobadoVolumen: aiPct(volumes['APROBADO'] + volumes['CERRADO'], totalVol),
            avancePonderado: total > 0 ? aiRound((weighted / total) * 100, 1) : 0,
            avancePonderadoVolumen: totalVol > 0 ? aiRound((weightedVol / totalVol) * 100, 1) : 0,
            criticos: critical
        };
    }

    function aiGroupBy(rows: ReturnType<typeof aiDescribeElement>[], key: 'classification' | 'level') {
        const groups = new Map<string, ReturnType<typeof aiDescribeElement>[]>();
        for (const r of rows) {
            const k = r[key] || 'SIN DATO';
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k)!.push(r);
        }
        return Array.from(groups.entries()).map(([name, list]) => {
            const s = aiSummarize(list);
            return {
                name,
                total: s.total,
                counts: s.counts,
                totalVol: s.totalVol,
                pctAprobado: s.pctAprobado,
                pctEnProgreso: s.pctEnProgreso,
                pctPendiente: s.pctPendiente,
                pctRechazado: s.pctRechazado,
                avancePonderado: s.avancePonderado,
                criticos: s.criticos
            };
        }).sort((a, b) => b.total - a.total);
    }

    function aiGetStats(filters: AIStatusFilters = {}) {
        const rows = aiGetElements({ ...filters, statuses: undefined, criticalOnly: false });
        const summary = aiSummarize(rows);
        const criticalRows = rows.filter(r => r.critical)
            .sort((a, b) => (a.status === 'RECHAZADO' ? -1 : 0) - (b.status === 'RECHAZADO' ? -1 : 0) || (b.daysInStatus || 0) - (a.daysInStatus || 0));
        const lim = getCriticalDays();
        const weekAgo = Date.now() - 7 * 86400000;
        const recentChanges = rows.filter(r => r.lastChange && new Date(r.lastChange).getTime() >= weekAgo).length;
        const byClassification = aiGroupBy(rows, 'classification');
        const byLevel = aiGroupBy(rows, 'level');
        return {
            ...summary,
            filters: { classifications: filters.classifications || [], levels: filters.levels || [], models: filters.models || [] },
            timelineDate: filters.date ?? selectedTimelineDate ?? null,
            pesosAvance: AI_STATUS_WEIGHTS,
            umbralesCriticos: { inspeccionDias: lim.inspeccion, progresoDias: lim.progreso },
            critical: {
                total: criticalRows.length,
                rechazados: criticalRows.filter(r => r.status === 'RECHAZADO').length,
                inspeccionVencida: criticalRows.filter(r => r.status === 'PARA INSPECCIÓN').length,
                estancados: criticalRows.filter(r => r.status === 'EN PROGRESO').length,
                top: criticalRows.slice(0, 15).map(r => ({
                    expressID: r.expressID, name: r.name, classification: r.classification,
                    level: r.level, status: r.status, days: r.daysInStatus, reason: r.reason
                }))
            },
            cambiosUltimos7Dias: recentChanges,
            byClassification,
            byLevel,
            classificationNames: byClassification.map(c => c.name),
            levelNames: byLevel.map(l => l.name)
        };
    }

    function aiSyncTable(opts: { status?: string; classification?: string; level?: string; colors?: boolean }) {
        filterStatus = opts.status && opts.status !== 'CRITICO' ? normalizeConstructionStatus(opts.status) : 'Todos';
        if (opts.classification !== undefined) {
            const match = Array.from(new Set(extractAllElements().map(e => e.classification))).find(c => matchesLoose(c, [opts.classification!]));
            filterClassification = match || 'Todos';
        }
        if (opts.level !== undefined) {
            const match = Array.from(new Set(extractAllElements().map(e => e.level))).find(l => matchesLoose(l, [opts.level!]));
            filterLevel = match || 'Todos';
        }
        if (typeof opts.colors === 'boolean') statusColorsEnabled = opts.colors;
        renderStatusContent();
    }

    function aiSetStatusColors(enabled: boolean) {
        statusColorsEnabled = enabled;
        applyStatusColorizationToViewer(extractAllElements());
        renderStatusContent();
    }

    (window as any).noraStatusAPI = {
        STATUS_ORDER,
        getStatus: (el: any, dateStr?: string | null) => aiGetStatus(el, dateStr === undefined ? selectedTimelineDate : dateStr),
        getElementStatusBreakdown: (el: any, dateStr?: string | null) => getElementStatusBreakdownForEl(el, dateStr === undefined ? selectedTimelineDate : dateStr),
        getPartialRecords: () => partialRecords.slice(),
        getSelectedTimelineDate: () => selectedTimelineDate,
        getElements: aiGetElements,
        getStats: aiGetStats,
        syncTable: aiSyncTable,
        setStatusColors: aiSetStatusColors
    };
    (window as any).getLiveStatusStats = () => aiGetStats();
}

async function classifyModel(model: any) {
    logToScreen('Clasificando modelo...');
    const modelUUID = model.uuid;
    clearModelFromIndex(modelUUID);

    // Per-element value maps
    const integratedClassById = new Map<number, string>();
    const integratedLevelById = new Map<number, string>();
    const integratedMaterialById = new Map<number, string>();
    const integratedNameById = new Map<number, string>();
    const elementNameById = new Map<number, string>();
    const integratedSubById = new Map<number, string>();
    const elementFallbackById = new Map<number, string>();
    const integratedCategoryById = new Map<number, string>();
    const integratedDetailById = new Map<number, string>();
    const integratedVolumeById = new Map<number, number>();
    const integratedAreaById = new Map<number, number>();
    const integratedLengthById = new Map<number, number>();
    const integratedModularById = new Map<number, boolean>();
    const integratedEjecutadoById = new Map<number, boolean>();

    // Helper: unwrap {type, value} objects or return plain string
    const extractRaw = (val: any): string | null => {
        if (val === undefined || val === null) return null;
        const v = (typeof val === 'object' && 'value' in val) ? val.value : val;
        if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
        return null;
    };

    const getVal = (obj: any, ...keys: string[]): string | null => {
        if (!obj || typeof obj !== 'object') return null;

        // 1. Direct top-level match (0ms)
        for (const k of keys) {
            const res = extractRaw(obj[k]);
            if (res !== null) return res;
        }

        // 2. Direct sub-containers (attrs.data, attrs.attributes, attrs.psets, attrs.properties)
        const subContainers = [obj.data, obj.attributes, obj.psets, obj.properties];
        for (const sub of subContainers) {
            if (sub && typeof sub === 'object') {
                for (const k of keys) {
                    const res = extractRaw(sub[k]);
                    if (res !== null) return res;
                }
            }
        }

        // 3. Normalized direct match (handles CLASIFICACIÓN / CLASIFICACIÃ"N)
        const normalizedTargets = new Set(keys.map(k => normalizePropKey(k)).filter(Boolean));
        for (const actualKey of Object.keys(obj)) {
            if (normalizedTargets.has(normalizePropKey(actualKey))) {
                const res = extractRaw(obj[actualKey]);
                if (res !== null) return res;
            }
        }

        // 4. Shallow scan of direct child objects only (depth = 1, e.g. custom Pset objects)
        for (const key of Object.keys(obj)) {
            if (key === 'ObjectPlacement' || key === 'Representation' || key === 'OwnerHistory' || key === 'geometry') continue;
            const child = obj[key];
            if (child && typeof child === 'object' && !Array.isArray(child)) {
                for (const k of keys) {
                    const res = extractRaw(child[k]);
                    if (res !== null) return res;
                }
            }
        }

        return null;
    };

    // Helper: read integrated fields from an attribute object (O(1) fast path when pre-normalized by Worker)
    const readFields = (attrs: any, expressID: number) => {
        const isPreNorm = Boolean(attrs && attrs.__noraNormalized);
        let clasif = isPreNorm
            ? extractRaw(attrs['CLASIFICACIÓN'] ?? attrs['CLASIFICACION'] ?? attrs['classification'])
            : getVal(attrs, 'CLASIFICACIÓN', 'CLASIFICACION', 'CLASIFICACIÃ"N', 'CLASIFICACIÃ“N', 'CLASIFICACI\u00c3\u0093N', 'Clasificación', 'Clasificacion', 'clasificación', 'clasificacion', 'classification', 'Classification');

        let nivel = isPreNorm
            ? extractRaw(attrs['NIVEL INTEGRADO'] ?? attrs['level'])
            : getVal(attrs,
                'NIVEL INTEGRADO', 'Nivel Integrado', 'nivel integrado',
                'NIVEL', 'Nivel', 'nivel', 'Level', 'level', 'LEVEL',
                'Storey', 'storey', 'Piso', 'piso', 'Planta', 'planta',
                'Building Story', 'IfcBuildingStorey');

        const material = isPreNorm
            ? extractRaw(attrs['MATERIAL INTEGRADO'] ?? attrs['material'])
            : getVal(attrs,
                'MATERIAL INTEGRADO', 'Material Integrado', 'material integrado', 'MATERIAL_INTEGRADO', 'material_integrado');
        if (material) integratedMaterialById.set(expressID, material);

        let nombre = isPreNorm
            ? extractRaw(attrs['NOMBRE INTEGRADO'])
            : getVal(attrs,
                'NOMBRE INTEGRADO', 'Nombre Integrado', 'nombre integrado', 'NOMBRE_INTEGRADO', 'nombre_integrado');

        const instName = extractRaw(attrs.Name ?? attrs.name ?? attrs.Tag ?? attrs.tag) ?? (isPreNorm ? null : getVal(attrs, 'Name', 'name', 'tag', 'Tag'));
        if (instName) elementNameById.set(expressID, instName);

        const sub = isPreNorm
            ? extractRaw(attrs['SUBPROYECTOS INTEGRADO'])
            : getVal(attrs,
                'SUBPROYECTOS INTEGRADO', 'Subproyectos Integrado', 'subproyectos integrado',
                'SUBPROYECTO INTEGRADO', 'Workset1', 'Workset');
        if (sub) integratedSubById.set(expressID, sub);

        const category = extractRaw(attrs.type ?? attrs.ifcType ?? attrs._category ?? attrs.Category ?? attrs.ObjectType) ?? clasif ?? (isPreNorm ? null : getVal(attrs, 'type', 'ifcType', 'Category', 'ObjectType', 'CLASIFICACIÓN', 'Clasificación', 'CATEGORÍA', 'TIPO', 'DETALLE'));
        if (category) integratedCategoryById.set(expressID, category);

        const detail = isPreNorm
            ? extractRaw(attrs['DETALLE'])
            : getVal(attrs, 'DETALLE', 'Detalle', 'detalle');
        if (detail) integratedDetailById.set(expressID, detail);

        let volume = isPreNorm
            ? extractRaw(attrs['VOLUMEN INTEGRADO'])
            : getVal(attrs, 'VOLUMEN INTEGRADO', 'Volumen Integrado', 'volumen integrado', 'VOLUMEN_INTEGRADO', 'volumen_integrado', 'NetVolume', 'GrossVolume', 'Volumen', 'Volume');
        let area = isPreNorm
            ? extractRaw(attrs['AREA INTEGRADO'])
            : getVal(attrs, 'AREA INTEGRADO', 'ÁREA INTEGRADO', 'Area Integrado', 'Área Integrado', 'area integrado', 'área integrado', 'AREA_INTEGRADO', 'ÁREA_INTEGRADO', 'NetSideArea', 'GrossSideArea', 'NetArea', 'GrossArea', 'Area', 'Área');

        // Soporte O(1) para componentes de escaleras (Tramos y Descansillos) usando mapa pre-indexado
        const rawCat = String(attrs._category || attrs.category || attrs.type || attrs.ifcType || category || '').toUpperCase();
        const rawNom = String(instName || attrs.Name || attrs.name || '');
        const isStair = rawCat.includes('STAIR') || rawCat.includes('ESCALERA') || rawNom.includes('Run ') || (rawNom.includes('Escalera') && rawNom.includes('Landing'));

        if (isStair) {
            if (!clasif) clasif = 'ESCALERAS';
            if ((!nivel || !volume || !area || !nombre) && model.properties) {
                const mId = rawNom.match(/(?:Escalera:?|Stairs?:?)(\d+)/i);
                const pTag = mId ? mId[1] : null;
                const pEnt = (pTag && (
                    model._stairParentsByTag?.get(pTag) ||
                    model._propertiesByTag?.get(pTag) ||
                    model.properties[pTag]
                )) || model._firstStairParent || null;
                if (pEnt) {
                    if (!nivel) nivel = extractRaw(pEnt['NIVEL INTEGRADO'] ?? pEnt['level']) ?? getVal(pEnt, 'NIVEL INTEGRADO', 'Nivel', 'Level', 'Storey');
                    if (!volume) volume = extractRaw(pEnt['VOLUMEN INTEGRADO']) ?? getVal(pEnt, 'VOLUMEN INTEGRADO', 'NetVolume', 'Volume');
                    if (!area) area = extractRaw(pEnt['AREA INTEGRADO']) ?? getVal(pEnt, 'AREA INTEGRADO', 'NetArea', 'Area');
                    if (!nombre) nombre = extractRaw(pEnt['NOMBRE INTEGRADO']) ?? getVal(pEnt, 'NOMBRE INTEGRADO');
                }
            }
        }

        if (clasif) integratedClassById.set(expressID, clasif);
        if (nivel) integratedLevelById.set(expressID, nivel);
        if (nombre) integratedNameById.set(expressID, nombre);
        if (volume) integratedVolumeById.set(expressID, parseNumGlobal(volume));
        if (area) integratedAreaById.set(expressID, parseNumGlobal(area));

        const length = isPreNorm
            ? extractRaw(attrs['LONGITUD INTEGRADO'])
            : getVal(attrs, 'LONGITUD INTEGRADO', 'Longitud Integrado', 'longitud integrado', 'LONGITUD_INTEGRADO', 'longitud_integrado', 'Length', 'Longitud', 'length', 'longitud', 'LONGITUD');
        if (length) integratedLengthById.set(expressID, parseNumGlobal(length));

        if (checkIsModular(attrs)) {
            integratedModularById.set(expressID, true);
        }

        if (checkIsEjecutado(attrs)) {
            integratedEjecutadoById.set(expressID, true);
        }

        if (!clasif) {
            const name = getVal(attrs, 'Name', 'name', 'ObjectType', 'objectType');
            if (name) elementFallbackById.set(expressID, name);
        }

        return !!clasif;
    };

    let idsWithGeometry: number[] = [];
    try {
        idsWithGeometry = await model.getItemsIdsWithGeometry().catch(() => []);
    } catch (e) {
        console.warn('[Classify] getItemsIdsWithGeometry error:', e);
    }

    const hasExtProps = model.properties && Object.keys(model.properties).length > 0;

    if (!hasExtProps && idsWithGeometry && idsWithGeometry.length > 0) {
        // Only run fragments.getData() if NO external JSON properties were provided
        logToScreen(`[Classify] Obteniendo propiedades nativas de ${idsWithGeometry.length} elementos...`);
        const CHUNK = 1000;
        for (let i = 0; i < idsWithGeometry.length; i += CHUNK) {
            const chunk = idsWithGeometry.slice(i, i + CHUNK);
            try {
                const result = await fragments.getData({ [modelUUID]: chunk } as any, { attributesDefault: true } as any);
                const items: any[] = (result as any)[modelUUID] || (result ? Object.values(result)[0] as any : []) || [];
                items.forEach((raw: any, idx: number) => {
                    const localId: number = chunk[idx];
                    if (localId === undefined) return;
                    const attrs = raw?.data || raw?.attributes || raw || {};
                    readFields(attrs, localId);
                });
            } catch (e) {
                console.warn('[Classify] getData chunk error:', e);
            }
            await yieldToMain();
        }
    } else if (hasExtProps) {
        // Fast path: Classify directly from model.properties in memory (< 50ms)
        let processed = 0;
        for (const keyStr in model.properties) {
            const numericId = parseInt(keyStr, 10);
            if (isNaN(numericId)) continue;
            const entity = model.properties[keyStr];
            if (!entity || typeof entity !== 'object') continue;
            const cat = String(entity.type || entity.category || entity._category || '');
            if (isNonPhysicalIfcEntity(cat)) continue;

            const targetId = entity.localId !== undefined ? Number(entity.localId) : numericId;
            readFields(entity, targetId);
            if (++processed % 3000 === 0) await yieldToMain();
        }
    }

    // --- Build index ---
    // Ensure all elements with geometry are included and have metadata resolved
    for (const geomId of idsWithGeometry) {
        if (!integratedClassById.has(geomId) || !integratedLevelById.has(geomId) || !integratedMaterialById.has(geomId)) {
            const ent = model.properties ? (
                model.properties[geomId] ||
                model.properties[String(geomId)] ||
                (model._propertiesByTag && model._propertiesByTag.get(String(geomId))) ||
                (model._propertiesByGuid && model._propertiesByGuid.get(String(geomId)))
            ) : null;
            if (ent) {
                readFields(ent, geomId);
            }
        }
    }

    let allIds: Set<number>;
    if (idsWithGeometry && idsWithGeometry.length > 0) {
        // En modelos 3D (Fragments), solo existen físicamente los elementos con geometría
        allIds = new Set<number>(idsWithGeometry);
    } else {
        allIds = new Set<number>();
        for (const id of integratedClassById.keys()) {
            const ent = model.properties ? (model.properties[id] || model.properties[String(id)]) : null;
            const cat = ent ? String(ent.type || ent.category || ent._category || '') : '';
            if (!isNonPhysicalIfcEntity(cat)) {
                allIds.add(id);
            }
        }
    }

    let indexedCount = 0;
    for (const id of allIds) {
        const clasifVal = integratedClassById.get(id) ?? 'SIN CLASIFICAR';
        addToIndex('CLASIFICACIÓN', modelUUID, normalizeValue(clasifVal), id);
        addToIndex('NIVEL INTEGRADO', modelUUID, normalizeValue(integratedLevelById.get(id) ?? 'Sin Nivel'), id);
        addToIndex('MATERIAL INTEGRADO', modelUUID, normalizeValue(integratedMaterialById.get(id) ?? 'Sin Material'), id);
        addToIndex('NOMBRE INTEGRADO', modelUUID, normalizeValue(integratedNameById.get(id) ?? ''), id);
        addToIndex('SUBPROYECTOS INTEGRADO', modelUUID, normalizeValue(integratedSubById.get(id) ?? ''), id);
        if (++indexedCount % 2000 === 0) await yieldToMain();
    }

    setClassifierListSafe(
        integratedClassificationField,
        buildClassifierMap(integratedClassificationField, integratedClassificationOrder) as any
    );

    // --- Populate modelElementData global cache so extractAllElementsGlobal can use it ---
    const modelCache = new Map<number, { level: string; material: string; name: string; nombreIntegrado: string; classification: string; volume: number; area: number; length: number; detail: string; category: string; pilote: string; isModular?: boolean; tag?: string; guid?: string; }>();

    let cachedCount = 0;
    for (const id of allIds) {
        let lvl = integratedLevelById.get(id);
        let mat = integratedMaterialById.get(id);
        let nm = integratedNameById.get(id);
        let cls = integratedClassById.get(id);
        let cat = integratedCategoryById.get(id);
        let det = integratedDetailById.get(id);
        
        // Try fallback to model.properties if available
        const propEntry = model.properties ? (
            model.properties[String(id)] ||
            model.properties[id] ||
            (model._propertiesByTag && model._propertiesByTag.get(String(id))) ||
            (model._propertiesByGuid && model._propertiesByGuid.get(String(id)))
        ) : null;

        let propTag = propEntry ? (getVal(propEntry, 'Tag', 'tag', 'TAG') || '') : '';
        let propGuid = propEntry ? (getVal(propEntry, 'GlobalId', 'globalId', '_guid', 'guid', 'GUID') || '') : '';
        if (!propGuid && propEntry) {
            propGuid = String(propEntry.GlobalId?.value ?? propEntry.GlobalId ?? propEntry._guid?.value ?? propEntry._guid ?? propEntry.guid ?? '').trim();
        }

        const isEntryPreNorm = Boolean(propEntry && propEntry.__noraNormalized);

        if (!lvl && propEntry) {
            lvl = isEntryPreNorm
                ? extractRaw(propEntry['NIVEL INTEGRADO'] ?? propEntry['level'])
                : getVal(propEntry,
                    'NIVEL INTEGRADO', 'Nivel Integrado', 'nivel integrado',
                    'NIVEL', 'Nivel', 'nivel', 'Level', 'level', 'LEVEL',
                    'Storey', 'storey', 'Piso', 'piso', 'Planta', 'planta',
                    'Building Story', 'IfcBuildingStorey');
        }
        if (!mat && propEntry) {
            mat = isEntryPreNorm
                ? extractRaw(propEntry['MATERIAL INTEGRADO'] ?? propEntry['material'])
                : getVal(propEntry,
                    'MATERIAL INTEGRADO', 'Material Integrado', 'material integrado', 'MATERIAL_INTEGRADO', 'material_integrado');
        }
        if (!cls && propEntry) {
            cls = isEntryPreNorm
                ? extractRaw(propEntry['CLASIFICACIÓN'] ?? propEntry['CLASIFICACION'] ?? propEntry['classification'])
                : getVal(propEntry, 'CLASIFICACIÓN', 'CLASIFICACION', 'CLASIFICACIÃ"N', 'CLASIFICACIÃ“N', 'Clasificación', 'Clasificacion', 'classification');
        }
        if (!nm && propEntry) {
            nm = isEntryPreNorm
                ? extractRaw(propEntry['NOMBRE INTEGRADO'])
                : getVal(propEntry, 'NOMBRE INTEGRADO', 'Nombre Integrado', 'nombre integrado', 'NOMBRE_INTEGRADO', 'nombre_integrado');
        }
        if (!cat && propEntry) {
            cat = extractRaw(propEntry.type ?? propEntry.ifcType ?? propEntry._category ?? propEntry.Category ?? propEntry.ObjectType) ?? cls ?? (isEntryPreNorm ? null : getVal(propEntry, 'type', 'ifcType', 'Category', 'ObjectType', 'CLASIFICACIÓN', 'Clasificación', 'CATEGORÍA', 'Categoría', 'TIPO', 'Tipo'));
        }

        let vol = integratedVolumeById.get(id) ?? (propEntry ? (isEntryPreNorm ? parseNumGlobal(propEntry['VOLUMEN INTEGRADO']) : parseNumGlobal(getValGlobal(propEntry, 'VOLUMEN INTEGRADO', 'Volumen Integrado', 'volumen integrado', 'VOLUMEN_INTEGRADO', 'volumen_integrado', 'NetVolume', 'GrossVolume', 'Volumen', 'Volume'))) : 0);
        let ar = integratedAreaById.get(id) ?? (propEntry ? (isEntryPreNorm ? parseNumGlobal(propEntry['AREA INTEGRADO']) : parseNumGlobal(getValGlobal(propEntry, 'AREA INTEGRADO', 'ÁREA INTEGRADO', 'Area Integrado', 'Área Integrado', 'area integrado', 'área integrado', 'AREA_INTEGRADO', 'ÁREA_INTEGRADO', 'NetSideArea', 'GrossSideArea', 'Area', 'Área'))) : 0);
        const len = integratedLengthById.get(id) ?? (propEntry ? (isEntryPreNorm ? parseNumGlobal(propEntry['LONGITUD INTEGRADO']) : parseNumGlobal(getValGlobal(propEntry, 'LONGITUD INTEGRADO', 'Longitud Integrado', 'longitud integrado', 'LONGITUD_INTEGRADO', 'longitud_integrado', 'Length', 'Longitud'))) : 0);

        const finalInstName = elementNameById.get(id) || (propEntry ? (extractRaw(propEntry.Name ?? propEntry.name ?? propEntry.Tag ?? propEntry.tag) ?? (isEntryPreNorm ? null : getVal(propEntry, 'Name', 'name', 'tag', 'Tag'))) : null);

        // Soporte O(1) de escaleras para herencia en cache del modelo (sin escaneo O(N²))
        const rawCatEntry = String(propEntry?._category || propEntry?.category || propEntry?.type || cat || '').toUpperCase();
        const rawNomEntry = String(finalInstName || propEntry?.Name || propEntry?.name || '');
        const isStairEntry = rawCatEntry.includes('STAIR') || rawCatEntry.includes('ESCALERA') ||
                             rawNomEntry.includes('Run ') || (rawNomEntry.includes('Escalera') && rawNomEntry.includes('Landing'));

        if (isStairEntry) {
            if (!cls || cls === 'SIN CLASIFICAR') {
                cls = 'ESCALERAS';
            }
            if ((!lvl || lvl === 'SIN NIVEL' || vol === 0 || ar === 0 || !nm) && model.properties) {
                const mId = rawNomEntry.match(/(?:Escalera:?|Stairs?:?)(\d+)/i);
                const pTag = mId ? mId[1] : null;
                const pEnt = (pTag && (
                    model._stairParentsByTag?.get(pTag) ||
                    model._propertiesByTag?.get(pTag) ||
                    model.properties[pTag]
                )) || model._firstStairParent || null;
                if (pEnt) {
                    if (!lvl || lvl === 'SIN NIVEL') {
                        const pL = extractRaw(pEnt['NIVEL INTEGRADO'] ?? pEnt['level']) ?? getVal(pEnt, 'NIVEL INTEGRADO', 'Nivel', 'Level', 'Storey');
                        if (pL) lvl = pL;
                    }
                    if (vol === 0) {
                        const pV = parseNumGlobal(pEnt['VOLUMEN INTEGRADO'] ?? getValGlobal(pEnt, 'VOLUMEN INTEGRADO', 'NetVolume', 'Volume'));
                        if (pV > 0) vol = pV;
                    }
                    if (ar === 0) {
                        const pA = parseNumGlobal(pEnt['AREA INTEGRADO'] ?? getValGlobal(pEnt, 'AREA INTEGRADO', 'NetArea', 'Area'));
                        if (pA > 0) ar = pA;
                    }
                    if (!nm) {
                        const pN = extractRaw(pEnt['NOMBRE INTEGRADO']) ?? getVal(pEnt, 'NOMBRE INTEGRADO');
                        if (pN) nm = pN;
                    }
                }
            }
        }

        const calculatedInstName = finalInstName ?? nm ?? `${cls || 'Elemento'}-${id}`;
        if (!propTag && calculatedInstName) {
            const m = String(calculatedInstName).match(/:(\d+)$/);
            if (m) propTag = m[1];
        }

        const piloteVal = propEntry
            ? (isEntryPreNorm
                ? (extractRaw(propEntry['PILOTE']) || '')
                : (getValGlobal(propEntry, 'NÚMERO DE PILOTE', 'NUMERO DE PILOTE', 'PILOTE', 'Pilote', 'pilote') || ''))
            : '';

        const idTipoVal = propEntry
            ? (extractRaw(propEntry['ID de tipo'] ?? propEntry['Id de tipo'] ?? propEntry['ID_DE_TIPO'] ?? propEntry['Type ID'] ?? propEntry['TypeId']) || '')
            : '';

        modelCache.set(id, {
            level: lvl ?? 'SIN NIVEL',
            material: mat ?? 'SIN MATERIAL',
            nombreIntegrado: nm ?? 'SIN NOMBRE INTEGRADO',
            name: calculatedInstName,
            classification: cls ?? 'SIN CLASIFICAR',
            volume: vol,
            area: ar,
            length: len,
            detail: det ?? '-',
            category: cat ?? (cls || 'Elemento'),
            pilote: piloteVal,
            subproyecto: integratedSubById.get(id) ?? '',
            isModular: (integratedModularById.get(id) || (propEntry ? checkIsModular(propEntry) : false) || false),
            isEjecutado: (integratedEjecutadoById.get(id) || (propEntry ? checkIsEjecutado(propEntry) : false) || false),
            tag: propTag,
            guid: propGuid,
            idTipo: idTipoVal
        } as any);
        if (++cachedCount % 2500 === 0) await yieldToMain();
    }
    modelElementData.set(modelUUID, modelCache);
    invalidateElementsCache();

    // Indexar en el buscador invertido del Web Worker (< 5ms por consulta)
    const searchItems = Array.from(modelCache.entries()).map(([localId, item]: [number, any]) => ({
        localId,
        name: item.name,
        nombreIntegrado: item.nombreIntegrado,
        classification: item.classification,
        level: item.level,
        material: item.material,
        category: item.category,
        detail: item.detail,
        pilote: item.pilote,
        tag: item.tag,
        guid: item.guid,
        idTipo: item.idTipo
    }));
    indexModelForWorkerSearch(modelUUID, model.name || modelUUID, searchItems).catch(() => {});

    // Persistir índice compacto pre-clasificado en IndexedDB (GZIP, 21 días -> < 25ms en 2da apertura)
    if (model._indexCacheKey && modelCache.size > 0) {
        saveCachedModelIndex(model._indexCacheKey, modelCache as unknown as Map<number, CompactModelCacheEntry>).catch(() => {});
    }

    logToScreen(`✓ Clasificado: ${allIds.size} elem | CLASIF:${integratedClassById.size} NIVEL:${integratedLevelById.size} MAT:${integratedMaterialById.size} NOMBRE:${integratedNameById.size} SUB:${integratedSubById.size}`);
    // Pre-fetching 3D bounds done on demand

    if (typeof (window as any).refreshQuantitiesUI === 'function') {
        try {
            (window as any).refreshQuantitiesUI();
        } catch (err) {
            console.error('Error refreshing quantities UI:', err);
        }
    }
}

async function hydrateModelFromCachedIndex(model: any, cachedMap: Map<number, CompactModelCacheEntry>) {
    const t0 = performance.now();
    const modelUUID = model.uuid;
    clearModelFromIndex(modelUUID);

    let count = 0;
    const searchItems: Array<any> = [];
    for (const [id, item] of cachedMap) {
        addToIndex('CLASIFICACIÓN', modelUUID, normalizeValue(item.classification || 'SIN CLASIFICAR'), id);
        addToIndex('NIVEL INTEGRADO', modelUUID, normalizeValue(item.level || 'Sin Nivel'), id);
        addToIndex('MATERIAL INTEGRADO', modelUUID, normalizeValue(item.material || 'Sin Material'), id);
        addToIndex('NOMBRE INTEGRADO', modelUUID, normalizeValue(item.nombreIntegrado === 'SIN NOMBRE INTEGRADO' ? '' : (item.nombreIntegrado || '')), id);
        addToIndex('SUBPROYECTOS INTEGRADO', modelUUID, normalizeValue(item.subproyecto || ''), id);
        searchItems.push({
            localId: id,
            name: item.name,
            nombreIntegrado: item.nombreIntegrado,
            classification: item.classification,
            level: item.level,
            material: item.material,
            category: item.category,
            detail: item.detail,
            pilote: item.pilote,
            tag: item.tag,
            guid: item.guid,
            idTipo: item.idTipo
        });
        if (++count % 4000 === 0) await yieldToMain();
    }

    setClassifierListSafe(
        integratedClassificationField,
        buildClassifierMap(integratedClassificationField, integratedClassificationOrder) as any
    );

    modelElementData.set(modelUUID, cachedMap as any);
    invalidateElementsCache();
    indexModelForWorkerSearch(modelUUID, model.name || modelUUID, searchItems).catch(() => {});

    const dt = Math.round(performance.now() - t0);
    logToScreen(`⚡ Índice pre-clasificado restaurado desde caché 21d en ${dt}ms (${cachedMap.size} elem)`);

    scheduleClassificationUIUpdate(40);
    if (typeof (window as any).refreshQuantitiesUI === 'function') {
        try { (window as any).refreshQuantitiesUI(); } catch (_) {}
    }
}



function getCurrentSelection(): any {
    if (!highlighter) return null;
    const sel = (highlighter as any).selection?.select;
    if (!sel) return null;
    if (sel instanceof Map) {
        return sel.size > 0 ? sel : null;
    }
    if (typeof sel === 'object') {
        return Object.keys(sel).length > 0 ? sel : null;
    }
    return null;
}

function setupVisibilityToolbar() {
    const hideBtn = document.getElementById('btn-hide');
    const isolateBtn = document.getElementById('btn-isolate');
    const showAllBtn = document.getElementById('btn-show-all');

    if (hideBtn) {
        hideBtn.addEventListener('click', async () => {
            const selection = getCurrentSelection();
            if (selection) {
                const hiddenIds = new Set<number>();
                const entries = selection instanceof Map ? Array.from(selection.entries()) : (typeof selection === 'object' ? Object.entries(selection) : []);
                for (const [, idSet] of entries) {
                    const arr = idSet instanceof Set ? Array.from(idSet) : (Array.isArray(idSet) ? idSet : []);
                    arr.forEach((id: any) => hiddenIds.add(Number(id)));
                }
                if ((window as any).__noraIsolatedVisibleIds instanceof Set) {
                    hiddenIds.forEach(id => (window as any).__noraIsolatedVisibleIds.delete(id));
                }
                await hider.set(false, selection);
                highlighter.clear('select');
                window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
            }
        });
    }

    if (isolateBtn) {
        isolateBtn.addEventListener('click', async () => {
            const selection = getCurrentSelection();
            if (selection) {
                const visIds = new Set<number>();
                const entries = selection instanceof Map ? Array.from(selection.entries()) : (typeof selection === 'object' ? Object.entries(selection) : []);
                for (const [, idSet] of entries) {
                    const arr = idSet instanceof Set ? Array.from(idSet) : (Array.isArray(idSet) ? idSet : []);
                    arr.forEach((id: any) => visIds.add(Number(id)));
                }
                (window as any).__noraIsolatedVisibleIds = visIds;

                await hider.isolate(selection);
                highlighter.clear('select');
                window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
            }
        });
    }

    if (showAllBtn) {
        showAllBtn.addEventListener('click', async () => {
            (window as any).__noraIsolatedVisibleIds = null;
            (window as any).__noraCurrentSelectedIds = new Set();
            (window as any).__noraCurrentSelectedElements = [];
            for (const key in hiddenItems) delete hiddenItems[key];
            await hider.set(true);
            highlighter.clear('select');

            // Reset sidebar category filters and re-render sidebar UI
            resetFilters();
            await updateClassificationUI();
            await applyFiltersToViewerGlobal();
            window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
        });
    }
}

function buildBIMContextForAI() {
    const elements = extractAllElementsGlobal();
    const classifications: Record<string, { count: number; area: number; volume: number; length: number }> = {};
    const categories: Record<string, { count: number; area: number; volume: number }> = {};
    const levels: Record<string, { count: number; area: number; volume: number }> = {};
    const materials: Record<string, { count: number; area: number; volume: number }> = {};
    const pilotes: Record<string, { count: number; area: number; volume: number }> = {};
    const matrixByLevelAndClassification: Record<string, Record<string, { count: number; area: number; volume: number; length: number }>> = {};
    const matrixByLevelAndMaterial: Record<string, Record<string, { count: number; area: number; volume: number }>> = {};
    const matrixByLevelAndCategory: Record<string, Record<string, { count: number; area: number; volume: number }>> = {};

    for (const el of elements) {
        const classifKey = el.classification || 'SIN CLASIFICAR';
        const catKey = el.category || el.name || 'Sin Categoría';
        const lvlKey = el.level || 'SIN NIVEL';
        const matKey = el.material || 'SIN MATERIAL';
        const vol = el.volume || 0;
        const area = el.area || 0;
        const len = el.length || 0;

        if (!classifications[classifKey]) classifications[classifKey] = { count: 0, area: 0, volume: 0, length: 0 };
        classifications[classifKey].count++;
        classifications[classifKey].area += area;
        classifications[classifKey].volume += vol;
        classifications[classifKey].length += len;

        if (!categories[catKey]) categories[catKey] = { count: 0, area: 0, volume: 0 };
        categories[catKey].count++;
        categories[catKey].area += area;
        categories[catKey].volume += vol;

        if (lvlKey !== 'SIN NIVEL') {
            if (!levels[lvlKey]) levels[lvlKey] = { count: 0, area: 0, volume: 0 };
            levels[lvlKey].count++;
            levels[lvlKey].area += area;
            levels[lvlKey].volume += vol;
        }

        if (matKey !== 'SIN MATERIAL') {
            if (!materials[matKey]) materials[matKey] = { count: 0, area: 0, volume: 0 };
            materials[matKey].count++;
            materials[matKey].area += area;
            materials[matKey].volume += vol;
        }

        if (el.pilote) {
            if (!pilotes[el.pilote]) pilotes[el.pilote] = { count: 0, area: 0, volume: 0 };
            pilotes[el.pilote].count++;
            pilotes[el.pilote].area += area;
            pilotes[el.pilote].volume += vol;
        }

        // Matrix level x classification
        if (lvlKey !== 'SIN NIVEL') {
            if (!matrixByLevelAndClassification[lvlKey]) matrixByLevelAndClassification[lvlKey] = {};
            if (!matrixByLevelAndClassification[lvlKey][classifKey]) matrixByLevelAndClassification[lvlKey][classifKey] = { count: 0, area: 0, volume: 0, length: 0 };
            matrixByLevelAndClassification[lvlKey][classifKey].count++;
            matrixByLevelAndClassification[lvlKey][classifKey].area += area;
            matrixByLevelAndClassification[lvlKey][classifKey].volume += vol;
            matrixByLevelAndClassification[lvlKey][classifKey].length += len;
        }

        // Matrix level x material
        if (lvlKey !== 'SIN NIVEL' && matKey !== 'SIN MATERIAL') {
            if (!matrixByLevelAndMaterial[lvlKey]) matrixByLevelAndMaterial[lvlKey] = {};
            if (!matrixByLevelAndMaterial[lvlKey][matKey]) matrixByLevelAndMaterial[lvlKey][matKey] = { count: 0, area: 0, volume: 0 };
            matrixByLevelAndMaterial[lvlKey][matKey].count++;
            matrixByLevelAndMaterial[lvlKey][matKey].area += area;
            matrixByLevelAndMaterial[lvlKey][matKey].volume += vol;
        }

        // Matrix level x category
        if (lvlKey !== 'SIN NIVEL') {
            if (!matrixByLevelAndCategory[lvlKey]) matrixByLevelAndCategory[lvlKey] = {};
            if (!matrixByLevelAndCategory[lvlKey][catKey]) matrixByLevelAndCategory[lvlKey][catKey] = { count: 0, area: 0, volume: 0 };
            matrixByLevelAndCategory[lvlKey][catKey].count++;
            matrixByLevelAndCategory[lvlKey][catKey].area += area;
            matrixByLevelAndCategory[lvlKey][catKey].volume += vol;
        }
    }

    const roundStats = (obj: any) => {
        for (const k in obj) {
            if (typeof obj[k] === 'object' && obj[k] !== null) {
                if ('area' in obj[k]) {
                    obj[k].area = Math.round(obj[k].area * 100) / 100;
                    obj[k].volume = Math.round(obj[k].volume * 100) / 100;
                    if ('length' in obj[k]) obj[k].length = Math.round(obj[k].length * 100) / 100;
                } else {
                    roundStats(obj[k]);
                }
            }
        }
    };

    const selectedElements: any[] = [];
    try {
        const selectedIdSet = new Set<number>();
        const sel = getCurrentSelection();
        if (sel) {
            const entries = sel instanceof Map ? Array.from(sel.entries()) : (typeof sel === 'object' ? Object.entries(sel) : []);
            for (const [, ids] of entries) {
                const arr = ids instanceof Set ? Array.from(ids) : (Array.isArray(ids) ? ids : []);
                arr.forEach((id: any) => selectedIdSet.add(Number(id)));
            }
        }
        if ((window as any).__noraCurrentSelectedIds instanceof Set) {
            (window as any).__noraCurrentSelectedIds.forEach((id: any) => selectedIdSet.add(Number(id)));
        }
        
        if (selectedIdSet.size > 0) {
            for (const el of elements) {
                if (selectedIdSet.has(Number(el.expressID))) {
                    selectedElements.push({
                        expressID: el.expressID,
                        name: el.name || el.category || 'Elemento',
                        category: el.category || '',
                        classification: el.classification || '',
                        level: el.level || '',
                        material: el.material || '',
                        detail: el.detail || '',
                        area: Math.round((el.area || 0) * 100) / 100,
                        volume: Math.round((el.volume || 0) * 100) / 100,
                        length: Math.round((el.length || 0) * 100) / 100,
                        pilote: el.pilote || ''
                    });
                }
            }
        }
    } catch (e) {
        console.warn('Error reading selected elements for AI context:', e);
    }

    let zeroVolumeCount = 0;
    let missingLevelCount = 0;
    let missingMaterialCount = 0;
    for (const el of elements) {
        if (!el.volume || el.volume === 0) zeroVolumeCount++;
        if (!el.level || el.level === 'SIN NIVEL') missingLevelCount++;
        if (!el.material || el.material === 'SIN MATERIAL') missingMaterialCount++;
    }

    roundStats(classifications);
    roundStats(categories);
    roundStats(levels);
    roundStats(materials);
    roundStats(matrixByLevelAndClassification);
    roundStats(matrixByLevelAndMaterial);
    roundStats(matrixByLevelAndCategory);

    const sampleDoorTypes: string[] = [];
    const sampleWallTypes: string[] = [];
    const sampleOtherTypes: string[] = [];

    for (const el of elements) {
        const name = (el.name || '').trim();
        const cls = (el.classification || '').toLowerCase();
        if (name) {
            if (cls.includes('puerta') && !sampleDoorTypes.includes(name) && sampleDoorTypes.length < 25) {
                sampleDoorTypes.push(name);
            } else if (cls.includes('muro') && !cls.includes('cortina') && !sampleWallTypes.includes(name) && sampleWallTypes.length < 25) {
                sampleWallTypes.push(name);
            } else if (!sampleOtherTypes.includes(name) && sampleOtherTypes.length < 35) {
                sampleOtherTypes.push(name);
            }
        }
    }

    return {
        totalElements: elements.length,
        loadedModels: getUniqueLoadedModels().map(m => ({ name: m.name, uuid: m.uuid, elements: m.elementCount })),
        selectedElements,
        hasSelection: selectedElements.length > 0,
        classifications,
        categories,
        levels,
        materials,
        materialsList: Object.keys(materials),
        pilotes,
        sampleDoorTypes,
        sampleWallTypes,
        sampleOtherTypes,
        anomalies: {
            zeroVolumeCount,
            missingLevelCount,
            missingMaterialCount,
            totalAnomalies: elements.filter(el => (!el.volume || el.volume === 0) || (!el.level || el.level === 'SIN NIVEL')).length
        },
        matrixByLevelAndClassification,
        matrixByLevelAndMaterial,
        matrixByLevelAndCategory,
        statusStats: typeof (window as any).getLiveStatusStats === 'function' ? (window as any).getLiveStatusStats() : null
    };
}

const aiColorStylesRegistered = new Set<string>();
function ensureAIColorStyles() {
    const palette: Record<string, number> = {
        'ai_red': 0xef4444,
        'ai_green': 0x10b981,
        'ai_blue': 0x3b82f6,
        'ai_yellow': 0xf59e0b,
        'ai_orange': 0xf97316,
        'ai_purple': 0x8b5cf6,
        'ai_gray': 0x94a3b8
    };
    for (const [name, hex] of Object.entries(palette)) {
        if (!aiColorStylesRegistered.has(name)) {
            try {
                highlighter.styles.set(name, {
                    color: new THREE.Color(hex),
                    opacity: 1,
                    transparent: false,
                    depthTest: true,
                    depthWrite: true,
                    renderedFaces: FRAGS.RenderedFaces.ONE
                });
                aiColorStylesRegistered.add(name);
            } catch (e) {}
        }
    }
}

function clearAIColorStyles() {
    for (const name of aiColorStylesRegistered) {
        try {
            highlighter.clear(name);
        } catch (e) {}
    }
}

const fuzzyMaterialMatch = (mat: string, targetMat: string): boolean => {
    if (!mat || !targetMat) return false;
    const normMat = mat.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const normTarget = targetMat.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (normMat.includes(normTarget) || normTarget.includes(normMat)) return true;

    const fuzzyGroups: string[][] = [
        ["drywall", "gypsum", "carton yeso", "durlock", "placa yeso", "yeso", "sheetrock"],
        ["concreto", "hormigon", "concrete", "cemento", "mortero"],
        ["vidrio", "cristal", "glass", "panel vidriado", "acristalamiento"],
        ["acero", "steel", "metal", "hierro", "perfil metalico", "aluminio"],
        ["pvc", "sanitario", "pavco", "polietileno", "plastico"],
        ["ladrillo", "bloque", "mamposteria", "arcilla", "masonry"],
        ["madera", "wood", "timber"]
    ];

    for (const group of fuzzyGroups) {
        const matInGroup = group.some(w => normMat.includes(w));
        const targetInGroup = group.some(w => normTarget.includes(w));
        if (matInGroup && targetInGroup) return true;
    }
    return false;
};

const checkNumericCondition = (el: any, filter: NonNullable<NoraAIAction['numericFilter']>): boolean => {
    let val = 0;
    if (filter.property === 'height') {
        val = el.height || el.length || 0;
        if (val === 0) {
            const hMatch = (el.name + ' ' + el.detail).match(/(?:h|altura|alto)\s*[=:]?\s*([0-9]+(?:[\.,][0-9]+)?)/i);
            if (hMatch) val = parseFloat(hMatch[1].replace(',', '.'));
        }
    } else if (filter.property === 'slope') {
        val = el.slope || 0;
        const sMatch = (el.name + ' ' + el.detail).match(/(?:pendiente|pend|slope|s)\s*[=:]?\s*([0-9]+(?:[\.,][0-9]+)?)\s*%/i);
        if (sMatch) val = parseFloat(sMatch[1].replace(',', '.'));
    } else if (filter.property === 'volume') {
        val = el.volume || 0;
    } else if (filter.property === 'area') {
        val = el.area || 0;
    } else if (filter.property === 'length') {
        val = el.length || 0;
    } else if (filter.property === 'diameter') {
        val = parseFloat(el.diameter) || 0;
        if (val === 0) {
            const dMatch = (el.name + ' ' + el.detail).match(/(?:[øØdD]|diam|di[aá]metro)\s*[=:]?\s*([0-9]+(?:[\.,][0-9]+)?)/i);
            if (dMatch) val = parseFloat(dMatch[1].replace(',', '.'));
        }
    }

    if (filter.operator === '>') return val > filter.value;
    if (filter.operator === '>=') return val >= filter.value;
    if (filter.operator === '<') return val < filter.value;
    if (filter.operator === '<=') return val <= filter.value;
    if (filter.operator === '==') return Math.abs(val - filter.value) < 0.05;
    if (filter.operator === 'between' && filter.value2 !== undefined) return val >= filter.value && val <= filter.value2;
    return true;
};

const isPuertaVentanaElement = (el: any): boolean => {
    const name = ((el.name || '') + ' ' + (el.detail || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const cls = (el.classification || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const cat = (el.category || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const isDoor = cls.includes('puerta') || cat.includes('door') || cat.includes('puerta') || name.includes('puerta') || name.includes('door');
    
    if (name.includes('puerta ventana') || name.includes('puertaventana') || name.includes('puerta-ventana') || name.includes('p-v') || name.includes('pv ') || name.includes('pv-') || name.includes('p.v')) {
        return true;
    }
    if (isDoor && (name.includes('balcon') || name.includes('corrediza') || name.includes('vidrio') || name.includes('vidriera') || name.includes('terraza') || name.includes('exterior') || name.includes('aluminio') || name.includes('fachada'))) {
        return true;
    }
    return false;
};

const isAlfajiaElement = (el: any): boolean => {
    const name = ((el.name || '') + ' ' + (el.detail || '') + ' ' + (el.category || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return name.includes('alfajia') || name.includes('vierteagua') || name.includes('lagrimero') || name.includes('antepecho') || name.includes('remate fachada');
};

const isVentanaElement = (el: any): boolean => {
    const name = ((el.name || '') + ' ' + (el.detail || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const cls = (el.classification || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return cls.includes('ventana') || cls.includes('cortina') || name.includes('ventana') || name.includes('window') || name.includes('muro cortina') || name.includes('curtain');
};

const isBarandaElement = (el: any): boolean => {
    const name = ((el.name || '') + ' ' + (el.detail || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const cls = (el.classification || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return cls.includes('baranda') || name.includes('baranda') || name.includes('railing') || name.includes('pasamanos') || name.includes('balcon');
};

const isMuroFachadaElement = (el: any): boolean => {
    const name = ((el.name || '') + ' ' + (el.detail || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const cls = (el.classification || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const isWall = cls.includes('muro') || (el.category || '').toLowerCase().includes('wall');
    if (!isWall) return false;
    return name.includes('fachada') || name.includes('exterior') || name.includes('envolvente') || name.includes('cortina') || name.includes('antepecho') || name.includes('ladrillo a la vista') || name.includes('panel exterior');
};

const isFacadeElement = (el: any): boolean => {
    const cls = (el.classification || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    // 1. Muros cortina y montantes
    if (cls.includes('cortina') || cls.includes('montante')) return true;
    // 2. Barandas y balcones
    if (isBarandaElement(el)) return true;
    // 3. Puertas ventanas
    if (isPuertaVentanaElement(el)) return true;
    // 4. Alfajías y remates
    if (isAlfajiaElement(el)) return true;
    // 5. Ventanas
    if (isVentanaElement(el)) return true;
    // 6. Muros exteriores o de fachada
    if (isMuroFachadaElement(el)) return true;

    return false;
};

async function executeNoraAI3DAction(action: NoraAIAction): Promise<string> {
    if (!action || action.type === 'none') return '';

    // =========================================================================
    // 0. AISLAMIENTO Y SINCRONIZACIÓN POR ESTADO DE AVANCE (STATUS ISOLATE)
    // =========================================================================
    if ((action as any).type === 'status_isolate' || (action as any).status || (action as any).statuses) {
        const api = (window as any).noraStatusAPI;
        const rawStatuses: string[] = [
            ...(((action as any).statuses as string[]) || []),
            ...((action as any).status ? [String((action as any).status)] : [])
        ].map(s => String(s).toUpperCase().trim());
        if ((action as any).criticalOnly) rawStatuses.push('CRITICO');
        const statuses = rawStatuses.length > 0 ? Array.from(new Set(rawStatuses)) : ['APROBADO'];

        if (!api) return 'El módulo de Control de Avance (STATUS) aún no está inicializado';

        const rows: any[] = api.getElements({
            statuses,
            classifications: action.classifications,
            levels: action.levels,
            models: action.models || (action.modelName ? [action.modelName] : undefined)
        });

        const STATUS_STYLE: Record<string, string> = {
            'APROBADO': 'ai_green',
            'CERRADO': 'ai_green',
            'EN PROGRESO': 'ai_yellow',
            'PARA INSPECCIÓN': 'ai_blue',
            'RECHAZADO': 'ai_red',
            'NINGUNO': 'ai_gray'
        };
        const isolateMap: Record<string, number[]> = {};
        const styleMaps: Record<string, Record<string, number[]>> = {};
        for (const r of rows) {
            (isolateMap[r.modelUUID] ||= []).push(r.expressID);
            const style = r.critical && statuses.includes('CRITICO') && r.status !== 'RECHAZADO'
                ? 'ai_orange'
                : (STATUS_STYLE[r.status] || 'ai_purple');
            ((styleMaps[style] ||= {})[r.modelUUID] ||= []).push(r.expressID);
        }

        ensureAIColorStyles();
        clearAIColorStyles();
        (window as any).__noraIsolatedVisibleIds = rows.length > 0 ? new Set(rows.map((r: any) => Number(r.expressID))) : null;
        if (rows.length > 0) {
            if (hider) {
                try { await hider.isolate(isolateMap); } catch (e) { console.warn('Error in hider.isolate by status:', e); }
            }
            let first = true;
            for (const [style, map] of Object.entries(styleMaps)) {
                try { highlighter.highlightByID(style, map as any, first, false); } catch (e) {}
                first = false;
            }
            try {
                const box = getModelBox();
                const sphere = new THREE.Sphere();
                box.getBoundingSphere(sphere);
                if (sphere.radius > 0.1) world.camera.controls.fitToSphere(sphere, true);
            } catch (e) {}
        }

        // Sincronizar la tabla de Control de Avance y gráficos radiales con el mismo filtro
        try {
            const singleStatus = statuses.length === 1 ? statuses[0] : undefined;
            api.syncTable({
                status: singleStatus,
                classification: action.classifications?.[0] ?? 'Todos',
                level: action.levels?.[0] ?? 'Todos'
            });
        } catch (e) {}
        window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
        try {
            if (typeof (window as any).renderStatusCharts === 'function') {
                (window as any).renderStatusCharts(extractAllElementsGlobal());
            }
        } catch (e) {}

        const label = statuses.map(s => s === 'CRITICO' ? 'CRÍTICO' : s).join(' + ');
        if (rows.length === 0) return `No hay elementos con estado ${label} para ese filtro`;
        return action.message || `Aislados en 3D ${rows.length} elementos con estado ${label}`;
    }

    // Colorear todo el modelo por estado de avance
    if ((action.type === 'color' || action.colorOverrides) && action.colorOverrides?.mode === 'status') {
        const api = (window as any).noraStatusAPI;
        clearAIColorStyles();
        if (api) {
            api.setStatusColors(!action.colorOverrides?.clear);
            return action.message || (action.colorOverrides?.clear ? 'Colores de estado desactivados' : 'Modelo coloreado por estado de avance');
        }
        return 'El módulo de Control de Avance (STATUS) aún no está inicializado';
    }

    // =========================================================================
    // 1. SHOW ALL / RESTABLECER
    // =========================================================================
    if (action.type === 'show_all') {
        (window as any).__noraIsolatedVisibleIds = null;
        resetFilters();
        if (hider) {
            await hider.set(true);
        }
        clipper.deleteAll();
        clearAIColorStyles();
        clearClassificationColorization();
        try {
            (window as any).noraStatusAPI?.syncTable({ status: 'Todos', classification: 'Todos', level: 'Todos', colors: false });
        } catch (e) {}
        await updateClassificationUI();
        await applyFiltersToViewerGlobal();
        window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
        return 'Modelo 3D, filtros, cortes y colores analíticos restablecidos';
    }

    // =========================================================================
    // 2. MODOS GRÁFICOS ANALÍTICOS Y MAPAS DE CALOR (COLOR OVERRIDES)
    // =========================================================================
    if (action.type === 'color' || action.colorOverrides) {
        ensureAIColorStyles();
        clearAIColorStyles();

        if (action.colorOverrides?.clear) {
            return action.message || 'Colores analíticos restablecidos a la vista normal';
        }

        const allElements = extractAllElementsGlobal();
        const mode = action.colorOverrides?.mode || 'anomalies';

        if (mode === 'anomalies') {
            const anomalyMap: Record<string, number[]> = {};
            const normalMap: Record<string, number[]> = {};
            let anomCount = 0;
            let normCount = 0;

            for (const el of allElements) {
                const isAnomalous = (!el.volume || el.volume === 0) || (!el.level || el.level === 'SIN NIVEL');
                const targetMap = isAnomalous ? anomalyMap : normalMap;
                if (!targetMap[el.modelUUID]) targetMap[el.modelUUID] = [];
                targetMap[el.modelUUID].push(el.expressID);
                if (isAnomalous) anomCount++; else normCount++;
            }

            if (anomCount > 0) highlighter.highlightByID('ai_red', anomalyMap as any, true, false);
            if (normCount > 0) highlighter.highlightByID('ai_green', normalMap as any, false, false);

            return action.message || `Auditoría visual: ${anomCount} anomalías en rojo y ${normCount} elementos conformes en verde`;
        }

        if (mode === 'heatmap') {
            // Sort elements by volume
            const sorted = [...allElements].filter(e => (e.volume || 0) > 0).sort((a, b) => (a.volume || 0) - (b.volume || 0));
            if (sorted.length > 0) {
                const q1 = Math.floor(sorted.length * 0.25);
                const q2 = Math.floor(sorted.length * 0.50);
                const q3 = Math.floor(sorted.length * 0.75);

                const blueMap: Record<string, number[]> = {};
                const yellowMap: Record<string, number[]> = {};
                const orangeMap: Record<string, number[]> = {};
                const redMap: Record<string, number[]> = {};

                sorted.forEach((el, idx) => {
                    let map = blueMap;
                    if (idx >= q3) map = redMap;
                    else if (idx >= q2) map = orangeMap;
                    else if (idx >= q1) map = yellowMap;

                    if (!map[el.modelUUID]) map[el.modelUUID] = [];
                    map[el.modelUUID].push(el.expressID);
                });

                highlighter.highlightByID('ai_blue', blueMap as any, true, false);
                highlighter.highlightByID('ai_yellow', yellowMap as any, false, false);
                highlighter.highlightByID('ai_orange', orangeMap as any, false, false);
                highlighter.highlightByID('ai_red', redMap as any, false, false);

                return action.message || `Mapa de calor aplicado: Degradado térmico según volumen de elementos`;
            }
        }

        if (mode === 'presence') {
            const presentMap: Record<string, number[]> = {};
            const absentMap: Record<string, number[]> = {};
            for (const el of allElements) {
                const hasData = el.material !== 'SIN MATERIAL' && el.level !== 'SIN NIVEL';
                const map = hasData ? presentMap : absentMap;
                if (!map[el.modelUUID]) map[el.modelUUID] = [];
                map[el.modelUUID].push(el.expressID);
            }
            highlighter.highlightByID('ai_green', presentMap as any, true, false);
            highlighter.highlightByID('ai_red', absentMap as any, false, false);
            return action.message || 'Coloreado por metadatos presentes (verde) y ausentes (rojo)';
        }

        return action.message || 'Modo gráfico analítico aplicado';
    }

    // =========================================================================
    // 3. CAJAS DE SECCIÓN Y CORTES DINÁMICOS
    // =========================================================================
    if (action.type === 'section' || action.sectionBox) {
        clipper.deleteAll();

        if (action.sectionBox?.clear) {
            return action.message || 'Caja de sección y cortes eliminados';
        }

        const center = getModelCenter();
        const axis = action.sectionBox?.axis || 'y';
        const normal = new THREE.Vector3();

        if (axis === 'x') normal.set(-1, 0, 0);
        else if (axis === 'z') normal.set(0, 0, -1);
        else normal.set(0, -1, 0); // eje Y transversal por defecto

        try {
            clipper.createFromNormalAndCoplanarPoint(world, normal, center);
            clipper.enabled = true;
        } catch (e) {
            console.warn('[nora AI] Error creating section plane:', e);
        }

        if (action.cameraView) {
            const dist = getModelRadius() * 2;
            world.camera.controls.enabled = true;
            if (axis === 'x') await world.camera.controls.setLookAt(center.x - dist, center.y, center.z, center.x, center.y, center.z, true);
            else if (axis === 'z') await world.camera.controls.setLookAt(center.x, center.y, center.z + dist, center.x, center.y, center.z, true);
            else await world.camera.controls.setLookAt(center.x, center.y + dist, center.z, center.x, center.y, center.z, true);
        }

        return action.message || `Caja de sección y corte en eje ${axis.toUpperCase()} generado`;
    }

    // =========================================================================
    // 4. MANIPULACIÓN DE CÁMARA Y VISTAS DE INSPECCIÓN GUIADAS
    // =========================================================================
    if (action.type === 'camera' || (action.cameraView && action.type !== 'isolate' && action.type !== 'filter')) {
        const center = getModelCenter();
        const radius = getModelRadius();
        const dist = radius * 2;
        world.camera.controls.enabled = true;

        switch (action.cameraView) {
            case 'top':
                await world.camera.controls.setLookAt(center.x, center.y + dist, center.z, center.x, center.y, center.z, true);
                break;
            case 'bottom':
                await world.camera.controls.setLookAt(center.x, center.y - dist, center.z, center.x, center.y, center.z, true);
                break;
            case 'front':
                await world.camera.controls.setLookAt(center.x, center.y, center.z + dist, center.x, center.y, center.z, true);
                break;
            case 'back':
                await world.camera.controls.setLookAt(center.x, center.y, center.z - dist, center.x, center.y, center.z, true);
                break;
            case 'left':
                await world.camera.controls.setLookAt(center.x - dist, center.y, center.z, center.x, center.y, center.z, true);
                break;
            case 'right':
                await world.camera.controls.setLookAt(center.x + dist, center.y, center.z, center.x, center.y, center.z, true);
                break;
            case 'iso':
                await world.camera.controls.setLookAt(center.x + dist, center.y + dist, center.z + dist, center.x, center.y, center.z, true);
                break;
            case 'focus':
            default:
                const box = getModelBox();
                const sphere = new THREE.Sphere();
                box.getBoundingSphere(sphere);
                if (sphere.radius > 0.1) world.camera.controls.fitToSphere(sphere, true);
                break;
        }

        return action.message || `Cámara ajustada a vista ${action.cameraView || 'enfocada'}`;
    }

    // =========================================================================
    // 5. OCULTAR ELEMENTOS (HIDE)
    // =========================================================================
    if (action.type === 'hide') {
        const allElements = extractAllElementsGlobal('ALL');
        const models = (action.models || (action.modelName ? [action.modelName] : [])).map(m => m.toLowerCase());
        const classifs = action.classifications || [];
        const cats = action.categories || [];
        const types = action.elementTypes || [];
        const lvls = action.levels || [];
        const mats = action.materials || [];
        const pils = action.pilotes || [];

        const hideExpressIdsByModel: Record<string, Set<number>> = {};
        let hideCount = 0;

        for (const el of allElements) {
            let matchesSemantic = false;
            if (action.semanticTarget) {
                if (action.semanticTarget === 'facade') matchesSemantic = isFacadeElement(el);
                else if (action.semanticTarget === 'doors_windows') matchesSemantic = isPuertaVentanaElement(el);
                else if (action.semanticTarget === 'alfajias') matchesSemantic = isAlfajiaElement(el);
                else if (action.semanticTarget === 'windows') matchesSemantic = isVentanaElement(el);
                else if (action.semanticTarget === 'balconies') matchesSemantic = isBarandaElement(el);
                else if (action.semanticTarget === 'facade_walls') matchesSemantic = isMuroFachadaElement(el);
                else if (action.semanticTarget === 'interior') matchesSemantic = !isFacadeElement(el);
            }

            const matchesClassif = classifs.length > 0 && classifs.some(cl => el.classification && el.classification.toLowerCase().includes(cl.toLowerCase()));
            const matchesCat = cats.length > 0 && cats.some(c => (el.category && el.category.toLowerCase().includes(c.toLowerCase())) || (el.name && el.name.toLowerCase().includes(c.toLowerCase())));
            const matchesType = types.length > 0 && types.some(t => (el.name && el.name.toLowerCase().includes(t.toLowerCase())) || (el.detail && el.detail.toLowerCase().includes(t.toLowerCase())));
            const matchesLvl = lvls.length > 0 && lvls.some(l => el.level && el.level.toLowerCase().includes(l.toLowerCase()));
            const matchesMat = mats.length > 0 && mats.some(m => fuzzyMaterialMatch(el.material, m));
            const matchesPil = pils.length > 0 && pils.some(p => el.pilote && el.pilote.toLowerCase().includes(p.toLowerCase()));

            let matchesNumeric = true;
            if (action.numericFilter) {
                matchesNumeric = checkNumericCondition(el, action.numericFilter);
            }

            const matchesModel = models.length === 0 || models.some(m => (el.modelName && el.modelName.toLowerCase().includes(m)) || (el.modelUUID && el.modelUUID.toLowerCase().includes(m)));
            const hasSpecificTarget = !!action.semanticTarget || classifs.length > 0 || cats.length > 0 || types.length > 0 || lvls.length > 0 || mats.length > 0 || pils.length > 0;
            let shouldHide = false;
            if (models.length > 0 && !hasSpecificTarget) {
                shouldHide = matchesModel && matchesNumeric;
            } else {
                shouldHide = (matchesSemantic || matchesClassif || matchesCat || matchesType || matchesLvl || matchesMat || matchesPil) && matchesNumeric && matchesModel;
            }
            if (action.invertMatch) shouldHide = !shouldHide;

            if (shouldHide) {
                if (!hideExpressIdsByModel[el.modelUUID]) hideExpressIdsByModel[el.modelUUID] = new Set();
                hideExpressIdsByModel[el.modelUUID].add(el.expressID);
                hideCount++;
            }
        }

        if (hider && hideCount > 0) {
            for (const modelUUID in hideExpressIdsByModel) {
                await hider.set(false, { [modelUUID]: hideExpressIdsByModel[modelUUID] });
            }
        }
        return action.message || `Ocultado(s) ${hideCount} elementos en el visor 3D`;
    }

    // =========================================================================
    // 6. AISLAMIENTO Y FILTRADO MULTICRITERIO (ISOLATE / FILTER)
    // =========================================================================
    if (action.type === 'isolate' || action.type === 'filter') {
        resetFilters();

        const allElements = extractAllElementsGlobal('ALL');
        const models = (action.models || (action.modelName ? [action.modelName] : [])).map(m => m.toLowerCase());
        const classifs = action.classifications || [];
        const cats = action.categories || [];
        const types = action.elementTypes || [];
        const lvls = action.levels || [];
        const mats = action.materials || [];
        const pils = action.pilotes || [];

        const matchingExpressIdsByModel: Record<string, number[]> = {};
        let matchCount = 0;

        for (const el of allElements) {
            let matchesSemantic = true;
            if (action.semanticTarget) {
                if (action.semanticTarget === 'facade') matchesSemantic = isFacadeElement(el);
                else if (action.semanticTarget === 'doors_windows') matchesSemantic = isPuertaVentanaElement(el);
                else if (action.semanticTarget === 'alfajias') matchesSemantic = isAlfajiaElement(el);
                else if (action.semanticTarget === 'windows') matchesSemantic = isVentanaElement(el);
                else if (action.semanticTarget === 'balconies') matchesSemantic = isBarandaElement(el);
                else if (action.semanticTarget === 'facade_walls') matchesSemantic = isMuroFachadaElement(el);
                else if (action.semanticTarget === 'interior') matchesSemantic = !isFacadeElement(el);
            }

            const matchesClassif = classifs.length === 0 || classifs.some(cl => {
                const lowerCl = cl.toLowerCase().trim();
                return el.classification && (el.classification.toLowerCase().trim() === lowerCl || el.classification.toLowerCase().includes(lowerCl));
            });

            const matchesCat = cats.length === 0 || cats.some(c => {
                const lowerC = c.toLowerCase().trim();
                return (el.category && el.category.toLowerCase().includes(lowerC)) ||
                       (el.classification && el.classification.toLowerCase().includes(lowerC)) ||
                       (el.name && el.name.toLowerCase().includes(lowerC)) ||
                       (el.detail && el.detail.toLowerCase().includes(lowerC));
            });

            const matchesType = types.length === 0 || types.some(t => {
                const lowerT = t.toLowerCase().trim();
                return (el.name && el.name.toLowerCase().includes(lowerT)) ||
                       (el.detail && el.detail.toLowerCase().includes(lowerT)) ||
                       (el.category && el.category.toLowerCase().includes(lowerT));
            });

            const matchesLvl = lvls.length === 0 || lvls.some(l => {
                const lowerL = l.toLowerCase();
                return el.level && el.level.toLowerCase().includes(lowerL);
            });

            const matchesMat = mats.length === 0 || mats.some(m => fuzzyMaterialMatch(el.material, m));

            const matchesPil = pils.length === 0 || pils.some(p => {
                const lowerP = p.toLowerCase();
                return el.pilote && el.pilote.toLowerCase().includes(lowerP);
            });

            let matchesNumeric = true;
            if (action.numericFilter) {
                matchesNumeric = checkNumericCondition(el, action.numericFilter);
            }

            const matchesModel = models.length === 0 || models.some(m => (el.modelName && el.modelName.toLowerCase().includes(m)) || (el.modelUUID && el.modelUUID.toLowerCase().includes(m)));
            let isMatch = matchesSemantic && matchesClassif && matchesCat && matchesType && matchesLvl && matchesMat && matchesPil && matchesNumeric && matchesModel;
            if (action.invertMatch) isMatch = !isMatch;

            if (isMatch) {
                if (!matchingExpressIdsByModel[el.modelUUID]) {
                    matchingExpressIdsByModel[el.modelUUID] = [];
                }
                matchingExpressIdsByModel[el.modelUUID].push(el.expressID);
                matchCount++;

                if (el.name) selectedCategories.add(el.name);
                if (el.category) selectedCategories.add(el.category);
                if (!action.semanticTarget && classifs.length > 0 && el.classification) {
                    selectedClassifications.add(el.classification);
                }
            }
        }

        // Aislamiento directo en Three.js / ThatOpen hider
        if (hider && matchCount > 0) {
            try {
                await hider.isolate(matchingExpressIdsByModel);
            } catch (e) {
                console.warn('Error in hider.isolate:', e);
            }
        }

        if (action.models && action.models.length > 0) {
            const uniqueModels = getUniqueLoadedModels();
            const targetM = uniqueModels.find(m => action.models?.some(name => m.name.toLowerCase().includes(name.toLowerCase())));
            if (targetM) activeModelFilter = targetM.uuid;
        }

        if (!action.semanticTarget) {
            for (const cl of classifs) selectedClassifications.add(cl);
            for (const cat of cats) selectedCategories.add(cat);
            for (const t of types) selectedCategories.add(t);
        }
        for (const lvl of lvls) selectedLevels.add(lvl);
        for (const mat of mats) selectedMaterials.add(mat);
        for (const p of pils) selectedPilotes.add(p);

        await updateClassificationUI();
        await applyFiltersToViewerGlobal();
        window.dispatchEvent(new CustomEvent('classificationFilterChanged'));

        // Centrado de cámara si se solicitó inspección guiada
        if (action.cameraView === 'focus' && matchCount > 0) {
            try {
                const box = getModelBox();
                const sphere = new THREE.Sphere();
                box.getBoundingSphere(sphere);
                if (sphere.radius > 0.1) world.camera.controls.fitToSphere(sphere, true);
            } catch (e) {}
        }

        return action.message || `Aislado(s) ${matchCount} elementos en el visor 3D`;
    }

    return '';
}

let noraAIWidgetInstance: NoraAIWidget | null = null;

function setupNoraAI() {
    if (noraAIWidgetInstance) return;
    try {
        noraAIWidgetInstance = new NoraAIWidget({
            getBIMContext: () => buildBIMContextForAI(),
            execute3DAction: async (action) => executeNoraAI3DAction(action)
        });

        const tabProp = document.getElementById('right-tab-properties');
        const tabNora = document.getElementById('right-tab-nora');
        const tabInc = document.getElementById('right-tab-incidencias');
        const contentProp = document.getElementById('properties-content');
        const contentNora = document.getElementById('nora-ai-container');
        const contentInc = document.getElementById('incidencias-container');
        const rightPanel = document.getElementById('properties-panel');

        if (tabProp && tabNora && contentProp && contentNora) {
            tabProp.addEventListener('click', (e) => {
                e.preventDefault();
                if (rightPanel) {
                    rightPanel.classList.remove('closed');
                    rightPanel.classList.remove('incidencias-mode');
                    rightPanel.classList.remove('incidencias-expanded');
                    rightPanel.classList.remove('incidencias-maximized');
                    rightPanel.style.width = '';
                }
                tabProp.classList.add('active');
                tabNora.classList.remove('active');
                if (tabInc) tabInc.classList.remove('active');
                contentProp.style.display = 'flex';
                contentNora.style.display = 'none';
                if (contentInc) contentInc.style.display = 'none';
                if (rightPanel && rightPanel.classList.contains('split-mode')) {
                    const contentGraf = document.getElementById('status-charts-container');
                    if (contentGraf) contentGraf.style.display = 'flex';
                }
            });
            tabNora.addEventListener('click', (e) => {
                e.preventDefault();
                if (rightPanel) {
                    rightPanel.classList.remove('closed');
                    rightPanel.classList.remove('incidencias-mode');
                    rightPanel.classList.remove('incidencias-expanded');
                    rightPanel.classList.remove('incidencias-maximized');
                    rightPanel.style.width = '';
                }
                tabNora.classList.add('active');
                tabProp.classList.remove('active');
                if (tabInc) tabInc.classList.remove('active');
                contentNora.style.display = 'flex';
                contentProp.style.display = 'none';
                if (contentInc) contentInc.style.display = 'none';
                if (rightPanel && rightPanel.classList.contains('split-mode')) {
                    const contentGraf = document.getElementById('status-charts-container');
                    if (contentGraf) contentGraf.style.display = 'flex';
                }
                if (noraAIWidgetInstance) {
                    noraAIWidgetInstance.open();
                }
            });
        }

        console.log('[nora AI] Copilot initialized successfully.');
    } catch (e) {
        console.error('[nora AI] Initialization error:', e);
    }
}
(window as any).setupNoraAI = setupNoraAI;

let incidenciasPanelInstance: IncidenciasPanel | null = null;

function setupIncidenciasPanel() {
    if (incidenciasPanelInstance) return;
    try {
        const container = document.getElementById('incidencias-container');
        if (!container) return;

        const params = new URLSearchParams(window.location.search);
        const companyId = params.get('empresa') || params.get('companyId') || '';
        const projectId = params.get('project') || params.get('projectId') || '';
        const folderName = params.get('driveFolderName') || params.get('projectName') || '';
        const user = getStoredUserAccount() || activeSecurityContext?.currentUser;

        incidenciasPanelInstance = new IncidenciasPanel({
            container,
            companyId,
            projectId,
            driveFolderName: folderName,
            currentUser: user,
            getCompanyMembers: () => activeSecurityContext?.currentCompany?.members || [],
            captureCurrentView: () => {
                if (!viewpointsManager) return null;
                const state = viewpointsManager.captureCurrentState('Vista Hallazgo');
                if (!state) return null;
                return {
                    name: state.title || 'Vista 3D',
                    thumbnail: state.previewImage || '',
                    viewpointData: state
                };
            },
            getSavedViews: () => {
                if (!viewpointsManager) return [];
                return viewpointsManager.getSavedViewpoints().map(v => ({
                    id: v.id,
                    title: v.title,
                    previewImage: v.previewImage,
                    viewpointData: v
                }));
            },
                        onRestoreViewpoint: async (viewpointData: any) => {
                if (!viewpointsManager || !viewpointData) return;
                await viewpointsManager.applyViewpoint(viewpointData);
                if (window.innerWidth <= 768) {
                    const rightPanel = document.getElementById('properties-panel');
                    if (rightPanel) rightPanel.classList.add('closed');
                }
            },
            onShareViewpoint: async (viewpointData: any, memberEmails: string[]) => {
                if (!viewpointsManager || !viewpointData) return;
                await viewpointsManager.registerAndShareViewpoint(viewpointData, memberEmails);
            }
        });

        const tabInc = document.getElementById('right-tab-incidencias');
        const tabProp = document.getElementById('right-tab-properties');
        const tabNora = document.getElementById('right-tab-nora');
        const contentInc = document.getElementById('incidencias-container');
        const contentProp = document.getElementById('properties-content');
        const contentNora = document.getElementById('nora-ai-container');
        const rightPanel = document.getElementById('properties-panel');

        if (tabInc && contentInc && rightPanel) {
            tabInc.addEventListener('click', (e) => {
                e.preventDefault();
                rightPanel.classList.remove('closed');
                rightPanel.classList.add('incidencias-mode');
                tabInc.classList.add('active');
                if (tabProp) tabProp.classList.remove('active');
                if (tabNora) tabNora.classList.remove('active');

                contentInc.style.display = 'flex';
                if (contentProp) contentProp.style.display = 'none';
                if (contentNora) contentNora.style.display = 'none';

                if (incidenciasPanelInstance) {
                    const latestUser = getStoredUserAccount() || activeSecurityContext?.currentUser;
                    incidenciasPanelInstance.updateContext(companyId, projectId, folderName, latestUser);
                }
            });
        }
        console.log('[IncidenciasPanel] Initialized successfully.');
    } catch (e) {
        console.error('[IncidenciasPanel] Initialization error:', e);
    }
}
(window as any).setupIncidenciasPanel = setupIncidenciasPanel;

function setupMeasurementTools_Deprecated() {
    const lengthBtn = document.getElementById('btn-measure-length');
    const areaBtn = document.getElementById('btn-measure-area');
    const angleBtn = document.getElementById('btn-measure-angle');
    const slopeBtn = document.getElementById('btn-measure-slope');
    const pointBtn = document.getElementById('btn-measure-point');
    const deleteBtn = document.getElementById('btn-measure-delete');

    // Initialize Components
    const length = components.get(OBF.LengthMeasurement);
    const area = components.get(OBF.AreaMeasurement);

    // Initialize Snapper (Native)
    /*
    try {
        // @ts-ignore
        if (OBC.Snapper) {
            // @ts-ignore
            const snapper = components.get(OBC.Snapper);
            snapper.enabled = true;
            snapper.snapDistance = 15;
        }
    } catch (e) {
        console.warn('Snapper component not available:', e);
    }
    */

    // AngleMeasurement is not available in current version, implemented manually below

    length.world = world;
    area.world = world;

    // Custom Tools State
    let activeTool: 'none' | 'length' | 'area' | 'angle' | 'slope' | 'point' = 'none';
    let customLabels: any[] = []; // Store CSS2DObjects or HTML overlays
    let customMeshes: THREE.Mesh[] = [];
    let slopePoints: THREE.Vector3[] = [];
    let anglePoints: THREE.Vector3[] = [];
    let snapLock: { point: THREE.Vector3; type: 'section' | 'vertex' | 'edge'; } | null = null;

    // Snap Cursor
    const cursorGeom = new THREE.SphereGeometry(0.2, 16, 16);
    const cursorMat = new THREE.MeshBasicMaterial({ color: 0xff00ff, transparent: true, opacity: 0.6, depthTest: false });
    const cursorMesh = new THREE.Mesh(cursorGeom, cursorMat);
    world.scene.three.add(cursorMesh);
    cursorMesh.visible = false;

    // Simple Raycaster Helper
    const raycaster = new THREE.Raycaster();
    // Increase threshold for points/lines based on user feedback
    raycaster.params.Points.threshold = 0.2;
    raycaster.params.Line.threshold = 0.2;

    const mouse = new THREE.Vector2();

    const logToScreen = (msg: string) => {
        console.log('[UI]', msg);
    };

    const toScreenPoint = (v: THREE.Vector3) => {
        const p = v.clone().project(world.camera.three);
        const rect = container.getBoundingClientRect();
        return {
            x: (p.x * 0.5 + 0.5) * rect.width + rect.left,
            y: (-(p.y * 0.5) + 0.5) * rect.height + rect.top,
            z: p.z
        };
    };

    const distanceToMousePx = (screenPoint: { x: number; y: number }, mouseScreen: { x: number; y: number }) => {
        const dx = screenPoint.x - mouseScreen.x;
        const dy = screenPoint.y - mouseScreen.y;
        return Math.sqrt(dx * dx + dy * dy);
    };

    const pushUniquePoint = (points: THREE.Vector3[], candidate: THREE.Vector3) => {
        for (const existing of points) {
            if (existing.distanceToSquared(candidate) < 1e-8) return;
        }
        points.push(candidate);
    };

    const getIntersection = (event: MouseEvent) => {
        const rect = container.getBoundingClientRect();
        mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

        // --- USE OFFICIAL RAYCASTER COMPONENT ---
        const raycasters = components.get(OBC.Raycasters);
        const caster = raycasters.get(world);

        const mouseVec = new THREE.Vector2(mouse.x, mouse.y);

        let valid = null;
        try {
            // Official component handles the raycasting
            // Now using components.meshes which we populated in loadModel
            valid = caster.castRayToObjects(components.meshes, mouseVec);
        } catch (e) {
            console.error("OBC Raycaster failed:", e);
        }

        if (event.type === 'click' || event.type === 'pointerdown') {
            if (valid) {
                logToScreen(`Hit (OBC): ${valid.object.type} @ ${valid.point.x.toFixed(2)},${valid.point.y.toFixed(2)}`);
            } else {
                if (components.meshes) {
                    logToScreen(`No Hit (OBC). Searched ${components.meshes.length} meshes.`);
                } else {
                    logToScreen(`No Hit (OBC). No meshes registered.`);
                }
            }
        }

        if (valid) {
            // --- ENHANCED SNAP LOGIC (Screen Space) ---
            const hitPoint = valid.point;
            let snapPoint = hitPoint.clone();
            let isSnapped = false;
            const mouseScreen = { x: event.clientX, y: event.clientY };
            const VERTEX_THRESHOLD_PX = 24;
            const EDGE_THRESHOLD_PX = 5;
            const SNAP_LOCK_RELEASE_PX = 24;

            if (snapLock) {
                const lockScreen = toScreenPoint(snapLock.point);
                const lockDist = distanceToMousePx(lockScreen, mouseScreen);
                if (Math.abs(lockScreen.z) <= 1 && lockDist <= SNAP_LOCK_RELEASE_PX) {
                    snapPoint = snapLock.point.clone();
                    isSnapped = true;
                } else {
                    snapLock = null;
                }
            }

            try {
                const geom = (valid.object as any).geometry;
                const sectionCandidates: THREE.Vector3[] = [];
                const vertexCandidates: THREE.Vector3[] = [];
                const edgeCandidates: THREE.Vector3[] = [];
                const SECTION_THRESHOLD_PX = 18;

                // Handle Meshes
                if (!isSnapped && valid.face && (valid.object instanceof THREE.Mesh || valid.object instanceof THREE.InstancedMesh)) {
                    const pos = geom.attributes.position;

                    const vA = new THREE.Vector3();
                    const vB = new THREE.Vector3();
                    const vC = new THREE.Vector3();

                    // Safe check for geometry access
                    // DELETE ORIGINAL UNSAFE BLOCK
                    /*
                    vA.fromBufferAttribute(pos, valid.face.a);
                    vB.fromBufferAttribute(pos, valid.face.b);
                    vC.fromBufferAttribute(pos, valid.face.c);

                    // Transform to world space
                    if (valid.object instanceof THREE.InstancedMesh && valid.instanceId !== undefined) {
                         const instanceMatrix = new THREE.Matrix4();
                         valid.object.getMatrixAt(valid.instanceId, instanceMatrix);
                         const matrixWorld = valid.object.matrixWorld;
                         vA.applyMatrix4(instanceMatrix).applyMatrix4(matrixWorld);
                         vB.applyMatrix4(instanceMatrix).applyMatrix4(matrixWorld);
                         vC.applyMatrix4(instanceMatrix).applyMatrix4(matrixWorld);
                    } else {
                        valid.object.updateMatrixWorld(); 
                        vA.applyMatrix4(valid.object.matrixWorld);
                        vB.applyMatrix4(valid.object.matrixWorld);
                        vC.applyMatrix4(valid.object.matrixWorld);
                    }

                    // Project to Screen Space for "Visual" Snapping
                    const toScreen = (v: THREE.Vector3) => {
                        const p = v.clone().project(world.camera.three);
                        const rect = container.getBoundingClientRect();
                        return {
                            x: (p.x * 0.5 + 0.5) * rect.width + rect.left,
                            y: (-(p.y * 0.5) + 0.5) * rect.height + rect.top,
                            z: p.z,
                            vec3: v // Keep original 3D for reverse mapping
                        };
                    };

                    const sA = toScreen(vA);
                    const sB = toScreen(vB);
                    const sC = toScreen(vC);
                    const mouseScreen = { x: event.clientX, y: event.clientY };

                    // Helper: Distance to segment in screen space
                    const distToSegment = (p: {x: number, y: number}, a: {x: number, y: number}, b: {x: number, y: number}) => {
                        const l2 = (a.x - b.x)**2 + (a.y - b.y)**2;
                        if (l2 === 0) return { dist: Math.sqrt((p.x - a.x)**2 + (p.y - a.y)**2), t: 0 };
                        let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
                        t = Math.max(0, Math.min(1, t));
                        const projX = a.x + t * (b.x - a.x);
                        const projY = a.y + t * (b.y - a.y);
                        return { 
                            dist: Math.sqrt((p.x - projX)**2 + (p.y - projY)**2), 
                            t: t 
                        };
                    };
                    */

                    // Candidates: Vertices
                    // Safe check for geometry access
                    if (pos && pos.count > 0) {
                        // Ensure indices are within bounds
                        const maxIndex = pos.count - 1;

                        const getVertex = (idx: number, target: THREE.Vector3) => {
                            if (idx > maxIndex) return false;
                            try {
                                target.fromBufferAttribute(pos, idx);
                                return true;
                            } catch (e) {
                                return false;
                            }
                        };

                        if (getVertex(valid.face.a, vA) &&
                            getVertex(valid.face.b, vB) &&
                            getVertex(valid.face.c, vC)) {

                            // DEBUG: Check for suspicious vertices (all zero or NaN)
                            if (vA.lengthSq() < 0.0001 && vB.lengthSq() < 0.0001 && vC.lengthSq() < 0.0001) {
                                console.warn("[SNAP] All vertices are zero! Geometry likely corrupt or uninitialized.");
                            }

                            // Transform to world space
                            if (valid.object instanceof THREE.InstancedMesh && valid.instanceId !== undefined) {
                                const instanceMatrix = new THREE.Matrix4();
                                valid.object.getMatrixAt(valid.instanceId, instanceMatrix);
                                const matrixWorld = valid.object.matrixWorld;
                                vA.applyMatrix4(instanceMatrix).applyMatrix4(matrixWorld);
                                vB.applyMatrix4(instanceMatrix).applyMatrix4(matrixWorld);
                                vC.applyMatrix4(instanceMatrix).applyMatrix4(matrixWorld);
                            } else {
                                valid.object.updateMatrixWorld();
                                vA.applyMatrix4(valid.object.matrixWorld);
                                vB.applyMatrix4(valid.object.matrixWorld);
                                vC.applyMatrix4(valid.object.matrixWorld);
                            }

                            const sA = toScreenPoint(vA);
                            const sB = toScreenPoint(vB);
                            const sC = toScreenPoint(vC);

                            // Helper: Distance to segment in screen space
                            const distToSegment = (p: { x: number, y: number }, a: { x: number, y: number }, b: { x: number, y: number }) => {
                                const l2 = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
                                if (l2 === 0) return { dist: Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2), t: 0 };
                                let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
                                t = Math.max(0, Math.min(1, t));
                                const projX = a.x + t * (b.x - a.x);
                                const projY = a.y + t * (b.y - a.y);
                                return {
                                    dist: Math.sqrt((p.x - projX) ** 2 + (p.y - projY) ** 2),
                                    t: t
                                };
                            };

                            const coplanarVertices = getConnectedCoplanarVertices(valid);
                            const sectionPoints = getSectionSnapCandidates([vA, vB, vC], hitPoint);
                            for (const point of sectionPoints) {
                                pushUniquePoint(sectionCandidates, point);
                            }

                            // Exact corners from the full coplanar face have next priority.
                            const visualVertexPool = coplanarVertices.length > 0 ? coplanarVertices : [vA, vB, vC];
                            for (const vertex of visualVertexPool) {
                                pushUniquePoint(vertexCandidates, vertex);
                            }

                            // Candidates: Dynamic Edge Snapping (Screen Space Project)
                            const edges = [
                                { start: sA, end: sB, vStart: vA, vEnd: vB },
                                { start: sB, end: sC, vStart: vB, vEnd: vC },
                                { start: sC, end: sA, vStart: vC, vEnd: vA }
                            ];

                            for (const edge of edges) {
                                const res = distToSegment(mouseScreen, edge.start, edge.end);
                                if (res.dist < EDGE_THRESHOLD_PX) {
                                    // Interpolate 3D point
                                    const edgeVec = new THREE.Vector3().subVectors(edge.vEnd, edge.vStart);
                                    const snapPt = new THREE.Vector3().copy(edge.vStart).add(edgeVec.multiplyScalar(res.t));
                                    pushUniquePoint(edgeCandidates, snapPt);
                                }
                            }
                        }
                    }
                }
                // Handle Lines
                else if (!isSnapped && (valid.object instanceof THREE.Line || valid.object instanceof THREE.LineSegments) && valid.index !== undefined) {
                    const pos = geom.attributes.position;
                    const vA = new THREE.Vector3();
                    const vB = new THREE.Vector3();

                    let idx1, idx2;
                    if (valid.object instanceof THREE.LineSegments) {
                        idx1 = valid.index;
                        idx2 = valid.index + 1;
                        if (geom.index) {
                            idx1 = geom.index.getX(valid.index);
                            idx2 = geom.index.getX(valid.index + 1);
                        }
                    } else {
                        idx1 = valid.index;
                        idx2 = valid.index + 1;
                        if (geom.index) {
                            idx1 = geom.index.getX(valid.index);
                            idx2 = geom.index.getX(valid.index + 1);
                        }
                    }

                    if (idx1 !== undefined && idx2 !== undefined) {
                        vA.fromBufferAttribute(pos, idx1);
                        vB.fromBufferAttribute(pos, idx2);

                        valid.object.updateMatrixWorld();
                        vA.applyMatrix4(valid.object.matrixWorld);
                        vB.applyMatrix4(valid.object.matrixWorld);

                        pushUniquePoint(vertexCandidates, vA);
                        pushUniquePoint(vertexCandidates, vB);
                    }
                }

                if (!isSnapped && (sectionCandidates.length > 0 || vertexCandidates.length > 0 || edgeCandidates.length > 0)) {
                    const findBestCandidate = (points: THREE.Vector3[], thresholdPx: number) => {
                        let bestDist = thresholdPx;
                        let bestPoint: THREE.Vector3 | null = null;
                        for (const p of points) {
                            const s = toScreenPoint(p);
                            if (Math.abs(s.z) > 1) continue;
                            const dist = distanceToMousePx(s, mouseScreen);
                            if (dist < bestDist) {
                                bestDist = dist;
                                bestPoint = p;
                            }
                        }
                        return bestPoint;
                    };

                    const bestSection = findBestCandidate(sectionCandidates, SECTION_THRESHOLD_PX);
                    const bestVertex = bestSection ? null : findBestCandidate(vertexCandidates, VERTEX_THRESHOLD_PX);
                    const bestEdge = (bestSection || bestVertex) ? null : findBestCandidate(edgeCandidates, EDGE_THRESHOLD_PX);
                    const bestPoint = bestSection || bestVertex || bestEdge;

                    if (bestPoint) {
                        snapPoint = bestPoint;
                        isSnapped = true;
                        snapLock = {
                            point: bestPoint.clone(),
                            type: bestSection ? 'section' : bestVertex ? 'vertex' : 'edge'
                        };
                    } else {
                        snapLock = null;
                    }
                }
            } catch (err) {
                console.warn("Snap calculation error:", err);
            }

            // Visual Feedback for Snap
            if (isSnapped) {
                cursorMat.color.setHex(0x00ff00); // Green
                cursorMesh.scale.set(1.5, 1.5, 1.5);
                valid.point.copy(snapPoint); // CRITICAL: Update the hit point

                // Show Snap Indicator
                logToScreen(`SNAP! (X:${snapPoint.x.toFixed(2)}, Y:${snapPoint.y.toFixed(2)}, Z:${snapPoint.z.toFixed(2)})`);
            } else {
                snapLock = null;
                cursorMat.color.setHex(0xff00ff); // Magenta
                cursorMesh.scale.set(1.0, 1.0, 1.0);
            }

            return valid;
        }

        return valid;

    };

    // --- CURSOR MOVEMENT ---
    container.addEventListener('mousemove', (event) => {
        if (activeTool === 'none') {
            cursorMesh.visible = false;
            return;
        }
        // Only update cursor for custom tools or if we want to show snap for all
        if (['angle', 'slope', 'point'].includes(activeTool)) {
            const hit = getIntersection(event);
            if (hit) {
                cursorMesh.visible = true;
                cursorMesh.position.copy(hit.point);
            } else {
                cursorMesh.visible = false;
            }
        } else {
            cursorMesh.visible = false;
        }
    });

    // --- POINT TOOL HANDLER ---
    const pointHandler = (event: MouseEvent) => {
        if (activeTool !== 'point') return;

        // Disable built-in highlighter raycasting which seems to be crashing
        if (components.get(OBF.Highlighter)) {
            // This is a bit of a hack to prevent the library from crashing
            // We only want our manual raycast to run
        }

        event.stopImmediatePropagation();
        event.preventDefault(); // Add this

        console.log("[DEBUG] Point tool click detected");
        const hit = getIntersection(event);
        if (hit) {
            const p = hit.point;

            // Create Marker (Sphere)
            const geom = new THREE.SphereGeometry(0.2, 16, 16);
            const mat = new THREE.MeshBasicMaterial({ color: 0xff0000, depthTest: false, transparent: true, opacity: 0.8 });
            const mesh = new THREE.Mesh(geom, mat);
            mesh.position.copy(p);
            world.scene.three.add(mesh);
            customMeshes.push(mesh);

            // Create Label
            const div = document.createElement('div');
            div.className = 'floating-label';
            div.style.position = 'absolute';
            div.style.background = 'rgba(0, 0, 0, 0.7)';
            div.style.color = 'white';
            div.style.padding = '5px 10px';
            div.style.borderRadius = '4px';
            div.style.pointerEvents = 'none';
            div.style.transform = 'translate(-50%, -100%)';
            div.style.marginTop = '-10px';
            div.style.fontSize = '12px';
            div.innerHTML = `X: ${p.x.toFixed(2)}<br>Y: ${p.y.toFixed(2)}<br>Z: ${p.z.toFixed(2)}`;

            // Simple CSS2D emulation
            const updateLabel = () => {
                if (!mesh.parent) {
                    div.remove();
                    world.camera.controls.removeEventListener('update', updateLabel);
                    return;
                }
                const v = p.clone().project(world.camera.three);
                const x = (v.x * .5 + .5) * container.clientWidth;
                const y = (v.y * -.5 + .5) * container.clientHeight;
                div.style.left = `${x}px`;
                div.style.top = `${y}px`;

                // Hide if behind camera
                div.style.display = v.z > 1 ? 'none' : 'block';
            };

            container.appendChild(div);
            customLabels.push({ removeFromParent: () => div.remove() });
            world.camera.controls.addEventListener('update', updateLabel);
            updateLabel(); // Initial pos
        }
    };

    // --- LENGTH TOOL HANDLER ---
    let lengthPoints: THREE.Vector3[] = [];
    const lengthHandler = (event: MouseEvent) => {
        if (activeTool !== 'length') return;

        // Force disable highlighter
        const highlighter = components.get(OBF.Highlighter);
        highlighter.enabled = false;
        highlighter.clear('select');

        event.stopImmediatePropagation();
        event.preventDefault();

        const hit = getIntersection(event);
        if (hit) {
            const p = hit.point;
            lengthPoints.push(p);

            // Marker
            const geom = new THREE.SphereGeometry(0.1, 8, 8);
            const mat = new THREE.MeshBasicMaterial({ color: 0xff0000, depthTest: false });
            const mesh = new THREE.Mesh(geom, mat);
            mesh.position.copy(p);
            world.scene.three.add(mesh);
            customMeshes.push(mesh);

            if (lengthPoints.length === 2) {
                const p1 = lengthPoints[0];
                const p2 = lengthPoints[1];
                const dist = p1.distanceTo(p2);

                // Draw Line
                const lineGeom = new THREE.BufferGeometry().setFromPoints([p1, p2]);
                const lineMat = new THREE.LineBasicMaterial({ color: 0xff0000, depthTest: false });
                const line = new THREE.Line(lineGeom, lineMat);
                world.scene.three.add(line);
                customMeshes.push(line);

                // Label
                const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
                const div = document.createElement('div');
                div.className = 'floating-label';
                div.style.position = 'absolute';
                div.style.background = 'rgba(0, 0, 0, 0.7)';
                div.style.color = '#ff0000';
                div.style.padding = '4px 8px';
                div.style.borderRadius = '4px';
                div.style.pointerEvents = 'none';
                div.style.transform = 'translate(-50%, -50%)';
                div.style.fontSize = '12px';
                div.innerHTML = `${dist.toFixed(3)} m`;

                const updateLabel = () => {
                    if (!line.parent) {
                        div.remove();
                        world.camera.controls.removeEventListener('update', updateLabel);
                        return;
                    }
                    const v = mid.clone().project(world.camera.three);
                    const x = (v.x * .5 + .5) * container.clientWidth;
                    const y = (v.y * -.5 + .5) * container.clientHeight;
                    div.style.left = `${x}px`;
                    div.style.top = `${y}px`;
                    div.style.display = v.z > 1 ? 'none' : 'block';
                };

                container.appendChild(div);
                customLabels.push({ removeFromParent: () => div.remove() });
                world.camera.controls.addEventListener('update', updateLabel);
                updateLabel();

                lengthPoints = [];
            }
        }
    };

    // --- AREA TOOL HANDLER (Simplified: Points + Lines) ---
    let areaPoints: THREE.Vector3[] = [];
    const areaHandler = (event: MouseEvent) => {
        if (activeTool !== 'area') return;

        const highlighter = components.get(OBF.Highlighter);
        highlighter.enabled = false;
        highlighter.clear('select');

        event.stopImmediatePropagation();
        event.preventDefault();

        const hit = getIntersection(event);
        if (hit) {
            const p = hit.point;

            // Check if closing loop (click near first point)
            let isClosing = false;
            if (areaPoints.length >= 2) {
                const first = areaPoints[0];
                // Project to screen to check click distance
                const pScreen = p.clone().project(world.camera.three);
                const firstScreen = first.clone().project(world.camera.three);
                const dx = (pScreen.x - firstScreen.x) * container.clientWidth / 2;
                const dy = (pScreen.y - firstScreen.y) * container.clientHeight / 2;
                if (Math.sqrt(dx * dx + dy * dy) < 20) {
                    isClosing = true;
                }
            }

            if (isClosing) {
                // Close loop
                const p1 = areaPoints[areaPoints.length - 1];
                const p2 = areaPoints[0];

                const lineGeom = new THREE.BufferGeometry().setFromPoints([p1, p2]);
                const lineMat = new THREE.LineBasicMaterial({ color: 0x00ff00, depthTest: false });
                const line = new THREE.Line(lineGeom, lineMat);
                world.scene.three.add(line);
                customMeshes.push(line);

                // Calculate Area (Polygon 3D projected to dominant plane? or sum of triangles)
                // Simple: Sum of triangles from centroid
                const center = new THREE.Vector3();
                areaPoints.forEach(pt => center.add(pt));
                center.divideScalar(areaPoints.length);

                let areaVal = 0;
                for (let i = 0; i < areaPoints.length; i++) {
                    const v1 = areaPoints[i];
                    const v2 = areaPoints[(i + 1) % areaPoints.length];
                    // Triangle area: 0.5 * |(v1-c) x (v2-c)|
                    const a = new THREE.Vector3().subVectors(v1, center);
                    const b = new THREE.Vector3().subVectors(v2, center);
                    areaVal += 0.5 * new THREE.Vector3().crossVectors(a, b).length();
                }

                // Label at Center
                const div = document.createElement('div');
                div.className = 'floating-label';
                div.style.position = 'absolute';
                div.style.background = 'rgba(0, 0, 0, 0.7)';
                div.style.color = '#00ff00';
                div.style.padding = '4px 8px';
                div.style.borderRadius = '4px';
                div.style.pointerEvents = 'none';
                div.style.transform = 'translate(-50%, -50%)';
                div.style.fontSize = '12px';
                div.innerHTML = `${areaVal.toFixed(2)} m²`;

                const updateLabel = () => {
                    if (!line.parent) { // Check if line still exists
                        div.remove();
                        world.camera.controls.removeEventListener('update', updateLabel);
                        return;
                    }
                    const v = center.clone().project(world.camera.three);
                    const x = (v.x * .5 + .5) * container.clientWidth;
                    const y = (v.y * -.5 + .5) * container.clientHeight;
                    div.style.left = `${x}px`;
                    div.style.top = `${y}px`;
                    div.style.display = v.z > 1 ? 'none' : 'block';
                };

                container.appendChild(div);
                customLabels.push({ removeFromParent: () => div.remove() });
                world.camera.controls.addEventListener('update', updateLabel);
                updateLabel();

                areaPoints = [];
            } else {
                areaPoints.push(p);

                // Marker
                const geom = new THREE.SphereGeometry(0.1, 8, 8);
                const mat = new THREE.MeshBasicMaterial({ color: 0x00ff00, depthTest: false });
                const mesh = new THREE.Mesh(geom, mat);
                mesh.position.copy(p);
                world.scene.three.add(mesh);
                customMeshes.push(mesh);

                // Draw Line to previous
                if (areaPoints.length > 1) {
                    const prev = areaPoints[areaPoints.length - 2];
                    const lineGeom = new THREE.BufferGeometry().setFromPoints([prev, p]);
                    const lineMat = new THREE.LineBasicMaterial({ color: 0x00ff00, depthTest: false });
                    const line = new THREE.Line(lineGeom, lineMat);
                    world.scene.three.add(line);
                    customMeshes.push(line);
                }
            }
        }
    };

    // --- SLOPE TOOL HANDLER ---
    const slopeHandler = (event: MouseEvent) => {
        if (activeTool !== 'slope') return;

        // Force disable highlighter
        const highlighter = components.get(OBF.Highlighter);
        highlighter.enabled = false;
        highlighter.clear('select');

        event.stopImmediatePropagation();
        event.preventDefault();

        console.log("[DEBUG] Slope tool click detected");
        const hit = getIntersection(event);
        if (hit) {
            const p = hit.point;
            slopePoints.push(p);

            // Marker for click
            const geom = new THREE.SphereGeometry(0.1, 8, 8);
            const mat = new THREE.MeshBasicMaterial({ color: 0xffff00, depthTest: false });
            const mesh = new THREE.Mesh(geom, mat);
            mesh.position.copy(p);
            world.scene.three.add(mesh);
            customMeshes.push(mesh);

            if (slopePoints.length === 2) {
                const p1 = slopePoints[0];
                const p2 = slopePoints[1];

                // Calculate Slope
                const dy = Math.abs(p2.y - p1.y);
                const dx = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.z - p1.z, 2));

                let slopePct = 0;
                let slopeDeg = 0;

                if (dx > 0.001) {
                    slopePct = (dy / dx) * 100;
                    slopeDeg = Math.atan(dy / dx) * (180 / Math.PI);
                } else {
                    slopePct = 9999; // Vertical
                    slopeDeg = 90;
                }

                // Draw Line
                const lineGeom = new THREE.BufferGeometry().setFromPoints([p1, p2]);
                const lineMat = new THREE.LineBasicMaterial({ color: 0xffff00, depthTest: false });
                const line = new THREE.Line(lineGeom, lineMat);
                world.scene.three.add(line);
                customMeshes.push(line);

                // Label
                const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
                const div = document.createElement('div');
                div.className = 'floating-label';
                div.style.position = 'absolute';
                div.style.background = 'rgba(0, 0, 0, 0.7)';
                div.style.color = '#ffff00';
                div.style.padding = '4px 8px';
                div.style.borderRadius = '4px';
                div.style.pointerEvents = 'none';
                div.style.transform = 'translate(-50%, -50%)';
                div.style.fontSize = '12px';
                div.innerHTML = `Pendiente:<br>${slopePct.toFixed(2)}%<br>${slopeDeg.toFixed(2)}°`;

                const updateLabel = () => {
                    if (!line.parent) {
                        div.remove();
                        world.camera.controls.removeEventListener('update', updateLabel);
                        return;
                    }
                    const v = mid.clone().project(world.camera.three);
                    const x = (v.x * .5 + .5) * container.clientWidth;
                    const y = (v.y * -.5 + .5) * container.clientHeight;
                    div.style.left = `${x}px`;
                    div.style.top = `${y}px`;
                    div.style.display = v.z > 1 ? 'none' : 'block';
                };

                container.appendChild(div);
                customLabels.push({ removeFromParent: () => div.remove() });
                world.camera.controls.addEventListener('update', updateLabel);
                updateLabel();

                // Reset
                slopePoints = [];
            }
        }
    };

    // --- ANGLE TOOL HANDLER ---
    const angleHandler = (event: MouseEvent) => {
        if (activeTool !== 'angle') return;

        // Force disable highlighter
        const highlighter = components.get(OBF.Highlighter);
        highlighter.enabled = false;
        highlighter.clear('select');

        event.stopImmediatePropagation();
        event.preventDefault();

        console.log("[DEBUG] Angle tool click detected");
        const hit = getIntersection(event);
        if (hit) {
            const p = hit.point;
            anglePoints.push(p);

            // Marker
            const geom = new THREE.SphereGeometry(0.1, 8, 8);
            const mat = new THREE.MeshBasicMaterial({ color: 0x00ffff, depthTest: false });
            const mesh = new THREE.Mesh(geom, mat);
            mesh.position.copy(p);
            world.scene.three.add(mesh);
            customMeshes.push(mesh);

            if (anglePoints.length === 3) {
                const p1 = anglePoints[0]; // Vertex? Usually User clicks Vertex 2nd? 
                // Let's assume User clicks: Vertex, Point A, Point B.
                // Or Point A, Vertex, Point B.
                // Standard convention: Click Vertex, then Direction 1, then Direction 2.
                // Let's use: Point A, Vertex, Point B -> Angle at Vertex.
                // So click 2 is the vertex.

                // Wait, easier for user: Click Vertex, then two points defining legs.
                // Let's assume p1 is Vertex.
                const vertex = anglePoints[0];
                const leg1 = anglePoints[1];
                const leg2 = anglePoints[2];

                const v1 = new THREE.Vector3().subVectors(leg1, vertex).normalize();
                const v2 = new THREE.Vector3().subVectors(leg2, vertex).normalize();

                const angleRad = v1.angleTo(v2);
                const angleDeg = angleRad * (180 / Math.PI);

                // Draw Lines
                const lineGeom = new THREE.BufferGeometry().setFromPoints([leg1, vertex, leg2]);
                const lineMat = new THREE.LineBasicMaterial({ color: 0x00ffff, depthTest: false });
                const line = new THREE.Line(lineGeom, lineMat);
                world.scene.three.add(line);
                customMeshes.push(line);

                // Label
                const div = document.createElement('div');
                div.className = 'floating-label';
                div.style.position = 'absolute';
                div.style.background = 'rgba(0, 0, 0, 0.7)';
                div.style.color = '#00ffff';
                div.style.padding = '4px 8px';
                div.style.borderRadius = '4px';
                div.style.pointerEvents = 'none';
                div.style.transform = 'translate(-50%, -100%)';
                div.style.fontSize = '12px';
                div.innerHTML = `Ángulo: ${angleDeg.toFixed(2)}°`;

                const updateLabel = () => {
                    if (!line.parent) {
                        div.remove();
                        world.camera.controls.removeEventListener('update', updateLabel);
                        return;
                    }
                    const v = vertex.clone().project(world.camera.three);
                    const x = (v.x * .5 + .5) * container.clientWidth;
                    const y = (v.y * -.5 + .5) * container.clientHeight;
                    div.style.left = `${x}px`;
                    div.style.top = `${y}px`;
                    div.style.display = v.z > 1 ? 'none' : 'block';
                };

                container.appendChild(div);
                customLabels.push({ removeFromParent: () => div.remove() });
                world.camera.controls.addEventListener('update', updateLabel);
                updateLabel();

                anglePoints = [];
            }
        }
    };

    // Helper to reset all tools
    const disableAll = () => {
        length.enabled = false;
        area.enabled = false;
        // angle.enabled = false;

        // Reset buttons
        [lengthBtn, areaBtn, angleBtn, slopeBtn, pointBtn].forEach(btn => {
            if (btn) btn.classList.remove('active');
        });

        // Hide Snap Cursor
        cursorMesh.visible = false;

        // Disable Highlighter selection while measuring to avoid conflicts
        const highlighter = components.get(OBF.Highlighter);
        highlighter.enabled = true; // Re-enable selection when tools are off

        activeTool = 'none';

        // Remove custom event listeners
        container.removeEventListener('pointerdown', slopeHandler, { capture: true });
        container.removeEventListener('pointerdown', pointHandler, { capture: true });
        container.removeEventListener('pointerdown', angleHandler, { capture: true });
        container.removeEventListener('pointerdown', lengthHandler, { capture: true });
        container.removeEventListener('pointerdown', areaHandler, { capture: true });

        // Reset points
        lengthPoints = [];
        areaPoints = [];
        slopePoints = [];
        anglePoints = [];
    };

    const activateTool = (tool: string, btn: HTMLElement | null) => {
        if (activeTool === tool) {
            disableAll();
            return;
        }

        disableAll();
        activeTool = tool as any;
        if (btn) btn.classList.add('active');

        // Disable selection to prevent picking objects while measuring
        const highlighter = components.get(OBF.Highlighter);
        highlighter.enabled = false;
        highlighter.clear('select');
        highlighter.clear('hover');

        if (tool === 'length') {
            container.addEventListener('pointerdown', lengthHandler, { capture: true });
            logToScreen('Herramienta Longitud: Selecciona 2 puntos');
        }
        if (tool === 'area') {
            container.addEventListener('pointerdown', areaHandler, { capture: true });
            logToScreen('Herramienta Área: Selecciona puntos. Clic en inicio para cerrar.');
        }
        if (tool === 'angle') {
            container.addEventListener('pointerdown', angleHandler, { capture: true });
            logToScreen('Herramienta Ángulo: Clic Vértice -> Puntos Extremos');
        }
        if (tool === 'slope') {
            container.addEventListener('pointerdown', slopeHandler, { capture: true });
            logToScreen('Herramienta Pendiente: Selecciona 2 puntos');
        }
        if (tool === 'point') {
            container.addEventListener('pointerdown', pointHandler, { capture: true });
            logToScreen('Herramienta Punto: Haz clic para obtener coordenadas');
        }
    };

    // --- BUTTON LISTENERS ---
    if (lengthBtn) {
        lengthBtn.addEventListener('click', async () => {
            disableAll(); // Reset other tools
            if (activeTool === 'length') {
                activeTool = 'none';
                length.enabled = false;
                lengthBtn.classList.remove('active');
            } else {
                activeTool = 'length';
                lengthBtn.classList.add('active');

                // Use Official Component
                length.enabled = true;
                length.world = world; // Ensure world is set
                // Attempt to create measurement
                try {
                    await length.create();
                    logToScreen('Herramienta Longitud (Oficial): Clic para medir');
                } catch (e) {
                    console.error("Length tool error:", e);
                    logToScreen('Error iniciando herramienta longitud');
                }
            }
        });
    }

    if (areaBtn) {
        areaBtn.addEventListener('click', async () => {
            disableAll(); // Reset other tools
            if (activeTool === 'area') {
                activeTool = 'none';
                area.enabled = false;
                areaBtn.classList.remove('active');
            } else {
                activeTool = 'area';
                areaBtn.classList.add('active');

                // Use Official Component
                area.enabled = true;
                area.world = world;
                try {
                    await area.create();
                    logToScreen('Herramienta Área (Oficial): Clic para medir');
                } catch (e) {
                    console.error("Area tool error:", e);
                    logToScreen('Error iniciando herramienta área');
                }
            }
        });
    }

    // Keep Custom Handlers for tools NOT supported by library or if we prefer custom logic
    // Angle and Slope are not standard in the basic components version we have?
    // Let's keep custom for now unless we find them.
    if (angleBtn) angleBtn.addEventListener('click', () => activateTool('angle', angleBtn));
    if (slopeBtn) slopeBtn.addEventListener('click', () => activateTool('slope', slopeBtn));
    if (pointBtn) pointBtn.addEventListener('click', () => activateTool('point', pointBtn));

    if (deleteBtn) {
        deleteBtn.addEventListener('click', () => {
            try {
                // Clear Official
                length.enabled = false;
                length.deleteAll();

                area.enabled = false;
                area.deleteAll();

            } catch (e) {
                console.error("Error clearing measurements:", e);
            }

            // Clear custom measurements
            customLabels.forEach(label => label.removeFromParent());
            customLabels = [];
            customMeshes.forEach(mesh => {
                mesh.removeFromParent();
                if (mesh.geometry) mesh.geometry.dispose();
                if (mesh.material) (mesh.material as any).dispose();
            });
            customMeshes = [];
        });
    }
}




// --- Measurement Tools Implementation (Custom Snapping) ---



function setupMeasurementTools() {
    console.log('[DEBUG] Setting up measurement tools...');

    // Initialize Area Tool
    try {
        areaTool = components.get(OBF.AreaMeasurement);
        areaTool.world = world;
        areaTool.enabled = false;
        console.log('[DEBUG] Area Tool initialized');
    } catch (e) {
        console.warn('Could not initialize Area Tool:', e);
    }

    // Initialize Snapping Cursor
    if (!snappingCursor) {
        const cursorGeom = new THREE.SphereGeometry(0.15, 16, 16);
        const cursorMat = new THREE.MeshBasicMaterial({ color: 0xff00ff, transparent: true, opacity: 0.8, depthTest: false });
        snappingCursor = new THREE.Mesh(cursorGeom, cursorMat);
        snappingCursor.raycast = () => {}; // Never raycast helper cursor
        (snappingCursor as any).userData = { isHelper: true };
        snappingCursor.renderOrder = 2000;
        world.scene.three.add(snappingCursor);
        snappingCursor.visible = false;
    }

    const btnLength = document.getElementById('btn-measure-length');
    const btnPoint = document.getElementById('btn-measure-point');
    const btnArea = document.getElementById('btn-measure-area');
    const btnAngle = document.getElementById('btn-measure-angle');
    const btnSlope = document.getElementById('btn-measure-slope');
    const btnDelete = document.getElementById('btn-measure-delete');

    initSnapConfigUI();

    if (btnLength) {
        btnLength.addEventListener('click', () => {
            toggleMeasurementMode('length');
            setActiveButton(btnLength);
        });
    }

    if (btnPoint) {
        btnPoint.addEventListener('click', () => {
            toggleMeasurementMode('point');
            setActiveButton(btnPoint);
        });
    }

    if (btnArea) {
        btnArea.addEventListener('click', () => {
            toggleMeasurementMode('area');
            setActiveButton(btnArea);
            logToScreen('Area tool activated (Click points, Right-click to finish)');
        });
    }

    if (btnAngle) {
        btnAngle.addEventListener('click', () => {
            toggleMeasurementMode('angle');
            setActiveButton(btnAngle);
            logToScreen('Angle tool activated (Click 3 points: Start, Vertex, End)');
        });
    }

    if (btnSlope) {
        btnSlope.addEventListener('click', () => {
            toggleMeasurementMode('slope');
            setActiveButton(btnSlope);
            logToScreen('Slope tool activated (Click 2 points)');
        });
    }

    if (btnDelete) {
        btnDelete.addEventListener('click', () => {
            console.log('[DEBUG] Delete button clicked');
            try {
                if (areaTool && typeof areaTool.deleteAll === 'function') {
                    areaTool.deleteAll();
                }
            } catch (e) {
                console.warn('Error clearing tools:', e);
            }

            clearMeasurements();
        });
    }

    // Mouse interaction for measurement
    const container = document.getElementById('viewer-container');
    if (container) {
        container.addEventListener('mousemove', onMeasureMouseMove);
        container.addEventListener('click', onMeasureClick);

        // Add double click for volume creation (Custom Implementation)
        // container.addEventListener('dblclick', async () => {
        //    console.log('[DEBUG] dblclick for Volume');
        //    if (measurementMode === 'volume') {
        //        try {
        //            // Use SimpleRaycaster to get the intersected object
        //            const result = await simpleRaycaster.castRay();
        //            if (result && result.object) {
        //                const mesh = result.object as THREE.Mesh;
        //                const instanceId = result.instanceId;
        //                
        //                console.log('[DEBUG] Calculating volume for:', mesh, 'Instance:', instanceId);
        //                
        //                // Calculate Volume
        //                let volume = 0;
        //                try {
        //                    volume = getMeshVolume(mesh, instanceId);
        //                } catch (err) {
        //                    console.error('Volume calculation failed:', err);
        //                    logToScreen('Volume calculation failed for this object');
        //                    return;
        //                }
        //                
        //                if (volume > 0) {
        //                    // Create Label
        //                    const center = result.point.clone(); // Use hit point for label
        //                    // Ideally, use bounding box center, but hit point is fine
        //                    createLabel(`${volume.toFixed(3)} m³`, center);
        //                    logToScreen(`Volume: ${volume.toFixed(3)} m³`);
        //                    
        //                    // Optional: Highlight the mesh briefly?
        //                    // No, just show label.
        //                } else {
        //                    logToScreen('Volume is 0 or invalid geometry');
        //                }
        //            } else {
        //                console.log('[DEBUG] No intersection for volume');
        //            }
        //        } catch (e) {
        //            console.error('[ERROR] Custom volume tool failed:', e);
        //        }
        //    }
        // });

        // Add keydown for Escape to cancel and release all tools
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                let anyAction = false;

                // 1. Cancel Active Measurement & Release Tools
                if (measurementMode) {
                    toggleMeasurementMode(measurementMode); // Resets mode, points, temp lines, UI buttons
                    anyAction = true;
                }

                if (annotationManager && annotationManager.activeTool !== 'none') {
                    annotationManager.setTool('none');
                    ['btn-annotation-cloud', 'btn-annotation-rect', 'btn-annotation-circle', 'btn-annotation-line', 'btn-annotation-freehand'].forEach(id => {
                        document.getElementById(id)?.classList.remove('active');
                    });
                    anyAction = true;
                }

                if (measurer && measurer.enabled) {
                    measurer.enabled = false;
                    anyAction = true;
                }

                if (areaTool && areaTool.enabled) {
                    areaTool.enabled = false;
                    anyAction = true;
                }

                // 2. Disable Clipper
                if (clipper && clipper.enabled) {
                    clipper.enabled = false;
                    const btn = document.getElementById('clipper-toggle');
                    if (btn) btn.classList.remove('active');
                    const controls = document.getElementById('clipper-controls');
                    if (controls) controls.style.display = 'none';
                    anyAction = true;
                }

                // 3. Hide Snapping Cursor & Indicator
                updateSnapIndicator(null);
                if (snappingCursor && snappingCursor.visible) {
                    snappingCursor.visible = false;
                    anyAction = true;
                }

                // 4. Hide Snap Config Panel if open
                const snapPanel = document.getElementById('snap-config-panel');
                if (snapPanel && snapPanel.classList.contains('show')) {
                    snapPanel.classList.remove('show');
                    anyAction = true;
                }

                // 5. Clear Selection (Highlighter)
                if (highlighter && highlighter.selection && highlighter.selection.select) {
                    const selection = highlighter.selection.select;
                    if (Object.keys(selection).length > 0) {
                        highlighter.clear('select');
                        anyAction = true;
                    }
                }

                // 6. Reset active state on UI buttons
                setActiveButton(null);

                if (anyAction) {
                    logToScreen('Todas las herramientas liberadas / Cancelado');
                }
            }
        });

        // Add right-click to cancel current measurement
        container.addEventListener('contextmenu', (e) => {
            if (measurementMode === 'area' && measurementPoints.length >= 3) {
                e.preventDefault();
                // Finish Area
                const first = measurementPoints[0];
                const last = measurementPoints[measurementPoints.length - 1];
                createLine(last, first);

                // Calculate Area (Simple Polygon Area in 3D - assuming planar-ish)
                // We project to 2D based on normal, or just sum triangles
                // Shoelace formula for 2D projection (X-Z plane is most common in BIM)
                let area = 0;
                for (let i = 0; i < measurementPoints.length; i++) {
                    const j = (i + 1) % measurementPoints.length;
                    area += measurementPoints[i].x * measurementPoints[j].z;
                    area -= measurementPoints[j].x * measurementPoints[i].z;
                }
                area = Math.abs(area) / 2;

                // Centroid for label
                const center = new THREE.Vector3();
                measurementPoints.forEach(p => center.add(p));
                center.divideScalar(measurementPoints.length);
                // Lift label slightly
                center.y += 0.2;

                const labelText = `${area.toFixed(2)}m²`;
                createLabel(labelText, center, {
                    type: 'area',
                    points: measurementPoints.map(p => p.clone()),
                    label: labelText,
                    labelPosition: center.clone()
                });
                logToScreen(`Area: ${labelText}`);

                measurementPoints = [];
                if (tempMeasurementLine) {
                    world.scene.three.remove(tempMeasurementLine);
                    tempMeasurementLine = null;
                }
            } else if (measurementMode) {
                e.preventDefault();
                resetCurrentMeasurement();
            }
        });
    }
}

function initSnapConfigUI() {
    const btn = document.getElementById('btn-snap-config');
    const panel = document.getElementById('snap-config-panel');
    const chkPoint = document.getElementById('chk-snap-point') as HTMLInputElement | null;
    const chkLine = document.getElementById('chk-snap-line') as HTMLInputElement | null;
    const chkFace = document.getElementById('chk-snap-face') as HTMLInputElement | null;
    const sliderRadius = document.getElementById('slider-snap-radius') as HTMLInputElement | null;
    const sliderSize = document.getElementById('slider-snap-size') as HTMLInputElement | null;
    const valRadius = document.getElementById('snap-radius-val');
    const valSize = document.getElementById('snap-size-val');

    if (btn && panel) {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const rect = btn.getBoundingClientRect();
            panel.style.top = `${rect.bottom + 6}px`;
            panel.style.left = `${Math.max(10, Math.min(rect.left - 120, window.innerWidth - 280))}px`;
            panel.classList.toggle('show');
        });

        document.addEventListener('click', (e) => {
            if (!panel.contains(e.target as Node) && e.target !== btn && !btn.contains(e.target as Node)) {
                panel.classList.remove('show');
            }
        });
    }

    const applyUI = () => {
        if (chkPoint) snapConfig.enablePoint = chkPoint.checked;
        if (chkLine) snapConfig.enableLine = chkLine.checked;
        if (chkFace) snapConfig.enableFace = chkFace.checked;

        if (sliderRadius) {
            snapConfig.snapRadiusPx = parseFloat(sliderRadius.value);
            if (valRadius) valRadius.innerText = `${sliderRadius.value}px`;
        }

        if (sliderSize) {
            snapConfig.pickerSize = parseFloat(sliderSize.value);
            if (valSize) valSize.innerText = `${sliderSize.value}px`;

            const marker = document.getElementById('snap-indicator-2d');
            if (marker) {
                const s = `${sliderSize.value}px`;
                marker.style.width = s;
                marker.style.height = s;
            }
        }

        if (typeof updateSnappingModes === 'function') {
            updateSnappingModes();
        }
    };

    if (chkPoint) chkPoint.addEventListener('change', applyUI);
    if (chkLine) chkLine.addEventListener('change', applyUI);
    if (chkFace) chkFace.addEventListener('change', applyUI);
    if (sliderRadius) sliderRadius.addEventListener('input', applyUI);
    if (sliderSize) sliderSize.addEventListener('input', applyUI);

    applyUI();
}

function setActiveButton(activeBtn: HTMLElement | null) {
    // Reset all measure buttons
    ['btn-measure-length', 'btn-measure-point', 'btn-measure-area', 'btn-measure-angle', 'btn-measure-slope'].forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.classList.remove('active');
    });
    if (activeBtn) activeBtn.classList.add('active');
}

function toggleMeasurementMode(mode: 'length' | 'point' | 'area' | 'angle' | 'slope') {
    // Deactivate previous tools
    if (areaTool && areaTool.enabled) areaTool.enabled = false;

    if (measurementMode === mode) {
        // Toggle off
        measurementMode = null;
        if (measurer) measurer.enabled = false;
        resetCurrentMeasurement();
        updateSnapIndicator(null);
        logToScreen('Measurement mode disabled');
        setActiveButton(null);
        if (snappingCursor) snappingCursor.visible = false;
    } else {
        if (annotationManager && annotationManager.activeTool !== 'none') {
            annotationManager.setTool('none');
            ['btn-annotation-cloud', 'btn-annotation-rect', 'btn-annotation-circle', 'btn-annotation-line', 'btn-annotation-freehand'].forEach(id => {
                document.getElementById(id)?.classList.remove('active');
            });
        }
        measurementMode = mode;
        // Enable snapping engine for all measurement modes (Length, Area, Angle, Slope, Point)
        if (measurer) measurer.enabled = true;
        resetCurrentMeasurement();

        let modeName = '';
        switch (mode) {
            case 'length': modeName = 'Distance'; break;
            case 'area': modeName = 'Area'; break;
            case 'angle': modeName = 'Angle (3 Points)'; break;
            case 'slope': modeName = 'Slope (2 Points)'; break;
            case 'point': modeName = 'Point Coordinate'; break;
        }
        logToScreen(`Measurement mode: ${modeName}`);
    }
}

function resetCurrentMeasurement() {
    measurementPoints = [];
    if (tempMeasurementLine) {
        world.scene.three.remove(tempMeasurementLine);
        tempMeasurementLine = null;
    }
}

function clearMeasurements() {
    // Remove all markers and labels
    measurementMarkers.forEach(marker => world.scene.three.remove(marker));
    measurementMarkers.length = 0;

    measurementLabels.forEach(label => label.remove());
    measurementLabels.length = 0;

    if (measurer && measurer.list) {
        try { measurer.list.clear(); } catch {}
    }

    resetCurrentMeasurement();
    completedMeasurements = [];
    logToScreen('Measurements cleared');
}

// Marker helper
function createMarker(position: THREE.Vector3, color = 0xff0000) {
    const geometry = new THREE.SphereGeometry(0.1, 16, 16); // Small sphere
    const material = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.8 });
    const marker = new THREE.Mesh(geometry, material);
    marker.position.copy(position);
    marker.renderOrder = 1000; // On top
    world.scene.three.add(marker);
    measurementMarkers.push(marker);
    return marker;
}

function createLine(start: THREE.Vector3, end: THREE.Vector3) {
    const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
    const material = new THREE.LineBasicMaterial({ color: 0xffff00, depthTest: false, linewidth: 2 });
    const line = new THREE.Line(geometry, material);
    line.renderOrder = 999;
    world.scene.three.add(line);
    measurementMarkers.push(line as any);
    return line;
}

// Shared camera-event-driven label updater (0% CPU when camera is idle; replaces per-label infinite rAF)
const activeLabelEntries: Array<{ div: HTMLDivElement; position: THREE.Vector3 }> = [];
let _labelUpdaterWired = false;
let _labelUpdateRaf = 0;

function updateAllMeasurementLabels() {
    if (_labelUpdateRaf) return;
    _labelUpdateRaf = requestAnimationFrame(() => {
        _labelUpdateRaf = 0;
        const w = window.innerWidth;
        const h = window.innerHeight;
        const cam = world.camera.three;
        for (let i = activeLabelEntries.length - 1; i >= 0; i--) {
            const entry = activeLabelEntries[i];
            if (!entry.div.isConnected) {
                activeLabelEntries.splice(i, 1);
                continue;
            }
            const screenPos = entry.position.clone().project(cam);
            const x = (screenPos.x * 0.5 + 0.5) * w;
            const y = (-(screenPos.y * 0.5) + 0.5) * h;
            entry.div.style.left = `${x}px`;
            entry.div.style.top = `${y}px`;
            entry.div.style.display = screenPos.z > 1 ? 'none' : 'block';
        }
    });
}

function createLabel(text: string, position: THREE.Vector3, data?: MeasurementData): HTMLDivElement {
    const div = document.createElement('div');
    div.className = 'measurement-label';
    div.textContent = text;
    div.style.position = 'absolute';
    div.style.background = 'rgba(0, 0, 0, 0.7)';
    div.style.color = 'white';
    div.style.padding = '4px 8px';
    div.style.borderRadius = '4px';
    div.style.pointerEvents = 'none';
    div.style.fontSize = '12px';
    div.style.zIndex = '1000';
    document.body.appendChild(div);
    measurementLabels.push(div);

    // Store metadata if provided
    if (data) {
        completedMeasurements.push(data);
    }

    activeLabelEntries.push({ div, position });
    if (!_labelUpdaterWired && world.camera?.controls) {
        _labelUpdaterWired = true;
        world.camera.controls.addEventListener('update', updateAllMeasurementLabels);
        world.camera.controls.addEventListener('rest', updateAllMeasurementLabels);
        window.addEventListener('resize', updateAllMeasurementLabels);
    }
    updateAllMeasurementLabels();
    return div;
}

async function onMeasureMouseMove(event: MouseEvent) {
    if (!measurementMode) {
        updateSnapIndicator(null);
        return;
    }

    lastMousePixelPos = { x: event.clientX, y: event.clientY };
    const snapped = await getSnappedPointForMouse(event);
    if (!snapped || !snapped.point) {
        return;
    }

    const end = snapped.point;

    // If we have a start point, draw a temp line to current cursor
    if (measurementMode === 'length' && measurementPoints.length === 1) {
        const start = measurementPoints[0];

        if (!tempMeasurementLine) {
            const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
            const material = new THREE.LineBasicMaterial({ color: 0xffff00, depthTest: false, opacity: 0.5, transparent: true });
            tempMeasurementLine = new THREE.Line(geometry, material);
            world.scene.three.add(tempMeasurementLine);
        } else {
            const positions = tempMeasurementLine.geometry.attributes.position;
            positions.setXYZ(0, start.x, start.y, start.z);
            positions.setXYZ(1, end.x, end.y, end.z);
            positions.needsUpdate = true;
        }
    } else if (measurementMode === 'area' && measurementPoints.length > 0) {
        const start = measurementPoints[measurementPoints.length - 1];

        if (!tempMeasurementLine) {
            const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
            const material = new THREE.LineBasicMaterial({ color: 0x00ffff, depthTest: false, opacity: 0.5, transparent: true });
            tempMeasurementLine = new THREE.Line(geometry, material);
            world.scene.three.add(tempMeasurementLine);
        } else {
            const positions = tempMeasurementLine.geometry.attributes.position;
            positions.setXYZ(0, start.x, start.y, start.z);
            positions.setXYZ(1, end.x, end.y, end.z);
            positions.needsUpdate = true;
        }
    } else if (measurementMode === 'angle' && measurementPoints.length > 0) {
        const start = measurementPoints[measurementPoints.length - 1];

        if (!tempMeasurementLine) {
            const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
            const material = new THREE.LineBasicMaterial({ color: 0xffa500, depthTest: false, opacity: 0.5, transparent: true });
            tempMeasurementLine = new THREE.Line(geometry, material);
            world.scene.three.add(tempMeasurementLine);
        } else {
            const positions = tempMeasurementLine.geometry.attributes.position;
            positions.setXYZ(0, start.x, start.y, start.z);
            positions.setXYZ(1, end.x, end.y, end.z);
            positions.needsUpdate = true;
        }
    } else if (measurementMode === 'slope' && measurementPoints.length === 1) {
        const start = measurementPoints[0];

        if (!tempMeasurementLine) {
            const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
            const material = new THREE.LineBasicMaterial({ color: 0x0000ff, depthTest: false, opacity: 0.5, transparent: true });
            tempMeasurementLine = new THREE.Line(geometry, material);
            world.scene.three.add(tempMeasurementLine);
        } else {
            const positions = tempMeasurementLine.geometry.attributes.position;
            positions.setXYZ(0, start.x, start.y, start.z);
            positions.setXYZ(1, end.x, end.y, end.z);
            positions.needsUpdate = true;
        }
    }
}

async function onMeasureClick(event: MouseEvent) {
    if (!measurementMode) return;

    // Don't trigger if clicking on UI
    if ((event.target as HTMLElement).closest('button') || (event.target as HTMLElement).closest('.sidebar')) return;

    lastMousePixelPos = { x: event.clientX, y: event.clientY };
    const snapped = await getSnappedPointForMouse(event);
    if (!snapped || !snapped.point) return;

    const point = snapped.point;

    if (measurementMode === 'point') {
        createMarker(point, 0x00ff00);
        const text = `X:${point.x.toFixed(2)} Y:${point.y.toFixed(2)} Z:${point.z.toFixed(2)}`;
        createLabel(text, point, {
            type: 'point',
            points: [point.clone()],
            label: text,
            labelPosition: point.clone()
        });
    } else if (measurementMode === 'length') {
        if (measurer && measurer.enabled) {
            measurer.create();
        }
        return;
    } else if (measurementMode === 'area') {
        // Area Logic
        measurementPoints.push(point);
        createMarker(point, 0x00ffff);

        // Draw line from previous point
        if (measurementPoints.length > 1) {
            const prev = measurementPoints[measurementPoints.length - 2];
            createLine(prev, point);
        }

        // Reset temp line
        if (tempMeasurementLine) {
            world.scene.three.remove(tempMeasurementLine);
            tempMeasurementLine = null;
        }
    } else if (measurementMode === 'angle') {
        // Angle Logic (3 points: Start, Vertex, End)
        measurementPoints.push(point);
        createMarker(point, 0xffa500);

        if (measurementPoints.length > 1) {
            const prev = measurementPoints[measurementPoints.length - 2];
            createLine(prev, point);
        }

        if (measurementPoints.length === 3) {
            const p1 = measurementPoints[0];
            const vertex = measurementPoints[1];
            const p3 = measurementPoints[2];

            const v1 = p1.clone().sub(vertex).normalize();
            const v2 = p3.clone().sub(vertex).normalize();

            const angleRad = v1.angleTo(v2);
            const angleDeg = THREE.MathUtils.radToDeg(angleRad);

            const labelText = `${angleDeg.toFixed(1)}°`;
            createLabel(labelText, vertex, {
                type: 'angle',
                points: [p1.clone(), vertex.clone(), p3.clone()],
                label: labelText,
                labelPosition: vertex.clone()
            });
            logToScreen(`Angle: ${labelText}`);

            measurementPoints = [];
            if (tempMeasurementLine) {
                world.scene.three.remove(tempMeasurementLine);
                tempMeasurementLine = null;
            }
        }
    } else if (measurementMode === 'slope') {
        // Slope Logic (2 points)
        measurementPoints.push(point);
        createMarker(point, 0x0000ff);

        if (measurementPoints.length === 2) {
            const p1 = measurementPoints[0];
            const p2 = measurementPoints[1];
            createLine(p1, p2);

            const dy = Math.abs(p2.y - p1.y);
            const dx = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.z - p1.z, 2));

            let slope = 0;
            if (dx !== 0) {
                // Slope is angle with horizontal plane (XZ)
                // atan(dy / dx)
                slope = Math.atan(Math.abs(p2.y - p1.y) / dx);
            } else {
                slope = Math.PI / 2; // Vertical
            }

            const slopeDeg = THREE.MathUtils.radToDeg(slope);
            const mid = p1.clone().add(p2).multiplyScalar(0.5);

            const labelText = `${slopeDeg.toFixed(1)}°`;
            createLabel(labelText, mid, {
                type: 'slope',
                points: [p1.clone(), p2.clone()],
                label: labelText,
                labelPosition: mid.clone()
            });
            logToScreen(`Slope: ${labelText}`);

            measurementPoints = [];
            if (tempMeasurementLine) {
                world.scene.three.remove(tempMeasurementLine);
                tempMeasurementLine = null;
            }
        }
    }
}

// Add Right-Click handler to finish Area measurement
// Note: This needs to be added to the container event listener setup
// We'll modify the existing contextmenu handler
// ... (The contextmenu handler is already defined in setupMeasurementTools, let's update it separately)


// --- 3D Annotations Setup ---
function setupAnnotationTools() {
    console.log('[DEBUG] Setting up 3D Annotation tools...');
    const container = document.getElementById('viewer-container');
    if (!container) {
        console.warn('[Annotations] Container #viewer-container not found');
        return;
    }

    const btnCloud = document.getElementById('btn-annotation-cloud');
    const btnRect = document.getElementById('btn-annotation-rect');
    const btnCircle = document.getElementById('btn-annotation-circle');
    const btnLine = document.getElementById('btn-annotation-line');
    const btnFreehand = document.getElementById('btn-annotation-freehand');
    const btnColor = document.getElementById('btn-annotation-color');
    const btnUndo = document.getElementById('btn-annotation-undo');
    const btnDelete = document.getElementById('btn-annotation-delete');
    const colorPanel = document.getElementById('annotation-color-panel');
    const colorIcon = document.getElementById('annotation-color-icon');

    const annotationButtons: Record<string, HTMLElement | null> = {
        cloud: btnCloud,
        rect: btnRect,
        circle: btnCircle,
        line: btnLine,
        freehand: btnFreehand
    };

    const updateAnnotationUI = (activeTool: AnnotationType) => {
        Object.keys(annotationButtons).forEach(key => {
            const btn = annotationButtons[key];
            if (!btn) return;
            if (key === activeTool) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });

        // Toggle Highlighter: when annotation tools are active, do not select elements on click!
        try {
            const highlighter = components.get(OBF.Highlighter);
            if (highlighter) {
                if (activeTool !== 'none') {
                    highlighter.enabled = false;
                    highlighter.clear('select');
                    highlighter.clear('hover');
                } else if (!measurementMode) {
                    highlighter.enabled = true;
                }
            }
        } catch (e) {
            console.warn('[Annotations] Error toggling highlighter:', e);
        }
    };

    const initManager = () => {
        if (!annotationManager && world && components) {
            try {
                annotationManager = new AnnotationManager(world, components, container);
                (window as any).annotationManager = annotationManager;
                annotationManager.onToolChange((tool) => updateAnnotationUI(tool));
                console.log('[Annotations] AnnotationManager successfully created');
            } catch (e) {
                console.error('[Annotations] Failed to initialize AnnotationManager:', e);
            }
        }
        return annotationManager;
    };

    // Attempt early instantiation if world is ready
    initManager();

    const toggleTool = (tool: AnnotationType) => {
        const mgr = initManager();
        if (!mgr) {
            console.error('[Annotations] AnnotationManager not available');
            return;
        }

        // Deactivate measurements when starting annotation
        if (measurementMode) {
            toggleMeasurementMode(measurementMode);
        }
        if (clipper && clipper.enabled) {
            clipper.enabled = false;
            document.getElementById('clipper-toggle')?.classList.remove('active');
            const controls = document.getElementById('clipper-controls');
            if (controls) controls.style.display = 'none';
        }

        mgr.setTool(tool);
        updateAnnotationUI(mgr.activeTool);

        const titles: Record<string, string> = {
            cloud: 'Nube de revisión activa: haz clic o arrastra en una cara 3D',
            rect: 'Rectángulo activo: haz clic o arrastra en una cara 3D',
            circle: 'Círculo activo: haz clic o arrastra en una cara 3D',
            line: 'Línea activa: haz clic o arrastra en una cara 3D',
            freehand: 'Dibujo libre activo: traza manteniendo presionado en una cara 3D',
            none: 'Herramienta de anotación desactivada'
        };
        if (typeof logToScreen === 'function') {
            logToScreen(titles[mgr.activeTool] || '');
        }
    };

    if (btnCloud) btnCloud.onclick = () => toggleTool('cloud');
    if (btnRect) btnRect.onclick = () => toggleTool('rect');
    if (btnCircle) btnCircle.onclick = () => toggleTool('circle');
    if (btnLine) btnLine.onclick = () => toggleTool('line');
    if (btnFreehand) btnFreehand.onclick = () => toggleTool('freehand');

    const handleUndoAnnotation = () => {
        const mgr = initManager();
        if (mgr && mgr.undo()) {
            if (typeof logToScreen === 'function') {
                logToScreen('Última anotación deshecha');
            }
        }
    };

    if (btnUndo) {
        btnUndo.onclick = handleUndoAnnotation;
    }

    if (!(window as any)._noraAnnotationUndoKeyBound) {
        (window as any)._noraAnnotationUndoKeyBound = true;
        window.addEventListener('keydown', (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                const tag = (document.activeElement?.tagName || '').toLowerCase();
                if (tag !== 'input' && tag !== 'textarea' && !(document.activeElement as HTMLElement)?.isContentEditable) {
                    const mgr = (window as any).annotationManager;
                    if (mgr && typeof mgr.undo === 'function' && mgr.undo()) {
                        e.preventDefault();
                        if (typeof logToScreen === 'function') {
                            logToScreen('Última anotación deshecha');
                        }
                    }
                }
            }
        });
    }

    if (btnDelete) {
        btnDelete.onclick = () => {
            const mgr = initManager();
            if (mgr) {
                mgr.clear();
                if (typeof logToScreen === 'function') {
                    logToScreen('Anotaciones borradas');
                }
            }
        };
    }

    // Color picker
    if (btnColor && colorPanel) {
        btnColor.onclick = (e) => {
            e.stopPropagation();
            const rect = btnColor.getBoundingClientRect();
            colorPanel.style.top = `${rect.bottom + 6}px`;
            colorPanel.style.left = `${Math.max(10, Math.min(rect.left - 40, window.innerWidth - 200))}px`;
            colorPanel.classList.toggle('show');
        };

        document.addEventListener('click', (e) => {
            if (!colorPanel.contains(e.target as Node) && e.target !== btnColor && !btnColor.contains(e.target as Node)) {
                colorPanel.classList.remove('show');
            }
        });

        const colorBtns = colorPanel.querySelectorAll('.ann-color-btn');
        colorBtns.forEach(btn => {
            (btn as HTMLElement).onclick = () => {
                const c = (btn as HTMLElement).dataset.color || '#e53e3e';
                const mgr = initManager();
                if (mgr) mgr.setColor(c);
                if (colorIcon) colorIcon.style.color = c;
                colorBtns.forEach(b => b.classList.remove('selected'));
                btn.classList.add('selected');
                colorPanel.classList.remove('show');
            };
        });
    }
}

// --- Viewpoint Management ---
function setupViewpoints() {
    console.log('[DEBUG] Setting up Viewpoints Manager...');

    const provider: ViewpointStateProvider = {
        getMeasurements: () => {
            const list: any[] = [...completedMeasurements];
            if (measurer && measurer.list) {
                try {
                    for (const line of measurer.list) {
                        if (line && line.start && line.end) {
                            list.push({
                                type: 'length_obf',
                                start: { x: line.start.x, y: line.start.y, z: line.start.z },
                                end: { x: line.end.x, y: line.end.y, z: line.end.z },
                                units: line.units || 'm',
                                rounding: line.rounding !== undefined ? line.rounding : 2
                            });
                        }
                    }
                } catch (e) {
                    console.warn('[Viewpoints] Error serializando cotas de measurer:', e);
                }
            }
            if (annotationManager) {
                try {
                    const anns = annotationManager.serialize();
                    anns.forEach(a => {
                        list.push({
                            type: '3d_annotation',
                            annotation: a
                        });
                    });
                } catch (e) {
                    console.warn('[Viewpoints] Error serializando 3d_annotation:', e);
                }
            }
            return list;
        },
        restoreMeasurements: (data: any[]) => {
            clearMeasurements();
            if (annotationManager) {
                try {
                    const annList = (data || []).filter((d: any) => d && d.type === '3d_annotation').map((d: any) => d.annotation);
                    annotationManager.deserialize(annList);
                } catch (e) {
                    console.warn('[Viewpoints] Error restaurando 3d_annotation:', e);
                }
            }
            if (measurer && measurer.list) {
                try {
                    measurer.list.clear();
                } catch (e) {
                    console.warn('[Viewpoints] Error limpiando measurer.list:', e);
                }
            }
            if (!data || !Array.isArray(data)) return;

            data.forEach(m => {
                if (m.type === 'length_obf' || (m.type === 'length' && m.start && m.end && !m.label)) {
                    if (measurer && measurer.list) {
                        try {
                            const p1 = new THREE.Vector3(m.start.x, m.start.y, m.start.z);
                            const p2 = new THREE.Vector3(m.end.x, m.end.y, m.end.z);
                            const line = new OBF.Line(p1, p2);
                            if (m.units) line.units = m.units;
                            if (m.rounding !== undefined) line.rounding = m.rounding;
                            measurer.list.add(line);
                        } catch (e) {
                            console.warn('[Viewpoints] Error restaurando OBF.Line:', e);
                        }
                    }
                } else if (m.type === 'point' && m.points && m.points.length > 0) {
                    const p = new THREE.Vector3(m.points[0].x, m.points[0].y, m.points[0].z);
                    createMarker(p, 0x00ff00);
                    createLabel(m.label, p, m);
                } else if (m.type === 'length' && m.points && m.points.length === 2) {
                    const p1 = new THREE.Vector3(m.points[0].x, m.points[0].y, m.points[0].z);
                    const p2 = new THREE.Vector3(m.points[1].x, m.points[1].y, m.points[1].z);
                    if (measurer && measurer.list) {
                        try {
                            const line = new OBF.Line(p1, p2);
                            measurer.list.add(line);
                        } catch {
                            createMarker(p1, 0xffff00);
                            createMarker(p2, 0xffff00);
                            createLine(p1, p2);
                            const mid = new THREE.Vector3(m.labelPosition.x, m.labelPosition.y, m.labelPosition.z);
                            createLabel(m.label, mid, m);
                        }
                    } else {
                        createMarker(p1, 0xffff00);
                        createMarker(p2, 0xffff00);
                        createLine(p1, p2);
                        const mid = new THREE.Vector3(m.labelPosition.x, m.labelPosition.y, m.labelPosition.z);
                        createLabel(m.label, mid, m);
                    }
                } else if (m.type === 'angle' && m.points && m.points.length === 3) {
                    const p1 = new THREE.Vector3(m.points[0].x, m.points[0].y, m.points[0].z);
                    const vertex = new THREE.Vector3(m.points[1].x, m.points[1].y, m.points[1].z);
                    const p3 = new THREE.Vector3(m.points[2].x, m.points[2].y, m.points[2].z);
                    createMarker(p1, 0xffa500);
                    createMarker(vertex, 0xffa500);
                    createMarker(p3, 0xffa500);
                    createLine(p1, vertex);
                    createLine(vertex, p3);
                    createLabel(m.label, vertex, m);
                } else if (m.type === 'slope' && m.points && m.points.length === 2) {
                    const p1 = new THREE.Vector3(m.points[0].x, m.points[0].y, m.points[0].z);
                    const p2 = new THREE.Vector3(m.points[1].x, m.points[1].y, m.points[1].z);
                    createMarker(p1, 0x0000ff);
                    createMarker(p2, 0x0000ff);
                    createLine(p1, p2);
                    const mid = new THREE.Vector3(m.labelPosition.x, m.labelPosition.y, m.labelPosition.z);
                    createLabel(m.label, mid, m);
                } else if (m.type === 'area' && m.points && m.points.length > 2) {
                    const points = m.points.map((p: any) => new THREE.Vector3(p.x, p.y, p.z));
                    points.forEach((p: any) => createMarker(p, 0x00ffff));
                    for (let i = 0; i < points.length; i++) {
                        createLine(points[i], points[(i + 1) % points.length]);
                    }
                    const center = new THREE.Vector3(m.labelPosition.x, m.labelPosition.y, m.labelPosition.z);
                    createLabel(m.label, center, m);
                }
            });
        },
        getHiddenItems: () => {
            const serializable: Record<string, number[]> = {};
            for (const key in hiddenItems) {
                if (hiddenItems[key].size > 0) {
                    serializable[key] = Array.from(hiddenItems[key]);
                }
            }
            return serializable;
        },
        restoreHiddenItems: async (items: Record<string, number[]>) => {
            // Reset to show all (this clears hiddenItems via monkey-patch)
            await hider.set(true);

            // Apply new hidden state (this updates hiddenItems via monkey-patch)
            if (Object.keys(items).length > 0) {
                await hider.set(false, items);
            }
        },
        getClippingPlanes: () => {
            console.log('[Viewpoints] Getting clipping planes...');
            const planes: { normal: number[], constant: number }[] = [];
            try {
                const rendererPlanes = world?.renderer?.three?.clippingPlanes as unknown as THREE.Plane[] | undefined;
                if (Array.isArray(rendererPlanes) && rendererPlanes.length > 0) {
                    console.log(`[Viewpoints] Found ${rendererPlanes.length} clipping planes in renderer.`);
                    for (const plane of rendererPlanes) {
                        if (!plane?.normal) continue;
                        planes.push({
                            normal: plane.normal.toArray(),
                            constant: plane.constant
                        });
                    }
                    return planes;
                }

                if (!clipper || !clipper.list) {
                    console.warn('[Viewpoints] Clipper not initialized or list unavailable');
                    return [];
                }

                console.log(`[Viewpoints] Clipper list size: ${clipper.list.size || clipper.list.length}`);
                if (clipper.list.size > 0) {
                    clipper.list.forEach((p, id) => {
                        console.log(`[Viewpoints] Map.forEach - Plane ${id}:`, p);

                        let plane: THREE.Plane | null = null;
                        const anyP = p as any;

                        if (anyP.plane) {
                            plane = anyP.plane as THREE.Plane;
                        } else if (anyP.normal && anyP.constant !== undefined) {
                            plane = anyP;
                        } else if (anyP.object && anyP.object.plane) {
                            plane = anyP.object.plane;
                        }

                        if (plane) {
                            planes.push({
                                normal: plane.normal.toArray(),
                                constant: plane.constant
                            });
                        }
                    });
                }

                if (planes.length === 0 && (clipper as any).planes && Array.isArray((clipper as any).planes)) {
                    const legacyPlanes = (clipper as any).planes;
                    for (const p of legacyPlanes) {
                        if (p?.normal && p?.constant !== undefined) {
                            planes.push({
                                normal: p.normal.toArray(),
                                constant: p.constant
                            });
                        }
                    }
                }

                console.log(`[Viewpoints] Serialized clipping planes count: ${planes.length}`);
                return planes;
            } catch (e) {
                console.error('[Viewpoints] Error getting clipping planes:', e);
                return [];
            }
        },
        restoreClippingPlanes: (planes) => {
            console.log('[Viewpoints] Restoring clipping planes (count):', planes ? planes.length : 0);
            console.log('[Viewpoints] Raw planes data:', JSON.stringify(planes));

            try {
                // Ensure clipper is cleared first
                if (clipper.list.size > 0) {
                    console.log(`[Viewpoints] Clearing ${clipper.list.size} existing planes...`);
                    clipper.deleteAll();
                }
                if (world?.renderer?.three && Array.isArray((world.renderer.three as any).clippingPlanes)) {
                    (world.renderer.three as any).clippingPlanes = [];
                    (world.renderer.three as any).localClippingEnabled = true;
                }

                if (!planes || planes.length === 0) {
                    console.log('[Viewpoints] No planes to restore. Disabling clipper.');
                    clipper.enabled = false;
                    const btn = document.getElementById('clipper-toggle');
                    if (btn) btn.classList.remove('active');
                    const controls = document.getElementById('clipper-controls');
                    if (controls) controls.style.display = 'none';
                    return;
                }

                // Enable clipper if we have planes
                console.log('[Viewpoints] Enabling clipper tool...');
                clipper.enabled = true;
                const btn = document.getElementById('clipper-toggle');
                if (btn) btn.classList.add('active');
                const controls = document.getElementById('clipper-controls');
                if (controls) controls.style.display = 'flex';

                planes.forEach((p, index) => {
                    console.log(`[Viewpoints] Restoring plane #${index}:`, p);
                    if (p.normal && p.constant !== undefined) {
                        const normal = new THREE.Vector3(p.normal[0], p.normal[1], p.normal[2]).normalize();
                        const constant = p.constant;
                        const coplanarPoint = normal.clone().multiplyScalar(-constant);

                        console.log(`[Viewpoints] Creating plane #${index}: normal=${normal.toArray()}, constant=${constant}`);
                        const created = clipper.createFromNormalAndCoplanarPoint(world, normal, coplanarPoint);
                        console.log(`[Viewpoints] Plane #${index} created:`, created);
                    } else {
                        console.warn('[Viewpoints] Invalid plane data for plane #${index}:', p);
                    }
                });
            } catch (e) {
                console.error('[Viewpoints] Error restoring clipping planes:', e);
            }
        },
        getLoadedModels: () => {
            const models: { uuid: string, url: string }[] = [];

            // Use fragments.list as primary source, fallback to groups
            // This ensures we capture all models, including those from drag-and-drop
            const source = (fragments.list && fragments.list.size > 0) ? fragments.list : fragments.groups;

            // Handle both Map and Object
            const entries = (source instanceof Map)
                ? Array.from(source.entries())
                : Object.entries(source || {});

            console.log(`[Viewpoints] Saving models. Found ${entries.length} groups/models.`);
            logToScreen(`[Viewpoints] Found ${entries.length} models.`);

            for (const [uuid, group] of entries) {
                // Check visibility on the object wrapper or the object itself
                // FragmentsGroup has .object property which is the actual THREE.Group in the scene
                const isVisible = (group.object && group.object.visible !== undefined)
                    ? group.object.visible
                    : (group.visible !== undefined ? group.visible : true);

                // Only save visible models
                if (!isVisible) {
                    console.log(`[Viewpoints] Model ${uuid} is hidden (visible=${isVisible}). Skipping.`);
                    logToScreen(`[Viewpoints] Skipping hidden: ${uuid}`);
                    continue;
                }

                logToScreen(`[Viewpoints] Processing visible: ${uuid}`);

                if (group.userData) {
                    console.log(`[Viewpoints] Inspecting model ${uuid}:`, group.userData);
                    if (group.userData.isLocal && group.userData.dbKey) {
                        // Encode IDB key in URL for persistence
                        const idbUrl = `indexeddb://${group.userData.dbKey}`;
                        models.push({ uuid, url: idbUrl });
                        console.log(`[Viewpoints] Saved local model reference: ${idbUrl}`);
                        logToScreen(`[Viewpoints] Saved local: ${group.userData.dbKey}`);
                    } else if (group.userData.url) {
                        models.push({ uuid, url: group.userData.url });
                        console.log(`[Viewpoints] Saved remote model reference: ${group.userData.url}`);
                        logToScreen(`[Viewpoints] Saved remote: ${group.userData.url}`);
                    } else {
                        console.warn(`[Viewpoints] Model ${uuid} has no URL or DB key. Skipping persistence.`);
                        logToScreen(`[Viewpoints] SKIP: No URL/DBKey for ${uuid}`, true);
                    }
                } else {
                    console.warn(`[Viewpoints] Model ${uuid} has no userData. Skipping persistence.`);
                    logToScreen(`[Viewpoints] SKIP: No userData for ${uuid}`, true);
                }
            }
            return models;
        },
        restoreLoadedModels: async (savedModels) => {
            // Load security context if not loaded yet
            if (!activeSecurityContext) {
                const params = new URLSearchParams(window.location.search);
                const project = params.get('project') || '';
                const companyId = params.get('empresa') || '';
                try {
                    activeSecurityContext = await loadSecurityContext(project, companyId);
                } catch (se) {
                    console.warn('Error loading security context in restoreLoadedModels:', se);
                }
            }

            // Filter saved models to only include those the user is authorized to see
            const authorizedSavedModels = savedModels.filter(m => {
                const fname = m.uuid.split('/').pop() || m.uuid;
                let fid = '';
                if (m.url && m.url.startsWith('drive://')) {
                    try {
                        const urlObj = new URL(m.url);
                        fid = urlObj.hostname;
                    } catch (e) {
                        const matchDrive = m.url.match(/drive:\/\/([^?]+)/);
                        if (matchDrive) fid = decodeURIComponent(matchDrive[1]);
                    }
                }
                
                const match = activeSecurityContext?.statusMap?.[fid] || activeSecurityContext?.statusMap?.[fname.toLowerCase()] || null;
                const fileObj = {
                    name: fname,
                    filename: fname,
                    fileId: fid || undefined,
                    status: match?.status || 'EN_PROGRESO',
                    changedBy: match?.changedBy || 'UNASSIGNED',
                    changedByEmail: match?.changedByEmail || 'unassigned@nora.cde',
                    folder: fname
                };
                
                const params = new URLSearchParams(window.location.search);
                const companyId = params.get('empresa') || '';
                
                const authorized = isUserAuthorizedForFile(
                    activeSecurityContext?.currentUser,
                    fileObj,
                    activeSecurityContext?.activeProject,
                    activeSecurityContext?.currentCompany,
                    companyId,
                    'view'
                );
                
                if (!authorized) {
                    console.warn(`[SECURITY] Viewpoint restoration blocked for unauthorized model: ${fname}`);
                    logToScreen(`Acceso denegado en punto de vista para: ${fname}`, true);
                    return false;
                }
                return true;
            });

            // Use fragments.list as primary source
            const source = (fragments.list && fragments.list.size > 0) ? fragments.list : fragments.groups;
            const isMap = source instanceof Map;

            const currentUUIDs = new Set(isMap ? source.keys() : Object.keys(source || {}));
            const savedUUIDs = new Set(authorizedSavedModels.map(m => m.uuid));

            // Sync visibility: Hide models not in the view, Show models that are.
            for (const uuid of currentUUIDs) {
                const group = isMap ? source.get(uuid) : (source as any)[uuid];
                if (group) {
                    const shouldBeVisible = savedUUIDs.has(uuid);
                    if (group.object) {
                        group.object.visible = shouldBeVisible;
                    }
                    if (group.visible !== undefined) {
                        group.visible = shouldBeVisible;
                    }
                    console.log(`[Viewpoints] Sync visibility for ${uuid}: ${shouldBeVisible}`);
                }
            }
            updateProjectLinksBarVisibility();

            // Load missing models
            for (const m of authorizedSavedModels) {
                if (!currentUUIDs.has(m.uuid)) {
                    try {
                        console.log(`[Viewpoints] Restoring model: ${m.uuid} from ${m.url}`);

                        let loadUrl = m.url;
                        let isLocal = false;
                        let dbKey = '';
                        let props: any | null = null;

                        // Check if it's a local model in IndexedDB
                        if (m.url.startsWith('indexeddb://')) {
                            dbKey = m.url.replace('indexeddb://', '');
                            logToScreen(`Restoring local model from storage: ${dbKey}...`);

                            const buffer = await loadFromIndexedDB(dbKey);
                            if (buffer) {
                                console.log(`[Viewpoints] Retrieved ${buffer.byteLength} bytes from IDB for ${dbKey}`);
                                const blob = new Blob([buffer]);
                                loadUrl = URL.createObjectURL(blob);
                                isLocal = true;
                            } else {
                                console.warn(`Local model ${dbKey} not found in IndexedDB.`);
                                logToScreen(`Error: Local model ${dbKey} expired/missing. Please reload file.`, true);
                                continue;
                            }
                        } else if (m.url.startsWith('drive://')) {
                            // Google Drive model restoration
                            try {
                                const urlObj = new URL(m.url);
                                const driveFragId = decodeURIComponent(urlObj.hostname);
                                const driveJsonId = urlObj.searchParams.get('jsonId');

                                logToScreen(`Restoring Google Drive model: ${m.uuid}...`);
                                const buffer = await loadDriveFragBuffer(driveFragId);
                                const blob = new Blob([buffer], { type: 'application/octet-stream' });
                                loadUrl = URL.createObjectURL(blob);

                                if (driveJsonId) {
                                    try {
                                        props = await loadDriveJsonProps(driveJsonId);
                                    } catch (jsonErr) {
                                        console.warn('Error loading JSON props for restored drive model', jsonErr);
                                    }
                                }
                            } catch (driveErr) {
                                console.error('Failed to resolve drive URL for restoration:', driveErr);
                                continue;
                            }
                        }

                        console.log(`[Viewpoints] Calling loadModel with URL: ${loadUrl}`);
                        await loadModel(loadUrl, m.uuid, { propertiesJson: props, sourceUrl: m.url });
                        console.log(`[Viewpoints] loadModel completed for ${m.uuid}`);

                        // Restore local flags if needed
                        if (isLocal) {
                            const model = isMap ? fragments.groups.get(m.uuid) : (fragments.groups as any)[m.uuid];
                            if (model) {
                                if (!model.userData) model.userData = {};
                                model.userData.isLocal = true;
                                model.userData.dbKey = dbKey;
                                // Update URL to current blob for subsequent saves in this session
                                model.userData.url = loadUrl;
                                console.log(`[Viewpoints] Restored local metadata for ${m.uuid}`);
                            } else {
                                console.error(`[Viewpoints] Model ${m.uuid} not found in fragments.groups after load!`);
                            }
                        }

                    } catch (e) {
                        console.error(`[Viewpoints] Failed to restore model ${m.uuid}:`, e);
                    }
                } else {
                    console.log(`[Viewpoints] Model ${m.uuid} already loaded. Skipping.`);
                }
            }
            updateProjectLinksBarVisibility();
        },
        getCurrentStatus: () => {
            if (activeSecurityContext?.statusMap) {
                for (const [_, model] of loadedModels) {
                    const fname = (model.name || '').toLowerCase();
                    const match = activeSecurityContext.statusMap[fname];
                    if (match?.status === 'EN_PROGRESO') return 'EN_PROGRESO';
                }
            }
            return currentModelStatusTab || 'PUBLICADO';
        },
        getProjectUsers: async () => {
            if (!activeSecurityContext) {
                const params = new URLSearchParams(window.location.search);
                const project = params.get('project') || '';
                const companyId = params.get('empresa') || '';
                try {
                    activeSecurityContext = await loadSecurityContext(project, companyId);
                } catch (e) {
                    console.warn('[Viewpoints] Error cargando contexto de seguridad para usuarios:', e);
                }
            }
            const list: { id: string; name: string; email?: string }[] = [];
            if (!activeSecurityContext) return list;

            const emails = new Set<string>();
            if (Array.isArray(activeSecurityContext.activeProject?.members)) {
                activeSecurityContext.activeProject.members.forEach((m: any) => {
                    const em = typeof m === 'string' ? m : m?.email;
                    if (em) emails.add(em.toLowerCase().trim());
                });
            }
            if (Array.isArray(activeSecurityContext.activeProject?.iso19650?.projectAdmins)) {
                activeSecurityContext.activeProject.iso19650.projectAdmins.forEach((em: string) => {
                    if (em) emails.add(em.toLowerCase().trim());
                });
            }
            const allTeams = [
                ...(activeSecurityContext.activeProject?.iso19650?.deliveryTeams || []),
                ...(activeSecurityContext.activeProject?.iso19650?.receiverTeams || [])
            ];
            allTeams.forEach((t: any) => {
                if (Array.isArray(t?.members)) {
                    t.members.forEach((em: string) => {
                        if (em) emails.add(em.toLowerCase().trim());
                    });
                }
                if (t?.leadEmail) emails.add(t.leadEmail.toLowerCase().trim());
            });

            const companyMembers: any[] = Array.isArray(activeSecurityContext.currentCompany?.members)
                ? activeSecurityContext.currentCompany.members
                : [];
            const memberMap = new Map<string, any>();
            companyMembers.forEach(cm => {
                if (cm?.email) memberMap.set(cm.email.toLowerCase().trim(), cm);
            });

            emails.forEach(em => {
                const info = memberMap.get(em);
                const name = info?.name || info?.nombre || em.split('@')[0];
                list.push({
                    id: em,
                    name: `${name} (${em})`,
                    email: em
                });
            });

            return list;
        },
        canUserAccessStatus: async (userIdOrEmail: string, status: string): Promise<boolean> => {
            if (!activeSecurityContext) {
                const params = new URLSearchParams(window.location.search);
                const project = params.get('project') || '';
                const companyId = params.get('empresa') || '';
                try {
                    activeSecurityContext = await loadSecurityContext(project, companyId);
                } catch (e) {
                    console.warn('[Viewpoints] Error al cargar contexto de seguridad en canUserAccessStatus:', e);
                }
            }
            if (!activeSecurityContext) return true;

            const email = String(userIdOrEmail || '').toLowerCase().trim();
            if (!email) return false;

            const companyMembers: any[] = Array.isArray(activeSecurityContext.currentCompany?.members)
                ? activeSecurityContext.currentCompany.members
                : [];
            const memberObj = companyMembers.find(m => (m?.email || '').toLowerCase().trim() === email) || {
                email,
                username: email,
                userAccount: email,
                role: 'MEMBER'
            };

            const params = new URLSearchParams(window.location.search);
            const companyId = params.get('empresa') || '';

            const perms = getUserEffectivePermissions(
                memberObj,
                activeSecurityContext.activeProject,
                activeSecurityContext.currentCompany,
                companyId
            );

            const normStatus = String(status || '').toUpperCase();
            if (normStatus.includes('PROGRESO')) {
                return !!perms.canViewProgreso;
            } else if (normStatus.includes('COMPARTIDO')) {
                return !!perms.canViewCompartido;
            } else if (normStatus.includes('PUBLICADO')) {
                return !!perms.canViewPublicado;
            }
            return !!perms.canViewProgreso;
        }
    };

    viewpointsManager = new ViewpointsManager(components, world, provider, PROJECT_RUNTIME_KEY);

    // Connect UI
    const container = document.getElementById('viewpoints-list-container');
    if (container) {
        viewpointsManager.createUI(container);
    }

    // Connect Add Button (Header)
    const addBtn = document.getElementById('btn-add-viewpoint');
    if (addBtn) {
        const newBtn = addBtn.cloneNode(true) as HTMLElement;
        addBtn.parentNode?.replaceChild(newBtn, addBtn);

        newBtn.addEventListener('click', () => {
            viewpointsManager?.openSaveModal();
        });
    }
}

// Initialize Viewpoints
setupViewpoints();

// Check and apply pending viewpoint (e.g. redirected from INCIDENCIAS)
function checkAndApplyPendingViewpoint() {
    const raw = localStorage.getItem('nora_pending_viewpoint') || sessionStorage.getItem('nora_pending_viewpoint');
    if (!raw) return;
    try {
        localStorage.removeItem('nora_pending_viewpoint');
        sessionStorage.removeItem('nora_pending_viewpoint');
        const vp = JSON.parse(raw);
        if (!vp) return;
        console.log('[Viewpoints] Found pending viewpoint to restore on startup:', vp);
        
        let attempts = 0;
        const interval = setInterval(async () => {
            attempts++;
            if (viewpointsManager) {
                clearInterval(interval);
                try {
                    console.log('[Viewpoints] Applying pending viewpoint now...');
                    await viewpointsManager.applyViewpoint(vp);
                    if (window.innerWidth <= 768) {
                        const rightPanel = document.getElementById('properties-panel');
                        if (rightPanel) rightPanel.classList.add('closed');
                    }
                    logToScreen('🎯 Vista 3D aplicada automáticamente');
                } catch (err) {
                    console.error('[Viewpoints] Error applying pending viewpoint:', err);
                }
            } else if (attempts > 40) {
                clearInterval(interval);
                console.warn('[Viewpoints] Timed out waiting for viewpointsManager');
            }
        }, 250);
    } catch (e) {
        console.warn('[Viewpoints] Error parsing pending viewpoint:', e);
    }
}

// Global listener for NORA_APPLY_VIEWPOINT messages from iframes or parent
window.addEventListener('message', async (event: MessageEvent) => {
    if (event.data?.type === 'NORA_APPLY_VIEWPOINT') {
        const vp = event.data.viewpoint || event.data.viewpointData;
        if (vp && viewpointsManager) {
            console.log('[VSR_IFCA] Received NORA_APPLY_VIEWPOINT message:', vp);
            try {
                await viewpointsManager.applyViewpoint(vp);
                if (window.innerWidth <= 768) {
                    const rightPanel = document.getElementById('properties-panel');
                    if (rightPanel) rightPanel.classList.add('closed');
                }
                logToScreen('🎯 Vista 3D restaurada');
            } catch (err) {
                console.error('[VSR_IFCA] Error restoring viewpoint from message:', err);
            }
        }
    }
});

checkAndApplyPendingViewpoint();

function setupPowerBIIntegration() {
    let isEmbed = false;
    try {
        const params = new URLSearchParams(window.location.search);
        isEmbed = params.get('embed') === 'true' || (window !== window.parent);
    } catch (_) {
        isEmbed = true;
    }

    if (isEmbed) {
        document.body.classList.add('nora-embed-mode');
        document.documentElement.classList.add('nora-embed-mode');
        const style = document.createElement('style');
        style.textContent = `
            .nora-embed-mode #nora-top-header,
            .nora-embed-mode .nora-header,
            .nora-embed-mode #back-btn,
            .nora-embed-mode a[href*="home.html"],
            .nora-embed-mode #sidebar,
            .nora-embed-mode #sidebar-resizer,
            .nora-embed-mode .sidebar-toggle-btn,
            .nora-embed-mode #nora-floating-auth-badge,
            .nora-embed-mode #auth-gate-overlay,
            .nora-embed-mode #properties-panel,
            .nora-embed-mode #properties-resizer,
            .nora-embed-mode #properties-toggle,
            .nora-embed-mode #right-tab-nora,
            .nora-embed-mode #update-banner {
                display: none !important;
            }
            .nora-embed-mode #app {
                width: 100vw !important;
                height: 100vh !important;
            }
            .nora-embed-mode #viewer-container {
                left: 0 !important;
                right: 0 !important;
                width: 100vw !important;
                height: 100vh !important;
            }
            #global-error-box {
                display: none !important;
            }
        `;
        document.head.appendChild(style);

        // Auto resize listener for Power BI iframe resizes
        window.addEventListener('resize', () => {
            try {
                if (world && world.renderer && world.camera) {
                    world.renderer.resize();
                    world.camera.updateAspect();
                }
            } catch (_) {}
        });

        window.addEventListener('error', (ev) => {
            logToScreen('Error iframe: ' + (ev.message || ev.error), true);
        });
        window.addEventListener('unhandledrejection', (ev) => {
            logToScreen('Promesa iframe: ' + (ev.reason?.message || ev.reason), true);
        });
    }

    try {
        if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'NORA_VIEWER_READY', timestamp: Date.now() }, '*');
        }
    } catch (_) {}

    window.addEventListener('message', async (event) => {
        try {
            const data = event.data;
            if (!data || typeof data !== 'object') return;

            if (data.type === 'NORA_LOAD_MODEL') {
                const targetFragId = data.fragId || data.fileId;
                const targetJsonId = data.jsonId || null;
                const targetName = data.name || data.filename || 'ESTRUCTURAL.frag';
                if (targetFragId) {
                    await ensurePowerBIModelLoaded(targetFragId, targetJsonId, targetName);
                }
                return;
            }

            if (data.type === 'NORA_PBI_FILTER') {
                await applyPowerBIFilter(data);
                return;
            }
        } catch (e) {
            console.error('[PowerBI Integration] Error handling message:', e);
        }
    });

    try {
        highlighter?.events?.select?.onHighlight?.add((selection: any) => {
            if (getPbiState().isApplying) return;
            if (!window.parent || window.parent === window) return;
            const entries = selection instanceof Map ? Array.from(selection.entries()) : Object.entries(selection || {});
            const allIds: number[] = [];
            for (const [, ids] of entries) {
                if (Array.isArray(ids)) allIds.push(...ids);
                else if (ids instanceof Set) allIds.push(...Array.from(ids));
            }
            if (allIds.length > 0) {
                window.parent.postMessage({
                    type: 'NORA_VIEWER_CLICK',
                    expressId: allIds[0],
                    expressIds: allIds
                }, '*');
            }
        });
        highlighter?.events?.select?.onClear?.add(() => {
            if (getPbiState().isApplying) return;
            if (!window.parent || window.parent === window) return;
            window.parent.postMessage({ type: 'NORA_VIEWER_CLEAR' }, '*');
        });
    } catch (e) {
        console.warn('[PowerBI Integration] Click event hook error:', e);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        try { setupNoraAI(); } catch(e) { console.warn('nora AI init error:', e); }
        try { setupIncidenciasPanel(); } catch(e) { console.warn('Incidencias init error:', e); }
        setupPowerBIIntegration();
    });
} else {
    try { setupNoraAI(); } catch(e) { console.warn('nora AI init error:', e); }
    try { setupIncidenciasPanel(); } catch(e) { console.warn('Incidencias init error:', e); }
    setupPowerBIIntegration();
}

// --- Test Runner (solo bajo flag; evita incluir vitest en build) ---
if (window.location.search.includes('test=auth')) {
    console.log('Running Auth Tests...');
    import('./tests/auth-viewpoints.test').then(({ runViewpointAuthTests }) => {
        (window as any).runAuthTests = runViewpointAuthTests;
        return runViewpointAuthTests();
    }).then(() => {
        console.log('Auth Tests Completed.');
    }).catch((e) => {
        console.error('Auth Tests Failed:', e);
    });
}







