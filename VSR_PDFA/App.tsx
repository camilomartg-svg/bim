import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import PdfRenderer, { PdfRendererHandle } from './components/PdfRenderer';
import Toolbar from './components/Toolbar';
import ViewpointsPanel from './components/ViewpointsPanel';
import IncidenciasPanelReact from './components/IncidenciasPanelReact';
import SaveViewModal from './components/SaveViewModal';
import ShareViewModal from './components/ShareViewModal';
import CommentDialogModal from './components/CommentDialogModal';
import { Calibration, Tool, PdfAnnotation, PdfViewpointData } from './types';
import { loadSecurityContext, isUserAuthorizedForFile, cleanSpecialty } from './securityUtils';

interface DrawingItem {
  name: string;
  filename?: string;
  fileId?: string;
  folder: string;
}

interface ProjectMember {
  email: string;
  name?: string;
  role?: string;
}

const DRIVE_MODELS_FOLDER_ID = '1aWUNnLgjWBkA6wdCM99XMY9SU7eSDP-H';
const DRIVE_MODELS_API_URL = 'https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec';
const VIEWPOINTS_API_URL = 'https://script.google.com/macros/s/AKfycbyg9Bs9N1HnjHBpfqRaiB0HNDy5uS4QR6LqIPSZELLcoGR5Gvw64MUTBcqJlpsMK0w/exec';
const DRAWING_BASE_URL = 'https://raw.githubusercontent.com/camilomartg-svg/bim/main/VSR_PDF/public/Drawing';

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

const base64ToBytes = (base64: string): Uint8Array => {
  const binString = atob(base64);
  return Uint8Array.from(binString, (m) => m.charCodeAt(0));
};

const concatBytes = (arrays: Uint8Array[], totalLength: number): Uint8Array => {
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.byteLength;
  }
  return result;
};

const fetchDriveBytes = async (id: string, onProgress?: (percent: number) => void): Promise<Uint8Array> => {
  let limit = 2 * 1024 * 1024;
  let offset = 0;
  let total: number | null = null;
  const parts: Uint8Array[] = [];

  for (;;) {
    const url = new URL(DRIVE_MODELS_API_URL);
    url.searchParams.set('action', 'chunk');
    url.searchParams.set('id', id);
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('limit', String(limit));

    let payload: { data?: string; total?: number; nextOffset?: number; done?: boolean } | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        payload = await jsonpRequest<{ data?: string; total?: number; nextOffset?: number; done?: boolean }>(url, 45000);
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        const msg = String((e as any)?.message ?? '');
        const isTimeout = msg.includes('Tiempo de espera agotado');
        if (isTimeout && limit > 256 * 1024) {
          limit = Math.max(256 * 1024, Math.floor(limit / 2));
        }
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }

    if (!payload && lastErr) {
      throw lastErr;
    }
    if (!payload) {
      throw new Error('Respuesta inválida del servidor');
    }

    if (typeof payload.total === 'number') total = payload.total;
    const chunkBytes = payload.data ? base64ToBytes(payload.data) : new Uint8Array(0);
    parts.push(chunkBytes);
    offset = payload.nextOffset ?? offset + chunkBytes.byteLength;

    if (total && onProgress) {
      const pct = Math.min(100, Math.round((offset / total) * 100));
      onProgress(pct);
    }

    if (payload.done || (total && offset >= total)) break;
  }

  const finalLength = total ?? parts.reduce((acc, p) => acc + p.byteLength, 0);
  return concatBytes(parts, finalLength);
};

export const App: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [currentDrawing, setCurrentDrawing] = useState<DrawingItem | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(0.8);
  const [rotation, setRotation] = useState(0);
  const [, setDocumentText] = useState("");
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  
  const [activeTool, setActiveTool] = useState<Tool>('hand');
  const [showGrid, setShowGrid] = useState(false);
  const [isBlueprint, setIsBlueprint] = useState(false);
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [drawings, setDrawings] = useState<DrawingItem[]>([]);
  const [isLoadingDrawing, setIsLoadingDrawing] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [showSidebar, setShowSidebar] = useState(true);

  // 2D Annotations & Viewpoints State
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [activeColor, setActiveColor] = useState<string>('#e53e3e');
  const [activeRightTab, setActiveRightTab] = useState<'viewpoints' | 'incidencias' | null>('viewpoints');
  const [incidenciasCount, setIncidenciasCount] = useState<number>(0);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [shareModalViewpoint, setShareModalViewpoint] = useState<PdfViewpointData | null>(null);
  const [commentModalAnnotation, setCommentModalAnnotation] = useState<PdfAnnotation | null>(null);
  const [savedViewpoints, setSavedViewpoints] = useState<PdfViewpointData[]>([]);
  const [activeViewpointId, setActiveViewpointId] = useState<string | null>(null);
  const [isLoadingViewpoints, setIsLoadingViewpoints] = useState(false);
  const [projectMembers, setProjectMembers] = useState<ProjectMember[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);

  const rendererRef = useRef<PdfRendererHandle | null>(null);

  // Resizable Left Sidebar State
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [isResizing, setIsResizing] = useState(false);

  const startResizing = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  const stopResizing = useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = useCallback((e: MouseEvent) => {
    if (isResizing) {
      const newWidth = Math.min(Math.max(200, e.clientX), 600);
      setSidebarWidth(newWidth);
    }
  }, [isResizing]);

  useEffect(() => {
    window.addEventListener('mousemove', resize);
    window.addEventListener('mouseup', stopResizing);
    return () => {
      window.removeEventListener('mousemove', resize);
      window.removeEventListener('mouseup', stopResizing);
    };
  }, [resize, stopResizing]);

  // Resizable Viewpoints Panel State (Right side)
  const [viewpointsWidth, setViewpointsWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('nora_viewpoints_panel_width');
      if (saved) {
        const val = parseInt(saved, 10);
        if (!isNaN(val) && val >= 260 && val <= 1000) return val;
      }
    } catch {}
    return 380;
  });
  const [isResizingViewpoints, setIsResizingViewpoints] = useState(false);

  const startResizingViewpoints = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsResizingViewpoints(true);
  }, []);

  const stopResizingViewpoints = useCallback(() => {
    setIsResizingViewpoints(false);
  }, []);

  const resizeViewpoints = useCallback((clientX: number) => {
    const maxWidth = Math.min(900, Math.floor(window.innerWidth * 0.85));
    const newWidth = Math.min(Math.max(260, window.innerWidth - clientX), maxWidth);
    setViewpointsWidth(newWidth);
    try {
      localStorage.setItem('nora_viewpoints_panel_width', String(newWidth));
    } catch {}
  }, []);

  useEffect(() => {
    if (!isResizingViewpoints) return;

    const handleMouseMove = (e: MouseEvent) => {
      resizeViewpoints(e.clientX);
    };
    const handleMouseUp = () => {
      stopResizingViewpoints();
    };
    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches && e.touches[0]) {
        resizeViewpoints(e.touches[0].clientX);
      }
    };
    const handleTouchEnd = () => {
      stopResizingViewpoints();
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('touchmove', handleTouchMove);
    window.addEventListener('touchend', handleTouchEnd);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
    };
  }, [isResizingViewpoints, resizeViewpoints, stopResizingViewpoints]);

  // Load Current User and Project context
  useEffect(() => {
    try {
      const rawUser = sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount');
      if (rawUser) {
        setCurrentUser(JSON.parse(rawUser));
      }
    } catch (e) {
      console.warn('Error parseando usuario:', e);
    }
  }, []);

  const currentProjectId = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('project') || 'default';
  }, []);

  const currentCompanyId = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('empresa') || params.get('companyId') || '';
  }, []);

  const currentDriveFolderName = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('driveFolderName') || params.get('projectName') || '';
  }, []);

  // Initial Incidencias Count from localStorage
  useEffect(() => {
    try {
      const key = `nora_incidents_${currentCompanyId}_${currentProjectId}`;
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const active = parsed.filter(i => i && i.status !== 'ANULADA').length;
          setIncidenciasCount(active);
        }
      }
    } catch (_) {}
  }, [currentCompanyId, currentProjectId]);

  // Load Viewpoints from Cloud & Local Storage
  const loadCloudViewpoints = useCallback(async () => {
    setIsLoadingViewpoints(true);
    let loaded: PdfViewpointData[] = [];

    // 1. Load from Cloud
    try {
      const userEmail = currentUser?.email || currentUser?.username || '';
      const userQuery = userEmail ? `&userId=${encodeURIComponent(userEmail)}` : '';
      const response = await fetch(`${VIEWPOINTS_API_URL}?action=list${userQuery}&t=${Date.now()}`);
      if (response.ok) {
        const cloudData = await response.json();
        if (Array.isArray(cloudData)) {
          // Fetch full data for 2d_pdf items
          for (const item of cloudData) {
            if (item.category === '2D_PDF' || item.type === '2d_pdf' || (item.file && item.file.includes('2d'))) {
              try {
                const sep = item.file.includes('?') ? '&' : '?';
                const fileRes = await fetch(`${item.file}${sep}t=${Date.now()}`);
                if (fileRes.ok) {
                  const fullVp: PdfViewpointData = await fileRes.json();
                  if (fullVp && (fullVp.type === '2d_pdf' || fullVp.pdfState)) {
                    loaded.push(fullVp);
                  }
                }
              } catch {}
            }
          }
        }
      }
    } catch (err) {
      console.warn('[VSR_PDFA] Error cargando vistas desde la nube:', err);
    }

    // 2. Load Local Storage Viewpoints for this project
    try {
      const localRaw = localStorage.getItem(`nora_pdf_viewpoints_${currentProjectId}`);
      if (localRaw) {
        const localList: PdfViewpointData[] = JSON.parse(localRaw);
        if (Array.isArray(localList)) {
          const cloudIds = new Set(loaded.map(v => v.id));
          localList.forEach(lvp => {
            if (!cloudIds.has(lvp.id)) {
              loaded.push(lvp);
            }
          });
        }
      }
    } catch (err) {
      console.warn('[VSR_PDFA] Error cargando vistas locales:', err);
    }

    // 3. Extract viewpoints attached to project incidents
    try {
      const incRaw = localStorage.getItem(`nora_incidents_${currentCompanyId}_${currentProjectId}`);
      if (incRaw) {
        const incidents = JSON.parse(incRaw);
        if (Array.isArray(incidents)) {
          const ids = new Set(loaded.map(v => v.id));
          incidents.forEach(issue => {
            const allAtts = [
              ...(issue.attachments || []),
              ...(issue.comments || []).flatMap((c: any) => c.attachments || [])
            ];
            allAtts.forEach(att => {
              if (att?.viewpointData && (att.viewpointData.type === '2d_pdf' || att.viewpointData.pdfState)) {
                const vp = att.viewpointData;
                if (!ids.has(vp.id)) {
                  ids.add(vp.id);
                  loaded.push({ ...vp, status: 'COMPARTIDO' });
                }
              }
            });
          });
        }
      }
    } catch (_) {}

    setSavedViewpoints(loaded);
    setIsLoadingViewpoints(false);
  }, [currentUser, currentProjectId, currentCompanyId]);

  useEffect(() => {
    loadCloudViewpoints();
  }, [loadCloudViewpoints]);

  const handleFileSelect = (selectedFile: File, clearAnnotations = true) => {
    setFile(selectedFile);
    setCurrentPage(1);
    setCalibration(null);
    setDocumentText("");
    if (clearAnnotations) {
      setAnnotations([]);
      setActiveViewpointId(null);
    }
  };

  const onDocumentLoad = useCallback((pages: number, text: string) => {
    setTotalPages(pages);
    setDocumentText(text);
  }, []);

  const handleRotate = () => setRotation(prev => (prev + 90) % 360);
  const handleZoom = (delta: number) => setScale(prev => Math.max(0.1, Math.min(10, prev + delta)));

  // Load Drawings Catalog & Security Context
  useEffect(() => {
    const loadDrawings = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const project = params.get('project') || '';
        const driveFolderName = params.get('driveFolderName') || '';
        const folderId = params.get('driveFolderId') || DRIVE_MODELS_FOLDER_ID;
        const companyId = params.get('empresa') || '';

        let secCtx: any = null;
        try {
          secCtx = await loadSecurityContext(project, companyId);
          if (secCtx) {
            // Extract project members
            const members: ProjectMember[] = [];
            if (Array.isArray(secCtx.activeProject?.members)) {
              secCtx.activeProject.members.forEach((m: any) => {
                const email = typeof m === 'string' ? m : m.email || m.username;
                if (email) members.push({ email, name: m.name || email, role: m.role || 'Miembro' });
              });
            }
            if (Array.isArray(secCtx.currentCompany?.users)) {
              secCtx.currentCompany.users.forEach((u: any) => {
                if (u.email && !members.some(m => m.email.toLowerCase() === u.email.toLowerCase())) {
                  members.push({ email: u.email, name: u.name || u.email, role: u.role || 'Usuario' });
                }
              });
            }
            setProjectMembers(members);
          }
        } catch (se) {
          console.warn('Error cargando security context:', se);
        }

        if (project || driveFolderName || folderId) {
          const url = new URL(DRIVE_MODELS_API_URL);
          url.searchParams.set('action', 'list');
          url.searchParams.set('folderId', folderId);
          if (project) url.searchParams.set('project', project);
          if (driveFolderName) url.searchParams.set('driveFolderName', driveFolderName);
          url.searchParams.set('t', String(Date.now()));

          const data = await jsonpRequest<{ pdfs?: DrawingItem[] }>(url, 45000);
          const files = Array.isArray(data?.pdfs) ? data.pdfs : [];
          
          const processedFiles = files.map(item => {
            const fname = item.name || item.filename || '';
            const fid = item.fileId || '';
            const match = secCtx?.statusMap?.[fid] || secCtx?.statusMap?.[fname.toLowerCase()] || null;
            return {
              ...item,
              filename: fname,
              status: match?.status || 'EN_PROGRESO',
              changedBy: (match?.changedBy && match.changedBy.trim()) || (item as any).ownerName || 'UNASSIGNED',
              changedByEmail: (match?.changedByEmail && match.changedByEmail.trim()) || (item as any).ownerEmail || 'unassigned@nora.cde'
            };
          });

          const authorizedFiles = processedFiles.filter(f => isUserAuthorizedForFile(
            secCtx?.currentUser,
            f,
            secCtx?.activeProject,
            secCtx?.currentCompany,
            companyId,
            'view'
          ));

          setDrawings(authorizedFiles);
          return;
        }

        const response = await fetch(`${DRAWING_BASE_URL}/list.json`);
        if (!response.ok) return;
        const data: DrawingItem[] = await response.json();
        setDrawings(data);
      } catch (err) {
        console.error('loadDrawings error:', err);
      }
    };
    loadDrawings();
  }, []);

  const handleSelectDrawing = async (drawing: DrawingItem, clearAnnotations = true) => {
    setIsLoadingDrawing(true);
    setCurrentDrawing(drawing);
    if (clearAnnotations) {
      setAnnotations([]);
      setActiveViewpointId(null);
    }
    try {
      const fileCache = (window as any).NoraFileCache;
      if (drawing.fileId) {
        const cacheKey = `pdf:drive:${drawing.fileId}`;
        let cachedBuf: ArrayBuffer | null = null;
        if (fileCache && typeof fileCache.getBuffer === 'function') {
          try {
            cachedBuf = await fileCache.getBuffer(cacheKey);
          } catch (_) {}
        }

        let blob: Blob;
        if (cachedBuf && cachedBuf.byteLength > 0) {
          console.log(`[NoraFileCache] PDF cargado desde caché local (renovado por 21 días): ${drawing.name}`);
          blob = new Blob([cachedBuf], { type: 'application/pdf' });
        } else {
          const bytes = await fetchDriveBytes(drawing.fileId);
          blob = new Blob([bytes], { type: 'application/pdf' });
          if (fileCache && typeof fileCache.set === 'function' && bytes.byteLength > 0) {
            fileCache.set(cacheKey, bytes, {
              name: `${drawing.name}.pdf`,
              kind: 'pdf',
              mimeType: 'application/pdf',
              projectId: currentProjectId
            }).catch(() => {});
          }
        }
        const fileFromDrive = new File([blob], `${drawing.name}.pdf`, { type: 'application/pdf' });
        handleFileSelect(fileFromDrive, clearAnnotations);
      } else {
        const relativePath = (drawing.filename && drawing.filename.includes('/'))
          ? drawing.filename
          : (drawing.folder ? `${drawing.folder}/${drawing.filename || drawing.name}` : (drawing.filename || drawing.name));
        const encodedPath = relativePath
          .split('/')
          .map(segment => encodeURIComponent(segment))
          .join('/');
        const pdfPath = `${DRAWING_BASE_URL}/${encodedPath}`;
        const cacheKey = `pdf:url:${pdfPath}`;
        let cachedBuf: ArrayBuffer | null = null;
        if (fileCache && typeof fileCache.getBuffer === 'function') {
          try {
            cachedBuf = await fileCache.getBuffer(cacheKey);
          } catch (_) {}
        }

        let blob: Blob;
        if (cachedBuf && cachedBuf.byteLength > 0) {
          console.log(`[NoraFileCache] PDF estático cargado desde caché local (renovado por 21 días): ${drawing.name}`);
          blob = new Blob([cachedBuf], { type: 'application/pdf' });
        } else {
          const response = await fetch(pdfPath);
          if (!response.ok) return;
          const buf = await response.arrayBuffer();
          blob = new Blob([buf], { type: 'application/pdf' });
          if (fileCache && typeof fileCache.set === 'function' && buf.byteLength > 0) {
            fileCache.set(cacheKey, buf, {
              name: `${drawing.name}.pdf`,
              kind: 'pdf',
              mimeType: 'application/pdf',
              projectId: currentProjectId
            }).catch(() => {});
          }
        }
        const fileFromServer = new File([blob], `${drawing.name}.pdf`, { type: 'application/pdf' });
        handleFileSelect(fileFromServer, clearAnnotations);
      }
    } catch (err) {
      console.error('Error cargando plano:', err);
    } finally {
      setIsLoadingDrawing(false);
    }
  };

  const groupedDrawings = useMemo(() => {
    const groups: Record<string, { folder: string; items: DrawingItem[] }> = {};
    drawings.forEach(d => {
      const folderKey = cleanSpecialty(d.folder, d.name || d.filename);
      if (!groups[folderKey]) {
        groups[folderKey] = { folder: folderKey, items: [] };
      }
      groups[folderKey].items.push(d);
    });

    return Object.values(groups).sort((a, b) => a.folder.localeCompare(b.folder));
  }, [drawings]);

  useEffect(() => {
    if (drawings.length && Object.keys(expandedFolders).length === 0) {
      const init: Record<string, boolean> = {};
      drawings.forEach(d => {
        const specialty = cleanSpecialty(d.folder, d.name || d.filename);
        init[specialty] = false;
      });
      setExpandedFolders(init);
    }
  }, [drawings, expandedFolders]);

  // Auto-load pending 2D PDF viewpoint from Incidencias or 3D viewer, or fileId/file from URL
  useEffect(() => {
    if (drawings.length > 0) {
      // 1. Priority: pending 2D PDF viewpoint stored by Incidencias or another viewer
      if (!(window as any)._autoLoadedViewpoint) {
        try {
          const rawPending = localStorage.getItem('nora_pending_pdf_viewpoint');
          if (rawPending) {
            const pendingVp = JSON.parse(rawPending);
            localStorage.removeItem('nora_pending_pdf_viewpoint');
            if (pendingVp && (pendingVp.type === '2d_pdf' || pendingVp.pdfState)) {
              (window as any)._autoLoadedViewpoint = true;
              (window as any)._autoLoadedDrawing = true;
              handleApplyViewpoint(pendingVp, true);
              return;
            }
          }
        } catch (e) {
          console.warn('[VSR_PDFA] Error loading pending PDF viewpoint:', e);
        }
      }

      const params = new URLSearchParams(window.location.search);
      const autoLoadFileId = params.get('fileId');
      const autoLoadFilename = params.get('file');

      if ((autoLoadFileId || autoLoadFilename) && !(window as any)._autoLoadedDrawing) {
        (window as any)._autoLoadedDrawing = true;
        const normTarget = (autoLoadFilename || '').replace(/\.pdf$/i, '').trim().toLowerCase();
        const matchingItem = drawings.find((d) => {
          if (autoLoadFileId && d.fileId === autoLoadFileId) return true;
          if (!normTarget) return false;
          const normName = (d.name || '').replace(/\.pdf$/i, '').trim().toLowerCase();
          const normFile = (d.filename || '').replace(/\.pdf$/i, '').trim().toLowerCase();
          return normName === normTarget || normFile === normTarget;
        });

        if (matchingItem) {
          handleSelectDrawing(matchingItem);
          const specialty = cleanSpecialty(matchingItem.folder, matchingItem.name || matchingItem.filename);
          setExpandedFolders(prev => ({ ...prev, [specialty]: true }));
        }
      }
    }
  }, [drawings]);

  // Auto-load viewpoint if specified in URL (e.g. ?viewpointId=... or ?viewId=... or ?vista=...)
  useEffect(() => {
    if (savedViewpoints.length > 0 && !(window as any)._autoLoadedViewpoint) {
      const params = new URLSearchParams(window.location.search);
      const targetVpId = params.get('viewpointId') || params.get('viewId') || params.get('vista');
      if (targetVpId) {
        const matchVp = savedViewpoints.find(v => 
          v.id === targetVpId || 
          v.title.toLowerCase() === targetVpId.toLowerCase()
        );
        if (matchVp) {
          (window as any)._autoLoadedViewpoint = true;
          handleApplyViewpoint(matchVp);
          setActiveRightTab('viewpoints');
        }
      }
    }
  }, [savedViewpoints]);

  const toggleFolder = (folder: string) => {
    setExpandedFolders(prev => ({ ...prev, [folder]: !prev[folder] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    groupedDrawings.forEach(g => { next[g.folder] = true; });
    setExpandedFolders(next);
  };

  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    groupedDrawings.forEach(g => { next[g.folder] = false; });
    setExpandedFolders(next);
  };

  // --- Viewpoint Management Handlers ---

  const handleSaveViewpoint = async (meta: {
    title: string;
    description: string;
    category: string;
    sharedWith: string[];
  }) => {
    const pan = rendererRef.current?.getPan() || { x: 0, y: 0 };
    const thumbnail = rendererRef.current?.captureSnapshot() || undefined;

    const id = `vp_2d_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const userEmail = currentUser?.email || currentUser?.username || 'usuario@norabim.com';

    const newViewpoint: PdfViewpointData = {
      id,
      userId: userEmail,
      projectId: currentProjectId,
      title: meta.title,
      description: meta.description,
      category: meta.category || 'General',
      tags: ['2D', 'PDF', meta.category || 'General'],
      date: Date.now(),
      type: '2d_pdf',
      previewImage: thumbnail,
      sharedWith: meta.sharedWith,
      sharedAccess: meta.sharedWith.map(email => ({ userId: email, permission: 'view' })),
      status: 'EN_PROGRESO',
      camera: {
        position: [pan.x, pan.y, scale],
        target: [currentPage, rotation, 0],
        projection: 'Orthographic'
      },
      pdfState: {
        drawingName: currentDrawing?.name || file?.name || 'Plano',
        filename: currentDrawing?.filename,
        fileId: currentDrawing?.fileId,
        folder: currentDrawing?.folder,
        page: currentPage,
        scale,
        rotation,
        panX: pan.x,
        panY: pan.y
      },
      annotations: [...annotations]
    };

    // 1. Save locally
    const updatedList = [newViewpoint, ...savedViewpoints.filter(v => v.id !== id)];
    setSavedViewpoints(updatedList);
    setActiveViewpointId(id);
    try {
      localStorage.setItem(`nora_pdf_viewpoints_${currentProjectId}`, JSON.stringify(updatedList));
    } catch {}

    // 2. Save to Cloud API
    try {
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save',
          data: newViewpoint,
          requesterUserId: userEmail
        })
      });
      console.log('[VSR_PDFA] Vista guardada exitosamente en la nube');
    } catch (e) {
      console.warn('[VSR_PDFA] Error guardando vista en la nube:', e);
    }

    setActiveRightTab('viewpoints');
  };

  const handleApplyViewpoint = async (vp: PdfViewpointData, switchTab = true) => {
    setActiveViewpointId(vp.id);
    if (switchTab) {
      setActiveRightTab('viewpoints');
    }

    // 1. If different drawing, load drawing first
    const isDifferentDrawing = (vp.pdfState?.drawingName || vp.pdfState?.fileId || vp.pdfState?.filename) &&
      (!file || (vp.pdfState?.drawingName && !file.name.startsWith(vp.pdfState.drawingName)));

    if (isDifferentDrawing) {
      // Find matching drawing item
      const normDrawing = (vp.pdfState?.drawingName || '').replace(/\.pdf$/i, '').trim().toLowerCase();
      const normFilename = (vp.pdfState?.filename || '').replace(/\.pdf$/i, '').trim().toLowerCase();
      const match = drawings.find(d => {
        if (vp.pdfState?.fileId && d.fileId === vp.pdfState.fileId) return true;
        const normDName = (d.name || '').replace(/\.pdf$/i, '').trim().toLowerCase();
        const normDFilename = (d.filename || '').replace(/\.pdf$/i, '').trim().toLowerCase();
        return (
          (normDrawing && (normDrawing === normDName || normDrawing === normDFilename || normDrawing.includes(normDName) || normDName.includes(normDrawing))) ||
          (normFilename && (normFilename === normDName || normFilename === normDFilename))
        );
      });

      if (match) {
        const specialty = cleanSpecialty(match.folder, match.name || match.filename);
        setExpandedFolders(prev => ({ ...prev, [specialty]: true }));
        await handleSelectDrawing(match, false);
      }
    }

    // 2. Set page, scale, rotation
    if (vp.pdfState?.page) {
      setCurrentPage(vp.pdfState.page);
    }
    if (vp.pdfState?.scale) {
      setScale(vp.pdfState.scale);
    }
    if (typeof vp.pdfState?.rotation === 'number') {
      setRotation(vp.pdfState.rotation);
    }

    // 3. Restore pan offset
    if (typeof vp.pdfState?.panX === 'number' && typeof vp.pdfState?.panY === 'number') {
      setTimeout(() => {
        rendererRef.current?.setPan(vp.pdfState.panX, vp.pdfState.panY);
      }, 100);
    }

    // 4. Restore annotations
    if (Array.isArray(vp.annotations)) {
      setAnnotations([...vp.annotations]);
    } else {
      setAnnotations([]);
    }
  };

  const handleDeleteViewpoint = async (id: string) => {
    const updated = savedViewpoints.filter(v => v.id !== id);
    setSavedViewpoints(updated);
    if (activeViewpointId === id) setActiveViewpointId(null);

    try {
      localStorage.setItem(`nora_pdf_viewpoints_${currentProjectId}`, JSON.stringify(updated));
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'delete', id })
      });
    } catch (e) {
      console.warn('[VSR_PDFA] Error borrando vista en la nube:', e);
    }
  };

  const handleSaveShare = async (viewpointId: string, sharedEmails: string[]) => {
    const vp = savedViewpoints.find(v => v.id === viewpointId);
    if (!vp) return;

    const updated: PdfViewpointData = {
      ...vp,
      sharedWith: sharedEmails,
      sharedAccess: sharedEmails.map(email => ({ userId: email, permission: 'view' }))
    };

    const updatedList = savedViewpoints.map(v => v.id === viewpointId ? updated : v);
    setSavedViewpoints(updatedList);

    try {
      localStorage.setItem(`nora_pdf_viewpoints_${currentProjectId}`, JSON.stringify(updatedList));
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save',
          data: updated,
          requesterUserId: currentUser?.email || currentUser?.username
        })
      });
    } catch (e) {
      console.warn('[VSR_PDFA] Error actualizando compartición en la nube:', e);
    }
  };

  const handleUndoPageAnnotation = useCallback(() => {
    setAnnotations(prev => {
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].page === currentPage) {
          return [...prev.slice(0, i), ...prev.slice(i + 1)];
        }
      }
      return prev;
    });
  }, [currentPage]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea') {
          e.preventDefault();
          handleUndoPageAnnotation();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndoPageAnnotation]);

  const handleClearPageAnnotations = () => {
    if (confirm('¿Deseas borrar todas las anotaciones de la página actual?')) {
      setAnnotations(prev => prev.filter(a => a.page !== currentPage));
    }
  };

  const handleSaveCloudComment = (commentText: string) => {
    if (!commentModalAnnotation) return;
    setAnnotations(prev => prev.map(a => 
      a.id === commentModalAnnotation.id ? { ...a, comment: commentText } : a
    ));
    setCommentModalAnnotation(null);
  };

  const handleDeleteCloudAnnotation = () => {
    if (!commentModalAnnotation) return;
    setAnnotations(prev => prev.filter(a => a.id !== commentModalAnnotation.id));
    setCommentModalAnnotation(null);
  };

  // Viewpoint Integration Helpers for Incidencias
  const captureCurrentView = useCallback(() => {
    const pan = rendererRef.current?.getPan() || { x: 0, y: 0 };
    const thumbnail = rendererRef.current?.captureSnapshot() || '';
    const currentViewpoint: PdfViewpointData = {
      id: `vp_2d_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      userId: currentUser?.email || currentUser?.username || 'usuario@norabim.com',
      projectId: currentProjectId,
      title: `Vista 2D: ${currentDrawing?.name || file?.name || 'Plano'}`,
      description: `Pág. ${currentPage} - Zoom ${Math.round(scale * 100)}%`,
      category: 'General',
      tags: ['2D', 'PDF', 'Incidencia'],
      date: Date.now(),
      type: '2d_pdf',
      previewImage: thumbnail,
      sharedWith: [],
      sharedAccess: [],
      status: 'EN_PROGRESO',
      camera: {
        position: [pan.x, pan.y, scale],
        target: [currentPage, rotation, 0],
        projection: 'Orthographic'
      },
      pdfState: {
        drawingName: currentDrawing?.name || file?.name || 'Plano',
        filename: currentDrawing?.filename,
        fileId: currentDrawing?.fileId,
        folder: currentDrawing?.folder,
        page: currentPage,
        scale,
        rotation,
        panX: pan.x,
        panY: pan.y
      },
      annotations: [...annotations]
    };

    return {
      name: currentViewpoint.title,
      thumbnail,
      viewpointData: currentViewpoint
    };
  }, [currentDrawing, file, currentPage, scale, rotation, annotations, currentProjectId, currentUser]);

  const getSavedViews = useCallback(() => {
    let list = savedViewpoints;
    if (!list || list.length === 0) {
      try {
        const raw = localStorage.getItem(`nora_pdf_viewpoints_${currentProjectId}`);
        if (raw) list = JSON.parse(raw);
      } catch (_) {}
    }
    return (list || []).map(vp => ({
      id: vp.id,
      title: vp.title || (vp as any).name || 'Vista',
      previewImage: vp.previewImage || (vp as any).thumbnail || '',
      viewpointData: vp
    }));
  }, [savedViewpoints, currentProjectId]);

  const handleRestoreViewpointFromIssue = useCallback(async (viewpointData: any) => {
    if (!viewpointData) return;
    await handleApplyViewpoint(viewpointData, false);
  }, [drawings, file]);

  const handleShareViewpointFromIssue = useCallback(async (viewpointData: any, memberEmails: string[]) => {
    if (!viewpointData) return;
    const vpId = viewpointData.id || `vp_2d_${Date.now()}`;
    const userEmail = (currentUser?.email || currentUser?.username || 'usuario@norabim.com').toLowerCase().trim();
    const cleanEmails = Array.from(new Set([...(viewpointData.sharedWith || []), ...memberEmails].map(e => String(e).toLowerCase().trim())));

    const updatedVp: PdfViewpointData = {
      ...viewpointData,
      id: vpId,
      userId: viewpointData.userId || userEmail,
      projectId: currentProjectId,
      status: 'COMPARTIDO',
      sharedWith: cleanEmails,
      sharedAccess: cleanEmails.map(email => ({ userId: email, permission: 'view' }))
    };

    setSavedViewpoints(prev => {
      const idx = prev.findIndex(v => v.id === vpId);
      const nextList = idx >= 0
        ? prev.map((v, i) => i === idx ? updatedVp : v)
        : [updatedVp, ...prev];

      try {
        localStorage.setItem(`nora_pdf_viewpoints_${currentProjectId}`, JSON.stringify(nextList));
      } catch (_) {}

      return nextList;
    });

    try {
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save',
          data: updatedVp,
          requesterUserId: userEmail
        })
      });
      console.log('[VSR_PDFA] Vista compartida con involucrados guardada en la nube');
    } catch (e) {
      console.warn('[VSR_PDFA] Error guardando vista compartida en la nube:', e);
    }
  }, [currentProjectId, currentUser]);

  useEffect(() => {
    const handleSyncIncidents = (e: any) => {
      const incidents = e?.detail?.incidents;
      if (Array.isArray(incidents)) {
        const extracted: PdfViewpointData[] = [];
        incidents.forEach((issue: any) => {
          const allAtts = [
            ...(issue.attachments || []),
            ...(issue.comments || []).flatMap((c: any) => c.attachments || [])
          ];
          allAtts.forEach((att: any) => {
            if (att?.viewpointData && (att.viewpointData.type === '2d_pdf' || att.viewpointData.pdfState)) {
              extracted.push({
                ...att.viewpointData,
                status: 'COMPARTIDO'
              });
            }
          });
        });
        if (extracted.length > 0) {
          setSavedViewpoints(prev => {
            const map = new Map<string, PdfViewpointData>();
            prev.forEach(v => map.set(v.id, v));
            let added = false;
            extracted.forEach(ev => {
              if (!map.has(ev.id)) {
                map.set(ev.id, ev);
                added = true;
              }
            });
            if (!added) return prev;
            const next = Array.from(map.values());
            try {
              localStorage.setItem(`nora_pdf_viewpoints_${currentProjectId}`, JSON.stringify(next));
            } catch (_) {}
            return next;
          });
        }
      }
    };

    window.addEventListener('nora_incidents_updated', handleSyncIncidents);
    return () => {
      window.removeEventListener('nora_incidents_updated', handleSyncIncidents);
    };
  }, [currentProjectId]);

  return (
    <div className={`flex h-screen w-full overflow-hidden select-none ${theme === 'dark' ? 'theme-dark' : 'theme-light'}`}>
      <div className="flex-1 flex flex-col min-w-0 h-full relative">
        <Toolbar
          file={file}
          activeTool={activeTool}
          scale={scale}
          showGrid={showGrid}
          isBlueprint={isBlueprint}
          onToolChange={setActiveTool}
          onZoom={handleZoom}
          onRotate={handleRotate}
          onShowGridToggle={() => setShowGrid(!showGrid)}
          onBlueprintToggle={() => setIsBlueprint(!isBlueprint)}
          theme={theme}
          onThemeToggle={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))}
          sidebarVisible={showSidebar}
          onSidebarToggle={() => setShowSidebar(v => !v)}
          activeColor={activeColor}
          onColorChange={setActiveColor}
          onUndoAnnotation={handleUndoPageAnnotation}
          canUndoAnnotation={annotations.some(a => a.page === currentPage)}
          onClearAnnotations={handleClearPageAnnotations}
          viewpointsVisible={activeRightTab === 'viewpoints'}
          onToggleViewpoints={() => setActiveRightTab(curr => curr === 'viewpoints' ? null : 'viewpoints')}
          onOpenSaveView={() => setIsSaveModalOpen(true)}
          viewpointsCount={savedViewpoints.length}
          incidenciasVisible={activeRightTab === 'incidencias'}
          onToggleIncidencias={() => setActiveRightTab(curr => curr === 'incidencias' ? null : 'incidencias')}
          incidenciasCount={incidenciasCount}
          currentUser={currentUser}
        />

        {file && (
          <div
            className={`absolute bottom-6 right-6 px-4 py-2 rounded-xl flex items-center gap-6 z-40 shadow-2xl border ${
              theme === 'dark'
                ? 'bg-[#000000]/90 border-[#605E62]'
                : 'bg-[#FFFFFF] border-[#C5C0C8]'
            }`}
          >
            <div
              className={`flex items-center gap-3 pr-4 border-r ${
                theme === 'dark' ? 'border-[#605E62]' : 'border-[#C5C0C8]'
              }`}
            >
              <button
                onClick={() => currentPage > 1 && setCurrentPage(p => p - 1)}
                disabled={currentPage <= 1}
                className={`w-8 h-8 flex items-center justify-center rounded disabled:opacity-20 transition ${
                  theme === 'dark'
                    ? 'hover:bg-[#605E62] text-[#C5C0C8]'
                    : 'hover:bg-[#F3F3F3] text-[#605E62]'
                }`}
              >
                <i className="fa-solid fa-chevron-left text-xs"></i>
              </button>
              <span
                className={`text-[10px] font-bold min-w-[80px] text-center uppercase tracking-widest ${
                  theme === 'dark' ? 'text-[#C5C0C8]' : 'text-[#605E62]'
                }`}
              >
                PLANO {currentPage} / {totalPages}
              </span>
              <button
                onClick={() => currentPage < totalPages && setCurrentPage(p => p + 1)}
                disabled={currentPage >= totalPages}
                className={`w-8 h-8 flex items-center justify-center rounded disabled:opacity-20 transition ${
                  theme === 'dark'
                    ? 'hover:bg-[#605E62] text-[#C5C0C8]'
                    : 'hover:bg-[#F3F3F3] text-[#605E62]'
                }`}
              >
                <i className="fa-solid fa-chevron-right text-xs"></i>
              </button>
            </div>
            {calibration ? (
              <div className="flex items-center gap-2 text-[#333333] text-[10px] font-black animate-pulse">
                <i className="fa-solid fa-check-circle"></i> ESCALA CALIBRADA
              </div>
            ) : (
              <div
                className={`text-[9px] font-bold uppercase ${
                  theme === 'dark' ? 'text-[#827E84]' : 'text-[#605E62]'
                }`}
              >
                Escala no definida
              </div>
            )}
          </div>
        )}

        {/* Main Workspace Layout */}
        <main className={`flex-1 relative overflow-hidden flex ${isResizing ? 'cursor-col-resize select-none' : ''}`}>
          {/* Left Sidebar: Planos BIM */}
          {showSidebar && (
            <aside 
              style={{ width: `${sidebarWidth}px` }}
              className="sidebar-panel border-r border-[var(--border-color)] flex-shrink-0 flex flex-col pb-16 transition-colors duration-200 relative select-none"
            >
              <div className="px-4 py-3 border-b border-[var(--border-color)]">
                <h2 className="text-[11px] font-black tracking-[0.18em] uppercase text-[var(--text-black)]">
                  Planos BIM
                </h2>
                <p className="text-[10px] mt-1 text-[var(--text-med-gray)]">
                  Selecciona un plano de la galería.
                </p>
              </div>
              <div className="px-4 py-2 border-b border-[var(--border-color)] flex items-center gap-2">
                <button 
                  onClick={expandAll} 
                  className="text-[10px] px-2 py-1 rounded border border-[var(--border-color)] bg-[var(--bg-white)] text-[var(--text-dark-gray)] hover:bg-[var(--bg-light-gray)] hover:text-[var(--primary-color)] transition"
                >
                  Expandir todo
                </button>
                <button 
                  onClick={collapseAll} 
                  className="text-[10px] px-2 py-1 rounded border border-[var(--border-color)] bg-[var(--bg-white)] text-[var(--text-dark-gray)] hover:bg-[var(--bg-light-gray)] hover:text-[var(--primary-color)] transition"
                >
                  Contraer todo
                </button>
              </div>
              <div className="flex-1 overflow-y-auto py-2 px-2 pb-16 space-y-1 bg-[var(--bg-light-gray)]">
                {groupedDrawings.map(group => (
                  <div key={group.folder} className="mb-2">
                    <div className="px-1 py-1 text-[9px] font-bold uppercase tracking-[0.16em] flex items-center justify-between text-[var(--text-med-gray)]">
                      <span>{group.folder}</span>
                      <button 
                        onClick={() => toggleFolder(group.folder)} 
                        className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-dark-gray)] hover:bg-[var(--bg-light-gray)] hover:text-[var(--primary-color)] transition"
                      >
                        <i className={`fa-solid ${expandedFolders[group.folder] ? 'fa-chevron-down' : 'fa-chevron-right'} text-xs`}></i>
                      </button>
                    </div>
                    {expandedFolders[group.folder] && (
                      <div className="space-y-1 pl-1">
                        {group.items.map(drawing => {
                          const isActive = file && file.name.startsWith(drawing.name);
                          return (
                            <button
                              key={`${group.folder}-${drawing.filename || drawing.name}`}
                              onClick={() => handleSelectDrawing(drawing)}
                              className={`w-full text-left px-3 py-2 rounded-lg text-[11px] font-medium transition border ${
                                isActive
                                  ? 'bg-[var(--primary-color)] text-[var(--bg-white)] border-[var(--primary-color)] shadow-sm'
                                  : 'bg-[var(--bg-white)] hover:bg-[var(--bg-light-gray)] text-[var(--text-dark-gray)] border-[var(--border-color)]'
                              }`}
                            >
                              <span className="block truncate">{drawing.name}</span>
                              <span className={`block text-[9px] mt-0.5 ${isActive ? 'text-[var(--bg-white)] opacity-80' : 'text-[var(--text-med-gray)]'}`}>
                                {cleanSpecialty(drawing.folder, drawing.name || drawing.filename)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              
              {/* Drag Handle for Resizing */}
              <div
                onMouseDown={startResizing}
                className={`resizer ${isResizing ? 'resizing' : ''}`}
              />
            </aside>
          )}

          {/* Center: PDF Viewer with SVG Annotations */}
          <div className="flex-1 relative flex flex-col viewer-panel transition-colors duration-200">
            <PdfRenderer 
              file={file} 
              currentPage={currentPage} 
              scale={scale} 
              rotation={rotation}
              tool={activeTool}
              showGrid={showGrid}
              isBlueprint={isBlueprint}
              calibration={calibration}
              onCalibrationComplete={setCalibration}
              onDocumentLoad={onDocumentLoad}
              onFileSelect={handleFileSelect}
              onToolChange={setActiveTool}
              onZoom={setScale}
              annotations={annotations}
              onAnnotationsChange={setAnnotations}
              activeColor={activeColor}
              onEditComment={(ann) => setCommentModalAnnotation(ann)}
              rendererRef={rendererRef}
            />

            {isLoadingDrawing && (
              <div className="absolute inset-0 bg-[#000000]/80 flex items-center justify-center z-40">
                <div className="px-4 py-3 rounded-xl bg-[#0D0D0D] border border-[#605E62]/60 shadow-2xl flex items-center gap-3">
                  <div className="w-6 h-6 border-2 border-[#333333]/20 border-t-[#333333] rounded-full animate-spin" />
                  <span className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#C5C0C8]">Cargando plano desde galería...</span>
                </div>
              </div>
            )}
          </div>

          {/* Right Panel: Viewpoints (Vistas 2D) */}
          <ViewpointsPanel
            isOpen={activeRightTab === 'viewpoints'}
            onClose={() => setActiveRightTab(null)}
            viewpoints={savedViewpoints}
            activeViewpointId={activeViewpointId}
            onApplyViewpoint={handleApplyViewpoint}
            onDeleteViewpoint={handleDeleteViewpoint}
            onShareViewpoint={(vp) => setShareModalViewpoint(vp)}
            onOpenSaveModal={() => setIsSaveModalOpen(true)}
            currentUser={currentUser}
            theme={theme}
            isLoading={isLoadingViewpoints}
            onRefresh={loadCloudViewpoints}
            width={viewpointsWidth}
            onStartResizing={startResizingViewpoints}
            isResizing={isResizingViewpoints}
            onSwitchToIncidencias={() => setActiveRightTab('incidencias')}
            incidenciasCount={incidenciasCount}
          />

          {/* Right Panel: Incidencias (Hallazgos / Issues) */}
          <IncidenciasPanelReact
            isOpen={activeRightTab === 'incidencias'}
            onClose={() => setActiveRightTab(null)}
            companyId={currentCompanyId}
            projectId={currentProjectId}
            driveFolderName={currentDriveFolderName}
            currentUser={currentUser}
            onRestoreViewpoint={handleRestoreViewpointFromIssue}
            captureCurrentView={captureCurrentView}
            getSavedViews={getSavedViews}
            onShareViewpoint={handleShareViewpointFromIssue}
            width={viewpointsWidth}
            onStartResizing={startResizingViewpoints}
            isResizing={isResizingViewpoints}
            onCountsUpdate={setIncidenciasCount}
            onSwitchToViewpoints={() => setActiveRightTab('viewpoints')}
            viewpointsCount={savedViewpoints.length}
          />
        </main>
      </div>

      {/* Save View Modal */}
      <SaveViewModal
        isOpen={isSaveModalOpen}
        onClose={() => setIsSaveModalOpen(false)}
        previewImage={rendererRef.current?.captureSnapshot() || null}
        drawingName={currentDrawing?.name || file?.name || 'Plano'}
        pageNumber={currentPage}
        annotationCount={annotations.filter(a => a.page === currentPage).length}
        projectMembers={projectMembers}
        onSave={handleSaveViewpoint}
      />

      {/* Share View Modal */}
      <ShareViewModal
        isOpen={Boolean(shareModalViewpoint)}
        onClose={() => setShareModalViewpoint(null)}
        viewpoint={shareModalViewpoint}
        projectMembers={projectMembers}
        onSaveShare={handleSaveShare}
      />

      {/* Comment Dialog Modal for Revision Clouds */}
      <CommentDialogModal
        isOpen={Boolean(commentModalAnnotation)}
        onClose={() => setCommentModalAnnotation(null)}
        initialComment={commentModalAnnotation?.comment || ''}
        onSave={handleSaveCloudComment}
        onDelete={handleDeleteCloudAnnotation}
      />
    </div>
  );
};

export default App;
