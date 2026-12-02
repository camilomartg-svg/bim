import { DwgAnnotation } from '../types';

export const ANNOTATION_COLORS = [
  { name: 'Rojo', hex: '#ef4444' },
  { name: 'Ámbar', hex: '#f59e0b' },
  { name: 'Verde', hex: '#22c55e' },
  { name: 'Azul', hex: '#0ea5e9' },
  { name: 'Morado', hex: '#a855f7' },
  { name: 'Blanco', hex: '#ffffff' }
];

export const STROKE_WIDTHS = [2, 3, 5];

export function isAnnotationTool(tool: string): boolean {
  return ['cloud', 'rect', 'circle', 'arrow', 'line', 'freehand', 'text', 'eraser'].includes(tool);
}

/**
 * Generates an SVG path for a classic BIM/CAD scalloped revision cloud around (x, y, w, h).
 */
export function buildRevisionCloudSvgPath(x: number, y: number, w: number, h: number): string {
  const minX = Math.min(x, x + w);
  const minY = Math.min(y, y + h);
  const width = Math.abs(w);
  const height = Math.abs(h);
  if (width < 4 || height < 4) return '';

  const bumpSize = Math.max(12, Math.min(26, Math.min(width, height) / 4));
  const pts: Array<{ x: number; y: number }> = [];

  const addEdge = (x1: number, y1: number, x2: number, y2: number) => {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(2, Math.round(dist / bumpSize));
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      pts.push({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t });
    }
  };

  addEdge(minX, minY, minX + width, minY);
  addEdge(minX + width, minY, minX + width, minY + height);
  addEdge(minX + width, minY + height, minX, minY + height);
  addEdge(minX, minY + height, minX, minY);

  if (pts.length < 3) return '';
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.max(4, segLen * 0.58);
    d += ` A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d + ' Z';
}

/**
 * Draws projected DWG annotations onto a 2D canvas context (used for Viewpoint thumbnails).
 */
export function drawAnnotationsOnCanvas(
  ctx: CanvasRenderingContext2D,
  annotations: DwgAnnotation[],
  projectFn: (pt: { x: number; y: number }) => { x: number; y: number },
  scaleX: number,
  scaleY: number,
  offsetX: number,
  offsetY: number
) {
  const mapPt = (pt: { x: number; y: number }) => {
    const s = projectFn(pt);
    return { x: offsetX + s.x * scaleX, y: offsetY + s.y * scaleY };
  };

  const scaleStroke = Math.max(0.5, (scaleX + scaleY) * 0.5);

  annotations.forEach(ann => {
    if (!ann.points || ann.points.length === 0) return;
    ctx.save();
    ctx.strokeStyle = ann.color || '#ef4444';
    ctx.fillStyle = ann.color || '#ef4444';
    ctx.lineWidth = Math.max(1.2, (ann.strokeWidth || 3) * scaleStroke);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (ann.type === 'rect' && ann.points.length >= 2) {
      const a = mapPt(ann.points[0]);
      const b = mapPt(ann.points[1]);
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    } else if (ann.type === 'cloud' && ann.points.length >= 2) {
      const a = mapPt(ann.points[0]);
      const b = mapPt(ann.points[1]);
      const pathStr = buildRevisionCloudSvgPath(a.x, a.y, b.x - a.x, b.y - a.y);
      if (pathStr) {
        const p2d = new Path2D(pathStr);
        ctx.stroke(p2d);
      }
      if (ann.comment) {
        const minY = Math.min(a.y, b.y);
        const maxX = Math.max(a.x, b.x);
        const label = ann.comment.length > 26 ? ann.comment.slice(0, 26) + '…' : ann.comment;
        const fontSize = Math.max(7, Math.round(9 * scaleStroke));
        ctx.font = `700 ${fontSize}px sans-serif`;
        const tw = ctx.measureText(label).width;
        const px = Math.min(Math.max(4, maxX - tw - 10), ctx.canvas.width - tw - 14);
        const py = Math.max(fontSize + 6, minY - 6);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.fillRect(px, py - fontSize - 4, tw + 10, fontSize + 7);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, px + 5, py);
      }
    } else if (ann.type === 'circle' && ann.points.length >= 2) {
      const a = mapPt(ann.points[0]);
      const b = mapPt(ann.points[1]);
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.abs(b.x - a.x) / 2;
      const ry = Math.abs(b.y - a.y) / 2;
      if (rx > 0.5 && ry > 0.5) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (ann.type === 'line' && ann.points.length >= 2) {
      const a = mapPt(ann.points[0]);
      const b = mapPt(ann.points[1]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else if (ann.type === 'arrow' && ann.points.length >= 2) {
      const a = mapPt(ann.points[0]);
      const b = mapPt(ann.points[1]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const headLen = Math.max(6, 12 * scaleStroke);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - headLen * Math.cos(angle - Math.PI / 6), b.y - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(b.x - headLen * Math.cos(angle + Math.PI / 6), b.y - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    } else if (ann.type === 'freehand' && ann.points.length >= 2) {
      const first = mapPt(ann.points[0]);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < ann.points.length; i++) {
        const pt = mapPt(ann.points[i]);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    } else if (ann.type === 'text' && ann.text) {
      const p = mapPt(ann.points[0]);
      const fontSize = Math.max(8, Math.round(12 * scaleStroke));
      ctx.font = `700 ${fontSize}px sans-serif`;
      const textW = ctx.measureText(ann.text).width;
      const padX = 5;
      const padY = 3;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(p.x - padX, p.y - fontSize - padY, textW + padX * 2, fontSize + padY * 2 + 2);
      ctx.strokeStyle = ann.color || '#ef4444';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - padX, p.y - fontSize - padY, textW + padX * 2, fontSize + padY * 2 + 2);
      ctx.fillStyle = ann.color || '#ef4444';
      ctx.fillText(ann.text, p.x, p.y);
    }

    ctx.restore();
  });
}

function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Geometric screen-space hit-testing for the Eraser tool.
 * Searches top-most (newest) annotations first with a generous tolerance.
 */
export function findAnnotationAtScreenPoint(
  sx: number,
  sy: number,
  annotations: DwgAnnotation[],
  projectFn: (pt: { x: number; y: number }) => { x: number; y: number },
  tolerancePx = 14
): DwgAnnotation | null {
  for (let i = annotations.length - 1; i >= 0; i--) {
    const ann = annotations[i];
    if (!ann.points || ann.points.length === 0) continue;
    const pts = ann.points.map(projectFn);

    if ((ann.type === 'rect' || ann.type === 'cloud') && pts.length >= 2) {
      const minX = Math.min(pts[0].x, pts[1].x) - tolerancePx;
      const maxX = Math.max(pts[0].x, pts[1].x) + tolerancePx;
      const minY = Math.min(pts[0].y, pts[1].y) - tolerancePx;
      const maxY = Math.max(pts[0].y, pts[1].y) + tolerancePx;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
        return ann;
      }
    } else if (ann.type === 'circle' && pts.length >= 2) {
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const rx = Math.max(8, Math.abs(pts[1].x - pts[0].x) / 2) + tolerancePx;
      const ry = Math.max(8, Math.abs(pts[1].y - pts[0].y) / 2) + tolerancePx;
      const norm = ((sx - cx) * (sx - cx)) / (rx * rx) + ((sy - cy) * (sy - cy)) / (ry * ry);
      if (norm <= 1.1) {
        return ann;
      }
    } else if ((ann.type === 'line' || ann.type === 'arrow') && pts.length >= 2) {
      if (pointToSegmentDist(sx, sy, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= tolerancePx) {
        return ann;
      }
    } else if (ann.type === 'freehand' && pts.length >= 2) {
      for (let j = 1; j < pts.length; j++) {
        if (pointToSegmentDist(sx, sy, pts[j - 1].x, pts[j - 1].y, pts[j].x, pts[j].y) <= tolerancePx) {
          return ann;
        }
      }
    } else if (ann.type === 'text') {
      const p = pts[0];
      const estW = Math.max(48, (ann.text || '').length * 7.6 + 18);
      if (sx >= p.x - 10 && sx <= p.x + estW + 10 && sy >= p.y - 28 && sy <= p.y + 12) {
        return ann;
      }
    }
  }
  return null;
}
