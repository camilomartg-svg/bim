import React, { useState, useCallback, useRef, useEffect, Component, ErrorInfo } from 'react'
import { Calibration, Tool, SnapSettings, DwgViewpointData, DwgViewState } from './types'
import DwgRenderer, { DwgRendererHandle } from './components/DwgRenderer'
import { loadSecurityContext, isUserAuthorizedForFile } from './securityUtils'
import { UserHeader } from './components/UserHeader'
import DwgViewpointsPanel from './components/DwgViewpointsPanel'
import SaveDwgViewModal, { ProjectMember } from './components/SaveDwgViewModal'
import ShareDwgViewModal from './components/ShareDwgViewModal'
import { IncidenciasPanelReact } from './components/IncidenciasPanelReact'

// Error Boundary Component
class ErrorBoundary extends Component<{ children: React.ReactNode }, { hasError: boolean, error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('DwgRenderer crashed:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center h-full bg-slate-900 text-red-400 p-8 text-center">
          <i className="fa-solid fa-bug text-4xl mb-4"></i>
          <h2 className="text-xl font-bold mb-2">Algo salió mal en el visor</h2>
          <p className="text-sm bg-slate-950 p-4 rounded border border-red-900/50 font-mono mb-4 max-w-2xl break-all">
            {this.state.error?.message}
          </p>
          <button 
            onClick={() => this.setState({ hasError: false, error: null })}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded text-white text-sm"
          >
            Intentar recargar
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

interface RepoFile {
  name: string
  filename?: string
  fileId?: string
  description?: string
  folder?: string
}

const DRIVE_MODELS_FOLDER_ID = '1aWUNnLgjWBkA6wdCM99XMY9SU7eSDP-H';
const DRIVE_MODELS_API_URL = 'https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec';
const VIEWPOINTS_API_URL = 'https://script.google.com/macros/s/AKfycbyg9Bs9N1HnjHBpfqRaiB0HNDy5uS4QR6LqIPSZELLcoGR5Gvw64MUTBcqJlpsMK0w/exec';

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
    if (!payload) throw (lastErr instanceof Error ? lastErr : new Error('No se pudo descargar el chunk de Drive.'));

    const chunk = payload.data ? base64ToBytes(payload.data) : new Uint8Array(0);
    parts.push(chunk);
    if (typeof payload.total === 'number' && Number.isFinite(payload.total)) total = payload.total;
    offset = typeof payload.nextOffset === 'number' && Number.isFinite(payload.nextOffset) ? payload.nextOffset : offset + chunk.byteLength;
    
    if (onProgress && total) {
      onProgress(Math.min(100, Math.round((offset / total) * 100)));
    }
    
    if (payload.done) break;
    if (chunk.byteLength === 0) break;
    if (total !== null && offset >= total) break;
  }

  const finalTotal = total ?? parts.reduce((a, b) => a + b.byteLength, 0);
  return concatBytes(parts, finalTotal);
};

const App: React.FC = () => {
  const [file, setFile] = useState<File | null>(null)
  const [activeTool, setActiveTool] = useState<Tool>('hand')
  const [showGrid, setShowGrid] = useState(false)
  const [showZoomSlider, setShowZoomSlider] = useState(false)
  const [calibration, setCalibration] = useState<Calibration | null>(null)
  const [snapSettings, setSnapSettings] = useState<SnapSettings>({
    enableEndpoint: true,
    enableMidpoint: true,
    thresholdPx: 18
  })
  
  // Repository files state
  const [repoFiles, setRepoFiles] = useState<RepoFile[]>([])
  const [selectedRepoFile, setSelectedRepoFile] = useState<RepoFile | null>(null)
  const [isLoadingRepo, setIsLoadingRepo] = useState(false)
  const [isDownloading, setIsDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [isSidebarOpen, setIsSidebarOpen] = useState(true)
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({})
  const [isDarkMode, setIsDarkMode] = useState(true)

  // Viewpoints & Right Panel State
  const rendererRef = useRef<DwgRendererHandle | null>(null)
  const pendingViewStateRef = useRef<Partial<DwgViewState> | null>(null)
  const [activeRightTab, setActiveRightTab] = useState<'viewpoints' | 'incidencias' | null>('viewpoints')
  const [rightPanelWidth, setRightPanelWidth] = useState(() => {
    const saved = localStorage.getItem('vsr_dwga_right_panel_width');
    return saved ? Math.min(Math.max(parseInt(saved, 10), 280), 560) : 340;
  })
  const [incidenciasPanelWidth, setIncidenciasPanelWidth] = useState(() => {
    const saved = localStorage.getItem('vsr_dwga_incidencias_panel_width');
    return saved ? Math.min(Math.max(parseInt(saved, 10), 420), 960) : 680;
  })
  const [isResizingRight, setIsResizingRight] = useState(false)
  const [savedViewpoints, setSavedViewpoints] = useState<DwgViewpointData[]>([])
  const [activeViewpointId, setActiveViewpointId] = useState<string | null>(null)
  const [isLoadingViewpoints, setIsLoadingViewpoints] = useState(false)
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false)
  const [pendingPreviewImage, setPendingPreviewImage] = useState<string | null>(null)
  const [pendingLayoutName, setPendingLayoutName] = useState<string>('Modelo')
  const [pendingMeasureCount, setPendingMeasureCount] = useState<number>(0)
  const [pendingAnnotationCount, setPendingAnnotationCount] = useState<number>(0)
  const [shareModalViewpoint, setShareModalViewpoint] = useState<DwgViewpointData | null>(null)
  const [projectMembers, setProjectMembers] = useState<ProjectMember[]>([])
  const [currentUser, setCurrentUser] = useState<any>(() => {
    try {
      return JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null')
    } catch {
      return null
    }
  })

  const currentProjectId = React.useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('project') || params.get('driveFolderName') || 'general'
  }, [])

  const currentCompanyId = React.useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('empresa') || ''
  }, [])

  const currentDriveFolderName = React.useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('driveFolderName') || ''
  }, [])

  const [incidenciasCount, setIncidenciasCount] = useState<number>(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const proj = params.get('project') || params.get('driveFolderName') || 'general'
      const comp = params.get('empresa') || ''
      const raw = localStorage.getItem(`nora_incidents_${comp}_${proj}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) return parsed.length
      }
    } catch {}
    return 0
  })

  // Right Panel Resizing Logic
  const startResizingRight = useCallback((e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsResizingRight(true);
  }, []);

  useEffect(() => {
    if (!isResizingRight) return;
    const handleMove = (e: MouseEvent | TouchEvent) => {
      const clientX = 'touches' in e ? e.touches[0]?.clientX : e.clientX;
      if (typeof clientX !== 'number') return;
      if (activeRightTab === 'incidencias') {
        const newWidth = Math.min(Math.max(window.innerWidth - clientX, 420), Math.min(960, window.innerWidth - 120));
        setIncidenciasPanelWidth(newWidth);
        localStorage.setItem('vsr_dwga_incidencias_panel_width', String(newWidth));
      } else {
        const newWidth = Math.min(Math.max(window.innerWidth - clientX, 280), 560);
        setRightPanelWidth(newWidth);
        localStorage.setItem('vsr_dwga_right_panel_width', String(newWidth));
      }
    };
    const handleUp = () => setIsResizingRight(false);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleMove);
    window.addEventListener('touchend', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleMove);
      window.removeEventListener('touchend', handleUp);
    };
  }, [isResizingRight, activeRightTab]);

  // Sidebar Resizing Logic
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem('vsr_dwga_sidebar_width');
    return saved ? parseInt(saved, 10) : 300;
  });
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
      const newWidth = Math.min(Math.max(e.clientX, 180), 500);
      setSidebarWidth(newWidth);
      localStorage.setItem('vsr_dwga_sidebar_width', String(newWidth));
    }
  }, [isResizing]);

  React.useEffect(() => {
    if (isResizing) {
      window.addEventListener('mousemove', resize);
      window.addEventListener('mouseup', stopResizing);
    } else {
      window.removeEventListener('mousemove', resize);
      window.removeEventListener('mouseup', stopResizing);
    }
    return () => {
      window.removeEventListener('mousemove', resize);
      window.removeEventListener('mouseup', stopResizing);
    };
  }, [isResizing, resize, stopResizing]);

  // Sync dark mode with HTML and body elements (incidencias.css uses body.dark-mode)
  React.useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark')
      document.body.classList.add('dark-mode')
    } else {
      document.documentElement.classList.remove('dark')
      document.body.classList.remove('dark-mode')
    }
  }, [isDarkMode])

  // Load files on mount
  React.useEffect(() => {
    loadRepoFiles()
  }, [])

  React.useEffect(() => {
    if (repoFiles.length > 0) {
      const params = new URLSearchParams(window.location.search)
      const autoLoadFileId = params.get('fileId')
      const autoLoadFilename = params.get('file')

      if ((autoLoadFileId || autoLoadFilename) && !(window as any)._autoLoadedFile) {
        (window as any)._autoLoadedFile = true
        const matchingItem = repoFiles.find((f) =>
          (autoLoadFileId && f.fileId === autoLoadFileId) ||
          (autoLoadFilename && (f.name === autoLoadFilename || f.filename === autoLoadFilename))
        )

        if (matchingItem) {
          selectRepoFile(matchingItem)
          if (matchingItem.folder) {
            setCollapsedFolders(prev => ({ ...prev, [matchingItem.folder!]: false }))
          }
        }
      }
    }
  }, [repoFiles])



  const loadRepoFiles = async () => {
    setIsLoadingRepo(true)
    try {
      const params = new URLSearchParams(window.location.search)
      const project = params.get('project') || ''
      const driveFolderName = params.get('driveFolderName') || ''
      const folderId = params.get('driveFolderId') || DRIVE_MODELS_FOLDER_ID
      const companyId = params.get('empresa') || ''
      
      let secCtx: any = null
      try {
        secCtx = await loadSecurityContext(project, companyId)
        if (secCtx?.currentUser) setCurrentUser(secCtx.currentUser)

        // Extract project members for sharing viewpoints
        const memberMap = new Map<string, ProjectMember>()
        const addMember = (email: string, name?: string, role?: string) => {
          const clean = String(email || '').trim().toLowerCase()
          if (!clean || !clean.includes('@')) return
          if (!memberMap.has(clean)) {
            memberMap.set(clean, { email: clean, name: name || clean.split('@')[0], role })
          }
        }
        const ap = secCtx?.activeProject
        if (ap) {
          (ap.members || []).forEach((m: any) => {
            if (typeof m === 'string') addMember(m)
            else if (m?.email) addMember(m.email, m.name, m.role)
          })
          ;(ap.iso19650?.projectAdmins || []).forEach((e: string) => addMember(e, undefined, 'Admin Proyecto'))
          ;(ap.iso19650?.deliveryTeams || []).forEach((dt: any) => {
            if (dt.leadEmail) addMember(dt.leadEmail, undefined, dt.name)
            ;(dt.members || []).forEach((e: string) => addMember(e, undefined, dt.name))
            ;(dt.taskTeams || []).forEach((tt: any) => {
              ;(tt.members || []).forEach((e: string) => addMember(e, undefined, tt.name))
            })
          })
          ;(ap.iso19650?.receiverTeams || []).forEach((rt: any) => {
            if (rt.leadEmail) addMember(rt.leadEmail, undefined, rt.name)
            ;(rt.members || []).forEach((e: string) => addMember(e, undefined, rt.name))
          })
        }
        ;(secCtx?.currentCompany?.members || []).forEach((m: any) => {
          if (m?.email && memberMap.has(String(m.email).trim().toLowerCase())) {
            const cur = memberMap.get(String(m.email).trim().toLowerCase())!
            if (m.name) cur.name = m.name
          }
        })
        setProjectMembers(Array.from(memberMap.values()))
      } catch (se) {
        console.warn('Error loading security context:', se)
      }

      if (project || driveFolderName || folderId) {
        const url = new URL(DRIVE_MODELS_API_URL)
        url.searchParams.set('action', 'list')
        url.searchParams.set('folderId', folderId)
        if (project) url.searchParams.set('project', project)
        if (driveFolderName) url.searchParams.set('driveFolderName', driveFolderName)
        url.searchParams.set('t', String(Date.now()))
        
        const data = await jsonpRequest<{ dwgs?: RepoFile[] }>(url, 45000)
        const files = Array.isArray(data?.dwgs) ? data.dwgs : []
        
        const processedFiles = files.map(item => {
          const fname = item.name || item.filename || ''
          const fid = item.fileId || ''
          const match = secCtx?.statusMap?.[fid] || secCtx?.statusMap?.[fname.toLowerCase()] || null
          return {
            ...item,
            filename: fname,
            status: match?.status || 'EN_PROGRESO',
            changedBy: (match?.changedBy && match.changedBy.trim()) || (item as any).ownerName || 'UNASSIGNED',
            changedByEmail: (match?.changedByEmail && match.changedByEmail.trim()) || (item as any).ownerEmail || 'unassigned@nora.cde'
          }
        })

        const authorizedFiles = processedFiles.filter(f => isUserAuthorizedForFile(
          secCtx?.currentUser,
          f,
          secCtx?.activeProject,
          secCtx?.currentCompany,
          companyId,
          'view'
        ))

        setRepoFiles(authorizedFiles)
        return
      }

      const baseUrl = (import.meta as any).env?.BASE_URL || './'
      const res = await fetch(`${baseUrl}Drawing/list.json?t=${Date.now()}`)
      if (!res.ok) throw new Error('No se pudo cargar la lista de archivos')
      const data = await res.json()

      const processedLocal = (data as RepoFile[]).map(item => {
        const fname = item.name || item.filename || ''
        const fid = item.fileId || ''
        const match = secCtx?.statusMap?.[fid] || secCtx?.statusMap?.[fname.toLowerCase()] || null
        return {
          ...item,
          filename: fname,
          status: match?.status || 'EN_PROGRESO',
          changedBy: (match?.changedBy && match.changedBy.trim()) || (item as any).ownerName || 'UNASSIGNED',
          changedByEmail: (match?.changedByEmail && match.changedByEmail.trim()) || (item as any).ownerEmail || 'unassigned@nora.cde'
        }
      })

      const authorizedLocal = processedLocal.filter(f => isUserAuthorizedForFile(
        secCtx?.currentUser,
        f,
        secCtx?.activeProject,
        secCtx?.currentCompany,
        companyId,
        'view'
      ))

      setRepoFiles(authorizedLocal)
    } catch (err) {
      console.error(err)
      setRepoFiles([])
    } finally {
      setIsLoadingRepo(false)
    }
  }

  const selectRepoFile = async (rf: RepoFile) => {
    try {
      setIsDownloading(true)
      setDownloadError(null)

      const fileCache = (window as any).NoraFileCache
      const simpleName = rf.name || rf.filename || 'dibujo.dxf'
      const isDwgExt = simpleName.toLowerCase().endsWith('.dwg')
      const mimeType = isDwgExt ? 'application/dwg' : 'application/dxf'
      const kind = isDwgExt ? 'dwg' : 'dxf'

      let blob: Blob;
      if (rf.fileId) {
        const cacheKey = `dwg:drive:${rf.fileId}`
        let cachedBuf: ArrayBuffer | null = null
        if (fileCache && typeof fileCache.getBuffer === 'function') {
          try {
            cachedBuf = await fileCache.getBuffer(cacheKey)
          } catch {}
        }

        if (cachedBuf && cachedBuf.byteLength > 0) {
          console.log(`[NoraFileCache] Plano DWG/DXF cargado desde caché local (renovado por 21 días): ${simpleName}`)
          blob = new Blob([cachedBuf], { type: mimeType })
        } else {
          const bytes = await fetchDriveBytes(rf.fileId)
          blob = new Blob([bytes as any], { type: mimeType })
          if (fileCache && typeof fileCache.set === 'function' && bytes.byteLength > 0) {
            fileCache.set(cacheKey, bytes, {
              name: simpleName,
              kind,
              mimeType,
              projectId: currentProjectId
            }).catch(() => {})
          }
        }
      } else {
        const baseUrl = (import.meta as any).env?.BASE_URL || './'
        const filename = rf.filename || rf.name
        const encodedPath = filename.split('/').map(part => encodeURIComponent(part)).join('/')
        const url = `${baseUrl}Drawing/${encodedPath}`
        const cacheKey = `dwg:url:${url}`

        let cachedBuf: ArrayBuffer | null = null
        if (fileCache && typeof fileCache.getBuffer === 'function') {
          try {
            cachedBuf = await fileCache.getBuffer(cacheKey)
          } catch {}
        }

        if (cachedBuf && cachedBuf.byteLength > 0) {
          console.log(`[NoraFileCache] Plano estático DWG/DXF cargado desde caché local (renovado por 21 días): ${simpleName}`)
          blob = new Blob([cachedBuf], { type: mimeType })
        } else {
          console.log('Downloading file from:', url)
          const res = await fetch(url)
          if (!res.ok) throw new Error(`Error al descargar archivo (${res.status})`)
          const buf = await res.arrayBuffer()
          blob = new Blob([buf], { type: mimeType })
          if (fileCache && typeof fileCache.set === 'function' && buf.byteLength > 0) {
            fileCache.set(cacheKey, buf, {
              name: simpleName,
              kind,
              mimeType,
              projectId: currentProjectId
            }).catch(() => {})
          }
        }
      }

      if (blob.size === 0) throw new Error('El archivo está vacío')

      const newFile = new File([blob], simpleName, { type: mimeType })

      setFile(newFile)
      setCalibration(null)
      setSelectedRepoFile(rf)
    } catch (err) {
      console.error(err)
      setDownloadError((err as Error).message || 'Error al cargar el archivo')
      setFile(null)
    } finally {
      setIsDownloading(false)
    }
  }

  const toggleFolder = (folder: string) => {
    setCollapsedFolders(prev => ({
      ...prev,
      [folder]: !prev[folder]
    }))
  }

  const onCalibrationComplete = useCallback((c: Calibration) => {
    setCalibration(c)
    setActiveTool('measure')
  }, [])

  // --- Viewpoints Management (Cloud + LocalStorage) ---
  const loadCloudViewpoints = useCallback(async () => {
    setIsLoadingViewpoints(true)
    const loaded: DwgViewpointData[] = []

    // 1. Load from Cloud API
    try {
      const userEmail = currentUser?.email || currentUser?.username || currentUser?.userAccount || ''
      const userQuery = userEmail ? `&userId=${encodeURIComponent(userEmail)}` : ''
      const response = await fetch(`${VIEWPOINTS_API_URL}?action=list${userQuery}&t=${Date.now()}`)
      if (response.ok) {
        const cloudData = await response.json()
        if (Array.isArray(cloudData)) {
          for (const item of cloudData) {
            const isDwgCandidate =
              item.type === '2d_dwg' ||
              item.category === '2D_DWG' ||
              String(item.id || '').startsWith('vp_dwg_') ||
              (item.file && String(item.file).toLowerCase().includes('dwg'))
            if (isDwgCandidate && item.file) {
              try {
                const sep = String(item.file).includes('?') ? '&' : '?'
                const fileRes = await fetch(`${item.file}${sep}t=${Date.now()}`)
                if (fileRes.ok) {
                  const fullVp: DwgViewpointData = await fileRes.json()
                  if (fullVp && (fullVp.type === '2d_dwg' || fullVp.dwgState)) {
                    if (!fullVp.projectId || fullVp.projectId === currentProjectId) {
                      loaded.push(fullVp)
                    }
                  }
                }
              } catch {}
            }
          }
        }
      }
    } catch (err) {
      console.warn('[VSR_DWGA] Error cargando vistas desde la nube:', err)
    }

    // 2. Merge LocalStorage viewpoints for this project
    try {
      const localRaw = localStorage.getItem(`nora_dwg_viewpoints_${currentProjectId}`)
      if (localRaw) {
        const localList: DwgViewpointData[] = JSON.parse(localRaw)
        if (Array.isArray(localList)) {
          const cloudIds = new Set(loaded.map(v => v.id))
          localList.forEach(lvp => {
            if (lvp && lvp.id && !cloudIds.has(lvp.id)) {
              loaded.push(lvp)
            }
          })
        }
      }
    } catch (err) {
      console.warn('[VSR_DWGA] Error cargando vistas locales:', err)
    }

    // 3. Extract DWG viewpoints attached to project incidents (Documentation + Chat)
    try {
      const incidentKey = `nora_incidents_${currentCompanyId}_${currentProjectId}`
      const incRaw = localStorage.getItem(incidentKey)
      if (incRaw) {
        const issues = JSON.parse(incRaw)
        if (Array.isArray(issues)) {
          setIncidenciasCount(issues.length)
          const existingIds = new Set(loaded.map(v => v.id))
          const collectFromAttachment = (att: any, issue: any) => {
            if (!att || att.type !== 'bim_view' || !att.viewpointData) return
            const vp = att.viewpointData
            if (vp.type !== '2d_dwg' && !vp.dwgState) return
            const vpId = vp.id || `vp_dwg_inc_${issue.id}_${att.id || Math.random().toString(36).slice(2, 6)}`
            if (existingIds.has(vpId)) return
            existingIds.add(vpId)
            const participants = [
              issue.authorEmail,
              issue.responsableEmail,
              issue.revisorEmail,
              issue.assignedToEmail,
              ...(Array.isArray(vp.sharedWith) ? vp.sharedWith : [])
            ].filter(Boolean).map((e: any) => String(e).trim().toLowerCase())
            const uniqueShared = Array.from(new Set(participants))
            loaded.push({
              ...vp,
              id: vpId,
              type: '2d_dwg',
              projectId: vp.projectId || currentProjectId,
              status: 'COMPARTIDO',
              sharedWith: uniqueShared,
              sharedAccess: uniqueShared.map(email => ({ userId: email, permission: 'view' })),
              previewImage: vp.previewImage || att.thumbnail || ''
            })
          }
          issues.forEach((issue: any) => {
            if (Array.isArray(issue?.attachments)) {
              issue.attachments.forEach((att: any) => collectFromAttachment(att, issue))
            }
            if (Array.isArray(issue?.comments)) {
              issue.comments.forEach((c: any) => {
                if (Array.isArray(c?.attachments)) {
                  c.attachments.forEach((att: any) => collectFromAttachment(att, issue))
                }
              })
            }
          })
        }
      }
    } catch (err) {
      console.warn('[VSR_DWGA] Error extrayendo vistas DWG de incidencias:', err)
    }

    loaded.sort((a, b) => (b.date || 0) - (a.date || 0))
    setSavedViewpoints(loaded)
    setIsLoadingViewpoints(false)
  }, [currentUser, currentProjectId, currentCompanyId])

  useEffect(() => {
    loadCloudViewpoints()
  }, [loadCloudViewpoints])

  const handleOpenSaveModal = useCallback(() => {
    if (!file || !rendererRef.current) return
    const snap = rendererRef.current.captureSnapshot()
    const st = rendererRef.current.captureViewState()
    setPendingPreviewImage(snap)
    setPendingLayoutName(st?.layout || 'Modelo')
    setPendingMeasureCount((st?.dimensions?.length || 0) + (st?.areas?.length || 0))
    setPendingAnnotationCount(st?.annotations?.length || 0)
    setIsSaveModalOpen(true)
  }, [file])

  const handleSaveViewpoint = useCallback(async (meta: {
    title: string
    description: string
    category: string
    sharedWith: string[]
  }) => {
    const captured = rendererRef.current?.captureViewState()
    if (!captured) return
    const thumbnail = pendingPreviewImage || rendererRef.current?.captureSnapshot() || undefined
    const id = `vp_dwg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const userEmail = currentUser?.email || currentUser?.username || currentUser?.userAccount || 'usuario@norabim.com'

    const newVp: DwgViewpointData = {
      id,
      userId: userEmail,
      projectId: currentProjectId,
      title: meta.title,
      description: meta.description,
      category: meta.category || 'General',
      tags: ['2D', 'DWG', meta.category || 'General'],
      date: Date.now(),
      type: '2d_dwg',
      previewImage: thumbnail,
      sharedWith: meta.sharedWith,
      sharedAccess: meta.sharedWith.map(email => ({ userId: email, permission: 'view' })),
      status: meta.sharedWith.length > 0 ? 'COMPARTIDO' : 'EN_PROGRESO',
      camera: {
        position: captured.cameraPosition,
        target: captured.controlsTarget,
        projection: 'Orthographic'
      },
      dwgState: {
        drawingName: selectedRepoFile?.name || file?.name || 'Plano',
        filename: selectedRepoFile?.filename || file?.name,
        fileId: selectedRepoFile?.fileId,
        folder: selectedRepoFile?.folder,
        ...captured
      }
    }

    const updated = [newVp, ...savedViewpoints.filter(v => v.id !== id)]
    setSavedViewpoints(updated)
    setActiveViewpointId(id)
    setActiveRightTab('viewpoints')
    try {
      localStorage.setItem(`nora_dwg_viewpoints_${currentProjectId}`, JSON.stringify(updated))
    } catch {}

    try {
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save',
          data: newVp,
          requesterUserId: userEmail
        })
      })
    } catch (e) {
      console.warn('[VSR_DWGA] Error guardando vista en la nube:', e)
    }
  }, [pendingPreviewImage, currentUser, currentProjectId, selectedRepoFile, file, savedViewpoints])

  const handleApplyViewpoint = useCallback(async (vp: DwgViewpointData) => {
    setActiveViewpointId(vp.id)
    const st = vp.dwgState
    if (!st) return

    const norm = (s?: string) => (s || '').replace(/\.(dwg|dxf)$/i, '').trim().toLowerCase()
    const currentNorm = norm(selectedRepoFile?.name || file?.name)
    const targetNorm = norm(st.drawingName || st.filename)

    const isSameFile = Boolean(
      file && (
        (st.fileId && selectedRepoFile?.fileId && st.fileId === selectedRepoFile.fileId) ||
        (targetNorm && currentNorm && targetNorm === currentNorm)
      )
    )

    if (isSameFile && rendererRef.current) {
      rendererRef.current.applyViewState(st)
      return
    }

    // Need to switch drawing first, then apply view state once loaded
    const match = repoFiles.find(rf => {
      if (st.fileId && rf.fileId && rf.fileId === st.fileId) return true
      const rfName = norm(rf.name)
      const rfFile = norm(rf.filename)
      return Boolean(targetNorm && (rfName === targetNorm || rfFile === targetNorm))
    })

    if (match) {
      pendingViewStateRef.current = st
      if (match.folder) {
        setCollapsedFolders(prev => ({ ...prev, [match.folder!]: false }))
      }
      await selectRepoFile(match)
    } else if (rendererRef.current) {
      rendererRef.current.applyViewState(st)
    }
  }, [file, selectedRepoFile, repoFiles])

  const handleDrawingReady = useCallback(() => {
    if (pendingViewStateRef.current && rendererRef.current) {
      const pending = pendingViewStateRef.current
      pendingViewStateRef.current = null
      rendererRef.current.applyViewState(pending)
    }
  }, [])

  const handleDeleteViewpoint = useCallback(async (id: string) => {
    const updated = savedViewpoints.filter(v => v.id !== id)
    setSavedViewpoints(updated)
    if (activeViewpointId === id) setActiveViewpointId(null)
    try {
      localStorage.setItem(`nora_dwg_viewpoints_${currentProjectId}`, JSON.stringify(updated))
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'delete', id })
      })
    } catch (e) {
      console.warn('[VSR_DWGA] Error eliminando vista:', e)
    }
  }, [savedViewpoints, activeViewpointId, currentProjectId])

  const handleSaveShare = useCallback(async (viewpointId: string, sharedEmails: string[]) => {
    const vp = savedViewpoints.find(v => v.id === viewpointId)
    if (!vp) return
    const userEmail = currentUser?.email || currentUser?.username || currentUser?.userAccount || ''
    const updatedVp: DwgViewpointData = {
      ...vp,
      sharedWith: sharedEmails,
      sharedAccess: sharedEmails.map(email => ({ userId: email, permission: 'view' })),
      status: sharedEmails.length > 0 ? 'COMPARTIDO' : 'EN_PROGRESO'
    }
    const updatedList = savedViewpoints.map(v => v.id === viewpointId ? updatedVp : v)
    setSavedViewpoints(updatedList)
    try {
      localStorage.setItem(`nora_dwg_viewpoints_${currentProjectId}`, JSON.stringify(updatedList))
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save',
          data: updatedVp,
          requesterUserId: userEmail
        })
      })
    } catch (e) {
      console.warn('[VSR_DWGA] Error compartiendo vista:', e)
    }
  }, [savedViewpoints, currentUser, currentProjectId])

  // --- Incidencias Integration Callbacks ---
  const captureCurrentViewForIssue = useCallback(() => {
    const captured = rendererRef.current?.captureViewState()
    const thumbnail = rendererRef.current?.captureSnapshot() || ''
    const userEmail = currentUser?.email || currentUser?.username || currentUser?.userAccount || 'usuario@norabim.com'
    const drawingTitle = selectedRepoFile?.name || file?.name || 'Plano DWG'
    const layoutLabel = captured?.layout || 'Modelo'

    const currentViewpoint: DwgViewpointData = {
      id: `vp_dwg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      userId: userEmail,
      projectId: currentProjectId,
      title: `Vista DWG: ${drawingTitle}`,
      description: `Espacio ${layoutLabel}${captured?.annotations?.length ? ` · ${captured.annotations.length} anotaciones` : ''}`,
      category: 'General',
      tags: ['2D', 'DWG', 'Incidencia'],
      date: Date.now(),
      type: '2d_dwg',
      previewImage: thumbnail,
      sharedWith: [],
      sharedAccess: [],
      status: 'EN_PROGRESO',
      camera: {
        position: captured?.cameraPosition || [0, 0, 100],
        target: captured?.controlsTarget || [0, 0, 0],
        projection: 'Orthographic'
      },
      dwgState: {
        drawingName: drawingTitle,
        filename: selectedRepoFile?.filename || file?.name,
        fileId: selectedRepoFile?.fileId,
        folder: selectedRepoFile?.folder,
        layout: layoutLabel,
        cameraPosition: captured?.cameraPosition || [0, 0, 100],
        controlsTarget: captured?.controlsTarget || [0, 0, 0],
        zoom: captured?.zoom ?? 1,
        frustumHeight: captured?.frustumHeight ?? 100,
        layerVisibility: captured?.layerVisibility || {},
        calibration: captured?.calibration || null,
        dimensions: captured?.dimensions || [],
        areas: captured?.areas || [],
        annotations: captured?.annotations || []
      }
    }

    return {
      name: currentViewpoint.title,
      thumbnail,
      viewpointData: currentViewpoint
    }
  }, [currentUser, currentProjectId, selectedRepoFile, file])

  const getSavedViewsForIssue = useCallback(() => {
    let list = savedViewpoints
    if (!list || list.length === 0) {
      try {
        const raw = localStorage.getItem(`nora_dwg_viewpoints_${currentProjectId}`)
        if (raw) list = JSON.parse(raw)
      } catch {}
    }
    return (list || []).map(vp => ({
      id: vp.id,
      title: vp.title || (vp as any).name || 'Vista DWG',
      previewImage: vp.previewImage || (vp as any).thumbnail || '',
      viewpointData: vp
    }))
  }, [savedViewpoints, currentProjectId])

  const handleRestoreViewpointFromIssue = useCallback(async (viewpointData: any) => {
    if (!viewpointData) return
    await handleApplyViewpoint(viewpointData)
  }, [handleApplyViewpoint])

  const handleShareViewpointFromIssue = useCallback(async (viewpointData: any, memberEmails: string[]) => {
    if (!viewpointData) return
    const vpId = viewpointData.id || `vp_dwg_${Date.now()}`
    const userEmail = (currentUser?.email || currentUser?.username || currentUser?.userAccount || 'usuario@norabim.com').toLowerCase().trim()
    const cleanEmails = Array.from(
      new Set([...(viewpointData.sharedWith || []), ...(memberEmails || [])].map(e => String(e).toLowerCase().trim()).filter(Boolean))
    )

    const updatedVp: DwgViewpointData = {
      ...viewpointData,
      id: vpId,
      type: '2d_dwg',
      userId: viewpointData.userId || userEmail,
      projectId: viewpointData.projectId || currentProjectId,
      status: 'COMPARTIDO',
      sharedWith: cleanEmails,
      sharedAccess: cleanEmails.map(email => ({ userId: email, permission: 'view' }))
    }

    setSavedViewpoints(prev => {
      const exists = prev.some(v => v.id === vpId)
      const next = exists ? prev.map(v => v.id === vpId ? updatedVp : v) : [updatedVp, ...prev]
      try {
        localStorage.setItem(`nora_dwg_viewpoints_${currentProjectId}`, JSON.stringify(next))
      } catch {}
      return next
    })

    try {
      await fetch(VIEWPOINTS_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'save',
          data: updatedVp,
          requesterUserId: userEmail
        })
      })
    } catch (e) {
      console.warn('[VSR_DWGA] Error compartiendo vista desde incidencia:', e)
    }
  }, [currentUser, currentProjectId])

  // Auto-load viewpoint from URL (?viewpointId=...) or pending localStorage
  useEffect(() => {
    if (repoFiles.length === 0 || (window as any)._autoLoadedDwgViewpoint) return
    try {
      const rawPending = localStorage.getItem('nora_pending_dwg_viewpoint')
      if (rawPending) {
        const pendingVp = JSON.parse(rawPending)
        localStorage.removeItem('nora_pending_dwg_viewpoint')
        if (pendingVp && pendingVp.dwgState) {
          (window as any)._autoLoadedDwgViewpoint = true
          ;(window as any)._autoLoadedFile = true
          setActiveRightTab('viewpoints')
          handleApplyViewpoint(pendingVp)
          return
        }
      }
    } catch {}

    if (savedViewpoints.length > 0) {
      const params = new URLSearchParams(window.location.search)
      const targetVpId = params.get('viewpointId') || params.get('viewId') || params.get('vista')
      if (targetVpId) {
        const matchVp = savedViewpoints.find(v => v.id === targetVpId || v.title.toLowerCase() === targetVpId.toLowerCase())
        if (matchVp) {
          (window as any)._autoLoadedDwgViewpoint = true
          ;(window as any)._autoLoadedFile = true
          setActiveRightTab('viewpoints')
          handleApplyViewpoint(matchVp)
        }
      }
    }
  }, [repoFiles, savedViewpoints, handleApplyViewpoint])

  return (
    <div className={`flex h-screen w-full ${isDarkMode ? 'dark' : ''} bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden select-none ${isResizing ? 'cursor-col-resize select-none' : ''}`}>
      {/* Sidebar */}
      <div 
        style={{ width: isSidebarOpen ? sidebarWidth : 0 }}
        className={`bg-white dark:bg-black border-r border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden relative`}
      >
        {/* Drag Handle for Resizing */}
        <div
          onMouseDown={startResizing}
          className={`resizer ${isResizing ? 'resizing' : ''}`}
        />
        <div className="h-12 flex items-center justify-between px-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <span className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Galería</span>
          <button onClick={() => setIsSidebarOpen(false)} className="text-slate-500 hover:text-slate-800 dark:hover:text-white">
            <i className="fa-solid fa-chevron-left"></i>
          </button>
        </div>
        
        <div className="flex-1 overflow-y-auto p-2 space-y-2">
          {isLoadingRepo && repoFiles.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-slate-500">
              <i className="fa-solid fa-circle-notch fa-spin text-xl mb-2"></i>
              <span className="text-[10px]">Cargando...</span>
            </div>
          ) : repoFiles.length === 0 ? (
            <div className="text-center py-8 text-slate-500 px-2">
              <p className="text-xs">No hay archivos</p>
            </div>
          ) : (
            Object.entries(repoFiles.reduce((acc, f) => {
              const k = f.folder || 'General'
              if (!acc[k]) acc[k] = []
              acc[k].push(f)
              return acc
            }, {} as Record<string, RepoFile[]>)).map(([folder, files]) => (
              <div key={folder} className="mb-4">
                <button 
                  onClick={() => toggleFolder(folder)}
                  className="w-full text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2 px-2 flex items-center justify-between sticky top-0 bg-white dark:bg-black py-1 z-10 border-b border-slate-200 dark:border-slate-800/50 hover:text-slate-800 dark:hover:text-slate-300 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <i className={`fa-regular ${collapsedFolders[folder] ? 'fa-folder' : 'fa-folder-open'} text-slate-400 dark:text-slate-600`}></i>
                    {folder}
                  </div>
                  <i className={`fa-solid fa-chevron-down transition-transform text-[10px] ${collapsedFolders[folder] ? '-rotate-90' : 'rotate-0'}`}></i>
                </button>
                
                <div className={`space-y-1 overflow-hidden transition-all duration-300 ${collapsedFolders[folder] ? 'max-h-0 opacity-0' : 'max-h-[1000px] opacity-100'}`}>
                  {files.map((rf, i) => (
                    <button
                      key={i}
                      onClick={() => selectRepoFile(rf)}
                      className={`w-full text-left p-2.5 rounded-lg border transition group flex flex-col gap-1
                        ${selectedRepoFile?.filename === rf.filename 
                          ? 'bg-nora-50 dark:bg-nora-600/20 border-nora-200 dark:border-nora-500/50' 
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-nora-300 dark:hover:border-nora-500/50'
                        }`}
                    >
                      <div className="flex items-center gap-2">
                        <i className={`fa-regular fa-file-lines text-xs ${selectedRepoFile?.filename === rf.filename ? 'text-nora-600 dark:text-nora-400' : 'text-slate-400 dark:text-slate-500 group-hover:text-nora-500'}`}></i>
                        <span className={`text-xs font-bold truncate ${selectedRepoFile?.filename === rf.filename ? 'text-nora-700 dark:text-nora-100' : 'text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white'}`}>
                          {rf.name}
                        </span>
                      </div>
                      {rf.description && (
                        <span className="text-[10px] text-slate-500 line-clamp-1 ml-5">
                          {rf.description}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>


      </div>

      <div className="flex-1 flex flex-col min-w-0 h-full relative">
        <header className="h-[60px] bg-white dark:bg-black border-b border-slate-200 dark:border-slate-800 px-3 flex items-center justify-between z-[100] shadow-sm gap-2 overflow-visible relative">
          <div className="flex items-center gap-2 shrink-0">
            {!isSidebarOpen && (
              <button 
                onClick={() => setIsSidebarOpen(true)}
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition"
                title="Mostrar Galería"
              >
                <i className="fa-solid fa-bars"></i>
              </button>
            )}
            <div className="flex items-center gap-2">
              <button 
                onClick={() => window.history.back()}
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition"
                title="Volver"
              >
                <i className="fa-solid fa-arrow-left"></i>
              </button>
              <a href="../home.html" title="Volver al Home" className="flex items-center">
                <img 
                  id="logo-img"
                  src={isDarkMode ? 'https://i.postimg.cc/FFfBKzb8/LOGO-TEXTO-NORA-BLANCO.png' : 'https://i.postimg.cc/L4r0gSvV/LOGO-TEXTO-NORA-NEGRO.png'} 
                  alt="nora CDE" 
                  className="logo-img select-none h-[50px] max-md:h-[28px]"
                  draggable={false}
                />
              </a>
            </div>
            {file && <div className="h-4 w-px bg-slate-300 dark:bg-slate-700 hidden sm:block"></div>}
            {file && <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate max-w-[90px] sm:max-w-[160px] hidden sm:inline-block">{file.name}</span>}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1 shrink min-w-0 max-w-full touch-pan-x whitespace-nowrap">
            <div className="flex bg-slate-100 dark:bg-black rounded p-0.5 border border-slate-200 dark:border-slate-700 shrink-0">
              <button 
                onClick={() => setActiveTool('hand')}
                className={`w-8 h-8 flex items-center justify-center rounded transition ${activeTool === 'hand' ? 'bg-white dark:bg-nora-600 shadow text-nora-600 dark:text-white' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
                title="Mano (Pan)"
              >
                <i className="fa-solid fa-hand-pointer text-xs"></i>
              </button>
              <button 
                onClick={() => setActiveTool('measure')}
                className={`w-8 h-8 flex items-center justify-center rounded transition ${activeTool === 'measure' ? 'bg-white dark:bg-nora-600 shadow text-nora-600 dark:text-white' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
                title="Medir"
              >
                <i className="fa-solid fa-ruler text-xs"></i>
              </button>
              <button 
                onClick={() => setActiveTool('area')}
                className={`w-8 h-8 flex items-center justify-center rounded transition ${activeTool === 'area' ? 'bg-white dark:bg-nora-600 shadow text-nora-600 dark:text-white' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
                title="Área"
              >
                <i className="fa-solid fa-draw-polygon text-xs"></i>
              </button>
              <button 
                onClick={() => setActiveTool('dimension')}
                className={`w-8 h-8 flex items-center justify-center rounded transition ${activeTool === 'dimension' ? 'bg-white dark:bg-nora-600 shadow text-nora-600 dark:text-white' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
                title="Cotas"
              >
                <i className="fa-solid fa-ruler-combined text-xs"></i>
              </button>
              <button 
                onClick={() => setActiveTool('calibrate')}
                className={`w-8 h-8 flex items-center justify-center rounded transition ${activeTool === 'calibrate' ? 'bg-nora-100 dark:bg-nora-500/20 text-nora-600 dark:text-nora-400 shadow-inner' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}`}
                title="Calibrar Escala"
              >
                <i className="fa-solid fa-arrows-left-right-to-line text-xs"></i>
              </button>
            </div>

            <button 
              onClick={() => window.dispatchEvent(new CustomEvent('toggle-dwg-layers'))} 
              className="px-2.5 h-8 rounded shrink-0 transition flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700"
              title="Panel de Capas / Layers"
            >
              <i className="fa-solid fa-layer-group text-xs text-nora-600 dark:text-nora-400"></i>
              <span className="text-[11px] font-semibold">Capas</span>
            </button>

            <button onClick={() => setShowGrid(!showGrid)} className={`w-8 h-8 rounded shrink-0 transition ${showGrid ? 'text-nora-600 dark:text-nora-400 bg-nora-50 dark:bg-nora-500/10' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`} title="Grid"><i className="fa-solid fa-border-none text-xs"></i></button>

            <button 
              onClick={() => setShowZoomSlider(!showZoomSlider)} 
              className={`w-8 h-8 rounded shrink-0 transition ${showZoomSlider ? 'text-nora-600 dark:text-nora-400 bg-nora-50 dark:bg-nora-500/10' : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`} 
              title="Control de Zoom"
            >
              <i className="fa-solid fa-magnifying-glass-plus text-xs"></i>
            </button>
                        
            <button 
              onClick={() => setIsDarkMode(!isDarkMode)} 
              className={`w-8 h-8 rounded shrink-0 transition ${isDarkMode ? 'text-nora-400 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`} 
              title="Alternar Tema"
            >
              <i className={`fa-solid ${isDarkMode ? 'fa-sun' : 'fa-moon'} text-xs`}></i>
            </button>

            <div className="flex items-center gap-2 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
              <span className="text-[10px] text-slate-500 dark:text-slate-400">Snap:</span>
              <label className="flex items-center gap-1 text-[10px] text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={snapSettings.enableEndpoint} onChange={(e) => setSnapSettings(s => ({ ...s, enableEndpoint: e.target.checked }))} />
                <span>Endpoint</span>
              </label>
              <label className="flex items-center gap-1 text-[10px] text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={snapSettings.enableMidpoint} onChange={(e) => setSnapSettings(s => ({ ...s, enableMidpoint: e.target.checked }))} />
                <span>Midpoint</span>
              </label>
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400">Umbral</span>
                <input
                  type="range"
                  min={6}
                  max={32}
                  value={snapSettings.thresholdPx}
                  onChange={(e) => setSnapSettings(s => ({ ...s, thresholdPx: parseInt(e.target.value) }))}
                  className="w-16 h-1"
                />
                <span className="text-[10px] text-slate-300 w-5 text-center">{snapSettings.thresholdPx}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenSaveModal}
              disabled={!file}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1.5 text-[11px] font-bold shadow-sm"
              title={file ? 'Guardar vista actual' : 'Selecciona primero un plano'}
            >
              <i className="fa-solid fa-camera text-xs text-sky-500"></i>
              <span className="hidden lg:inline">Guardar Vista</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveRightTab(prev => prev === 'viewpoints' ? null : 'viewpoints')}
              className={`h-8 px-2.5 rounded-lg transition flex items-center gap-1.5 text-[11px] font-bold shadow-sm border ${
                activeRightTab === 'viewpoints'
                  ? 'bg-sky-600 border-sky-600 text-white hover:bg-sky-700'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Mostrar u ocultar panel de vistas"
            >
              <i className="fa-solid fa-bookmark text-xs"></i>
              <span>Vistas</span>
              {savedViewpoints.length > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold leading-none ${
                  activeRightTab === 'viewpoints' ? 'bg-white/25 text-white' : 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                }`}>
                  {savedViewpoints.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveRightTab(prev => prev === 'incidencias' ? null : 'incidencias')}
              className={`h-8 px-2.5 rounded-lg transition flex items-center gap-1.5 text-[11px] font-bold shadow-sm border ${
                activeRightTab === 'incidencias'
                  ? 'bg-amber-500 border-amber-500 text-white hover:bg-amber-600'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Mostrar u ocultar panel de incidencias"
            >
              <i className="fa-solid fa-triangle-exclamation text-xs"></i>
              <span>Incidencias</span>
              {incidenciasCount > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold leading-none ${
                  activeRightTab === 'incidencias' ? 'bg-white/25 text-white' : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                }`}>
                  {incidenciasCount}
                </span>
              )}
            </button>

            <UserHeader theme={isDarkMode ? 'dark' : 'light'} />
          </div>
        </header>

        {/* Main Workspace + Right Viewpoints Panel */}
        <div className="flex-1 flex min-h-0 min-w-0 relative overflow-hidden">
          <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
            {isDownloading ? (
              <div className="flex-1 flex flex-col items-center justify-center bg-slate-900 m-8 rounded-3xl border border-slate-800">
                <div className="w-16 h-16 border-4 border-nora-500/30 border-t-nora-500 animate-spin rounded-full mb-6"></div>
                <span className="text-nora-500 font-mono text-sm tracking-widest uppercase animate-pulse">Descargando archivo...</span>
              </div>
            ) : downloadError ? (
              <div className="flex-1 flex flex-col items-center justify-center bg-slate-900 border-2 border-red-900/50 m-8 rounded-3xl">
                <div className="text-center space-y-4 max-w-sm p-8">
                  <div className="w-20 h-20 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-6 border border-red-500/20">
                    <i className="fa-solid fa-triangle-exclamation text-3xl text-red-500"></i>
                  </div>
                  <h3 className="text-xl font-bold text-red-400 uppercase tracking-tight">Error de Carga</h3>
                  <p className="text-slate-400 text-sm">{downloadError}</p>
                  <button 
                    onClick={() => setDownloadError(null)}
                    className="inline-block cursor-pointer bg-slate-800 hover:bg-slate-700 text-white px-8 py-3 rounded-xl font-bold transition-all border border-slate-700"
                  >
                    Volver
                  </button>
                </div>
              </div>
            ) : !file ? (
              <div className="flex-1 flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-900 border-2 border-dashed border-slate-200 dark:border-slate-800 m-8 rounded-3xl">
                <div className="text-center space-y-4 max-w-sm p-8">
                  <div className="w-20 h-20 bg-nora-500/10 rounded-full flex items-center justify-center mx-auto mb-6 border border-nora-500/20">
                    <i className="fa-regular fa-folder-open text-3xl text-nora-500 animate-pulse"></i>
                  </div>
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white uppercase tracking-tight">Seleccionar Plano</h3>
                  <p className="text-slate-500 dark:text-slate-400 text-sm">Explore la galería lateral para seleccionar y visualizar un plano del sistema.</p>
                  {!isSidebarOpen && (
                    <button 
                      onClick={() => setIsSidebarOpen(true)}
                      className="inline-block cursor-pointer bg-nora-600 hover:bg-nora-500 text-white px-8 py-3 rounded-xl font-bold transition-all transform hover:scale-105 active:scale-95 shadow-lg shadow-nora-500/20"
                    >
                      Abrir Galería
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <ErrorBoundary>
                <DwgRenderer
                  ref={rendererRef}
                  file={file}
                  tool={activeTool}
                  onToolChange={setActiveTool}
                  showGrid={showGrid}
                  showZoomSlider={showZoomSlider}
                  calibration={calibration}
                  onCalibrationComplete={onCalibrationComplete}
                  onRestoreCalibration={setCalibration}
                  onDrawingReady={handleDrawingReady}
                  snapSettings={snapSettings}
                  isDarkMode={isDarkMode}
                />
              </ErrorBoundary>
            )}
          </div>

          <DwgViewpointsPanel
            isOpen={activeRightTab === 'viewpoints'}
            onClose={() => setActiveRightTab(null)}
            viewpoints={savedViewpoints}
            activeViewpointId={activeViewpointId}
            onApplyViewpoint={handleApplyViewpoint}
            onDeleteViewpoint={handleDeleteViewpoint}
            onShareViewpoint={(vp) => setShareModalViewpoint(vp)}
            onOpenSaveModal={handleOpenSaveModal}
            currentUser={currentUser}
            isLoading={isLoadingViewpoints}
            onRefresh={loadCloudViewpoints}
            hasActiveDrawing={Boolean(file)}
            onSwitchToIncidencias={() => setActiveRightTab('incidencias')}
            incidenciasCount={incidenciasCount}
            width={rightPanelWidth}
            onStartResizing={startResizingRight}
            isResizing={isResizingRight}
          />

          <IncidenciasPanelReact
            isOpen={activeRightTab === 'incidencias'}
            onClose={() => setActiveRightTab(null)}
            onSwitchToViewpoints={() => setActiveRightTab('viewpoints')}
            viewpointsCount={savedViewpoints.length}
            projectId={currentProjectId}
            companyId={currentCompanyId}
            driveFolderName={currentDriveFolderName}
            currentUser={currentUser}
            onCountsUpdate={(count) => setIncidenciasCount(count)}
            captureCurrentView={captureCurrentViewForIssue}
            getSavedViews={getSavedViewsForIssue}
            onRestoreViewpoint={handleRestoreViewpointFromIssue}
            onShareViewpoint={handleShareViewpointFromIssue}
            width={incidenciasPanelWidth}
            onStartResizing={startResizingRight}
            isResizing={isResizingRight}
          />
        </div>

        {/* Modals */}
        <SaveDwgViewModal
          isOpen={isSaveModalOpen}
          onClose={() => setIsSaveModalOpen(false)}
          previewImage={pendingPreviewImage}
          drawingName={selectedRepoFile?.name || file?.name || 'Plano'}
          layoutName={pendingLayoutName}
          measureCount={pendingMeasureCount}
          annotationCount={pendingAnnotationCount}
          projectMembers={projectMembers}
          onSave={handleSaveViewpoint}
        />

        <ShareDwgViewModal
          isOpen={Boolean(shareModalViewpoint)}
          onClose={() => setShareModalViewpoint(null)}
          viewpoint={shareModalViewpoint}
          projectMembers={projectMembers}
          onSaveShare={handleSaveShare}
        />
      </div>
    </div>
  )
}

export default App
