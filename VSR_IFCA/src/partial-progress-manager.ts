import * as THREE from 'three';

export type ConstructionStatus =
    | 'NINGUNO'
    | 'EN PROGRESO'
    | 'PARA INSPECCIÓN'
    | 'APROBADO'
    | 'CERRADO'
    | 'RECHAZADO';

export type PartialDrawMode = 'polygon' | 'freehand' | 'polyline';

export interface PartialProgressRecord {
    id: string;
    elementKeys: string[];
    elementId: string;
    expressID: number;
    modelUUID: string;
    elementName: string;
    classification: string;
    level: string;
    status: ConstructionStatus;
    label: string;
    date: string; // YYYY-MM-DD
    at: string;   // ISO timestamp
    drawMode: PartialDrawMode;
    points: Array<[number, number, number]>;
    normal: [number, number, number];
    area: number;
    volume: number;
    length: number;
    ratio: number; // 0..1 fraction of parent element
}

export interface ElementStatusSlice {
    status: ConstructionStatus;
    fraction: number;
    area: number;
    volume: number;
    length: number;
    isPartial?: boolean;
}

export interface SnappedHit {
    point: THREE.Vector3;
    normal?: THREE.Vector3 | null;
    object?: THREE.Object3D;
    face?: THREE.Face | null;
    instanceId?: number;
    localId?: number;
    itemId?: number;
    modelId?: string;
    snappingClass?: number;
}

export interface PartialElementInfo {
    id: string;
    expressID: number;
    modelUUID: string;
    name: string;
    classification: string;
    level: string;
    area: number;
    volume: number;
    length: number;
    candidateKeys: string[];
}

export const PARTIAL_STATUS_COLORS: Record<ConstructionStatus, string> = {
    'NINGUNO': '#94a3b8',
    'EN PROGRESO': '#f59e0b',
    'PARA INSPECCIÓN': '#2563eb',
    'APROBADO': '#10b981',
    'CERRADO': '#15803d',
    'RECHAZADO': '#ef4444'
};

export interface PolygonMetrics3D {
    normal: THREE.Vector3;
    area: number;
    perimeter: number;
    centroid: THREE.Vector3;
    contour2D: THREE.Vector2[];
    uAxis: THREE.Vector3;
    vAxis: THREE.Vector3;
}

/**
 * Computes exact 3D planar polygon area, perimeter, best-fit normal (Newell's method),
 * and 2D projected coordinates for concave-safe triangulation.
 */
export function computePolygonMetrics3D(
    points: THREE.Vector3[],
    fallbackNormal?: THREE.Vector3 | null
): PolygonMetrics3D {
    const fallback = (fallbackNormal && fallbackNormal.lengthSq() > 1e-8)
        ? fallbackNormal.clone().normalize()
        : new THREE.Vector3(0, 1, 0);

    if (!points || points.length === 0) {
        return {
            normal: fallback,
            area: 0,
            perimeter: 0,
            centroid: new THREE.Vector3(),
            contour2D: [],
            uAxis: new THREE.Vector3(1, 0, 0),
            vAxis: new THREE.Vector3(0, 0, 1)
        };
    }

    const centroid = new THREE.Vector3();
    for (const p of points) centroid.add(p);
    centroid.divideScalar(points.length);

    let perimeter = 0;
    for (let i = 0; i < points.length; i++) {
        const curr = points[i];
        const next = points[(i + 1) % points.length];
        if (points.length >= 2 && (i < points.length - 1 || points.length >= 3)) {
            perimeter += curr.distanceTo(next);
        }
    }

    // Newell's method for robust polygon normal (works on non-convex & slightly noisy 3D loops)
    const normal = new THREE.Vector3();
    if (points.length >= 3) {
        for (let i = 0; i < points.length; i++) {
            const c = points[i];
            const n = points[(i + 1) % points.length];
            normal.x += (c.y - n.y) * (c.z + n.z);
            normal.y += (c.z - n.z) * (c.x + n.x);
            normal.z += (c.x - n.x) * (c.y + n.y);
        }
    }

    if (normal.lengthSq() < 1e-10) {
        normal.copy(fallback);
    } else {
        normal.normalize();
        if (fallbackNormal && fallbackNormal.lengthSq() > 1e-8 && normal.dot(fallback) < 0) {
            normal.negate();
        }
    }

    // Build orthonormal basis (uAxis, vAxis, normal)
    const refAxis = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const uAxis = new THREE.Vector3().crossVectors(refAxis, normal).normalize();
    const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();

    const contour2D: THREE.Vector2[] = points.map((p) => {
        const rel = p.clone().sub(centroid);
        return new THREE.Vector2(rel.dot(uAxis), rel.dot(vAxis));
    });

    let signedArea2 = 0;
    if (contour2D.length >= 3) {
        for (let i = 0; i < contour2D.length; i++) {
            const a = contour2D[i];
            const b = contour2D[(i + 1) % contour2D.length];
            signedArea2 += (a.x * b.y - b.x * a.y);
        }
    }
    const area = Math.abs(signedArea2) * 0.5;

    return { normal, area, perimeter, centroid, contour2D, uAxis, vAxis };
}

export function computePolylineLength3D(points: THREE.Vector3[]): number {
    if (!points || points.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        total += points[i - 1].distanceTo(points[i]);
    }
    return total;
}

export function computePartialQuantities(
    drawMode: PartialDrawMode,
    points: THREE.Vector3[],
    fallbackNormal: THREE.Vector3 | null,
    element: { area: number; volume: number; length: number } | null,
    existingRatioUsed: number = 0
): {
    rawArea: number;
    rawLength: number;
    area: number;
    volume: number;
    length: number;
    ratio: number;
    capped: boolean;
    normal: THREE.Vector3;
} {
    const metrics = computePolygonMetrics3D(points, fallbackNormal);
    const rawArea = drawMode === 'polyline' ? 0 : metrics.area;
    const rawLength = drawMode === 'polyline' ? computePolylineLength3D(points) : 0;

    const elArea = Math.max(0, Number(element?.area) || 0);
    const elVol = Math.max(0, Number(element?.volume) || 0);
    const elLen = Math.max(0, Number(element?.length) || 0);
    const remainingRatio = Math.max(0, Math.min(1, 1 - Math.max(0, existingRatioUsed)));
    const maxAllowedRatio = remainingRatio > 1e-4 ? remainingRatio : 1;

    let ratio = 0;
    let area = rawArea;
    let volume = 0;
    let length = rawLength;
    let capped = false;

    if (drawMode === 'polyline') {
        if (elLen > 0) {
            const rawRatio = rawLength / elLen;
            if (rawRatio > maxAllowedRatio) capped = true;
            ratio = Math.max(0, Math.min(maxAllowedRatio, rawRatio));
            length = elLen * ratio;
            area = elArea * ratio;
            volume = elVol * ratio;
        } else {
            length = rawLength;
            ratio = 0;
        }
    } else {
        if (elArea > 0) {
            const rawRatio = rawArea / elArea;
            if (rawRatio > maxAllowedRatio) capped = true;
            ratio = Math.max(0, Math.min(maxAllowedRatio, rawRatio));
            area = elArea * ratio;
            volume = elVol * ratio;
            length = elLen * ratio;
        } else if (elLen > 0 && metrics.perimeter > 0) {
            const approxLen = metrics.perimeter * 0.5;
            const rawRatio = approxLen / elLen;
            if (rawRatio > maxAllowedRatio) capped = true;
            ratio = Math.max(0, Math.min(maxAllowedRatio, rawRatio));
            area = rawArea;
            volume = elVol * ratio;
            length = elLen * ratio;
        } else {
            area = rawArea;
            volume = 0;
            length = 0;
            ratio = 0;
        }
    }

    return {
        rawArea,
        rawLength,
        area: Math.round(area * 1000) / 1000,
        volume: Math.round(volume * 10000) / 10000,
        length: Math.round(length * 1000) / 1000,
        ratio: Math.round(ratio * 10000) / 10000,
        capped,
        normal: metrics.normal
    };
}

export interface ElementPartialSummary {
    usedRatio: number;
    usedArea: number;
    usedVolume: number;
    usedLength: number;
    remRatio: number;
    remArea: number;
    remVolume: number;
    remLength: number;
    normalizedPartials: Array<{
        record: PartialProgressRecord;
        ratio: number;
        area: number;
        volume: number;
        length: number;
    }>;
}

/**
 * Single source of truth for splitting an element into its partial zones and exact
 * subtracted remainder across all applicable dimensions (area, volume, length, ratio).
 */
export function computeElementPartialSummary(
    element: { area?: number; volume?: number; length?: number },
    partials: PartialProgressRecord[]
): ElementPartialSummary {
    const elArea = Math.max(0, Number(element?.area) || 0);
    const elVol = Math.max(0, Number(element?.volume) || 0);
    const elLen = Math.max(0, Number(element?.length) || 0);

    if (!partials || partials.length === 0) {
        return {
            usedRatio: 0,
            usedArea: 0,
            usedVolume: 0,
            usedLength: 0,
            remRatio: 1,
            remArea: elArea,
            remVolume: elVol,
            remLength: elLen,
            normalizedPartials: []
        };
    }

    const rawItems = partials.map((p) => {
        let r = Number(p.ratio);
        if (!Number.isFinite(r) || r <= 0) {
            if (elArea > 0 && p.area > 0) r = p.area / elArea;
            else if (elVol > 0 && p.volume > 0) r = p.volume / elVol;
            else if (elLen > 0 && p.length > 0) r = p.length / elLen;
            else r = 0;
        }
        r = Math.max(0, r);
        const a = (Number(p.area) > 0) ? Number(p.area) : (elArea > 0 && r > 0 ? elArea * r : 0);
        const v = (Number(p.volume) > 0) ? Number(p.volume) : (elVol > 0 && r > 0 ? elVol * r : 0);
        const l = (Number(p.length) > 0) ? Number(p.length) : (elLen > 0 && r > 0 ? elLen * r : 0);
        return { record: p, r, a, v, l };
    });

    const rawSumRatio = rawItems.reduce((acc, it) => acc + it.r, 0);
    const rawSumArea = rawItems.reduce((acc, it) => acc + it.a, 0);
    const rawSumVol = rawItems.reduce((acc, it) => acc + it.v, 0);
    const rawSumLen = rawItems.reduce((acc, it) => acc + it.l, 0);

    const ratioScale = rawSumRatio > 1 ? 1 / rawSumRatio : 1;
    const areaScale = (elArea > 0 && rawSumArea > elArea) ? elArea / rawSumArea : 1;
    const volScale = (elVol > 0 && rawSumVol > elVol) ? elVol / rawSumVol : 1;
    const lenScale = (elLen > 0 && rawSumLen > elLen) ? elLen / rawSumLen : 1;

    let usedRatio = 0;
    let usedArea = 0;
    let usedVolume = 0;
    let usedLength = 0;

    const normalizedPartials = rawItems.map((it) => {
        const ratio = it.r * ratioScale;
        const area = it.a * areaScale;
        const volume = it.v * volScale;
        const length = it.l * lenScale;
        usedRatio += ratio;
        usedArea += area;
        usedVolume += volume;
        usedLength += length;
        return { record: it.record, ratio, area, volume, length };
    });

    const remRatio = Math.max(0, 1 - usedRatio);
    const remArea = elArea > 0 ? Math.max(0, elArea - usedArea) : 0;
    const remVolume = elVol > 0 ? Math.max(0, elVol - usedVolume) : 0;
    const remLength = elLen > 0 ? Math.max(0, elLen - usedLength) : 0;

    return {
        usedRatio,
        usedArea,
        usedVolume,
        usedLength,
        remRatio,
        remArea,
        remVolume,
        remLength,
        normalizedPartials
    };
}

/**
 * Splits a single element's quantities cleanly across its active partial zones and
 * its remaining base status so sums never exceed 100% of the element.
 */
export function computeElementStatusBreakdown(
    element: { area?: number; volume?: number; length?: number },
    baseStatus: ConstructionStatus,
    partials: PartialProgressRecord[]
): ElementStatusSlice[] {
    const elArea = Math.max(0, Number(element?.area) || 0);
    const elVol = Math.max(0, Number(element?.volume) || 0);
    const elLen = Math.max(0, Number(element?.length) || 0);

    if (!partials || partials.length === 0) {
        return [{
            status: baseStatus,
            fraction: 1,
            area: elArea,
            volume: elVol,
            length: elLen,
            isPartial: false
        }];
    }

    const summary = computeElementPartialSummary(element, partials);
    const byStatus = new Map<ConstructionStatus, ElementStatusSlice>();

    for (const item of summary.normalizedPartials) {
        const st = item.record.status || 'APROBADO';
        const existing = byStatus.get(st);
        if (existing) {
            existing.fraction += item.ratio;
            existing.area += item.area;
            existing.volume += item.volume;
            existing.length += item.length;
        } else {
            byStatus.set(st, {
                status: st,
                fraction: item.ratio,
                area: item.area,
                volume: item.volume,
                length: item.length,
                isPartial: true
            });
        }
    }

    if (summary.remRatio > 1e-4 || summary.remArea > 1e-4 || summary.remVolume > 1e-4 || summary.remLength > 1e-4) {
        const existing = byStatus.get(baseStatus);
        if (existing) {
            existing.fraction += summary.remRatio;
            existing.area += summary.remArea;
            existing.volume += summary.remVolume;
            existing.length += summary.remLength;
        } else {
            byStatus.set(baseStatus, {
                status: baseStatus,
                fraction: summary.remRatio,
                area: summary.remArea,
                volume: summary.remVolume,
                length: summary.remLength,
                isPartial: false
            });
        }
    }

    return Array.from(byStatus.values());
}

// --- Cached Procedural Hatch Texture for Differential 3D Partial Surfaces ---
const hatchTextureCache = new Map<string, THREE.CanvasTexture>();

function getHatchTexture(hexColor: string): THREE.CanvasTexture {
    const cached = hatchTextureCache.get(hexColor);
    if (cached) return cached;

    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        // Translucent solid base
        ctx.fillStyle = hexColor;
        ctx.globalAlpha = 0.38;
        ctx.fillRect(0, 0, size, size);

        // Crisp diagonal construction-hatch stripes
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = hexColor;
        ctx.lineWidth = 6;
        for (let offset = -size; offset < size * 2; offset += 24) {
            ctx.beginPath();
            ctx.moveTo(offset, 0);
            ctx.lineTo(offset + size, size);
            ctx.stroke();
        }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    hatchTextureCache.set(hexColor, tex);
    return tex;
}

function createBadgeSprite(text: string, bgHex: string, scaleWorld: number): THREE.Sprite {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const fontSize = 34;
    ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
    const metrics = ctx.measureText(text);
    const padX = 22;
    const padY = 12;
    const w = Math.ceil(metrics.width + padX * 2);
    const h = Math.ceil(fontSize + padY * 2);
    canvas.width = Math.max(64, w);
    canvas.height = Math.max(40, h);

    ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
    // Rounded pill
    const r = 14;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(w - r, 0);
    ctx.quadraticCurveTo(w, 0, w, r);
    ctx.lineTo(w, h - r);
    ctx.quadraticCurveTo(w, h, w - r, h);
    ctx.lineTo(r, h);
    ctx.quadraticCurveTo(0, h, 0, h - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.fill();

    // Colored border
    ctx.strokeStyle = bgHex;
    ctx.lineWidth = 5;
    ctx.stroke();

    // Text
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    const aspect = w / h;
    sprite.scale.set(scaleWorld * aspect, scaleWorld, 1);
    sprite.renderOrder = 250;
    sprite.userData = { isHelper: true, isPartialProgress: true };
    sprite.raycast = () => {};
    return sprite;
}

export function buildPartial3DGroup(record: PartialProgressRecord): THREE.Group | null {
    if (!record.points || record.points.length < 2) return null;

    const pts = record.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const fallbackNormal = new THREE.Vector3(
        record.normal?.[0] ?? 0,
        record.normal?.[1] ?? 1,
        record.normal?.[2] ?? 0
    );
    const colorHex = PARTIAL_STATUS_COLORS[record.status] || '#10b981';
    const color = new THREE.Color(colorHex);
    const group = new THREE.Group();
    group.name = `partial_${record.id}`;
    group.userData = { isHelper: true, isPartialProgress: true, partialId: record.id };

    if (record.drawMode === 'polyline' || pts.length === 2) {
        const normal = fallbackNormal.lengthSq() > 1e-6 ? fallbackNormal.clone().normalize() : new THREE.Vector3(0, 1, 0);
        const offsetPts = pts.map((p) => p.clone().addScaledVector(normal, 0.025));

        const lineGeom = new THREE.BufferGeometry().setFromPoints(offsetPts);
        const lineMat = new THREE.LineBasicMaterial({ color, linewidth: 2, depthTest: true });
        const line = new THREE.Line(lineGeom, lineMat);
        line.userData = { isHelper: true, isPartialProgress: true, partialId: record.id };
        line.raycast = () => {};
        line.renderOrder = 120;
        group.add(line);

        // Thick cylinder segments along the polyline so it's unmistakable in 3D
        const cylMat = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.85,
            depthWrite: false
        });
        for (let i = 1; i < offsetPts.length; i++) {
            const a = offsetPts[i - 1];
            const b = offsetPts[i];
            const dist = a.distanceTo(b);
            if (dist < 1e-4) continue;
            const cylGeom = new THREE.CylinderGeometry(0.055, 0.055, dist, 10);
            const mesh = new THREE.Mesh(cylGeom, cylMat);
            const mid = a.clone().add(b).multiplyScalar(0.5);
            mesh.position.copy(mid);
            mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
            mesh.userData = { isHelper: true, isPartialProgress: true, partialId: record.id };
            mesh.raycast = () => {};
            mesh.renderOrder = 115;
            group.add(mesh);
        }

        const midIdx = Math.floor(offsetPts.length / 2);
        const badgePos = offsetPts[midIdx].clone().addScaledVector(normal, 0.25);
        const pct = Math.round((record.ratio || 0) * 100);
        const badgeLabel = pct > 0
            ? `${pct}% · ${record.length.toFixed(2)} m`
            : `${record.length.toFixed(2)} m`;
        const sprite = createBadgeSprite(badgeLabel, colorHex, Math.max(0.45, Math.min(1.3, Math.sqrt(Math.max(0.5, record.length)) * 0.28)));
        sprite.position.copy(badgePos);
        group.add(sprite);
        return group;
    }

    // Polygon / Freehand surface patch
    const metrics = computePolygonMetrics3D(pts, fallbackNormal);
    const n = metrics.normal;
    const offsetFill = pts.map((p) => p.clone().addScaledVector(n, 0.016));
    const offsetBorder = pts.map((p) => p.clone().addScaledVector(n, 0.022));

    // Triangulate 2D contour (supports concave L/U-shaped slab pours!)
    try {
        const faces = THREE.ShapeUtils.triangulateShape(metrics.contour2D, []);
        if (faces && faces.length > 0) {
            const positions: number[] = [];
            const uvs: number[] = [];
            const uvScale = 0.65; // ~1.5 m hatch spacing
            for (const [i0, i1, i2] of faces) {
                for (const idx of [i0, i1, i2]) {
                    const p = offsetFill[idx];
                    const c2 = metrics.contour2D[idx];
                    positions.push(p.x, p.y, p.z);
                    uvs.push(c2.x * uvScale, c2.y * uvScale);
                }
            }
            const geom = new THREE.BufferGeometry();
            geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
            geom.computeVertexNormals();

            const mat = new THREE.MeshBasicMaterial({
                map: getHatchTexture(colorHex),
                transparent: true,
                opacity: 0.92,
                side: THREE.DoubleSide,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -4,
                polygonOffsetUnits: -4
            });
            const fillMesh = new THREE.Mesh(geom, mat);
            fillMesh.renderOrder = 110;
            fillMesh.userData = { isHelper: true, isPartialProgress: true, partialId: record.id };
            fillMesh.raycast = () => {};
            group.add(fillMesh);
        }
    } catch (e) {
        console.warn('[PartialProgress] Error triangulating partial polygon:', e);
    }

    // Crisp colored outline loop
    const borderGeom = new THREE.BufferGeometry().setFromPoints([...offsetBorder, offsetBorder[0]]);
    const borderMat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 1,
        depthTest: true
    });
    const borderLine = new THREE.Line(borderGeom, borderMat);
    borderLine.renderOrder = 120;
    borderLine.userData = { isHelper: true, isPartialProgress: true, partialId: record.id };
    borderLine.raycast = () => {};
    group.add(borderLine);

    // Compact badge sprite at centroid
    const pct = Math.round((record.ratio || 0) * 100);
    const badgeLabel = pct > 0
        ? `${pct}% · ${record.area.toFixed(1)} m²`
        : `${record.area.toFixed(1)} m²`;
    const spriteScale = Math.max(0.55, Math.min(2.2, Math.sqrt(Math.max(1, metrics.area)) * 0.16));
    const sprite = createBadgeSprite(badgeLabel, colorHex, spriteScale);
    sprite.position.copy(metrics.centroid).addScaledVector(n, 0.18);
    group.add(sprite);

    return group;
}

export interface PartialProgressHostBridge {
    scene: THREE.Scene;
    camera: THREE.Camera;
    canvas: HTMLElement;
    getSnappedPoint: (ev: { clientX: number; clientY: number }) => Promise<SnappedHit | null>;
    resolveElementFromHit: (hit: SnappedHit) => PartialElementInfo | null;
    getPreferredSelectedElement: () => PartialElementInfo | null;
    getCandidateElements?: () => PartialElementInfo[];
    getExistingRatioForElement: (el: PartialElementInfo) => number;
    setDrawingActiveFlags: (active: boolean) => void;
    requestRender: (wakeMs?: number) => void;
    focusPoint?: (point: THREE.Vector3, radius?: number) => void;
    onSaveRecord: (record: PartialProgressRecord) => void;
}

export class PartialProgressManager {
    private bridge: PartialProgressHostBridge;
    private rootGroup: THREE.Group;
    private previewGroup: THREE.Group;

    public isDrawing = false;
    private drawMode: PartialDrawMode = 'polygon';
    private points: THREE.Vector3[] = [];
    private hoverPoint: THREE.Vector3 | null = null;
    private surfaceNormal: THREE.Vector3 | null = null;
    private lockedPlane: THREE.Plane | null = null;
    private targetElement: PartialElementInfo | null = null;
    private isFreehandDragging = false;
    private lastClickTime = 0;

    private hudEl: HTMLElement | null = null;
    private modalEl: HTMLElement | null = null;

    // Bound event handlers (mirrors AnnotationManager pointer + capture-click pattern)
    private boundPointerMove: (e: PointerEvent) => void;
    private boundPointerDown: (e: PointerEvent) => void;
    private boundPointerUp: (e: PointerEvent) => void;
    private boundClickCapture: (e: MouseEvent) => void;
    private boundDblClick: (e: MouseEvent) => void;
    private boundKeyDown: (e: KeyboardEvent) => void;
    private moveBusy = false;

    constructor(bridge: PartialProgressHostBridge) {
        this.bridge = bridge;

        this.rootGroup = new THREE.Group();
        this.rootGroup.name = '__nora_partial_progress_group__';
        this.rootGroup.userData = { isHelper: true, isPartialProgress: true };
        this.bridge.scene.add(this.rootGroup);

        this.previewGroup = new THREE.Group();
        this.previewGroup.name = '__nora_partial_progress_preview__';
        this.previewGroup.userData = { isHelper: true, isPartialProgress: true };
        this.bridge.scene.add(this.previewGroup);

        this.boundPointerMove = (e) => { this.handlePointerMove(e); };
        this.boundPointerDown = (e) => { this.handlePointerDown(e); };
        this.boundPointerUp = (e) => { this.handlePointerUp(e); };
        this.boundClickCapture = (e) => {
            if (!this.isDrawing || this.modalEl) return;
            const target = e.target as HTMLElement;
            if (target.closest('#partial-progress-hud') || target.closest('#partial-progress-modal')) return;
            e.stopPropagation();
        };
        this.boundDblClick = (e) => { this.handleDblClick(e); };
        this.boundKeyDown = (e) => { this.handleKeyDown(e); };
    }

    public startDrawing(initialMode: PartialDrawMode = 'polygon') {
        if (this.isDrawing) {
            this.setDrawMode(initialMode);
            return;
        }
        this.isDrawing = true;
        this.drawMode = initialMode;
        this.points = [];
        this.hoverPoint = null;
        this.surfaceNormal = null;
        this.lockedPlane = null;
        this.isFreehandDragging = false;
        this.targetElement = this.bridge.getPreferredSelectedElement();

        this.bridge.setDrawingActiveFlags(true);
        this.bridge.canvas.style.cursor = 'crosshair';

        this.bridge.canvas.addEventListener('pointerdown', this.boundPointerDown);
        window.addEventListener('pointermove', this.boundPointerMove);
        window.addEventListener('pointerup', this.boundPointerUp);
        this.bridge.canvas.addEventListener('click', this.boundClickCapture, true);
        this.bridge.canvas.addEventListener('dblclick', this.boundDblClick);
        window.addEventListener('keydown', this.boundKeyDown);

        this.renderHud();
        this.clearPreview();
        this.bridge.requestRender(800);
    }

    public stopDrawing() {
        if (!this.isDrawing && !this.hudEl && !this.modalEl) return;
        this.isDrawing = false;
        this.isFreehandDragging = false;
        this.points = [];
        this.hoverPoint = null;
        this.surfaceNormal = null;
        this.lockedPlane = null;

        this.bridge.canvas.removeEventListener('pointerdown', this.boundPointerDown);
        window.removeEventListener('pointermove', this.boundPointerMove);
        window.removeEventListener('pointerup', this.boundPointerUp);
        this.bridge.canvas.removeEventListener('click', this.boundClickCapture, true);
        this.bridge.canvas.removeEventListener('dblclick', this.boundDblClick);
        window.removeEventListener('keydown', this.boundKeyDown);

        this.bridge.canvas.style.cursor = '';
        this.bridge.setDrawingActiveFlags(false);
        this.clearPreview();
        this.removeHud();
        this.removeModal();
        this.bridge.requestRender(600);
    }

    public setDrawMode(mode: PartialDrawMode) {
        this.drawMode = mode;
        this.points = [];
        this.hoverPoint = null;
        this.surfaceNormal = null;
        this.lockedPlane = null;
        this.isFreehandDragging = false;
        this.clearPreview();
        this.renderHud();
        this.bridge.requestRender(400);
    }

    public undoPoint() {
        if (this.points.length === 0) return;
        this.points.pop();
        if (this.points.length === 0) {
            this.surfaceNormal = null;
            this.lockedPlane = null;
            this.targetElement = this.bridge.getPreferredSelectedElement();
        }
        this.rebuildPreview();
        this.renderHud();
    }

    public syncRecordsToScene(records: PartialProgressRecord[], visible: boolean) {
        this.disposeGroupChildren(this.rootGroup);
        this.rootGroup.visible = visible;
        if (!visible || !records || records.length === 0) {
            this.bridge.requestRender(400);
            return;
        }
        for (const rec of records) {
            const grp = buildPartial3DGroup(rec);
            if (grp) this.rootGroup.add(grp);
        }
        this.bridge.requestRender(800);
    }

    public focusOnRecord(record: PartialProgressRecord) {
        if (!record.points || record.points.length === 0) return;
        const pts = record.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
        const box = new THREE.Box3().setFromPoints(pts);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3()).length();
        this.bridge.focusPoint?.(center, Math.max(3, size * 1.4));
    }

    private extractHitNormal(hit: SnappedHit): THREE.Vector3 | null {
        const normal = new THREE.Vector3();
        let hasNormal = false;

        // 1. Direct world normal from Fragments v3 / Annotation raycast
        if (hit.normal && hit.normal.lengthSq() > 1e-8) {
            normal.copy(hit.normal).normalize();
            hasNormal = true;
        } else if (hit.face && hit.face.normal && hit.object) {
            // 2. Fallback Three.js mesh face normal
            normal.copy(hit.face.normal);
            const obj = hit.object;
            const normalMat = new THREE.Matrix3();
            if ((obj as any).isInstancedMesh && typeof hit.instanceId === 'number') {
                const instMat = new THREE.Matrix4();
                (obj as THREE.InstancedMesh).getMatrixAt(hit.instanceId, instMat);
                const combined = new THREE.Matrix4().multiplyMatrices(obj.matrixWorld, instMat);
                normalMat.getNormalMatrix(combined);
            } else {
                normalMat.getNormalMatrix(obj.matrixWorld);
            }
            normal.applyMatrix3(normalMat).normalize();
            hasNormal = true;
        }

        if (!hasNormal) return null;

        // Orient normal toward camera (same as AnnotationManager clouds/markers)
        const toCam = this.bridge.camera.position.clone().sub(hit.point).normalize();
        if (normal.dot(toCam) < 0) normal.negate();
        return normal;
    }

    private intersectLockedPlane(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
        if (!this.lockedPlane) return null;
        const rect = this.bridge.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const ndc = new THREE.Vector2(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            -((e.clientY - rect.top) / rect.height) * 2 + 1
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(ndc, this.bridge.camera);
        const out = new THREE.Vector3();
        return raycaster.ray.intersectPlane(this.lockedPlane, out) ? out : null;
    }

    private async handlePointerMove(e: PointerEvent) {
        if (!this.isDrawing || this.modalEl || this.moveBusy) return;
        const rect = this.bridge.canvas.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
            return;
        }
        this.moveBusy = true;
        try {
            const hit = await this.bridge.getSnappedPoint(e);
            let pt: THREE.Vector3 | null = hit?.point ? hit.point.clone() : null;

            // If dragging over a slab opening/void after locking onto the surface plane, stay smoothly on plane
            if (!pt && this.lockedPlane && this.points.length > 0) {
                pt = this.intersectLockedPlane(e);
            }
            if (!pt) return;

            // Project freehand points onto the locked surface plane so strokes stay flat on the slab
            if (this.drawMode === 'freehand' && this.lockedPlane && this.points.length > 0) {
                const projected = new THREE.Vector3();
                this.lockedPlane.projectPoint(pt, projected);
                pt.copy(projected);
            }

            this.hoverPoint = pt.clone();

            if (this.drawMode === 'freehand' && this.isFreehandDragging) {
                if (!this.targetElement && hit) {
                    const resolved = this.bridge.resolveElementFromHit(hit);
                    if (resolved) this.targetElement = resolved;
                }
                const last = this.points[this.points.length - 1];
                if (!last || last.distanceTo(pt) >= 0.14) {
                    this.points.push(pt.clone());
                    this.renderHud();
                }
            }
            this.rebuildPreview();
        } finally {
            this.moveBusy = false;
        }
    }

    private async handlePointerDown(e: PointerEvent) {
        if (!this.isDrawing || this.modalEl) return;
        if (e.button !== 0 && e.button !== undefined) return; // Left click only; middle/right stay free for camera
        const target = e.target as HTMLElement;
        if (target.closest('#partial-progress-hud') || target.closest('#partial-progress-modal') || target.closest('button')) return;

        e.stopPropagation();

        const hit = await this.bridge.getSnappedPoint(e);
        let pt: THREE.Vector3 | null = hit?.point ? hit.point.clone() : null;
        if (!pt && this.lockedPlane && this.points.length > 0) {
            pt = this.intersectLockedPlane(e);
        }
        if (!pt) return;

        // Resolve BIM element from hit (always prefer element clicked on point 1, or bind on later points if still unbound)
        if (hit) {
            const hitEl = this.bridge.resolveElementFromHit(hit);
            if (hitEl && (this.points.length === 0 || !this.targetElement)) {
                this.targetElement = hitEl;
            }
        }
        if (!this.targetElement) {
            this.targetElement = this.bridge.getPreferredSelectedElement();
        }

        // Lock onto surface normal & plane on first point (same surface-sticking technique as AnnotationManager)
        if (this.points.length === 0) {
            this.surfaceNormal = (hit ? this.extractHitNormal(hit) : null) || new THREE.Vector3(0, 1, 0);
            this.lockedPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.surfaceNormal, pt);
        }

        if (this.drawMode === 'freehand') {
            this.points = [pt.clone()];
            this.isFreehandDragging = true;
            this.rebuildPreview();
            this.renderHud();
            return;
        }

        // Polygon or Polyline click
        const now = Date.now();
        if (now - this.lastClickTime < 260) {
            this.lastClickTime = now;
            return;
        }
        this.lastClickTime = now;

        // If polygon mode and user clicks near the very first point (>=3 vertices), auto-close!
        if (this.drawMode === 'polygon' && this.points.length >= 3) {
            const first = this.points[0];
            if (first.distanceTo(pt) < 0.28) {
                this.finishCurrentShape();
                return;
            }
        }

        const prev = this.points[this.points.length - 1];
        if (!prev || prev.distanceTo(pt) > 0.02) {
            this.points.push(pt.clone());
        }
        this.rebuildPreview();
        this.renderHud();
    }

    private handlePointerUp(e: PointerEvent) {
        if (!this.isDrawing || this.modalEl) return;
        if (e.button !== 0 && e.button !== undefined) return;
        if (this.drawMode === 'freehand' && this.isFreehandDragging) {
            this.isFreehandDragging = false;
            if (this.points.length >= 3) {
                this.finishCurrentShape();
            } else {
                this.points = [];
                this.lockedPlane = null;
                this.clearPreview();
                this.renderHud();
            }
        }
    }

    private handleDblClick(e: MouseEvent) {
        if (!this.isDrawing || this.modalEl) return;
        e.preventDefault();
        e.stopPropagation();
        if (this.drawMode === 'polygon' && this.points.length >= 3) {
            this.finishCurrentShape();
        } else if (this.drawMode === 'polyline' && this.points.length >= 2) {
            this.finishCurrentShape();
        }
    }

    private handleKeyDown(e: KeyboardEvent) {
        if (!this.isDrawing) return;
        if (this.modalEl) {
            if (e.key === 'Escape') {
                this.removeModal();
                this.rebuildPreview();
            }
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            this.stopDrawing();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            this.finishCurrentShape();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            this.undoPoint();
        }
    }

    public finishCurrentShape() {
        const minPts = this.drawMode === 'polyline' ? 2 : 3;
        if (this.points.length < minPts) {
            alert(this.drawMode === 'polyline'
                ? 'Haz clic en al menos 2 puntos sobre el elemento para medir el tramo parcial.'
                : 'Dibuja al menos 3 puntos sobre la superficie para cerrar la zona parcial.');
            return;
        }
        this.openConfirmModal();
    }

    private rebuildPreview() {
        this.disposeGroupChildren(this.previewGroup);
        if (this.points.length === 0) {
            this.bridge.requestRender(300);
            return;
        }

        const n = (this.surfaceNormal && this.surfaceNormal.lengthSq() > 1e-6)
            ? this.surfaceNormal.clone().normalize()
            : new THREE.Vector3(0, 1, 0);

        const displayPts = this.points.map((p) => p.clone().addScaledVector(n, 0.025));
        const livePts = [...displayPts];
        if (this.hoverPoint && !this.isFreehandDragging && !this.modalEl) {
            livePts.push(this.hoverPoint.clone().addScaledVector(n, 0.025));
        }

        // Vertex dots (for polygon & polyline)
        if (this.drawMode !== 'freehand') {
            const dotGeom = new THREE.SphereGeometry(0.08, 12, 12);
            displayPts.forEach((p, idx) => {
                const mat = new THREE.MeshBasicMaterial({
                    color: idx === 0 ? 0x10b981 : 0xf97316,
                    depthTest: false
                });
                const dot = new THREE.Mesh(dotGeom, mat);
                dot.position.copy(p);
                dot.renderOrder = 220;
                dot.userData = { isHelper: true };
                dot.raycast = () => {};
                this.previewGroup.add(dot);
            });
        }

        // Perimeter / polyline stroke
        if (livePts.length >= 2) {
            const strokePts = (this.drawMode !== 'polyline' && livePts.length >= 3)
                ? [...livePts, livePts[0]]
                : livePts;
            const lineGeom = new THREE.BufferGeometry().setFromPoints(strokePts);
            const lineMat = new THREE.LineBasicMaterial({ color: 0xef4444, depthTest: false });
            const line = new THREE.Line(lineGeom, lineMat);
            line.renderOrder = 215;
            line.userData = { isHelper: true };
            line.raycast = () => {};
            this.previewGroup.add(line);
        }

        // Translucent fill preview for polygon / freehand when >=3 points
        if (this.drawMode !== 'polyline' && livePts.length >= 3) {
            const rawPtsForFill = this.hoverPoint && !this.isFreehandDragging && !this.modalEl
                ? [...this.points, this.hoverPoint]
                : this.points;
            const metrics = computePolygonMetrics3D(rawPtsForFill, n);
            try {
                const faces = THREE.ShapeUtils.triangulateShape(metrics.contour2D, []);
                if (faces && faces.length > 0) {
                    const positions: number[] = [];
                    for (const [i0, i1, i2] of faces) {
                        for (const idx of [i0, i1, i2]) {
                            const p = livePts[idx];
                            positions.push(p.x, p.y, p.z);
                        }
                    }
                    const geom = new THREE.BufferGeometry();
                    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
                    const mat = new THREE.MeshBasicMaterial({
                        color: 0x10b981,
                        transparent: true,
                        opacity: 0.35,
                        side: THREE.DoubleSide,
                        depthWrite: false
                    });
                    const mesh = new THREE.Mesh(geom, mat);
                    mesh.renderOrder = 210;
                    mesh.userData = { isHelper: true };
                    mesh.raycast = () => {};
                    this.previewGroup.add(mesh);
                }
            } catch { /* live self-intersection preview ignored safely */ }
        }

        this.bridge.requestRender(500);
    }

    private clearPreview() {
        this.disposeGroupChildren(this.previewGroup);
    }

    private disposeGroupChildren(group: THREE.Group) {
        while (group.children.length > 0) {
            const child = group.children[0];
            group.remove(child);
            child.traverse((obj: any) => {
                if (obj.geometry && typeof obj.geometry.dispose === 'function') {
                    obj.geometry.dispose();
                }
                if (obj.material) {
                    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    mats.forEach((m: any) => {
                        // Do not dispose shared cached hatch textures
                        if (m.map && !Array.from(hatchTextureCache.values()).includes(m.map)) {
                            m.map.dispose();
                        }
                        if (typeof m.dispose === 'function') m.dispose();
                    });
                }
            });
        }
    }

    private renderHud() {
        if (!this.hudEl) {
            this.hudEl = document.createElement('div');
            this.hudEl.id = 'partial-progress-hud';
            this.hudEl.style.cssText = `
                position: fixed; top: 68px; left: 50%; transform: translateX(-50%);
                z-index: 9500; background: rgba(15, 23, 42, 0.94); color: #f8fafc;
                border: 1px solid rgba(16, 185, 129, 0.55); border-radius: 12px;
                padding: 10px 14px; box-shadow: 0 12px 32px rgba(0,0,0,0.35);
                font-family: system-ui, -apple-system, sans-serif; font-size: 12px;
                display: flex; flex-direction: column; gap: 8px; min-width: 470px; max-width: 92vw;
                backdrop-filter: blur(8px);
            `;
            document.body.appendChild(this.hudEl);
        }

        const existingRatio = this.targetElement ? this.bridge.getExistingRatioForElement(this.targetElement) : 0;
        const livePts = this.points.length >= 2 ? this.points : [];
        const q = computePartialQuantities(this.drawMode, livePts, this.surfaceNormal, this.targetElement, existingRatio);
        const pct = Math.round(q.ratio * 1000) / 10;

        const elLabel = this.targetElement
            ? `<strong>${this.targetElement.classification}</strong> · ${this.targetElement.name} (ID ${this.targetElement.expressID})`
            : `<span style="color:#fbbf24;">Haz clic sobre la superficie del elemento 3D a fundir/avanzar</span>`;

        const hint = this.drawMode === 'polygon'
            ? 'Clic izquierdo con snaps en vértices/bordes · Doble clic, Enter o clic en el punto verde inicial para cerrar'
            : this.drawMode === 'freehand'
                ? 'Mantén clic izquierdo y arrastra a mano alzada sobre la superficie · Suelta para confirmar'
                : 'Clic izquierdo con snaps a lo largo del tramo (viga/muro/tubería) · Doble clic o Enter para finalizar';

        const btnStyle = (active: boolean) => `
            padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;
            border: 1px solid ${active ? '#10b981' : 'rgba(148,163,184,0.35)'};
            background: ${active ? '#10b981' : 'rgba(30,41,59,0.9)'};
            color: ${active ? '#022c22' : '#e2e8f0'};
        `;

        this.hudEl.innerHTML = `
            <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
                <div style="display:flex; align-items:center; gap:8px;">
                    <span style="display:inline-flex; align-items:center; gap:5px; background:rgba(16,185,129,0.2); color:#34d399; padding:3px 8px; border-radius:999px; font-weight:800; font-size:10px; letter-spacing:0.4px; text-transform:uppercase;">
                        <i class="fa-solid fa-draw-polygon"></i> Avance Parcial
                    </span>
                    <span style="font-size:11px; color:#cbd5e1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:340px;">${elLabel}</span>
                </div>
                <div style="display:flex; gap:5px;">
                    <button type="button" data-pp-mode="polygon" style="${btnStyle(this.drawMode === 'polygon')}" title="Dibujar polígono clic a clic con snaps"><i class="fa-solid fa-draw-polygon"></i> Polígono + Snaps</button>
                    <button type="button" data-pp-mode="freehand" style="${btnStyle(this.drawMode === 'freehand')}" title="Dibujar a mano alzada arrastrando sobre la superficie"><i class="fa-solid fa-pen-nib"></i> Mano alzada</button>
                    <button type="button" data-pp-mode="polyline" style="${btnStyle(this.drawMode === 'polyline')}" title="Medir tramo lineal parcial (vigas, muros, tuberías)"><i class="fa-solid fa-ruler"></i> Tramo</button>
                </div>
            </div>
            <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; border-top:1px solid rgba(148,163,184,0.2); padding-top:7px;">
                <div style="font-size:11px; color:#94a3b8;">${hint}</div>
                <div style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
                    <span style="font-family:monospace; font-size:11px; color:#34d399; font-weight:700;">
                        Pts: ${this.points.length}${this.drawMode === 'polyline'
                            ? ` · Long: ${q.length.toFixed(2)} m`
                            : ` · Área: ${q.area.toFixed(2)} m²`}${q.volume > 0 ? ` · Vol: ${q.volume.toFixed(2)} m³` : ''}${pct > 0 ? ` (${pct}%)` : ''}
                    </span>
                    <button type="button" id="pp-btn-undo" style="padding:4px 8px; border-radius:6px; border:1px solid rgba(148,163,184,0.35); background:#1e293b; color:#e2e8f0; cursor:pointer; font-size:11px;" title="Deshacer último punto (Ctrl+Z)"><i class="fa-solid fa-rotate-left"></i></button>
                    <button type="button" id="pp-btn-finish" style="padding:4px 10px; border-radius:6px; border:none; background:#10b981; color:#022c22; font-weight:800; cursor:pointer; font-size:11px;"><i class="fa-solid fa-check"></i> Finalizar</button>
                    <button type="button" id="pp-btn-cancel" style="padding:4px 9px; border-radius:6px; border:1px solid rgba(239,68,68,0.5); background:rgba(239,68,68,0.18); color:#fca5a5; font-weight:700; cursor:pointer; font-size:11px;">Cancelar</button>
                </div>
            </div>
        `;

        this.hudEl.querySelectorAll('[data-pp-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const m = btn.getAttribute('data-pp-mode') as PartialDrawMode;
                if (m) this.setDrawMode(m);
            });
        });
        this.hudEl.querySelector('#pp-btn-undo')?.addEventListener('click', () => this.undoPoint());
        this.hudEl.querySelector('#pp-btn-finish')?.addEventListener('click', () => this.finishCurrentShape());
        this.hudEl.querySelector('#pp-btn-cancel')?.addEventListener('click', () => this.stopDrawing());
    }

    private removeHud() {
        if (this.hudEl) {
            this.hudEl.remove();
            this.hudEl = null;
        }
    }

    private openConfirmModal() {
        this.removeModal();

        const candidates = this.bridge.getCandidateElements ? this.bridge.getCandidateElements() : [];
        let el: PartialElementInfo | null = this.targetElement;
        if (!el && candidates.length === 1) {
            el = candidates[0];
            this.targetElement = el;
        }
        const todayIso = new Date().toISOString().slice(0, 10);

        const overlay = document.createElement('div');
        overlay.id = 'partial-progress-modal';
        overlay.style.cssText = `
            position: fixed; inset: 0; z-index: 9800; background: rgba(15, 23, 42, 0.55);
            display: flex; align-items: center; justify-content: center; backdrop-filter: blur(3px);
            font-family: system-ui, -apple-system, sans-serif;
        `;

        const inpStyle = 'width:100%; min-width:0; box-sizing:border-box; padding:6px 7px; border:1px solid #cbd5e1; border-radius:6px; font-family:monospace; font-size:12px; color:#0f172a;';

        const buildElementSummaryHtml = (curEl: PartialElementInfo | null, qRes: ReturnType<typeof computePartialQuantities>, usedRatio: number) => {
            const usedPct = Math.round(usedRatio * 1000) / 10;
            const availPct = Math.max(0, Math.round((1 - usedRatio) * 1000) / 10);
            if (!curEl) {
                return `<div style="background:#fef3c7; border:1px solid #f59e0b; border-radius:8px; padding:8px 10px; font-size:11px; color:#92400e;">
                    No se detectó automáticamente un elemento bajo el trazo. Elige el elemento destino en el selector de abajo para asociar este avance parcial.
                </div>`;
            }
            return `<div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px; font-size:11px; color:#334155;">
                <div style="font-weight:700; color:#0f172a;">${curEl.classification} · ${curEl.name} <span style="color:#64748b; font-weight:500;">(ID ${curEl.expressID})</span></div>
                <div style="margin-top:3px; display:flex; flex-wrap:wrap; gap:12px; color:#475569; font-family:monospace;">
                    <span>Total Área: <b>${curEl.area.toFixed(2)} m²</b></span>
                    <span>Vol: <b>${curEl.volume.toFixed(3)} m³</b></span>
                    <span>Long: <b>${curEl.length.toFixed(2)} m</b></span>
                </div>
                ${usedPct > 0 ? `<div style="margin-top:4px; color:#0369a1; font-weight:600;">Avance previo en este elemento: ${usedPct}% · Disponible: ${availPct}%</div>` : ''}
                ${qRes.capped ? `<div style="margin-top:3px; color:#b45309; font-weight:600;"><i class="fa-solid fa-circle-info"></i> El contorno dibujado (${this.drawMode === 'polyline' ? qRes.rawLength.toFixed(2) + ' m' : qRes.rawArea.toFixed(2) + ' m²'}) se ajustó al saldo disponible del elemento. Puedes editarlo abajo.</div>` : ''}
            </div>`;
        };

        const existingRatioInit = el ? this.bridge.getExistingRatioForElement(el) : 0;
        let q = computePartialQuantities(this.drawMode, this.points, this.surfaceNormal, el, existingRatioInit);
        const pctInit = Math.round(q.ratio * 1000) / 10;

        const selectorOptions = candidates.length > 0
            ? `<label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569;">
                Elemento BIM asociado
                <select id="pp-inp-element" style="width:100%; min-width:0; box-sizing:border-box; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:11px; color:#0f172a;">
                    <option value="">-- Seleccionar elemento --</option>
                    ${candidates.map((c) => `<option value="${c.id}" ${el && el.id === c.id ? 'selected' : ''}>${c.classification} · ${c.name} (ID ${c.expressID}) · ${c.area > 0 ? c.area.toFixed(2) + ' m²' : c.length.toFixed(2) + ' m'}</option>`).join('')}
                </select>
            </label>`
            : '';

        overlay.innerHTML = `
            <div style="background:#ffffff; color:#0f172a; border-radius:12px; width:490px; max-width:95vw; box-shadow:0 20px 50px rgba(0,0,0,0.3); overflow:hidden; box-sizing:border-box;">
                <div style="padding:12px 16px; background:#0f172a; color:#fff; display:flex; align-items:center; justify-content:space-between;">
                    <div style="font-weight:800; font-size:13px; display:flex; align-items:center; gap:8px;">
                        <i class="fa-solid fa-draw-polygon" style="color:#10b981;"></i> Registrar Avance Parcial
                    </div>
                    <button type="button" id="pp-modal-close" style="background:none; border:none; color:#94a3b8; font-size:16px; cursor:pointer;">&times;</button>
                </div>
                <div style="padding:14px 16px; display:flex; flex-direction:column; gap:10px; font-size:12px; box-sizing:border-box;">
                    <div id="pp-el-summary">${buildElementSummaryHtml(el, q, existingRatioInit)}</div>
                    ${(!el || candidates.length > 1) ? selectorOptions : ''}
                    <div style="display:grid; grid-template-columns: minmax(0,1fr) 145px; gap:8px;">
                        <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569; min-width:0;">
                            Nombre del corte / fundida
                            <input type="text" id="pp-inp-label" value="Corte parcial ${todayIso}" style="width:100%; min-width:0; box-sizing:border-box; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; color:#0f172a;" />
                        </label>
                        <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569; min-width:0;">
                            Fecha de corte
                            <input type="date" id="pp-inp-date" value="${todayIso}" style="width:100%; min-width:0; box-sizing:border-box; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; color:#0f172a;" />
                        </label>
                    </div>
                    <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569;">
                        Estado del corte parcial
                        <select id="pp-inp-status" style="width:100%; min-width:0; box-sizing:border-box; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; font-weight:700; color:#0f172a;">
                            <option value="APROBADO" selected>APROBADO (Ejecutado)</option>
                            <option value="EN PROGRESO">EN PROGRESO</option>
                            <option value="PARA INSPECCIÓN">PARA INSPECCIÓN</option>
                            <option value="CERRADO">CERRADO</option>
                            <option value="RECHAZADO">RECHAZADO</option>
                        </select>
                    </label>
                    <div style="display:grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap:8px;">
                        <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569; min-width:0;">
                            % Elemento
                            <input type="number" step="0.1" min="0" max="100" id="pp-inp-pct" value="${pctInit}" style="${inpStyle} font-weight:700;" />
                        </label>
                        <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569; min-width:0;">
                            Área (m²)
                            <input type="number" step="0.01" min="0" id="pp-inp-area" value="${q.area.toFixed(2)}" style="${inpStyle}" />
                        </label>
                        <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569; min-width:0;">
                            Volumen (m³)
                            <input type="number" step="0.001" min="0" id="pp-inp-vol" value="${q.volume.toFixed(3)}" style="${inpStyle}" />
                        </label>
                        <label style="display:flex; flex-direction:column; gap:3px; font-weight:600; font-size:11px; color:#475569; min-width:0;">
                            Longitud (m)
                            <input type="number" step="0.01" min="0" id="pp-inp-len" value="${q.length.toFixed(2)}" style="${inpStyle}" />
                        </label>
                    </div>
                </div>
                <div style="padding:10px 16px; background:#f8fafc; border-top:1px solid #e2e8f0; display:flex; justify-content:flex-end; gap:8px;">
                    <button type="button" id="pp-modal-cancel" style="padding:6px 12px; border:1px solid #cbd5e1; background:#fff; color:#334155; border-radius:6px; font-weight:600; cursor:pointer; font-size:12px;">Seguir dibujando</button>
                    <button type="button" id="pp-modal-save" ${!el ? 'disabled' : ''} style="padding:6px 14px; border:none; background:${el ? '#10b981' : '#94a3b8'}; color:#fff; border-radius:6px; font-weight:700; cursor:${el ? 'pointer' : 'not-allowed'}; font-size:12px;">
                        <i class="fa-solid fa-floppy-disk"></i> Guardar Avance Parcial
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        this.modalEl = overlay;

        const pctInput = overlay.querySelector('#pp-inp-pct') as HTMLInputElement;
        const areaInput = overlay.querySelector('#pp-inp-area') as HTMLInputElement;
        const volInput = overlay.querySelector('#pp-inp-vol') as HTMLInputElement;
        const lenInput = overlay.querySelector('#pp-inp-len') as HTMLInputElement;
        const elSelect = overlay.querySelector('#pp-inp-element') as HTMLSelectElement | null;
        const summaryBox = overlay.querySelector('#pp-el-summary') as HTMLElement | null;
        const saveBtn = overlay.querySelector('#pp-modal-save') as HTMLButtonElement | null;

        elSelect?.addEventListener('change', () => {
            const chosenId = elSelect.value;
            el = candidates.find((c) => c.id === chosenId) || null;
            this.targetElement = el;
            const used = el ? this.bridge.getExistingRatioForElement(el) : 0;
            q = computePartialQuantities(this.drawMode, this.points, this.surfaceNormal, el, used);
            if (summaryBox) summaryBox.innerHTML = buildElementSummaryHtml(el, q, used);
            pctInput.value = (Math.round(q.ratio * 1000) / 10).toString();
            areaInput.value = q.area.toFixed(2);
            volInput.value = q.volume.toFixed(3);
            lenInput.value = q.length.toFixed(2);
            if (saveBtn) {
                saveBtn.disabled = !el;
                saveBtn.style.background = el ? '#10b981' : '#94a3b8';
                saveBtn.style.cursor = el ? 'pointer' : 'not-allowed';
            }
        });

        // Reactive link: editing % updates area/vol/len; editing area updates % and vol proportionally
        pctInput?.addEventListener('input', () => {
            if (!el) return;
            const p = Math.max(0, Math.min(100, parseFloat(pctInput.value) || 0)) / 100;
            if (el.area > 0) areaInput.value = (el.area * p).toFixed(2);
            if (el.volume > 0) volInput.value = (el.volume * p).toFixed(3);
            if (el.length > 0) lenInput.value = (el.length * p).toFixed(2);
        });

        areaInput?.addEventListener('input', () => {
            if (!el || el.area <= 0) return;
            const a = Math.max(0, parseFloat(areaInput.value) || 0);
            const r = Math.min(1, a / el.area);
            pctInput.value = (Math.round(r * 1000) / 10).toString();
            if (el.volume > 0) volInput.value = (el.volume * r).toFixed(3);
            if (el.length > 0) lenInput.value = (el.length * r).toFixed(2);
        });

        lenInput?.addEventListener('input', () => {
            if (!el || el.length <= 0 || this.drawMode !== 'polyline') return;
            const l = Math.max(0, parseFloat(lenInput.value) || 0);
            const r = Math.min(1, l / el.length);
            pctInput.value = (Math.round(r * 1000) / 10).toString();
            if (el.area > 0) areaInput.value = (el.area * r).toFixed(2);
            if (el.volume > 0) volInput.value = (el.volume * r).toFixed(3);
        });

        const closeAndResume = () => {
            this.removeModal();
            this.rebuildPreview();
        };
        overlay.querySelector('#pp-modal-close')?.addEventListener('click', closeAndResume);
        overlay.querySelector('#pp-modal-cancel')?.addEventListener('click', closeAndResume);

        overlay.querySelector('#pp-modal-save')?.addEventListener('click', () => {
            if (!el) return;
            const label = ((overlay.querySelector('#pp-inp-label') as HTMLInputElement)?.value || '').trim() || `Corte parcial ${todayIso}`;
            const date = ((overlay.querySelector('#pp-inp-date') as HTMLInputElement)?.value || '').trim() || todayIso;
            const status = ((overlay.querySelector('#pp-inp-status') as HTMLSelectElement)?.value || 'APROBADO') as ConstructionStatus;
            const area = Math.max(0, parseFloat(areaInput.value) || 0);
            const volume = Math.max(0, parseFloat(volInput.value) || 0);
            const length = Math.max(0, parseFloat(lenInput.value) || 0);
            const ratio = Math.max(0, Math.min(1, (parseFloat(pctInput.value) || 0) / 100));

            const record: PartialProgressRecord = {
                id: `pp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                elementKeys: Array.from(new Set(el.candidateKeys || [el.id])),
                elementId: el.id,
                expressID: el.expressID,
                modelUUID: el.modelUUID,
                elementName: el.name,
                classification: el.classification,
                level: el.level,
                status,
                label,
                date,
                at: `${date}T12:00:00.000Z`,
                drawMode: this.drawMode,
                points: this.points.map((p) => [p.x, p.y, p.z]),
                normal: [q.normal.x, q.normal.y, q.normal.z],
                area,
                volume,
                length,
                ratio
            };

            this.bridge.onSaveRecord(record);
            this.stopDrawing();
        });
    }

    private removeModal() {
        if (this.modalEl) {
            this.modalEl.remove();
            this.modalEl = null;
        }
    }
}
