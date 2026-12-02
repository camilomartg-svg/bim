import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import * as OBF from '@thatopen/components-front';

export type AnnotationType = 'cloud' | 'rect' | 'circle' | 'line' | 'freehand' | 'none';

export interface AnnotationData {
    id: string;
    type: 'cloud' | 'rect' | 'circle' | 'line' | 'freehand';
    color: string;
    comment?: string;
    points3D: { x: number; y: number; z: number }[];
    center3D: { x: number; y: number; z: number };
    planeNormal: { x: number; y: number; z: number };
    createdAt: number;
}

interface PlaneBasis {
    origin: THREE.Vector3;
    normal: THREE.Vector3;
    u: THREE.Vector3;
    v: THREE.Vector3;
}

interface ActiveDrawingState {
    type: AnnotationType;
    plane: PlaneBasis;
    startPoint3D: THREE.Vector3;
    currentPoint3D: THREE.Vector3;
    stroke2DPoints: THREE.Vector2[];
    previewObject: THREE.Object3D | null;
    startPointerPos: { x: number; y: number };
}

interface AnnotationRecord {
    data: AnnotationData;
    object3D: THREE.Object3D;
    labelElement?: HTMLElement | null;
}

export class AnnotationManager {
    private world: any;
    private components: any;
    private container: HTMLElement;
    
    public activeTool: AnnotationType = 'none';
    public currentColor: string = '#e53e3e'; // Default red
    
    private annotations: Map<string, AnnotationRecord> = new Map();
    private annotationGroup: THREE.Group;
    
    private isDrawing = false;
    private drawingState: ActiveDrawingState | null = null;
    private tempPlane = new THREE.Plane();
    
    private onCameraUpdateBound: () => void;
    private pointerDownBound: (e: PointerEvent) => void;
    private pointerMoveBound: (e: PointerEvent) => void;
    private pointerUpBound: (e: PointerEvent) => void;

    private onToolChangeCallback?: (tool: AnnotationType) => void;
    private lastFinishedTime: number = 0;

    private clickCaptureBound: (e: MouseEvent) => void;

    constructor(world: any, components: any, container: HTMLElement) {
        this.world = world;
        this.components = components;
        this.container = container;

        this.annotationGroup = new THREE.Group();
        this.annotationGroup.name = 'Nora_3D_Annotations';
        if (this.world && this.world.scene && this.world.scene.three) {
            this.world.scene.three.add(this.annotationGroup);
        }

        this.onCameraUpdateBound = this.updateLabels.bind(this);
        this.pointerDownBound = this.onPointerDown.bind(this);
        this.pointerMoveBound = this.onPointerMove.bind(this);
        this.pointerUpBound = this.onPointerUp.bind(this);
        this.clickCaptureBound = (e: MouseEvent) => {
            if (this.activeTool !== 'none') {
                const target = e.target as HTMLElement;
                if (!target.closest('.annotation-cloud-badge') &&
                    !target.closest('.nora-annotation-dialog') &&
                    !target.closest('.top-controls') &&
                    !target.closest('button')) {
                    e.stopPropagation();
                    e.preventDefault();
                }
            }
        };

        this.setupEventListeners();
    }

    public onToolChange(cb: (tool: AnnotationType) => void) {
        this.onToolChangeCallback = cb;
    }

    public setTool(tool: AnnotationType) {
        console.log(`[Annotations] Setting tool from ${this.activeTool} to ${tool}`);
        if (this.activeTool === tool) {
            this.activeTool = 'none';
        } else {
            this.activeTool = tool;
        }

        if (this.isDrawing) {
            this.cancelDrawing();
        }

        // Toggle ThatOpen Highlighter so elements aren't selected while annotations are active
        try {
            const highlighter = this.components.get(OBF.Highlighter);
            if (highlighter) {
                if (this.activeTool !== 'none') {
                    highlighter.enabled = false;
                    highlighter.clear('select');
                    highlighter.clear('hover');
                } else {
                    highlighter.enabled = true;
                }
            }
        } catch (e) {
            console.warn('[Annotations] Error toggling highlighter:', e);
        }

        if (this.onToolChangeCallback) {
            this.onToolChangeCallback(this.activeTool);
        }

        // Change cursor
        if (this.activeTool !== 'none') {
            this.container.style.cursor = 'crosshair';
        } else {
            this.container.style.cursor = '';
        }
    }

    public setColor(color: string) {
        this.currentColor = color;
    }

    private setupEventListeners() {
        this.container.addEventListener('pointerdown', this.pointerDownBound);
        window.addEventListener('pointermove', this.pointerMoveBound);
        window.addEventListener('pointerup', this.pointerUpBound);
        this.container.addEventListener('click', this.clickCaptureBound, true);

        if (this.world.camera && this.world.camera.controls) {
            this.world.camera.controls.addEventListener('update', this.onCameraUpdateBound);
        }

        window.addEventListener('resize', this.onCameraUpdateBound);

        // Cancel on Escape or right-click
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isDrawing) {
                this.cancelDrawing();
            }
        });

        this.container.addEventListener('contextmenu', (e) => {
            if (this.isDrawing) {
                e.preventDefault();
                this.cancelDrawing();
            }
        });
    }

    public destroy() {
        this.container.removeEventListener('pointerdown', this.pointerDownBound);
        window.removeEventListener('pointermove', this.pointerMoveBound);
        window.removeEventListener('pointerup', this.pointerUpBound);
        this.container.removeEventListener('click', this.clickCaptureBound, true);

        if (this.world.camera && this.world.camera.controls) {
            this.world.camera.controls.removeEventListener('update', this.onCameraUpdateBound);
        }
        window.removeEventListener('resize', this.onCameraUpdateBound);

        this.clear();
        if (this.world?.scene?.three) {
            this.world.scene.three.remove(this.annotationGroup);
        }
    }

    // --- Raycasting & Face Detection ---
    private async raycastSurface(event: { clientX: number; clientY: number }): Promise<{ point: THREE.Vector3; normal: THREE.Vector3 } | null> {
        if (!this.world || !this.world.camera || !this.world.camera.three) return null;

        // 1. Try SimpleRaycaster from ThatOpen (handles Fragments and instanced geometries)
        try {
            const raycasters = this.components.get(OBC.Raycasters);
            const simpleRaycaster = raycasters.get(this.world);
            if (simpleRaycaster) {
                const res = await simpleRaycaster.castRay();
                if (res && res.point) {
                    let normal = new THREE.Vector3(0, 1, 0);
                    if (res.face && res.face.normal) {
                        normal.copy(res.face.normal);
                        if (res.object) {
                            if ((res.object as any).isInstancedMesh && typeof res.instanceId === 'number') {
                                const instMesh = res.object as THREE.InstancedMesh;
                                const instMatrix = new THREE.Matrix4();
                                instMesh.getMatrixAt(res.instanceId, instMatrix);
                                const worldMatrix = new THREE.Matrix4().multiplyMatrices(instMesh.matrixWorld, instMatrix);
                                const normalMatrix = new THREE.Matrix3().getNormalMatrix(worldMatrix);
                                normal.applyMatrix3(normalMatrix).normalize();
                            } else {
                                const normalMatrix = new THREE.Matrix3().getNormalMatrix(res.object.matrixWorld);
                                normal.applyMatrix3(normalMatrix).normalize();
                            }
                        }
                    } else if (res.normal) {
                        normal.copy(res.normal);
                    }
                    const toCam = (this.world.camera.three as THREE.Camera).position.clone().sub(res.point).normalize();
                    if (normal.dot(toCam) < 0) {
                        normal.negate();
                    }
                    return { point: res.point.clone(), normal };
                }
            }
        } catch (e) {
            console.warn('[Annotations] Error in SimpleRaycaster:', e);
        }

        // 2. Direct Three.js Raycaster fallback
        try {
            const camera = this.world.camera.three as THREE.Camera;
            const rect = this.container.getBoundingClientRect();
            const mouseX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            const mouseY = -((event.clientY - rect.top) / rect.height) * 2 + 1;

            const raycaster = new THREE.Raycaster();
            raycaster.setFromCamera(new THREE.Vector2(mouseX, mouseY), camera);

            const meshes: THREE.Mesh[] = [];
            if (this.world.meshes && this.world.meshes instanceof Set) {
                meshes.push(...Array.from(this.world.meshes as Set<THREE.Mesh>));
            } else if (this.components.meshes && Array.isArray(this.components.meshes)) {
                meshes.push(...this.components.meshes);
            }

            if (meshes.length === 0) {
                this.world.scene.three.traverse((child: any) => {
                    if (child.isMesh && child.visible && child !== this.annotationGroup && !child.userData?.isHelper) {
                        meshes.push(child);
                    }
                });
            }

            const intersects = raycaster.intersectObjects(meshes, true);
            if (intersects.length > 0 && intersects[0].point) {
                const hit = intersects[0];
                let normal = new THREE.Vector3(0, 1, 0);
                if (hit.face && hit.face.normal) {
                    normal.copy(hit.face.normal);
                    const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
                    normal.applyMatrix3(normalMatrix).normalize();
                }
                const toCam = camera.position.clone().sub(hit.point).normalize();
                if (normal.dot(toCam) < 0) {
                    normal.negate();
                }
                return { point: hit.point.clone(), normal };
            }
        } catch (e) {
            console.warn('[Annotations] Error in Fallback Raycaster:', e);
        }

        return null;
    }

    // --- Orthonormal Basis on Plane ---
    private createPlaneBasis(origin: THREE.Vector3, normal: THREE.Vector3): PlaneBasis {
        const n = normal.clone().normalize();
        let u: THREE.Vector3;
        if (Math.abs(n.dot(new THREE.Vector3(0, 1, 0))) < 0.9) {
            u = new THREE.Vector3().crossVectors(n, new THREE.Vector3(0, 1, 0)).normalize();
        } else {
            u = new THREE.Vector3().crossVectors(n, new THREE.Vector3(1, 0, 0)).normalize();
        }
        const v = new THREE.Vector3().crossVectors(n, u).normalize();

        // Offset origin slightly along normal to prevent z-fighting (8mm)
        const offsetOrigin = origin.clone().addScaledVector(n, 0.008);

        return { origin: offsetOrigin, normal: n, u, v };
    }

    private projectPointToPlane2D(point3D: THREE.Vector3, plane: PlaneBasis): THREE.Vector2 {
        const diff = point3D.clone().sub(plane.origin);
        return new THREE.Vector2(diff.dot(plane.u), diff.dot(plane.v));
    }

    private unproject2DToPlane3D(point2D: THREE.Vector2, plane: PlaneBasis): THREE.Vector3 {
        return plane.origin.clone()
            .addScaledVector(plane.u, point2D.x)
            .addScaledVector(plane.v, point2D.y);
    }

    // --- Pointer Events ---
    private async onPointerDown(event: PointerEvent) {
        if (this.activeTool === 'none') return;
        if (event.button !== 0 && event.button !== undefined) return;

        // Skip if clicking UI elements
        const target = event.target as HTMLElement;
        if (target.closest('button') || target.closest('.top-bar') || target.closest('.sidebar') || target.closest('.nora-annotation-dialog') || target.closest('.annotation-cloud-badge')) {
            return;
        }

        // Always prevent selection and propagation while tool is active
        event.stopPropagation();

        // Prevent accidental re-trigger immediately after finishing previous drawing (release cleanly)
        if (Date.now() - this.lastFinishedTime < 350) {
            return;
        }

        // If already drawing (in click-to-start, click-to-finish mode): second click FINISHES and releases
        if (this.isDrawing && this.drawingState) {
            this.finishDrawing();
            return;
        }

        const hit = await this.raycastSurface(event);
        if (!hit) {
            console.log('[Annotations] Pointer down: No 3D surface hit');
            return;
        }

        console.log('[Annotations] Surface detected at:', hit.point, 'Normal:', hit.normal);

        const plane = this.createPlaneBasis(hit.point, hit.normal);
        this.tempPlane.setFromNormalAndCoplanarPoint(plane.normal, plane.origin);

        this.isDrawing = true;
        this.drawingState = {
            type: this.activeTool,
            plane,
            startPoint3D: plane.origin.clone(),
            currentPoint3D: plane.origin.clone(),
            stroke2DPoints: [new THREE.Vector2(0, 0)],
            previewObject: null,
            startPointerPos: { x: event.clientX, y: event.clientY }
        };

        // Disable camera controls during draw
        if (this.world?.camera?.controls) {
            this.world.camera.controls.enabled = false;
        }
    }

    private onPointerMove(event: PointerEvent) {
        if (!this.isDrawing || !this.drawingState) return;
        event.stopPropagation();

        const camera = this.world.camera.three as THREE.Camera;
        const rect = this.container.getBoundingClientRect();
        const mouseX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const mouseY = -((event.clientY - rect.top) / rect.height) * 2 + 1;

        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(new THREE.Vector2(mouseX, mouseY), camera);

        const planeIntersection = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(this.tempPlane, planeIntersection)) {
            return;
        }

        this.drawingState.currentPoint3D.copy(planeIntersection);
        const p2D = this.projectPointToPlane2D(planeIntersection, this.drawingState.plane);

        if (this.drawingState.type === 'freehand') {
            const last = this.drawingState.stroke2DPoints[this.drawingState.stroke2DPoints.length - 1];
            if (!last || last.distanceTo(p2D) > 0.03) {
                this.drawingState.stroke2DPoints.push(p2D);
            }
        }

        this.updatePreviewObject();
    }

    private onPointerUp(event: PointerEvent) {
        if (!this.isDrawing || !this.drawingState) return;
        event.stopPropagation();

        const distMoved = Math.hypot(
            event.clientX - this.drawingState.startPointerPos.x,
            event.clientY - this.drawingState.startPointerPos.y
        );

        // If user dragged (> 10px), finish on mouseup. If small click and not freehand, allow 2nd click to finish.
        if (distMoved > 10 || this.drawingState.type === 'freehand') {
            this.finishDrawing();
        }
    }

    private finishDrawing() {
        if (!this.isDrawing || !this.drawingState) return;

        this.lastFinishedTime = Date.now();

        // Restore camera controls
        if (this.world?.camera?.controls) {
            this.world.camera.controls.enabled = true;
        }

        const state = this.drawingState;
        this.isDrawing = false;
        this.drawingState = null;

        // Remove preview object
        if (state.previewObject) {
            this.annotationGroup.remove(state.previewObject);
        }

        // Commit annotation if valid size
        const points2D = this.computeFinalPoints2D(state);
        if (points2D.length < 2) return;

        const points3D = points2D.map(p => this.unproject2DToPlane3D(p, state.plane));
        const center3D = this.computeCenter3D(points3D);

        const id = 'ann_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
        const data: AnnotationData = {
            id,
            type: state.type as any,
            color: this.currentColor,
            points3D: points3D.map(p => ({ x: p.x, y: p.y, z: p.z })),
            center3D: { x: center3D.x, y: center3D.y, z: center3D.z },
            planeNormal: { x: state.plane.normal.x, y: state.plane.normal.y, z: state.plane.normal.z },
            createdAt: Date.now()
        };

        const object3D = this.buildAnnotationObject3D(data, points3D, state.plane.normal);
        this.annotationGroup.add(object3D);

        const record: AnnotationRecord = {
            data,
            object3D
        };
        this.annotations.set(id, record);

        // For revision cloud: prompt for comment
        if (data.type === 'cloud') {
            this.promptComment(id);
        }
    }

    private cancelDrawing() {
        this.lastFinishedTime = Date.now();
        if (this.drawingState && this.drawingState.previewObject) {
            this.annotationGroup.remove(this.drawingState.previewObject);
        }
        this.isDrawing = false;
        this.drawingState = null;
        if (this.world?.camera?.controls) {
            this.world.camera.controls.enabled = true;
        }
    }

    // --- Geometry Construction ---
    private computeFinalPoints2D(state: ActiveDrawingState): THREE.Vector2[] {
        const cur2D = this.projectPointToPlane2D(state.currentPoint3D, state.plane);

        switch (state.type) {
            case 'line': {
                if (cur2D.length() < 0.05) return [];
                return [new THREE.Vector2(0, 0), cur2D];
            }
            case 'rect': {
                if (Math.abs(cur2D.x) < 0.05 || Math.abs(cur2D.y) < 0.05) return [];
                return [
                    new THREE.Vector2(0, 0),
                    new THREE.Vector2(cur2D.x, 0),
                    new THREE.Vector2(cur2D.x, cur2D.y),
                    new THREE.Vector2(0, cur2D.y),
                    new THREE.Vector2(0, 0)
                ];
            }
            case 'circle': {
                const radius = cur2D.length();
                if (radius < 0.05) return [];
                const segments = 48;
                const pts: THREE.Vector2[] = [];
                for (let i = 0; i <= segments; i++) {
                    const theta = (i / segments) * Math.PI * 2;
                    pts.push(new THREE.Vector2(Math.cos(theta) * radius, Math.sin(theta) * radius));
                }
                return pts;
            }
            case 'cloud': {
                return this.generateCloudPoints2D(new THREE.Vector2(0, 0), cur2D);
            }
            case 'freehand': {
                if (state.stroke2DPoints.length < 3) return [];
                return state.stroke2DPoints;
            }
            default:
                return [];
        }
    }

    private generateCloudPoints2D(p1: THREE.Vector2, p2: THREE.Vector2): THREE.Vector2[] {
        const minX = Math.min(p1.x, p2.x);
        const maxX = Math.max(p1.x, p2.x);
        const minY = Math.min(p1.y, p2.y);
        const maxY = Math.max(p1.y, p2.y);

        const width = maxX - minX;
        const height = maxY - minY;
        if (width < 0.08 || height < 0.08) return [];

        const corners = [
            new THREE.Vector2(minX, minY),
            new THREE.Vector2(maxX, minY),
            new THREE.Vector2(maxX, maxY),
            new THREE.Vector2(minX, maxY)
        ];

        const fullCloudPoints: THREE.Vector2[] = [];
        const approxArcLength = Math.max(0.2, Math.min(width, height) * 0.4);

        for (let side = 0; side < 4; side++) {
            const start = corners[side];
            const end = corners[(side + 1) % 4];
            const edgeVec = end.clone().sub(start);
            const edgeLen = edgeVec.length();

            const numArcs = Math.max(2, Math.round(edgeLen / approxArcLength));
            const stepLen = edgeLen / numArcs;
            const edgeDir = edgeVec.clone().normalize();
            const outNormal = new THREE.Vector2(edgeDir.y, -edgeDir.x);

            for (let i = 0; i < numArcs; i++) {
                const a = start.clone().addScaledVector(edgeDir, i * stepLen);
                const b = start.clone().addScaledVector(edgeDir, (i + 1) * stepLen);
                const bulgeDist = stepLen * 0.4;
                const mid = a.clone().add(b).multiplyScalar(0.5).addScaledVector(outNormal, bulgeDist);

                const arcSteps = 6;
                const startIndex = i === 0 && side === 0 ? 0 : 1;
                for (let s = startIndex; s <= arcSteps; s++) {
                    const t = s / arcSteps;
                    const oneMinusT = 1 - t;
                    const pt = new THREE.Vector2(
                        oneMinusT * oneMinusT * a.x + 2 * oneMinusT * t * mid.x + t * t * b.x,
                        oneMinusT * oneMinusT * a.y + 2 * oneMinusT * t * mid.y + t * t * b.y
                    );
                    fullCloudPoints.push(pt);
                }
            }
        }

        if (fullCloudPoints.length > 0) {
            fullCloudPoints.push(fullCloudPoints[0].clone());
        }

        return fullCloudPoints;
    }

    private updatePreviewObject() {
        if (!this.drawingState) return;

        if (this.drawingState.previewObject) {
            this.annotationGroup.remove(this.drawingState.previewObject);
            this.drawingState.previewObject = null;
        }

        const pts2D = this.computeFinalPoints2D(this.drawingState);
        if (pts2D.length < 2) return;

        const pts3D = pts2D.map(p => this.unproject2DToPlane3D(p, this.drawingState!.plane));

        const geom = new THREE.BufferGeometry().setFromPoints(pts3D);
        const mat = new THREE.LineBasicMaterial({
            color: new THREE.Color(this.currentColor),
            linewidth: 3,
            depthTest: false,
            transparent: true,
            opacity: 0.95
        });

        const line = (this.drawingState.type === 'line' || this.drawingState.type === 'freehand')
            ? new THREE.Line(geom, mat)
            : new THREE.LineLoop(geom, mat);
        line.renderOrder = 2500;

        this.drawingState.previewObject = line;
        this.annotationGroup.add(line);
    }

    private buildAnnotationObject3D(data: AnnotationData, points3D: THREE.Vector3[], normal: THREE.Vector3): THREE.Object3D {
        const group = new THREE.Group();
        group.userData = { annotationId: data.id };

        const geom = new THREE.BufferGeometry().setFromPoints(points3D);
        const lineMat = new THREE.LineBasicMaterial({
            color: new THREE.Color(data.color),
            linewidth: 3,
            depthTest: false,
            transparent: true,
            opacity: 0.95
        });

        const line = (data.type === 'line' || data.type === 'freehand')
            ? new THREE.Line(geom, lineMat)
            : new THREE.LineLoop(geom, lineMat);
        line.renderOrder = 2500;
        group.add(line);

        if (data.type === 'cloud' || data.type === 'rect' || data.type === 'circle') {
            try {
                const plane = this.createPlaneBasis(points3D[0], normal);
                const shape = new THREE.Shape();
                const p0 = this.projectPointToPlane2D(points3D[0], plane);
                shape.moveTo(p0.x, p0.y);
                for (let i = 1; i < points3D.length; i++) {
                    const pi = this.projectPointToPlane2D(points3D[i], plane);
                    shape.lineTo(pi.x, pi.y);
                }

                const shapeGeom = new THREE.ShapeGeometry(shape);
                const fillMat = new THREE.MeshBasicMaterial({
                    color: new THREE.Color(data.color),
                    transparent: true,
                    opacity: 0.16,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                    depthTest: false
                });

                const fillMesh = new THREE.Mesh(shapeGeom, fillMat);
                const m = new THREE.Matrix4().makeBasis(plane.u, plane.v, plane.normal);
                m.setPosition(plane.origin);
                fillMesh.applyMatrix4(m);
                fillMesh.renderOrder = 2490;
                group.add(fillMesh);
            } catch (err) {
                console.warn('[Annotations] Error creating fill mesh:', err);
            }
        }

        return group;
    }

    private computeCenter3D(points3D: THREE.Vector3[]): THREE.Vector3 {
        const center = new THREE.Vector3();
        if (points3D.length === 0) return center;
        points3D.forEach(p => center.add(p));
        center.divideScalar(points3D.length);
        return center;
    }

    // --- Floating Labels / Comments ---
    private createLabelElement(data: AnnotationData): HTMLElement {
        const badge = document.createElement('div');
        badge.className = 'annotation-cloud-badge';
        badge.dataset.id = data.id;
        badge.style.position = 'absolute';
        badge.style.zIndex = '1500';
        badge.style.transform = 'translate(-50%, -50%)';
        badge.style.pointerEvents = 'auto';

        const iconName = data.type === 'cloud' ? 'filter_drama' :
                         data.type === 'rect' ? 'crop_square' :
                         data.type === 'circle' ? 'radio_button_unchecked' :
                         data.type === 'line' ? 'horizontal_rule' : 'draw';

        const displayText = data.comment && data.comment.trim() ? data.comment.trim() : 'Comentario';

        badge.innerHTML = `
            <div class="annotation-badge-inner" style="
                display: flex;
                align-items: center;
                gap: 6px;
                padding: 4px 10px;
                background: rgba(20, 24, 33, 0.9);
                border: 1.5px solid ${data.color};
                border-radius: 20px;
                color: #ffffff;
                font-size: 12px;
                font-family: inherit;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
                backdrop-filter: blur(4px);
                cursor: pointer;
                transition: transform 0.15s ease, box-shadow 0.15s ease;
            ">
                <span class="material-symbols-outlined" style="font-size: 15px; color: ${data.color};">${iconName}</span>
                <span class="annotation-badge-text" style="max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500;">${displayText}</span>
                <button class="annotation-badge-delete" title="Eliminar anotación" style="
                    background: none;
                    border: none;
                    color: rgba(255,255,255,0.6);
                    cursor: pointer;
                    display: flex;
                    align-items: center;
                    padding: 0;
                    margin-left: 2px;
                ">
                    <span class="material-symbols-outlined" style="font-size: 14px;">close</span>
                </button>
            </div>
        `;

        const inner = badge.querySelector('.annotation-badge-inner') as HTMLElement;
        if (inner) {
            inner.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                if (target.closest('.annotation-badge-delete')) return;
                this.promptComment(data.id);
            });
        }

        const delBtn = badge.querySelector('.annotation-badge-delete') as HTMLElement;
        if (delBtn) {
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteAnnotation(data.id);
            });
        }

        this.container.appendChild(badge);
        return badge;
    }

    public updateLabels() {
        if (!this.world?.camera?.three) return;
        const camera = this.world.camera.three as THREE.Camera;
        const rect = this.container.getBoundingClientRect();

        this.annotations.forEach((rec) => {
            if (!rec.labelElement) return;

            const c = rec.data.center3D;
            const centerVec = new THREE.Vector3(c.x, c.y, c.z);
            const proj = centerVec.clone().project(camera);

            if (proj.z > 1 || proj.z < -1) {
                rec.labelElement.style.display = 'none';
                return;
            }

            const x = ((proj.x + 1) / 2) * rect.width;
            const y = ((-proj.y + 1) / 2) * rect.height;

            rec.labelElement.style.display = 'block';
            rec.labelElement.style.left = `${x}px`;
            rec.labelElement.style.top = `${y}px`;
        });
    }

    // --- Comment Dialog ---
    public promptComment(annotationId: string) {
        const record = this.annotations.get(annotationId);
        if (!record) return;

        const existing = document.getElementById('nora-annotation-comment-dialog');
        if (existing) existing.remove();

        const dialog = document.createElement('div');
        dialog.id = 'nora-annotation-comment-dialog';
        dialog.className = 'nora-annotation-dialog';
        dialog.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            width: 320px;
            background: #ffffff;
            border-radius: 12px;
            box-shadow: 0 12px 32px rgba(0,0,0,0.3);
            border: 1px solid rgba(0,0,0,0.1);
            z-index: 99999;
            overflow: hidden;
            font-family: inherit;
            animation: noraFadeIn 0.2s ease-out;
        `;

        dialog.innerHTML = `
            <div style="background: #1e293b; color: #fff; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span class="material-symbols-outlined" style="font-size: 18px; color: ${record.data.color};">filter_drama</span>
                    <span style="font-size: 14px; font-weight: 600;">Comentario de Anotación</span>
                </div>
                <button id="nora-ann-close" style="background:none; border:none; color:#cbd5e1; cursor:pointer; display:flex;">
                    <span class="material-symbols-outlined" style="font-size: 18px;">close</span>
                </button>
            </div>
            <div style="padding: 16px;">
                <textarea id="nora-ann-textarea" placeholder="Escribe aquí tu observación o comentario..." rows="3" style="
                    width: 100%;
                    box-sizing: border-box;
                    padding: 8px 10px;
                    border: 1px solid #cbd5e1;
                    border-radius: 8px;
                    font-size: 13px;
                    font-family: inherit;
                    resize: vertical;
                    outline: none;
                ">${record.data.comment || ''}</textarea>
                <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px;">
                    <button id="nora-ann-cancel" style="
                        padding: 6px 12px;
                        border-radius: 6px;
                        border: 1px solid #cbd5e1;
                        background: #f8fafc;
                        font-size: 13px;
                        cursor: pointer;
                    ">Cancelar</button>
                    <button id="nora-ann-save" style="
                        padding: 6px 14px;
                        border-radius: 6px;
                        border: none;
                        background: #0ea5e9;
                        color: #fff;
                        font-size: 13px;
                        font-weight: 600;
                        cursor: pointer;
                    ">Guardar</button>
                </div>
            </div>
        `;

        document.body.appendChild(dialog);

        const textarea = dialog.querySelector('#nora-ann-textarea') as HTMLTextAreaElement;
        textarea.focus();

        const closeDialog = () => dialog.remove();

        dialog.querySelector('#nora-ann-close')?.addEventListener('click', closeDialog);
        dialog.querySelector('#nora-ann-cancel')?.addEventListener('click', closeDialog);

        dialog.querySelector('#nora-ann-save')?.addEventListener('click', () => {
            const comment = textarea.value.trim();
            record.data.comment = comment;

            if (!record.labelElement) {
                record.labelElement = this.createLabelElement(record.data);
            } else {
                const textSpan = record.labelElement.querySelector('.annotation-badge-text');
                if (textSpan) textSpan.textContent = comment || 'Comentario';
            }
            this.updateLabels();
            closeDialog();
        });
    }

    // --- Deletion & Management ---
    public deleteAnnotation(id: string) {
        const record = this.annotations.get(id);
        if (!record) return;

        this.annotationGroup.remove(record.object3D);
        if (record.labelElement) {
            record.labelElement.remove();
        }
        this.annotations.delete(id);
    }

    public undo(): boolean {
        const keys = Array.from(this.annotations.keys());
        if (keys.length === 0) return false;
        const lastId = keys[keys.length - 1];
        this.deleteAnnotation(lastId);
        return true;
    }

    public clear() {
        this.annotations.forEach(record => {
            this.annotationGroup.remove(record.object3D);
            if (record.labelElement) {
                record.labelElement.remove();
            }
        });
        this.annotations.clear();
    }

    // --- Serialization for Viewpoints ---
    public serialize(): AnnotationData[] {
        const list: AnnotationData[] = [];
        this.annotations.forEach(rec => list.push(rec.data));
        return list;
    }

    public deserialize(dataList: AnnotationData[]) {
        this.clear();
        if (!dataList || !Array.isArray(dataList)) return;

        dataList.forEach(data => {
            if (!data.points3D || data.points3D.length < 2) return;

            const pts3D = data.points3D.map(p => new THREE.Vector3(p.x, p.y, p.z));
            const normal = data.planeNormal
                ? new THREE.Vector3(data.planeNormal.x, data.planeNormal.y, data.planeNormal.z)
                : new THREE.Vector3(0, 1, 0);

            const object3D = this.buildAnnotationObject3D(data, pts3D, normal);
            this.annotationGroup.add(object3D);

            const record: AnnotationRecord = {
                data,
                object3D
            };

            if (data.comment || data.type === 'cloud') {
                record.labelElement = this.createLabelElement(data);
            }

            this.annotations.set(data.id, record);
        });

        this.updateLabels();
    }
}
