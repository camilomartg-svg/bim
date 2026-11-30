import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Calibration, Tool, PdfAnnotation } from '../types';

declare const window: any;

export interface PdfRendererHandle {
  captureSnapshot: () => string | null;
  getPan: () => { x: number; y: number };
  setPan: (x: number, y: number) => void;
}

interface PdfRendererProps {
  file: File | null;
  currentPage: number;
  scale: number;
  rotation: number;
  tool: Tool;
  showGrid: boolean;
  isBlueprint: boolean;
  calibration: Calibration | null;
  onCalibrationComplete: (c: Calibration) => void;
  onDocumentLoad: (totalPages: number, fullText: string) => void;
  onFileSelect: (file: File) => void;
  onToolChange?: (tool: Tool) => void;
  onZoom?: (scale: number) => void;
  // Annotations
  annotations: PdfAnnotation[];
  onAnnotationsChange: (annotations: PdfAnnotation[]) => void;
  activeColor: string;
  onEditComment?: (ann: PdfAnnotation) => void;
  rendererRef?: React.MutableRefObject<PdfRendererHandle | null>;
}

// Generate classic CAD revision cloud path
function generateCloudPath(x1: number, y1: number, x2: number, y2: number): string {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const width = maxX - minX;
  const height = maxY - minY;
  if (width < 6 || height < 6) return '';

  const approxArcLength = 26;
  const corners = [
    { start: { x: minX, y: minY }, end: { x: maxX, y: minY }, dir: { x: 1, y: 0 }, out: { x: 0, y: -1 } },
    { start: { x: maxX, y: minY }, end: { x: maxX, y: maxY }, dir: { x: 0, y: 1 }, out: { x: 1, y: 0 } },
    { start: { x: maxX, y: maxY }, end: { x: minX, y: maxY }, dir: { x: -1, y: 0 }, out: { x: 0, y: 1 } },
    { start: { x: minX, y: maxY }, end: { x: minX, y: minY }, dir: { x: 0, y: -1 }, out: { x: -1, y: 0 } },
  ];

  let path = `M ${minX} ${minY}`;
  corners.forEach(side => {
    const len = Math.hypot(side.end.x - side.start.x, side.end.y - side.start.y);
    const numArcs = Math.max(2, Math.round(len / approxArcLength));
    const step = len / numArcs;
    const bulge = step * 0.42;

    for (let i = 0; i < numArcs; i++) {
      const p1 = {
        x: side.start.x + side.dir.x * (i * step),
        y: side.start.y + side.dir.y * (i * step)
      };
      const p2 = {
        x: side.start.x + side.dir.x * ((i + 1) * step),
        y: side.start.y + side.dir.y * ((i + 1) * step)
      };
      const mid = {
        x: (p1.x + p2.x) / 2 + side.out.x * bulge,
        y: (p1.y + p2.y) / 2 + side.out.y * bulge
      };
      path += ` Q ${mid.x.toFixed(1)} ${mid.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
  });

  path += ' Z';
  return path;
}

const PdfRenderer: React.FC<PdfRendererProps> = ({ 
  file, 
  currentPage, 
  scale, 
  rotation,
  tool,
  showGrid,
  isBlueprint,
  calibration,
  onCalibrationComplete,
  onDocumentLoad,
  onFileSelect,
  onToolChange,
  onZoom,
  annotations,
  onAnnotationsChange,
  activeColor,
  onEditComment,
  rendererRef
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const prevScaleRef = useRef<number>(scale);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [libReady, setLibReady] = useState(false);
  
  // Pan & Dragging
  const [isDragging, setIsDragging] = useState(false);
  const [startX, setStartX] = useState(0);
  const [startY, setStartY] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);

  // Measure Points
  const [points, setPoints] = useState<{x: number, y: number}[]>([]);
  const [measureStartPage, setMeasureStartPage] = useState<{ x: number; y: number } | null>(null);
  const [measureCursor, setMeasureCursor] = useState<{ x: number; y: number } | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const panXRef = useRef(0);
  const panYRef = useRef(0);
  const zoomAnchorRef = useRef<{ x: number; y: number } | null>(null);

  // Active Drawing State
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<{ x: number; y: number } | null>(null);
  const [freehandPoints, setFreehandPoints] = useState<{ x: number; y: number }[]>([]);
  const lastFinishedTimeRef = useRef(0);

  // Expose Handle for snapshots and pan get/set
  useEffect(() => {
    if (rendererRef) {
      rendererRef.current = {
        getPan: () => ({ x: panXRef.current, y: panYRef.current }),
        setPan: (x: number, y: number) => {
          panXRef.current = x;
          panYRef.current = y;
          if (canvasContainerRef.current) {
            canvasContainerRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
          }
        },
        captureSnapshot: () => {
          if (!canvasRef.current) return null;
          try {
            const srcCanvas = canvasRef.current;
            const w = srcCanvas.width;
            const h = srcCanvas.height;
            if (w === 0 || h === 0) return null;

            const thumbCanvas = document.createElement('canvas');
            const targetWidth = 480;
            const targetHeight = Math.round((targetWidth * h) / w);
            thumbCanvas.width = targetWidth;
            thumbCanvas.height = targetHeight;
            const ctx = thumbCanvas.getContext('2d');
            if (!ctx) return null;

            // Draw PDF canvas
            ctx.drawImage(srcCanvas, 0, 0, targetWidth, targetHeight);

            // Draw current page annotations
            const pageAnns = annotations.filter(a => a.page === currentPage);
            const thumbScale = targetWidth / (w / scale);

            pageAnns.forEach(ann => {
              ctx.strokeStyle = ann.color || '#e53e3e';
              ctx.fillStyle = ann.color || '#e53e3e';
              ctx.lineWidth = 2.5;

              if (ann.type === 'rect' && ann.points.length >= 2) {
                const x = Math.min(ann.points[0].x, ann.points[1].x) * thumbScale;
                const y = Math.min(ann.points[0].y, ann.points[1].y) * thumbScale;
                const rw = Math.abs(ann.points[1].x - ann.points[0].x) * thumbScale;
                const rh = Math.abs(ann.points[1].y - ann.points[0].y) * thumbScale;
                ctx.globalAlpha = 0.25;
                ctx.fillRect(x, y, rw, rh);
                ctx.globalAlpha = 1.0;
                ctx.strokeRect(x, y, rw, rh);
              } else if (ann.type === 'circle' && ann.points.length >= 2) {
                const cx = ((ann.points[0].x + ann.points[1].x) / 2) * thumbScale;
                const cy = ((ann.points[0].y + ann.points[1].y) / 2) * thumbScale;
                const rx = (Math.abs(ann.points[1].x - ann.points[0].x) / 2) * thumbScale;
                const ry = (Math.abs(ann.points[1].y - ann.points[0].y) / 2) * thumbScale;
                ctx.beginPath();
                ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
                ctx.globalAlpha = 0.25;
                ctx.fill();
                ctx.globalAlpha = 1.0;
                ctx.stroke();
              } else if (ann.type === 'line' && ann.points.length >= 2) {
                ctx.beginPath();
                ctx.moveTo(ann.points[0].x * thumbScale, ann.points[0].y * thumbScale);
                ctx.lineTo(ann.points[1].x * thumbScale, ann.points[1].y * thumbScale);
                ctx.stroke();
              } else if (ann.type === 'freehand' && ann.points.length >= 2) {
                ctx.beginPath();
                ctx.moveTo(ann.points[0].x * thumbScale, ann.points[0].y * thumbScale);
                for (let i = 1; i < ann.points.length; i++) {
                  ctx.lineTo(ann.points[i].x * thumbScale, ann.points[i].y * thumbScale);
                }
                ctx.stroke();
              } else if (ann.type === 'cloud' && ann.points.length >= 2) {
                // Approximate with rounded rectangle
                const x = Math.min(ann.points[0].x, ann.points[1].x) * thumbScale;
                const y = Math.min(ann.points[0].y, ann.points[1].y) * thumbScale;
                const rw = Math.abs(ann.points[1].x - ann.points[0].x) * thumbScale;
                const rh = Math.abs(ann.points[1].y - ann.points[0].y) * thumbScale;
                ctx.globalAlpha = 0.3;
                ctx.fillRect(x, y, rw, rh);
                ctx.globalAlpha = 1.0;
                ctx.strokeRect(x, y, rw, rh);
              }
            });

            return thumbCanvas.toDataURL('image/jpeg', 0.85);
          } catch (e) {
            console.error('Error capturando miniatura:', e);
            return null;
          }
        }
      };
    }
  }, [rendererRef, annotations, currentPage, scale]);

  // Verificar pdf.js
  useEffect(() => {
    const checkLib = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        setLibReady(true);
      } else {
        setTimeout(checkLib, 100);
      }
    };
    checkLib();
  }, []);

  useEffect(() => {
    if (!file || !libReady) {
      setPdfDoc(null);
      return;
    }
    
    let isMounted = true;
    const loadPdf = async () => {
      setLoading(true);
      try {
        const reader = new FileReader();
        reader.onload = async (e) => {
          if (!isMounted) return;
          const typedarray = new Uint8Array(e.target?.result as ArrayBuffer);
          try {
            const pdf = await window.pdfjsLib.getDocument(typedarray).promise;
            if (isMounted) {
              setPdfDoc(pdf);
              let fullText = "";
              const maxPagesToScan = Math.min(pdf.numPages, 3);
              for (let i = 1; i <= maxPagesToScan; i++) {
                const page = await pdf.getPage(i);
                const content = await page.getTextContent();
                fullText += content.items.map((item: any) => item.str).join(" ") + " ";
              }
              onDocumentLoad(pdf.numPages, fullText);
            }
          } catch (err) {
            console.error("Error parsing PDF document:", err);
          }
        };
        reader.readAsArrayBuffer(file);
      } catch (error) {
        console.error("Error loading PDF file:", error);
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    loadPdf();
    return () => { isMounted = false; };
  }, [file, libReady, onDocumentLoad]);

  const renderPage = useCallback(async (pageNum: number) => {
    if (!pdfDoc || !canvasRef.current) return;
    try {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale, rotation });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (context) {
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: context, viewport: viewport }).promise;

        if (containerRef.current && canvasContainerRef.current) {
          if (panXRef.current === 0 && panYRef.current === 0) {
            const containerRect = containerRef.current.getBoundingClientRect();
            if (containerRect.width > 0 && containerRect.height > 0) {
              const initX = Math.max(20, (containerRect.width - viewport.width) / 2);
              const initY = Math.max(20, (containerRect.height - viewport.height) / 2);
              panXRef.current = initX;
              panYRef.current = initY;
            }
          }
          canvasContainerRef.current.style.willChange = 'transform';
          canvasContainerRef.current.style.transition = 'none';
          canvasContainerRef.current.style.transformOrigin = '0 0';
          canvasContainerRef.current.style.transform = `translate3d(${panXRef.current}px, ${panYRef.current}px, 0)`;
        }
      }
    } catch (error) {
      console.error("Error rendering page:", error);
    }
  }, [pdfDoc, scale, rotation]);

  const touchStateRef = useRef<{
    mode: 'pan' | 'pinch' | 'none';
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    initialDist: number;
    initialScale: number;
    canvasPointX: number;
    canvasPointY: number;
    targetScale: number;
  } | null>(null);

  useEffect(() => {
    if (pdfDoc) renderPage(currentPage);
    setPoints([]);
  }, [pdfDoc, currentPage, scale, rotation, renderPage]);

  // Touch Pinch-to-Zoom & Pan
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        const touch = e.touches[0];
        touchStateRef.current = {
          mode: 'pan',
          startX: touch.clientX,
          startY: touch.clientY,
          startPanX: panXRef.current,
          startPanY: panYRef.current,
          initialDist: 0,
          initialScale: scale,
          canvasPointX: 0,
          canvasPointY: 0,
          targetScale: scale,
        };
      } else if (e.touches.length === 2) {
        e.preventDefault();
        setIsDragging(false);

        const touch1 = e.touches[0];
        const touch2 = e.touches[1];
        const dist = Math.hypot(touch1.clientX - touch2.clientX, touch1.clientY - touch2.clientY);
        const centerX = (touch1.clientX + touch2.clientX) / 2;
        const centerY = (touch1.clientY + touch2.clientY) / 2;

        const rect = container.getBoundingClientRect();
        const canvasPointX = (centerX - rect.left - panXRef.current) / scale;
        const canvasPointY = (centerY - rect.top - panYRef.current) / scale;

        touchStateRef.current = {
          mode: 'pinch',
          startX: centerX,
          startY: centerY,
          startPanX: panXRef.current,
          startPanY: panYRef.current,
          initialDist: dist,
          initialScale: scale,
          canvasPointX,
          canvasPointY,
          targetScale: scale,
        };
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!touchStateRef.current) return;

      if (e.touches.length === 1 && touchStateRef.current.mode === 'pan') {
        if (tool === 'hand') {
          e.preventDefault();
          const touch = e.touches[0];
          const dx = touch.clientX - touchStateRef.current.startX;
          const dy = touch.clientY - touchStateRef.current.startY;
          const nextX = touchStateRef.current.startPanX + dx;
          const nextY = touchStateRef.current.startPanY + dy;
          panXRef.current = nextX;
          panYRef.current = nextY;
          if (canvasContainerRef.current) {
            canvasContainerRef.current.style.transformOrigin = '0 0';
            canvasContainerRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
          }
        }
      } else if (e.touches.length === 2) {
        e.preventDefault();
        const touch1 = e.touches[0];
        const touch2 = e.touches[1];
        const currentDist = Math.hypot(touch1.clientX - touch2.clientX, touch1.clientY - touch2.clientY);
        const currentCenterX = (touch1.clientX + touch2.clientX) / 2;
        const currentCenterY = (touch1.clientY + touch2.clientY) / 2;

        if (touchStateRef.current.mode !== 'pinch') {
          const rect = container.getBoundingClientRect();
          const canvasPointX = (currentCenterX - rect.left - panXRef.current) / scale;
          const canvasPointY = (currentCenterY - rect.top - panYRef.current) / scale;
          touchStateRef.current = {
            mode: 'pinch',
            startX: currentCenterX,
            startY: currentCenterY,
            startPanX: panXRef.current,
            startPanY: panYRef.current,
            initialDist: currentDist,
            initialScale: scale,
            canvasPointX,
            canvasPointY,
            targetScale: scale,
          };
          return;
        }

        const { initialDist, initialScale, canvasPointX, canvasPointY } = touchStateRef.current;
        if (initialDist <= 0) return;

        const ratio = currentDist / initialDist;
        const targetScale = Math.max(0.1, Math.min(10.0, parseFloat((initialScale * ratio).toFixed(2))));

        const rect = container.getBoundingClientRect();
        const newPanX = currentCenterX - rect.left - canvasPointX * targetScale;
        const newPanY = currentCenterY - rect.top - canvasPointY * targetScale;

        panXRef.current = newPanX;
        panYRef.current = newPanY;
        touchStateRef.current.targetScale = targetScale;

        if (canvasContainerRef.current) {
          const visualScale = targetScale / scale;
          canvasContainerRef.current.style.transformOrigin = '0 0';
          canvasContainerRef.current.style.transform = `translate3d(${newPanX}px, ${newPanY}px, 0) scale(${visualScale})`;
        }
      }
    };

    const handleTouchEnd = () => {
      if (touchStateRef.current) {
        if (touchStateRef.current.mode === 'pinch') {
          const finalScale = touchStateRef.current.targetScale;
          touchStateRef.current = null;
          if (onZoom && Math.abs(finalScale - scale) > 0.01) {
            onZoom(finalScale);
          }
        } else {
          touchStateRef.current = null;
        }
      }
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: false });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: false });
    container.addEventListener('touchcancel', handleTouchEnd, { passive: false });

    return () => {
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [file, scale, tool, onZoom]);

  useEffect(() => {
    const handleGlobalPointerUp = () => {
      if (isDragging) {
        setIsDragging(false);
      }
      if (isDrawing) {
        finishActiveDrawing();
      }
    };
    
    window.addEventListener('pointerup', handleGlobalPointerUp);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerUp);
    };
  }, [isDragging, isDrawing, drawStart, drawCurrent, freehandPoints, tool, activeColor, currentPage, scale]);

  // Convert client coords to unscaled PDF page pixels
  const getPageCoords = (clientX: number, clientY: number) => {
    if (!canvasRef.current) return { x: 0, y: 0 };
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / scale,
      y: (clientY - rect.top) / scale
    };
  };

  const isAnnotationTool = ['cloud', 'rect', 'circle', 'line', 'freehand'].includes(tool);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!file) return;
    if (e.pointerType === 'touch') return;

    const isPanButton = e.button === 1 || e.button === 2;

    // Pan mode (Hand tool or Middle/Right click)
    if (tool === 'hand' || isPanButton) {
      if (isPanButton) e.preventDefault();
      setIsDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      if (containerRef.current) {
        setStartX(e.clientX);
        setStartY(e.clientY);
        setScrollLeft(panXRef.current);
        setScrollTop(panYRef.current);
      }
      return;
    }

    // Calibration tool
    if (tool === 'calibrate' && canvasRef.current && e.button === 0) {
      const rect = canvasRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      if (points.length >= 2) {
        setPoints([{x, y}]);
      } else {
        const newPoints = [...points, {x, y}];
        setPoints(newPoints);
        
        if (newPoints.length === 2) {
          const dx = newPoints[1].x - newPoints[0].x;
          const dy = newPoints[1].y - newPoints[0].y;
          const pixelDist = Math.sqrt(dx * dx + dy * dy);
          const val = prompt("Establecer escala: ¿Cuántos metros mide esta línea en la realidad?", "1.0");
          if (val) {
            onCalibrationComplete({
              pixels: pixelDist,
              realValue: parseFloat(val),
              unit: 'm'
            });
            onToolChange?.('measure');
            setPoints([]);
          }
        }
      }
      return;
    }

    // Measurement tool (adds persistent measure annotation to annotations and viewpoints!)
    if (tool === 'measure' && canvasRef.current && e.button === 0) {
      const rect = canvasRef.current.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;
      const p = getPageCoords(e.clientX, e.clientY);

      if (points.length === 0) {
        setPoints([{ x: clickX, y: clickY }]);
        setMeasureStartPage(p);
      } else {
        const p1 = measureStartPage || { x: points[0].x / scale, y: points[0].y / scale };
        const p2 = p;

        const dx = (p2.x - p1.x) * scale;
        const dy = (p2.y - p1.y) * scale;
        const pixelDist = Math.sqrt(dx * dx + dy * dy);
        let distStr = '';
        if (calibration) {
          const realDist = (pixelDist / calibration.pixels) * calibration.realValue;
          distStr = `${realDist.toFixed(3)} ${calibration.unit}`;
        } else {
          distStr = `${(pixelDist / scale).toFixed(1)} px`;
        }

        const newMeasureAnn: PdfAnnotation = {
          id: 'ann_measure_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
          type: 'measure',
          color: activeColor || '#0ea5e9',
          page: currentPage,
          points: [p1, p2],
          measuredDistance: distStr,
          createdAt: Date.now()
        };

        onAnnotationsChange([...annotations, newMeasureAnn]);
        setPoints([]);
        setMeasureStartPage(null);
        setMeasureCursor(null);
      }
      return;
    }

    // Annotation Tools (cloud, rect, circle, line, freehand)
    if (isAnnotationTool && e.button === 0) {
      // Cooldown check (prevent accidental re-trigger after finishing)
      if (Date.now() - lastFinishedTimeRef.current < 300) {
        return;
      }

      // If already drawing in 2-click mode, finish on second click and release!
      if (isDrawing && drawStart && drawCurrent) {
        finishActiveDrawing();
        return;
      }

      const p = getPageCoords(e.clientX, e.clientY);
      setIsDrawing(true);
      setDrawStart(p);
      setDrawCurrent(p);
      if (tool === 'freehand') {
        setFreehandPoints([p]);
      }
    }
  };

  const finishActiveDrawing = () => {
    if (!isDrawing || !drawStart || !drawCurrent) {
      setIsDrawing(false);
      setDrawStart(null);
      setDrawCurrent(null);
      setFreehandPoints([]);
      return;
    }

    lastFinishedTimeRef.current = Date.now();
    setIsDrawing(false);

    let annPoints: { x: number; y: number }[] = [];
    if (tool === 'freehand') {
      if (freehandPoints.length < 2) {
        setDrawStart(null);
        setDrawCurrent(null);
        setFreehandPoints([]);
        return;
      }
      annPoints = freehandPoints;
    } else {
      const dist = Math.hypot(drawCurrent.x - drawStart.x, drawCurrent.y - drawStart.y);
      if (dist < 4) {
        setDrawStart(null);
        setDrawCurrent(null);
        return;
      }
      annPoints = [drawStart, drawCurrent];
    }

    const newAnnotation: PdfAnnotation = {
      id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      type: tool as any,
      color: activeColor,
      page: currentPage,
      points: annPoints,
      createdAt: Date.now()
    };

    const updated = [...annotations, newAnnotation];
    onAnnotationsChange(updated);

    // If cloud, automatically trigger comment prompt
    if (tool === 'cloud' && onEditComment) {
      setTimeout(() => onEditComment(newAnnotation), 50);
    }

    setDrawStart(null);
    setDrawCurrent(null);
    setFreehandPoints([]);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (isDragging) {
      setIsDragging(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }

    if (isDrawing && drawStart) {
      const current = getPageCoords(e.clientX, e.clientY);
      const dist = Math.hypot(current.x - drawStart.x, current.y - drawStart.y);
      // Finish on pointer up if dragged > 8px or if freehand
      if (dist > 8 || tool === 'freehand') {
        finishActiveDrawing();
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;

    // Pan move
    if (isDragging && containerRef.current) {
      const x = e.clientX;
      const y = e.clientY;
      const dx = x - startX;
      const dy = y - startY;
      const nextX = scrollLeft + dx;
      const nextY = scrollTop + dy;
      panXRef.current = nextX;
      panYRef.current = nextY;
      if (canvasContainerRef.current) {
        canvasContainerRef.current.style.transformOrigin = '0 0';
        canvasContainerRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
      }
      return;
    }

    // Measure cursor preview move
    if (tool === 'measure' && points.length === 1 && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      setMeasureCursor({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      });
    }

    // Annotation Drawing Move
    if (isDrawing && drawStart) {
      const p = getPageCoords(e.clientX, e.clientY);
      setDrawCurrent(p);
      if (tool === 'freehand') {
        setFreehandPoints(prev => {
          const last = prev[prev.length - 1];
          if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 2) {
            return [...prev, p];
          }
          return prev;
        });
      }
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (!onZoom || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    zoomAnchorRef.current = { x: mouseX, y: mouseY };

    const delta = -Math.sign(e.deltaY);
    const zoomStep = 0.12;
    let newScale = scale + delta * zoomStep;
    newScale = Math.max(0.1, Math.min(10.0, parseFloat(newScale.toFixed(2))));
    
    if (newScale === scale) {
      zoomAnchorRef.current = null;
      return;
    }
    onZoom(newScale);
  };

  useEffect(() => {
    const oldScale = prevScaleRef.current;
    prevScaleRef.current = scale;

    if (oldScale !== scale && oldScale > 0) {
      const scaleRatio = scale / oldScale;
      let pivotX: number;
      let pivotY: number;

      if (zoomAnchorRef.current) {
        pivotX = zoomAnchorRef.current.x;
        pivotY = zoomAnchorRef.current.y;
        zoomAnchorRef.current = null;
      } else if (containerRef.current) {
        pivotX = containerRef.current.clientWidth / 2;
        pivotY = containerRef.current.clientHeight / 2;
      } else {
        pivotX = 0;
        pivotY = 0;
      }

      const newPanX = pivotX - (pivotX - panXRef.current) * scaleRatio;
      const newPanY = pivotY - (pivotY - panYRef.current) * scaleRatio;
      panXRef.current = newPanX;
      panYRef.current = newPanY;

      if (canvasContainerRef.current) {
        canvasContainerRef.current.style.transformOrigin = '0 0';
        canvasContainerRef.current.style.transform = `translate3d(${newPanX}px, ${newPanY}px, 0)`;
      }
    } else if (canvasContainerRef.current) {
      canvasContainerRef.current.style.transformOrigin = '0 0';
      canvasContainerRef.current.style.transform = `translate3d(${panXRef.current}px, ${panYRef.current}px, 0)`;
    }
  }, [scale]);

  if (!file) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center viewer-panel m-8 rounded-3xl select-none">
        <div className="text-center space-y-4 max-w-sm p-8">
          <div className="w-20 h-20 bg-[#333333]/10 rounded-full flex items-center justify-center mx-auto mb-6 border border-[#333333]/20">
            <i className="fa-solid fa-layer-group text-3xl text-[#333333]"></i>
          </div>
          <h3 className="text-xl font-bold text-white uppercase tracking-tight">Selecciona un plano</h3>
          <p className="text-[#C5C0C8] text-sm">Elige un plano desde la galería lateral para iniciar el visor.</p>
        </div>
      </div>
    );
  }

  const calculateFormattedDistance = () => {
    if (points.length !== 2) return null;
    const dx = points[1].x - points[0].x;
    const dy = points[1].y - points[0].y;
    const pixels = Math.sqrt(dx * dx + dy * dy);
    
    if (calibration) {
      const realDist = (pixels / calibration.pixels) * calibration.realValue;
      return `${realDist.toFixed(3)} ${calibration.unit}`;
    }
    return `${(pixels / scale).toFixed(1)} px`;
  };

  const displayDist = calculateFormattedDistance();

  // Current page annotations
  const pageAnnotations = annotations.filter(a => a.page === currentPage);

  const canvasWidth = canvasRef.current?.width || 800;
  const canvasHeight = canvasRef.current?.height || 600;

  return (
    <div 
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      className={`relative flex-1 overflow-hidden viewer-panel h-full no-scrollbar touch-none select-none ${
        tool === 'hand' 
          ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') 
          : 'cursor-crosshair'
      }`}
    >
      <div 
        ref={canvasContainerRef}
        className={`absolute top-0 left-0 ${isBlueprint ? 'invert hue-rotate-180 brightness-110 contrast-125' : ''}`}
      >
        <canvas ref={canvasRef} className="bg-white shadow-[0_0_60px_rgba(0,0,0,0.6)] border border-[#605E62]" />
        
        {showGrid && (
          <div 
            className="absolute inset-0 pointer-events-none opacity-20" 
            style={{ 
              backgroundImage: 'linear-gradient(#605E62 1px, transparent 1px), linear-gradient(90deg, #605E62 1px, transparent 1px)', 
              backgroundSize: `${50 * scale}px ${50 * scale}px` 
            }}
          />
        )}

        {/* Scaled SVG Overlay for Annotations & Measuring */}
        <svg 
          className="absolute inset-0 w-full h-full pointer-events-none"
          width={canvasWidth}
          height={canvasHeight}
        >
          {/* Render Saved Annotations for this page */}
          {pageAnnotations.map((ann) => {
            const c = ann.color || '#e53e3e';
            const pts = ann.points || [];
            if (pts.length < 2 && ann.type !== 'freehand') return null;

            if (ann.type === 'rect' && pts.length >= 2) {
              const x1 = Math.min(pts[0].x, pts[1].x) * scale;
              const y1 = Math.min(pts[0].y, pts[1].y) * scale;
              const w = Math.abs(pts[1].x - pts[0].x) * scale;
              const h = Math.abs(pts[1].y - pts[0].y) * scale;
              return (
                <rect
                  key={ann.id}
                  x={x1}
                  y={y1}
                  width={w}
                  height={h}
                  fill={c}
                  fillOpacity="0.22"
                  stroke={c}
                  strokeWidth="2.5"
                />
              );
            }

            if (ann.type === 'circle' && pts.length >= 2) {
              const cx = ((pts[0].x + pts[1].x) / 2) * scale;
              const cy = ((pts[0].y + pts[1].y) / 2) * scale;
              const rx = (Math.abs(pts[1].x - pts[0].x) / 2) * scale;
              const ry = (Math.abs(pts[1].y - pts[0].y) / 2) * scale;
              return (
                <ellipse
                  key={ann.id}
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={c}
                  fillOpacity="0.22"
                  stroke={c}
                  strokeWidth="2.5"
                />
              );
            }

            if (ann.type === 'line' && pts.length >= 2) {
              return (
                <line
                  key={ann.id}
                  x1={pts[0].x * scale}
                  y1={pts[0].y * scale}
                  x2={pts[1].x * scale}
                  y2={pts[1].y * scale}
                  stroke={c}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              );
            }

            if (ann.type === 'freehand' && pts.length >= 2) {
              const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * scale} ${p.y * scale}`).join(' ');
              return (
                <path
                  key={ann.id}
                  d={d}
                  fill="none"
                  stroke={c}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            }

            if (ann.type === 'cloud' && pts.length >= 2) {
              const pathStr = generateCloudPath(pts[0].x * scale, pts[0].y * scale, pts[1].x * scale, pts[1].y * scale);
              return (
                <path
                  key={ann.id}
                  d={pathStr}
                  fill={c}
                  fillOpacity="0.22"
                  stroke={c}
                  strokeWidth="2.5"
                />
              );
            }

            if (ann.type === 'measure' && pts.length >= 2) {
              const x1 = pts[0].x * scale;
              const y1 = pts[0].y * scale;
              const x2 = pts[1].x * scale;
              const y2 = pts[1].y * scale;
              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;
              const distText = ann.measuredDistance || '';
              const badgeWidth = Math.max(76, distText.length * 8.5 + 22);
              const strokeCol = c || '#0ea5e9';

              const angle = Math.atan2(y2 - y1, x2 - x1);
              const perpAngle = angle + Math.PI / 2;
              const tickLen = 7;
              const dxTick = Math.cos(perpAngle) * tickLen;
              const dyTick = Math.sin(perpAngle) * tickLen;

              return (
                <g key={ann.id} className="cota-annotation-item select-none pointer-events-none">
                  {/* Dashed dimension line */}
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={strokeCol}
                    strokeWidth="2.5"
                    strokeDasharray="6 3"
                  />
                  {/* Perpendicular ticks at ends */}
                  <line
                    x1={x1 - dxTick}
                    y1={y1 - dyTick}
                    x2={x1 + dxTick}
                    y2={y1 + dyTick}
                    stroke={strokeCol}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <line
                    x1={x2 - dxTick}
                    y1={y2 - dyTick}
                    x2={x2 + dxTick}
                    y2={y2 + dyTick}
                    stroke={strokeCol}
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  {/* Endpoint circles */}
                  <circle cx={x1} cy={y1} r="4" fill="#ffffff" stroke={strokeCol} strokeWidth="2.5" />
                  <circle cx={x2} cy={y2} r="4" fill="#ffffff" stroke={strokeCol} strokeWidth="2.5" />

                  {/* High contrast dimension pill (white text on dark navy background) */}
                  <g transform={`translate(${midX}, ${midY - 18})`}>
                    <rect
                      x={-badgeWidth / 2}
                      y="-12"
                      width={badgeWidth}
                      height="24"
                      rx="12"
                      fill="#0f172a"
                      stroke={strokeCol}
                      strokeWidth="2"
                    />
                    <text
                      fontSize="11"
                      fontWeight="800"
                      textAnchor="middle"
                      fill="#ffffff"
                      dy="4.5"
                      className="font-mono tracking-wide"
                    >
                      {distText}
                    </text>
                  </g>
                </g>
              );
            }

            return null;
          })}

          {/* Render Active Drawing Preview */}
          {isDrawing && drawStart && drawCurrent && (
            <>
              {tool === 'rect' && (
                <rect
                  x={Math.min(drawStart.x, drawCurrent.x) * scale}
                  y={Math.min(drawStart.y, drawCurrent.y) * scale}
                  width={Math.abs(drawCurrent.x - drawStart.x) * scale}
                  height={Math.abs(drawCurrent.y - drawStart.y) * scale}
                  fill={activeColor}
                  fillOpacity="0.22"
                  stroke={activeColor}
                  strokeWidth="2.5"
                  strokeDasharray="4 2"
                />
              )}

              {tool === 'circle' && (
                <ellipse
                  cx={((drawStart.x + drawCurrent.x) / 2) * scale}
                  cy={((drawStart.y + drawCurrent.y) / 2) * scale}
                  rx={(Math.abs(drawCurrent.x - drawStart.x) / 2) * scale}
                  ry={(Math.abs(drawCurrent.y - drawStart.y) / 2) * scale}
                  fill={activeColor}
                  fillOpacity="0.22"
                  stroke={activeColor}
                  strokeWidth="2.5"
                  strokeDasharray="4 2"
                />
              )}

              {tool === 'line' && (
                <line
                  x1={drawStart.x * scale}
                  y1={drawStart.y * scale}
                  x2={drawCurrent.x * scale}
                  y2={drawCurrent.y * scale}
                  stroke={activeColor}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray="4 2"
                />
              )}

              {tool === 'freehand' && freehandPoints.length >= 2 && (
                <path
                  d={freehandPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * scale} ${p.y * scale}`).join(' ')}
                  fill="none"
                  stroke={activeColor}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {tool === 'cloud' && (
                <path
                  d={generateCloudPath(drawStart.x * scale, drawStart.y * scale, drawCurrent.x * scale, drawCurrent.y * scale)}
                  fill={activeColor}
                  fillOpacity="0.22"
                  stroke={activeColor}
                  strokeWidth="2.5"
                />
              )}
            </>
          )}

          {/* Active Measurement preview during drawing */}
          {tool === 'measure' && points.length === 1 && measureCursor && (() => {
            const dx = measureCursor.x - points[0].x;
            const dy = measureCursor.y - points[0].y;
            const pixels = Math.sqrt(dx * dx + dy * dy);
            let liveDist = '';
            if (calibration) {
              const realDist = (pixels / calibration.pixels) * calibration.realValue;
              liveDist = `${realDist.toFixed(3)} ${calibration.unit}`;
            } else {
              liveDist = `${(pixels / scale).toFixed(1)} px`;
            }
            const badgeW = Math.max(76, liveDist.length * 8.5 + 22);
            const midX = (points[0].x + measureCursor.x) / 2;
            const midY = (points[0].y + measureCursor.y) / 2;
            const strokeCol = activeColor || '#0ea5e9';
            return (
              <g className="pointer-events-none select-none">
                <line
                  x1={points[0].x}
                  y1={points[0].y}
                  x2={measureCursor.x}
                  y2={measureCursor.y}
                  stroke={strokeCol}
                  strokeWidth="2.5"
                  strokeDasharray="6 3"
                />
                <circle cx={points[0].x} cy={points[0].y} r="4" fill="#ffffff" stroke={strokeCol} strokeWidth="2.5" />
                <circle cx={measureCursor.x} cy={measureCursor.y} r="4" fill="#ffffff" stroke={strokeCol} strokeWidth="2.5" />
                <g transform={`translate(${midX}, ${midY - 18})`}>
                  <rect
                    x={-badgeW / 2}
                    y="-12"
                    width={badgeW}
                    height="24"
                    rx="12"
                    fill="#0f172a"
                    stroke={strokeCol}
                    strokeWidth="2"
                  />
                  <text
                    fontSize="11"
                    fontWeight="800"
                    textAnchor="middle"
                    fill="#ffffff"
                    dy="4.5"
                    className="font-mono tracking-wide"
                  >
                    {liveDist}
                  </text>
                </g>
              </g>
            );
          })()}

          {/* Calibrate tool preview */}
          {tool === 'calibrate' && points.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r="5" fill="#ffffff" stroke="#f59e0b" strokeWidth="2.5" />
          ))}
          {tool === 'calibrate' && points.length === 2 && (
            <line x1={points[0].x} y1={points[0].y} x2={points[1].x} y2={points[1].y} stroke="#f59e0b" strokeWidth="2.5" strokeDasharray="6 3" />
          )}
        </svg>

        {/* HTML Badges for Cloud Comments (Interactive) */}
        {pageAnnotations
          .filter(a => a.type === 'cloud' && a.points?.length >= 2)
          .map(ann => {
            const minX = Math.min(ann.points[0].x, ann.points[1].x) * scale;
            const minY = Math.min(ann.points[0].y, ann.points[1].y) * scale;
            const maxX = Math.max(ann.points[0].x, ann.points[1].x) * scale;

            return (
              <div
                key={`badge-${ann.id}`}
                style={{
                  position: 'absolute',
                  left: `${maxX - 10}px`,
                  top: `${Math.max(10, minY - 26)}px`,
                  transform: 'translate(-50%, -50%)',
                  zIndex: 20
                }}
                className="pointer-events-auto"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onEditComment) onEditComment(ann);
                  }}
                  className="px-2 py-0.5 rounded-full bg-black/85 hover:bg-black text-white text-[10px] font-bold shadow-md border border-white/20 flex items-center gap-1.5 transition transform hover:scale-105"
                  title="Ver o editar comentario de esta nube"
                >
                  <i className="fa-solid fa-cloud text-[#0ea5e9] text-[9px]"></i>
                  <span className="truncate max-w-[120px]">
                    {ann.comment ? ann.comment : 'Comentar'}
                  </span>
                </button>
              </div>
            );
          })}
      </div>

      {loading && (
        <div className="absolute inset-0 bg-[#000000]/80 backdrop-blur-md flex items-center justify-center z-50">
          <div className="flex flex-col items-center gap-6">
            <div className="w-16 h-16 border-4 border-[#333333]/20 border-t-[#333333] animate-spin rounded-full"></div>
            <div className="text-center">
              <span className="block text-[#333333] font-mono text-xs tracking-widest uppercase mb-1">Cargando Render BIM</span>
              <span className="text-[#A49FA6] text-[10px] uppercase font-bold tracking-widest">Calculando vectores...</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PdfRenderer;
