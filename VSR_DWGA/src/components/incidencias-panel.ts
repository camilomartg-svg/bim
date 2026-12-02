/**
 * IncidenciasPanel - Panel lateral derecho de incidencias para visores 3D de nora
 * Incluye vista compacta de tarjetas y vista expandida con panel deslizable de dos pestañas:
 *  1. Detalles y Gestión (Acciones, datos completos, documentación y evidencia)
 *  2. Chat y Trazabilidad (Mensajes, notas de voz con micrófono, fotos y trazabilidad)
 */

export interface Attachment {
  id: string;
  name: string;
  type: string;
  url: string;
  category: "file" | "image" | "video" | "audio" | "bim_model" | "bim_view" | "plan_pdf" | "plan_dwg";
  driveFileId?: string;
  webViewLink?: string;
  isLocalPending?: boolean;
  viewpointData?: any;
  metadata?: any;
}

export interface Comment {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
  attachments?: Attachment[];
}

export interface Issue {
  id: string;
  code: string;
  title: string;
  type: string;
  degreeOfAction?: "inmediata" | "urgente" | "pronta" | "posterior" | "menor" | "mayor" | "critica" | "no_aplica";
  impact?: string[];
  description: string;
  status: "ACTIVO" | "RESPONDIDA" | "RESUELTA" | "VENCIDA" | "RECHAZADA" | "ACUERDO" | "ANULADA" | "REVISION_RESPONSABLE";
  specialty?: string;
  suggestedAction?: string;
  projectImpact?: string;
  assignedPosition?: string;
  assignedName?: string;
  assignedEmail?: string;
  assignedTeam?: string;
  reviewers?: string[];
  reviewerEmails?: string[];
  creatorId?: string;
  creatorName?: string;
  creatorPosition?: string;
  creatorTeam?: string;
  authorEmail?: string;
  createdAt: string;
  updatedAt?: string;
  dueDate?: string;
  agreementDate?: string;
  rejectionReason?: string;
  attachments?: Attachment[];
  comments?: Comment[];
  redirectedTo?: {
    name: string;
    position: string;
    email: string;
    team?: string;
    at: string;
  };
  executor?: {
    name: string;
    position: string;
    email: string;
    team?: string;
    at: string;
    approved?: boolean;
    approvedAt?: string;
  };
  collaborators?: Array<{
    name: string;
    position?: string;
    email: string;
    at?: string;
  }>;
}

export type RoleFilter = 'responsible' | 'author' | 'reviewer' | 'all';
export type DrawerTab = 'details' | 'chat';

export interface IncidenciasPanelOptions {
  container: HTMLElement;
  companyId?: string;
  projectId?: string;
  driveFolderName?: string;
  currentUser?: any;
  getCompanyMembers?: () => any[];
  onLocateElement?: (issue: Issue) => void;
  onRestoreViewpoint?: (viewpointData: any) => void;
  captureCurrentView?: () => { name: string; thumbnail: string; viewpointData: any } | null;
  getSavedViews?: () => Array<{ id: string; title: string; previewImage?: string; viewpointData: any }>;
  onShareViewpoint?: (viewpointData: any, memberEmails: string[]) => Promise<void | boolean> | void | boolean;
  onClose?: () => void;
  viewerType?: '3d' | '2d_pdf' | 'dwg';
}

const DRIVE_GATEWAY_URL = 'https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec';

// Global cache of resolved audio blob: URLs by driveFileId or attachmentId
const driveAudioBlobCache = new Map<string, string>();
const driveVideoBlobCache = new Map<string, string>();
const inFlightAudioDownloads = new Map<string, Promise<string>>();

export function extractDriveFileId(att: any): string {
  if (!att) return '';
  if (att.driveFileId && typeof att.driveFileId === 'string' && att.driveFileId.trim().length > 10) {
    return att.driveFileId.trim();
  }
  const candidates = [att.webViewLink, att.url, att.id].filter(Boolean) as string[];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const dMatch = raw.match(/\/file\/d\/([a-zA-Z0-9_-]{15,})/);
    if (dMatch && dMatch[1]) return dMatch[1];
    const idMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
    if (idMatch && idMatch[1]) return idMatch[1];
    if (raw.startsWith('/api/drive-image/')) {
      const part = raw.replace('/api/drive-image/', '').split('?')[0].trim();
      if (part.length > 10) return part;
    }
    if (!raw.startsWith('att_') && !raw.startsWith('iss_') && !raw.startsWith('cm_') && !raw.startsWith('blob:') && !raw.startsWith('data:') && /^[a-zA-Z0-9_-]{20,}$/.test(raw)) {
      return raw;
    }
  }
  return '';
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/[\s\r\n]/g, '');
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isPlayableDirectly(url?: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:audio/') || url.startsWith('data:video/')) return true;
  if (url.startsWith('blob:')) return true;
  return false;
}

async function postToAppsScript(payload: any, timeoutMs = 45000): Promise<any> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(DRIVE_GATEWAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Drive Gateway HTTP ${res.status}`);
    return await res.json();
  } finally {
    window.clearTimeout(timer);
  }
}

function openVideoLightboxModal(videoSrc: string, videoTitle: string, fileId?: string) {
  let modal = document.getElementById('nora-video-lightbox-modal');
  if (modal) modal.remove();

  const isLocalBlob = videoSrc.startsWith('blob:') || videoSrc.startsWith('data:video/');
  const driveEmbedUrl = fileId ? `https://drive.google.com/file/d/${fileId}/preview` : '';
  const finalIframeSrc = driveEmbedUrl || videoSrc;
  const driveUrl = fileId ? `https://drive.google.com/file/d/${fileId}/view` : '';

  modal = document.createElement('div');
  modal.id = 'nora-video-lightbox-modal';
  modal.className = 'nora-video-lightbox-overlay';
  modal.innerHTML = `
    <div class="nora-video-lightbox-backdrop">
      <div class="nora-video-lightbox-container">
        <div class="nora-video-lightbox-header">
          <div class="nora-video-lightbox-title truncate">
            <span class="material-symbols-outlined" style="font-size: 20px; color: #f59e0b;">smart_display</span>
            <span>${escapeHtml(videoTitle || 'Video')}</span>
          </div>
          <div class="nora-video-lightbox-actions">
            ${driveUrl ? `
              <a href="${escapeHtml(driveUrl)}" target="_blank" class="nora-video-lightbox-drive-btn" title="Abrir en Google Drive">
                <span class="material-symbols-outlined" style="font-size: 16px;">open_in_new</span>
              </a>
            ` : ''}
            <button type="button" id="btn-close-video-lightbox" class="nora-video-lightbox-close" title="Cerrar (Esc)">
              <span class="material-symbols-outlined" style="font-size: 20px;">close</span>
            </button>
          </div>
        </div>
        <div class="nora-video-lightbox-body">
          ${isLocalBlob ? `
            <video controls autoplay playsinline class="nora-video-lightbox-player" src="${escapeHtml(videoSrc)}"></video>
          ` : `
            <iframe src="${escapeHtml(finalIframeSrc)}" class="nora-video-lightbox-iframe" allow="autoplay; fullscreen" loading="eager"></iframe>
          `}
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const close = () => {
    const p = modal?.querySelector('video') as HTMLVideoElement;
    if (p) p.pause();
    modal?.remove();
  };

  modal.querySelector('#btn-close-video-lightbox')?.addEventListener('click', close);
  modal.querySelector('.nora-video-lightbox-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) close();
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      window.removeEventListener('keydown', onKey);
      close();
    }
  };
  window.addEventListener('keydown', onKey);
}

async function fetchDriveAudioAsBlobUrl(fileId: string, mimeType: string): Promise<string> {
  const cached = driveAudioBlobCache.get(fileId);
  if (cached) return cached;

  const existing = inFlightAudioDownloads.get(fileId);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const CHUNK_LIMIT = 3 * 1024 * 1024;
      let offset = 0;
      let total = 0;
      const parts: Uint8Array[] = [];

      while (true) {
        const res = await postToAppsScript({
          action: 'chunk',
          id: fileId,
          offset,
          limit: CHUNK_LIMIT
        }, 45000);

        if (!res || res.error || res.status === 'error' || !res.data) {
          throw new Error(res?.error || res?.message || 'No se pudo descargar el audio desde Drive.');
        }

        const chunkBytes = base64ToUint8Array(res.data);
        parts.push(chunkBytes);
        total = Number(res.total) || offset + chunkBytes.length;
        offset = Number(res.nextOffset) || offset + chunkBytes.length;

        if (res.done || offset >= total || chunkBytes.length === 0) {
          break;
        }
      }

      const cleanMime = (mimeType || 'audio/webm').split(';')[0].trim();
      const blob = new Blob(parts as unknown as BlobPart[], { type: cleanMime });
      const blobUrl = URL.createObjectURL(blob);
      driveAudioBlobCache.set(fileId, blobUrl);
      return blobUrl;
    } finally {
      inFlightAudioDownloads.delete(fileId);
    }
  })();

  inFlightAudioDownloads.set(fileId, promise);
  return promise;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result as string;
      resolve(res ? res.split(',')[1] : '');
    };
    reader.onerror = () => reject(new Error('Fallo al leer datos del archivo'));
    reader.readAsDataURL(blob);
  });
}

const folderResolvePromises = new Map<string, Promise<string>>();

async function resolveProjectFolderId(companyId: string, projectId: string, driveFolderName?: string): Promise<string> {
  if (projectId === 'nuevo-proyecto-1794663364994' || projectId?.includes('1794663364994') || (driveFolderName && driveFolderName.includes('ENSAYOS DE HS'))) {
    return '1Gotb8NKYre22k1p5LrvcuG23z79TvAMl';
  }

  const cacheKey = `nora_inc_folder_v3_${companyId}_${projectId}`;
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached && cached.trim().length > 10) return cached.trim();
  } catch (_) {}

  const existing = folderResolvePromises.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await postToAppsScript({
        action: 'saveIncidentsProjectConfig',
        company: { id: companyId, name: companyId },
        companyName: companyId,
        project: { id: projectId, slug: projectId, name: driveFolderName || projectId },
        projectName: driveFolderName || projectId
      });
      const folderId = res?.storage?.projectFolderId || res?.projectFolderId;
      if (folderId && String(folderId).trim().length > 10) {
        const cleanId = String(folderId).trim();
        try { localStorage.setItem(cacheKey, cleanId); } catch (_) {}
        return cleanId;
      }
    } catch (err) {
      console.warn('[IncidenciasPanel] Error resolviendo carpeta de Drive:', err);
    }
    return '1Gotb8NKYre22k1p5LrvcuG23z79TvAMl';
  })();

  folderResolvePromises.set(cacheKey, promise);
  return promise;
}

async function uploadFileToDrive(
  file: File | Blob,
  fileName: string,
  fileType: string,
  folderId: string
): Promise<{ id: string; url: string; webViewLink: string }> {
  const cleanContentType = fileType || (fileName.endsWith('.mp4') ? 'video/mp4' : (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) ? 'image/jpeg' : 'application/octet-stream');

  // Large files (> 500 KB or videos): resumable upload session
  if (file.size > 500 * 1024 || cleanContentType.startsWith('video/')) {
    console.log(`[Drive Upload] Subiendo archivo grande ${fileName} (${(file.size / 1024 / 1024).toFixed(2)} MB)...`);
    const initRes = await postToAppsScript({
      action: 'initResumableUpload',
      folderId,
      filename: fileName,
      contentType: cleanContentType,
      totalBytes: file.size
    }, 45000);

    if (!initRes || !initRes.sessionUrl) {
      throw new Error(initRes?.message || 'No se pudo iniciar sesión resumible en Drive.');
    }

    let uploadedFileId = '';

    // Direct binary PUT attempt
    try {
      await fetch(`${initRes.sessionUrl}&%24httpMethod=PUT`, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain' },
        body: file
      });

      const lastSlice = file.slice(Math.max(0, file.size - 1), file.size);
      const lastBase64 = await blobToBase64(lastSlice);
      const finRes = await postToAppsScript({
        action: 'uploadResumableChunk',
        sessionUrl: initRes.sessionUrl,
        content: lastBase64,
        start: Math.max(0, file.size - 1),
        totalBytes: file.size,
        contentType: cleanContentType,
        filename: fileName,
        folderId,
        skipStatusRegister: true
      }, 45000);

      if (finRes?.fileId) {
        uploadedFileId = finRes.fileId;
      }
    } catch (e) {
      console.warn('[Drive Upload] Fallback a bloques resumibles:', e);
    }

    // Chunked fallback if direct binary didn't return fileId
    if (!uploadedFileId) {
      const fallbackInit = await postToAppsScript({
        action: 'initResumableUpload',
        folderId,
        filename: fileName,
        contentType: cleanContentType,
        totalBytes: file.size
      }, 45000);

      if (!fallbackInit || !fallbackInit.sessionUrl) {
        throw new Error('No se pudo reiniciar sesión resumible en Drive.');
      }

      const CHUNK_SIZE = 2 * 1024 * 1024;
      let offset = 0;
      while (offset < file.size) {
        const slice = file.slice(offset, Math.min(offset + CHUNK_SIZE, file.size));
        const chunkBase64 = await blobToBase64(slice);
        const chunkRes = await postToAppsScript({
          action: 'uploadResumableChunk',
          sessionUrl: fallbackInit.sessionUrl,
          content: chunkBase64,
          start: offset,
          totalBytes: file.size,
          contentType: cleanContentType,
          filename: fileName,
          folderId,
          skipStatusRegister: true
        }, 60000);

        if (chunkRes?.status === 'error') {
          throw new Error(chunkRes.message || 'Error en bloque de subida');
        }
        if (chunkRes?.fileId) {
          uploadedFileId = chunkRes.fileId;
        }
        offset += slice.size;
      }
    }

    if (!uploadedFileId) {
      throw new Error('Carga finalizada sin fileId.');
    }

    const webViewLink = `https://drive.google.com/file/d/${uploadedFileId}/view`;
    const isImage = cleanContentType.startsWith('image/');
    const renderUrl = isImage ? `https://drive.google.com/thumbnail?id=${uploadedFileId}&sz=w1600` : webViewLink;
    return { id: uploadedFileId, webViewLink, url: renderUrl };
  }

  // Small files <= 500 KB: direct base64 upload
  const base64 = await blobToBase64(file);
  const res = await postToAppsScript({
    action: 'uploadFile',
    content: base64,
    base64: base64,
    contentType: cleanContentType,
    mimeType: cleanContentType,
    filename: fileName,
    name: fileName,
    folderId
  }, 45000);

  if (!res || res.status === 'error' || res.error || !res.id) {
    throw new Error(res?.message || res?.error || 'Error subiendo archivo a Drive');
  }

  const webViewLink = res.webViewLink || `https://drive.google.com/file/d/${res.id}/view`;
  const isImage = cleanContentType.startsWith('image/');
  const renderUrl = isImage ? `https://drive.google.com/thumbnail?id=${res.id}&sz=w1600` : webViewLink;
  return { id: res.id, webViewLink, url: renderUrl };
}

function mergeAttachmentsList(localAtts: Attachment[] = [], remoteAtts: Attachment[] = []): Attachment[] {
  if (!localAtts.length) return remoteAtts;
  if (!remoteAtts.length) return localAtts;

  const map = new Map<string, Attachment>();
  for (const r of remoteAtts) {
    if (!r) continue;
    const key = r.id || r.name;
    map.set(key, { ...r });
  }
  for (const l of localAtts) {
    if (!l) continue;
    const key = l.id || l.name;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...l });
    } else {
      const merged: Attachment = {
        ...existing,
        ...l,
        driveFileId: l.driveFileId || existing.driveFileId,
        webViewLink: l.webViewLink || existing.webViewLink,
        url: (l.driveFileId && l.url && !l.url.startsWith('blob:'))
          ? l.url
          : (existing.url && !existing.url.startsWith('blob:'))
          ? existing.url
          : (l.url || existing.url),
        isLocalPending: (l.driveFileId || existing.driveFileId) ? false : Boolean(l.isLocalPending && existing.isLocalPending)
      };
      map.set(key, merged);
    }
  }
  return Array.from(map.values());
}

function mergeCommentsList(localComments: Comment[] = [], remoteComments: Comment[] = []): Comment[] {
  if (!localComments.length) return remoteComments;
  if (!remoteComments.length) return localComments;

  const map = new Map<string, Comment>();
  for (const r of remoteComments) {
    if (!r || !r.id) continue;
    map.set(r.id, { ...r });
  }
  for (const l of localComments) {
    if (!l || !l.id) continue;
    const existing = map.get(l.id);
    if (!existing) {
      map.set(l.id, { ...l });
    } else {
      map.set(l.id, {
        ...existing,
        ...l,
        attachments: mergeAttachmentsList(l.attachments || [], existing.attachments || [])
      });
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
  );
}

function mergeIssueWithLocalCache(localIssue: Issue | undefined, remoteIssue: Issue): Issue {
  if (!localIssue) return remoteIssue;

  const localTime = new Date(localIssue.updatedAt || localIssue.createdAt || 0).getTime();
  const remoteTime = new Date(remoteIssue.updatedAt || remoteIssue.createdAt || 0).getTime();
  const preferLocalBase = localTime > remoteTime;

  const base = preferLocalBase ? { ...remoteIssue, ...localIssue } : { ...localIssue, ...remoteIssue };
  const mergedComments = mergeCommentsList(localIssue.comments || [], remoteIssue.comments || []);
  const mergedAttachments = mergeAttachmentsList(localIssue.attachments || [], remoteIssue.attachments || []);

  return {
    ...base,
    comments: mergedComments,
    attachments: mergedAttachments
  };
}

export class IncidenciasPanel {
  private options: IncidenciasPanelOptions;
  private container: HTMLElement;
  private iframeMessageBound: boolean = false;
  private companyId: string;
  private projectId: string;
  private driveFolderName: string;
  private currentUser: any;
  private issues: Issue[] = [];
  private activeRole: RoleFilter = 'responsible';
  private searchTerm: string = '';
  private statusFilter: string = 'all';
  private selectedIssue: Issue | null = null;
  private activeDrawerTab: DrawerTab = 'details';
  private isExpanded: boolean = true;
  private isMaximized: boolean = false;
  private isCreatingIssue: boolean = false;
  private customWidth: number = 720;
  private isSyncing: boolean = false;
  private syncChannel: BroadcastChannel | null = null;
  private getCompanyMembers?: () => any[];
  private lastListScrollTop: number = 0;

  // Voice recording state
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private audioStream: MediaStream | null = null;
  private recordingTimer: number | null = null;
  private recordingSeconds: number = 0;
  private isRecording: boolean = false;

  constructor(options: IncidenciasPanelOptions) {
    this.options = options;
    this.container = options.container;
    this.companyId = options.companyId || '';
    this.projectId = options.projectId || '';
    this.driveFolderName = options.driveFolderName || '';
    this.currentUser = options.currentUser || this.resolveCurrentUser();
    this.getCompanyMembers = options.getCompanyMembers;

    const savedW = localStorage.getItem('nora_incidencias_panel_width');
    if (savedW) {
      this.customWidth = parseInt(savedW, 10) || 720;
      if (this.customWidth >= 960) this.customWidth = 720;
    }
    this.resolveUrlContext();
    try {
      const keys = ['cached_project_config', `cached_project_config_${this.projectId}`, `cached_project_config_${this.companyId}_${this.projectId}`];
      for (const k of keys) {
        const val = localStorage.getItem(k);
        if (val && (val.includes('No cumple Norma') || val.includes('Actividad no ejecutada'))) {
          localStorage.removeItem(k);
        }
      }
    } catch (_) {}
    this.initBroadcastSync();
    this.loadProjectConfig().catch(() => {});
    this.loadFromLocalStorage();
    this.render();
  }

  public updateContext(companyId?: string, projectId?: string, driveFolderName?: string, user?: any) {
    if (companyId) this.companyId = companyId;
    if (projectId) this.projectId = projectId;
    if (driveFolderName) this.driveFolderName = driveFolderName;
    if (user) this.currentUser = user;
    this.loadFromLocalStorage();
    if (this.selectedIssue) {
      const refreshed = this.issues.find(i => i.id === this.selectedIssue!.id);
      if (refreshed) this.selectedIssue = refreshed;
    }
    if (!this.isCreatingIssue) {
      this.render();
    }
  }

  public isDwgViewer(): boolean {
    if (this.options.viewerType === 'dwg') return true;
    try {
      const cur = this.options.captureCurrentView?.();
      if (cur?.viewpointData?.type === '2d_dwg' || cur?.viewpointData?.dwgState) return true;
      const saved = this.options.getSavedViews?.() || [];
      if (saved.some(s => s.viewpointData?.type === '2d_dwg' || s.viewpointData?.dwgState)) return true;
    } catch (_) {}
    return false;
  }

  public is2DViewer(): boolean {
    if (this.options.viewerType === '2d_pdf') return true;
    try {
      const cur = this.options.captureCurrentView?.();
      if (cur?.viewpointData?.type === '2d_pdf' || cur?.viewpointData?.pdfState) return true;
      const saved = this.options.getSavedViews?.() || [];
      if (saved.some(s => s.viewpointData?.type === '2d_pdf' || s.viewpointData?.pdfState)) return true;
    } catch (_) {}
    return false;
  }

  private classifyViewAttachment(att: any): 'dwg' | 'pdf' | '3d' {
    const vp = att?.viewpointData || att;
    const name = String(att?.name || '').toLowerCase();
    const vpId = String(vp?.id || att?.viewpointId || att?.id || '').toLowerCase();
    if (
      vp?.type === '2d_dwg' ||
      Boolean(vp?.dwgState) ||
      vpId.startsWith('vp_dwg_') ||
      name.includes('vista dwg') ||
      name.includes('2d dwg') ||
      att?.category === 'plan_dwg'
    ) {
      return 'dwg';
    }
    if (
      vp?.type === '2d_pdf' ||
      Boolean(vp?.pdfState) ||
      vpId.startsWith('vp_2d_') ||
      name.includes('vista 2d') ||
      name.includes('2d pdf') ||
      att?.category === 'plan_pdf'
    ) {
      return 'pdf';
    }
    return '3d';
  }

  private openExternalViewerForView(kind: 'dwg' | 'pdf' | '3d', vp: any) {
    const curParams = new URLSearchParams(window.location.search);
    const targetParams = new URLSearchParams();
    ['empresa', 'project', 'driveFolderName', 'driveFolderId', 'driveScriptUrl'].forEach(k => {
      const v = curParams.get(k);
      if (v) targetParams.set(k, v);
    });

    if (kind === 'dwg') {
      try {
        localStorage.setItem('nora_pending_dwg_viewpoint', JSON.stringify(vp));
      } catch {}
      if (vp?.id) targetParams.set('viewpointId', String(vp.id));
      if (vp?.dwgState?.fileId) targetParams.set('fileId', String(vp.dwgState.fileId));
      const dwgFile = vp?.dwgState?.filename || vp?.dwgState?.drawingName || '';
      if (dwgFile) targetParams.set('file', String(dwgFile));
      window.open(`../VSR_DWGA/?${targetParams.toString()}`, '_blank', 'noopener,noreferrer');
      this.showToast('📐 Abriendo vista en el Visor DWG...');
      return;
    }

    if (kind === 'pdf') {
      try {
        localStorage.setItem('nora_pending_pdf_viewpoint', JSON.stringify(vp));
      } catch {}
      if (vp?.id) targetParams.set('viewpointId', String(vp.id));
      if (vp?.pdfState?.fileId) targetParams.set('fileId', String(vp.pdfState.fileId));
      const pdfFile = vp?.pdfState?.filename || vp?.pdfState?.drawingName || '';
      if (pdfFile) targetParams.set('file', String(pdfFile));
      window.open(`../VSR_PDFA/?${targetParams.toString()}`, '_blank', 'noopener,noreferrer');
      this.showToast('📄 Abriendo vista 2D en el Visor PDF...');
      return;
    }

    try {
      localStorage.setItem('nora_pending_viewpoint', JSON.stringify(vp));
    } catch {}
    window.open(`../VSR_IFCA/?${targetParams.toString()}`, '_blank', 'noopener,noreferrer');
    this.showToast('🧊 Abriendo vista 3D en el Visor BIM 3D...');
  }

  public getContainer(): HTMLElement {
    return this.container;
  }

  public setContainer(newContainer: HTMLElement) {
    if (this.container !== newContainer) {
      this.container = newContainer;
      this.render();
    }
  }

  public updateOptions(newOptions: Partial<IncidenciasPanelOptions>) {
    Object.assign(this.options, newOptions);
  }

  public openCreateIssueModal = () => {
    this.isCreatingIssue = true;
    this.selectedIssue = null;
    if (this.customWidth < 720) {
      this.customWidth = 720;
    }
    this.resolveUrlContext();
    try {
      const u = this.currentUser || this.options.currentUser;
      if (u) {
        localStorage.setItem('userAccount', JSON.stringify(u));
      }
    } catch (e) {
      console.warn('[IncidenciasPanel] Could not sync userAccount to localStorage:', e);
    }
    this.initIframeMessageListener();
    this.render();
  };

  private initIframeMessageListener() {
    if (this.iframeMessageBound) return;
    this.iframeMessageBound = true;
    window.addEventListener('message', (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;

      if (event.data.type === 'NORA_CLOSE_CREATE_ISSUE') {
        this.isCreatingIssue = false;
        this.render();
      } else if (event.data.type === 'NORA_REQUEST_PROJECT_CONFIG') {
        const iframe = document.getElementById('nora-create-issue-iframe') as HTMLIFrameElement;
        if (iframe && iframe.contentWindow) {
          this.loadProjectConfig().then(cfg => {
            if (cfg && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'NORA_RECEIVE_PROJECT_CONFIG',
                config: cfg
              }, '*');
            }
          });
        }
      } else if (event.data.type === 'NORA_REQUEST_BIM_VIEW') {
        const iframe = document.getElementById('nora-create-issue-iframe') as HTMLIFrameElement;
        if (iframe && iframe.contentWindow) {
          const currentView = this.options.captureCurrentView ? this.options.captureCurrentView() : null;
          const savedViews = this.options.getSavedViews ? this.options.getSavedViews() : [];
          iframe.contentWindow.postMessage({
            type: 'NORA_RECEIVE_BIM_VIEW',
            currentView,
            savedViews
          }, '*');
        }
      } else if (event.data.type === 'NORA_APPLY_VIEWPOINT') {
        const vp = event.data.viewpoint || event.data.viewpointData;
        if (vp) {
          const kind = this.classifyViewAttachment(vp);
          const canRestoreLocally =
            (kind === 'dwg' && this.isDwgViewer()) ||
            (kind === 'pdf' && this.is2DViewer()) ||
            (kind === '3d' && !this.isDwgViewer() && !this.is2DViewer());
          if (canRestoreLocally && this.options.onRestoreViewpoint) {
            this.options.onRestoreViewpoint(vp);
            this.showToast(kind === 'dwg' ? '📐 Vista DWG restaurada' : kind === 'pdf' ? '📄 Vista 2D restaurada' : '🎯 Vista 3D restaurada');
          } else {
            this.openExternalViewerForView(kind, vp);
          }
        }
      } else if (event.data.type === 'NORA_ISSUE_CREATED') {
        this.isCreatingIssue = false;
        const newIssue = event.data.issue;
        if (newIssue) {
          const memberEmails = this.getIssueMemberEmails(newIssue);
          const bimAtts = (newIssue.attachments || []).filter((a: any) => a.category === 'bim_view' || (a as any).viewpointData);
          for (const att of bimAtts) {
            const vp = att.viewpointData || att;
            if (vp) {
              this.options.onShareViewpoint?.(vp, memberEmails);
            }
          }
        }
        this.syncWithDrive();
        this.showToast('✅ Hallazgo emitido y registrado exitosamente');
        if (event.data.issue?.id) {
          setTimeout(() => {
            const created = this.issues.find(i => i.id === event.data.issue.id) || event.data.issue;
            this.selectedIssue = created;
            this.isExpanded = true;
            this.render();
          }, 600);
        } else {
          this.render();
        }
      }
    });
  }

  private showToast(message: string, duration: number = 3200): void {
    const existing = document.getElementById('nora-incidencias-toast');
    if (existing) {
      existing.remove();
    }
    const toast = document.createElement('div');
    toast.id = 'nora-incidencias-toast';
    toast.textContent = message;
    toast.style.position = 'fixed';
    toast.style.bottom = '24px';
    toast.style.left = '50%';
    toast.style.transform = 'translateX(-50%) translateY(20px)';
    toast.style.backgroundColor = 'rgba(15, 23, 42, 0.92)';
    toast.style.color = '#ffffff';
    toast.style.padding = '10px 20px';
    toast.style.borderRadius = '12px';
    toast.style.fontSize = '12px';
    toast.style.fontWeight = '700';
    toast.style.letterSpacing = '0.02em';
    toast.style.boxShadow = '0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.1)';
    toast.style.zIndex = '999999';
    toast.style.pointerEvents = 'none';
    toast.style.backdropFilter = 'blur(8px)';
    toast.style.transition = 'all 0.25s cubic-bezier(0.16, 1, 0.3, 1)';
    toast.style.opacity = '0';
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateX(-50%) translateY(0)';
    });

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(-50%) translateY(10px)';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  private bindCreateIssueEvents() {
    this.bindResizeHandle();

    const maxBtn = this.container.querySelector('#btn-inc-maximize');
    if (maxBtn) {
      maxBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.toggleMaximize();
      });
    }

    const backBtn = this.container.querySelector('#btn-cancel-create-issue');
    const closeBtn = this.container.querySelector('#btn-close-create-issue');
    const onExit = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      this.isCreatingIssue = false;
      this.render();
    };
    if (backBtn) backBtn.addEventListener('click', onExit);
    if (closeBtn) closeBtn.addEventListener('click', onExit);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.isCreatingIssue) {
        window.removeEventListener('keydown', onKeyDown);
        this.isCreatingIssue = false;
        this.render();
      }
    };
    window.addEventListener('keydown', onKeyDown);
  }

  private resolveUrlContext() {
    try {
      const params = new URLSearchParams(window.location.search);
      if (!this.companyId) this.companyId = params.get('empresa') || params.get('companyId') || '';
      if (!this.projectId) this.projectId = params.get('project') || params.get('projectId') || '';
      if (!this.driveFolderName) this.driveFolderName = params.get('driveFolderName') || params.get('projectName') || '';
    } catch (_) {}
  }

  private resolveCurrentUser(): any {
    try {
      const raw = sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount');
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return null;
  }

  private mergeIncomingIncidents(incomingList: Issue[]) {
    const updated = incomingList.map(remote => {
      const local = this.issues.find(i => i.id === remote.id);
      if (!local) return remote;
      return mergeIssueWithLocalCache(local, remote);
    });

    for (const local of this.issues) {
      if (!updated.some(u => u.id === local.id)) {
        updated.push(local);
      }
    }

    this.issues = updated;
    if (this.selectedIssue) {
      const refreshed = this.issues.find(i => i.id === this.selectedIssue!.id);
      if (refreshed) this.selectedIssue = refreshed;
    }
    if (!this.isCreatingIssue) {
      this.render();
    }
  }

  private projectConfig: any = null;

  public async loadProjectConfig() {
    if (this.projectConfig) return this.projectConfig;
    const cacheKey = `cached_project_config_${this.companyId}_${this.projectId}`;
    try {
      const raw = localStorage.getItem(cacheKey) || localStorage.getItem(`cached_project_config_${this.projectId}`) || localStorage.getItem('cached_project_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.issueTypes) && (parsed.issueTypes.includes('No cumple Norma') || parsed.issueTypes.includes('Actividad no ejecutada'))) {
          localStorage.removeItem(cacheKey);
          localStorage.removeItem(`cached_project_config_${this.projectId}`);
          localStorage.removeItem('cached_project_config');
        } else if (parsed) {
          this.projectConfig = parsed;
          return this.projectConfig;
        }
      }
    } catch (_) {}
    return null;
  }

  private initBroadcastSync() {
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        this.syncChannel = new BroadcastChannel('nora_incidents_sync');
        this.syncChannel.onmessage = (event) => {
          if (event.data && (!event.data.companyId || event.data.companyId === this.companyId)) {
            if (Array.isArray(event.data.incidents)) {
              this.mergeIncomingIncidents(event.data.incidents);
            }
          }
        };
      }

      window.addEventListener('nora_incidents_updated', (e: any) => {
        if (e.detail && Array.isArray(e.detail.incidents)) {
          this.mergeIncomingIncidents(e.detail.incidents);
        } else {
          this.loadFromLocalStorage();
          this.render();
        }
      });
    } catch (err) {
      console.warn('[IncidenciasPanel] Sync channel init warning:', err);
    }
  }

  public loadFromLocalStorage() {
    if (!this.companyId || !this.projectId) this.resolveUrlContext();
    const key = `nora_incidents_${this.companyId}_${this.projectId}`;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.issues = parsed;
          return;
        }
      }
    } catch (_) {}

    // Fallback: search any nora_incidents_ key
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('nora_incidents_')) {
          const raw = localStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) {
              this.issues = parsed;
              return;
            }
          }
        }
      }
    } catch (_) {}
  }

  private persistAndBroadcast(updatedIssues: Issue[], currentIssue?: Issue) {
    this.issues = updatedIssues;
    if (currentIssue) this.selectedIssue = currentIssue;

    const key = `nora_incidents_${this.companyId}_${this.projectId}`;
    try {
      localStorage.setItem(key, JSON.stringify(this.issues));
    } catch (_) {}

    try {
      if (this.syncChannel) {
        this.syncChannel.postMessage({
          companyId: this.companyId,
          projectId: this.projectId,
          incidents: this.issues
        });
      }
      window.dispatchEvent(new CustomEvent('nora_incidents_updated', {
        detail: { incidents: this.issues, companyId: this.companyId, projectId: this.projectId }
      }));
    } catch (_) {}

    // Sync in background to Drive if issue updated
    if (currentIssue) {
      this.syncIncidentToDrive(currentIssue);
    }
  }

  private async syncIncidentToDrive(issue: Issue) {
    try {
      const folderId = await resolveProjectFolderId(this.companyId, this.projectId, this.driveFolderName);
      // Clean issue of any giant base64 data URLs in case one slipped in
      const sanitized = {
        ...issue,
        updatedAt: new Date().toISOString(),
        attachments: (issue.attachments || []).map(att => {
          if (att.url && att.url.startsWith('data:') && att.url.length > 50000) {
            return { ...att, url: att.webViewLink || (att.driveFileId ? `https://drive.google.com/file/d/${att.driveFileId}/view` : '') };
          }
          return att;
        }),
        comments: (issue.comments || []).map(cmt => ({
          ...cmt,
          attachments: (cmt.attachments || []).map(att => {
            if (att.url && att.url.startsWith('data:') && att.url.length > 50000) {
              return { ...att, url: att.webViewLink || (att.driveFileId ? `https://drive.google.com/file/d/${att.driveFileId}/view` : '') };
            }
            return att;
          })
        }))
      };

      const jsonStr = JSON.stringify(sanitized, null, 2);
      const utf8Bytes = new TextEncoder().encode(jsonStr);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < utf8Bytes.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, Array.from(utf8Bytes.subarray(i, i + chunkSize)));
      }
      const base64 = btoa(binary);
      const filename = `incidencia_${issue.id}.json`;

      await postToAppsScript({
        action: 'uploadFile',
        folderId,
        filename,
        name: filename,
        contentType: 'application/json',
        mimeType: 'application/json',
        content: base64,
        base64: base64
      }, 35000);
    } catch (err) {
      console.warn('[IncidenciasPanel] Remote background sync error:', err);
    }
  }

  public async syncWithDrive() {
    if (this.isSyncing) return;
    this.isSyncing = true;
    this.render();

    try {
      const params = new URLSearchParams({
        action: 'listIncidents',
        companyId: this.companyId,
        projectId: this.projectId,
        driveFolderName: this.driveFolderName
      });

      const res = await fetch(`${DRIVE_GATEWAY_URL}?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.incidents)) {
          this.issues = data.incidents;
          const key = `nora_incidents_${this.companyId}_${this.projectId}`;
          try {
            localStorage.setItem(key, JSON.stringify(this.issues));
          } catch (_) {}
          if (this.selectedIssue) {
            const refreshed = this.issues.find(i => i.id === this.selectedIssue!.id);
            if (refreshed) this.selectedIssue = refreshed;
          }
        }
      }
    } catch (err) {
      console.warn('[IncidenciasPanel] Remote sync warning, using local cache:', err);
    } finally {
      this.isSyncing = false;
      if (!this.isCreatingIssue) {
        this.render();
      }
    }
  }

  private filterByRole(issue: Issue, role: RoleFilter): boolean {
    const user = this.currentUser;
    const userEmail = (user?.email || user?.username || '').toLowerCase().trim();
    const userName = (user?.name || '').toLowerCase().trim();
    const userPosUpper = (user?.position || '').trim().toUpperCase();

    if (role === 'all') return true;

    if (role === 'author') {
      const matchEmail = Boolean(userEmail && issue.authorEmail && issue.authorEmail.toLowerCase().trim() === userEmail);
      const matchId = Boolean(user?.id && issue.creatorId && issue.creatorId === user.id);
      const matchName = Boolean(userName && issue.creatorName && issue.creatorName.toLowerCase().trim() === userName);
      return matchEmail || matchId || matchName;
    }

    if (role === 'responsible') {
      const issuePosUpper = (issue.assignedPosition || '').trim().toUpperCase();
      const isDirDeObraUser = userPosUpper.includes('DIRECTOR DE OBRA');
      const isDirDeObraIssue = issuePosUpper.includes('DIRECTOR DE OBRA');

      const matchEmail = Boolean(userEmail && (
        (issue.assignedEmail && issue.assignedEmail.toLowerCase().trim() === userEmail) ||
        (issue.redirectedTo?.email && issue.redirectedTo.email.toLowerCase().trim() === userEmail) ||
        (issue.executor?.email && issue.executor.email.toLowerCase().trim() === userEmail)
      ));

      const matchPos = Boolean(userPosUpper && issuePosUpper === userPosUpper) || (isDirDeObraUser && isDirDeObraIssue);
      const matchName = Boolean(userName && issue.assignedName && issue.assignedName.toLowerCase().trim() === userName);

      return matchEmail || matchPos || matchName;
    }

    if (role === 'reviewer') {
      const matchReviewerEmail = Boolean(userEmail && issue.reviewerEmails && issue.reviewerEmails.some(e => e.toLowerCase().trim() === userEmail));
      const matchReviewerList = Boolean(Array.isArray(issue.reviewers) && issue.reviewers.some(r => {
        const rLower = (r || '').toLowerCase().trim();
        return (userEmail && rLower === userEmail) || (userPosUpper && r.toUpperCase() === userPosUpper);
      }));

      return matchReviewerEmail || matchReviewerList;
    }

    return true;
  }

  public getCounts(): Record<RoleFilter, number> {
    const counts: Record<RoleFilter, number> = { responsible: 0, author: 0, reviewer: 0, all: 0 };
    for (const issue of this.issues) {
      if (issue.status === 'ANULADA') continue;
      counts.all++;
      if (this.filterByRole(issue, 'responsible')) counts.responsible++;
      if (this.filterByRole(issue, 'author')) counts.author++;
      if (this.filterByRole(issue, 'reviewer')) counts.reviewer++;
    }
    return counts;
  }

  public getIssues(): Issue[] {
    return this.issues;
  }

  private getFilteredIssues(): Issue[] {
    const q = this.searchTerm.toLowerCase().trim();
    return this.issues.filter(issue => {
      if (issue.status === 'ANULADA' && this.statusFilter !== 'ANULADA') return false;
      if (!this.filterByRole(issue, this.activeRole)) return false;

      if (this.statusFilter !== 'all') {
        if (this.statusFilter === 'ACTIVAS') {
          if (issue.status !== 'ACTIVO' && issue.status !== 'RESPONDIDA' && issue.status !== 'REVISION_RESPONSABLE') return false;
        } else if (issue.status !== this.statusFilter) {
          return false;
        }
      }

      if (q) {
        const codeMatch = issue.code?.toLowerCase().includes(q);
        const titleMatch = issue.title?.toLowerCase().includes(q);
        const descMatch = (issue.description || '').toLowerCase().includes(q);
        const specMatch = (issue.specialty || '').toLowerCase().includes(q);
        const posMatch = (issue.assignedPosition || '').toLowerCase().includes(q);
        const nameMatch = (issue.assignedName || '').toLowerCase().includes(q);
        if (!codeMatch && !titleMatch && !descMatch && !specMatch && !posMatch && !nameMatch) return false;
      }
      return true;
    });
  }

  private formatDate(isoString?: string): string {
    if (!isoString) return '--/--';
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return isoString;
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const hours = String(d.getHours()).padStart(2, '0');
      const mins = String(d.getMinutes()).padStart(2, '0');
      return `${day}/${month} ${hours}:${mins}`;
    } catch (_) {
      return isoString;
    }
  }

  private formatDueDate(dueStr?: string): { text: string; colorClass: string; icon: string } {
    if (!dueStr) return { text: 'SIN VENCIMIENTO', colorClass: 'text-slate', icon: 'event' };
    try {
      const due = new Date(dueStr);
      if (isNaN(due.getTime())) return { text: dueStr, colorClass: 'text-slate', icon: 'event' };
      const now = new Date();
      const diffDays = Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      const day = String(due.getDate()).padStart(2, '0');
      const month = String(due.getMonth() + 1).padStart(2, '0');
      const year = String(due.getFullYear()).slice(-2);

      if (diffDays < 0) {
        return { text: `VENCE ${day}/${month}/${year} (VENCIDA)`, colorClass: 'text-danger', icon: 'error' };
      } else if (diffDays <= 2) {
        return { text: `VENCE ${day}/${month}/${year} (${diffDays}d)`, colorClass: 'text-warning', icon: 'schedule' };
      } else {
        return { text: `VENCE ${day}/${month}/${year}`, colorClass: 'text-success', icon: 'check_circle' };
      }
    } catch (_) {
      return { text: dueStr, colorClass: 'text-slate', icon: 'event' };
    }
  }

  private getDegreeBadge(degree?: string): { label: string; dotColor: string; textColor: string } {
    const d = (degree || '').toLowerCase();
    switch (d) {
      case 'inmediata':
      case 'critica':
        return { label: 'INMEDIATA', dotColor: '#ef4444', textColor: '#dc2626' };
      case 'urgente':
      case 'mayor':
        return { label: 'URGENTE', dotColor: '#f59e0b', textColor: '#d97706' };
      case 'pronta':
        return { label: 'PRONTA', dotColor: '#3b82f6', textColor: '#2563eb' };
      case 'posterior':
      case 'menor':
        return { label: 'POSTERIOR', dotColor: '#10b981', textColor: '#059669' };
      default:
        return { label: (degree || 'NORMAL').toUpperCase(), dotColor: '#94a3b8', textColor: '#64748b' };
    }
  }

  private getStatusBadge(status?: string): { label: string; bg: string; text: string; border: string } {
    switch (status) {
      case 'ACTIVO':
        return { label: 'ACTIVO', bg: '#e0f2fe', text: '#0369a1', border: '#bae6fd' };
      case 'RESPONDIDA':
      case 'REVISION_RESPONSABLE':
        return { label: 'RESPONDIDA', bg: '#fef3c7', text: '#b45309', border: '#fde68a' };
      case 'RESUELTA':
        return { label: 'RESUELTA', bg: '#dcfce7', text: '#15803d', border: '#bbf7d0' };
      case 'VENCIDA':
        return { label: 'VENCIDA', bg: '#fee2e2', text: '#b91c1c', border: '#fecaca' };
      case 'RECHAZADA':
        return { label: 'RECHAZADA', bg: '#f3e8ff', text: '#6b21a8', border: '#e9d5ff' };
      case 'ACUERDO':
        return { label: 'ACUERDO', bg: '#ffedd5', text: '#c2410c', border: '#fed7aa' };
      case 'ANULADA':
        return { label: 'ANULADA', bg: '#f1f5f9', text: '#64748b', border: '#e2e8f0' };
      default:
        return { label: status || 'ACTIVO', bg: '#f1f5f9', text: '#475569', border: '#e2e8f0' };
    }
  }

  public render() {
    if (!this.container) return;

    // Preserve scroll position before wiping innerHTML
    const currentList = this.container.querySelector<HTMLElement>('#nora-inc-list-container');
    if (currentList) {
      this.lastListScrollTop = currentList.scrollTop;
    }

    const counts = this.getCounts();
    const filtered = this.getFilteredIssues();
    const hasSelection = Boolean(this.selectedIssue);

    // Synchronize container and properties-panel class for expanded width ONLY when Incidencias is active
    const rightPanel = document.getElementById('properties-panel');
    const tabInc = document.getElementById('right-tab-incidencias');
    const isIncActive = Boolean(tabInc?.classList.contains('active') || rightPanel?.classList.contains('incidencias-mode'));

    if (rightPanel) {
      if (isIncActive) {
        rightPanel.classList.add('incidencias-mode');
        rightPanel.classList.add('incidencias-expanded');
        if (this.isMaximized) {
          rightPanel.classList.add('incidencias-maximized');
          rightPanel.style.width = '100vw';
        } else {
          rightPanel.classList.remove('incidencias-maximized');
          const appliedWidth = Math.min(Math.max(this.customWidth, 420), window.innerWidth);
          rightPanel.style.width = `${appliedWidth}px`;
        }
      } else {
        rightPanel.classList.remove('incidencias-mode');
        rightPanel.classList.remove('incidencias-expanded');
        rightPanel.classList.remove('incidencias-maximized');
        rightPanel.style.width = '';
      }
    }

    if (this.isCreatingIssue) {
      const existingIframe = this.container.querySelector('#nora-create-issue-iframe');
      if (existingIframe) {
        const maxBtn = this.container.querySelector('#btn-inc-maximize') as HTMLElement | null;
        if (maxBtn) {
          maxBtn.className = `nora-inc-btn-icon ${this.isMaximized ? 'active' : ''}`;
          maxBtn.title = this.isMaximized ? 'Restaurar tamaño del panel' : 'Maximizar a pantalla completa';
          const iconSpan = maxBtn.querySelector('.material-symbols-outlined');
          if (iconSpan) iconSpan.textContent = this.isMaximized ? 'fullscreen_exit' : 'fullscreen';
        }
        return;
      }

      this.resolveUrlContext();
      this.initIframeMessageListener();

      const origin = window.location.origin;
      let basePath = window.location.pathname;
      if (basePath.includes('/VSR_IFC') || basePath.includes('/VSR_PDF')) {
        basePath = basePath.replace(/\/VSR_(IFC|PDF)[AB]?\/?.*$/i, '/incidencias/');
      } else {
        basePath = '../incidencias/';
      }
      const resolvedUrl = basePath.startsWith('http') ? basePath : (basePath.startsWith('/') ? `${origin}${basePath}` : basePath);
      const iframeSrc = `${resolvedUrl}?empresa=${encodeURIComponent(this.companyId)}&project=${encodeURIComponent(this.projectId)}&driveFolderName=${encodeURIComponent(this.driveFolderName)}&embed=true&action=new&t=${Date.now()}`;

      this.container.innerHTML = `
        <div id="incidencias-resize-handle" class="incidencias-resize-handle" title="Arrastra para redimensionar el panel"></div>
        <div class="nora-inc-create-view">
          <div class="nora-inc-create-header">
            <div style="display: flex; align-items: center; gap: 8px;">
              <button type="button" class="nora-inc-btn-back" id="btn-cancel-create-issue" title="Volver a la lista de incidencias">
                <span class="material-symbols-outlined" style="font-size: 18px;">arrow_back</span>
                <span>Volver</span>
              </button>
              <div class="nora-inc-create-title">
                <span class="material-symbols-outlined" style="color: #f59e0b; font-size: 20px;">add_circle</span>
                <span>Registrar Nuevo Hallazgo</span>
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
              <button class="nora-inc-btn-icon ${this.isMaximized ? 'active' : ''}" id="btn-inc-maximize" title="${this.isMaximized ? 'Restaurar tamaño del panel' : 'Maximizar a pantalla completa'}">
                <span class="material-symbols-outlined" style="font-size: 18px;">${this.isMaximized ? 'fullscreen_exit' : 'fullscreen'}</span>
              </button>
              <button type="button" class="nora-inc-btn-icon" id="btn-close-create-issue" title="Cancelar registro">
                <span class="material-symbols-outlined" style="font-size: 18px;">close</span>
              </button>
            </div>
          </div>
          <div class="nora-inc-create-iframe-container">
            <iframe id="nora-create-issue-iframe" 
                    src="${iframeSrc}"
                    allow="microphone; camera; display-capture"
                    class="nora-create-issue-iframe">
            </iframe>
          </div>
        </div>
      `;

      this.bindCreateIssueEvents();
      return;
    }

    this.container.innerHTML = `
      <div id="incidencias-resize-handle" class="incidencias-resize-handle" title="Arrastra a la izquierda o derecha para redimensionar el panel"></div>
      <div class="nora-inc-split-container ${hasSelection ? 'has-drawer' : ''}">
        <!-- Left Pane: Cards List -->
        <div class="nora-inc-list-pane">
          <div class="nora-inc-header">
            <div class="nora-inc-title-row">
              <div class="nora-inc-title">
                <span class="material-symbols-outlined" style="color: #f59e0b; font-size: 20px;">assignment_late</span>
                <span>Incidencias</span>
              </div>
              <div class="nora-inc-actions">
                <button class="nora-inc-btn-icon ${this.isSyncing ? 'spinning' : ''}" id="btn-inc-sync" title="Sincronizar con Drive">
                  <span class="material-symbols-outlined" style="font-size: 17px;">sync</span>
                </button>
                <button class="nora-inc-btn-icon ${this.isMaximized ? 'active' : ''}" id="btn-inc-maximize" title="${this.isMaximized ? 'Restaurar tamaño del panel' : 'Maximizar a pantalla completa'}">
                  <span class="material-symbols-outlined" style="font-size: 18px;">${this.isMaximized ? 'fullscreen_exit' : 'fullscreen'}</span>
                </button>
                <button type="button" 
                        class="nora-inc-new-btn" 
                        id="btn-inc-new-hallazgo" 
                        title="Registrar nuevo hallazgo en el visor">
                  <span class="material-symbols-outlined" style="font-size: 16px;">add</span>
                  <span>Hallazgo</span>
                </button>
                ${this.options.onClose ? `
                <button type="button" class="nora-inc-btn-icon" id="btn-inc-close-panel" title="Cerrar panel de incidencias">
                  <span class="material-symbols-outlined" style="font-size: 18px;">close</span>
                </button>` : ''}
              </div>
            </div>

            <!-- Role Subtabs (AUTOR | RESPONSABLE | REVISOR | TODAS) -->
            <div class="nora-inc-role-tabs">
              <button class="nora-inc-role-tab ${this.activeRole === 'responsible' ? 'active' : ''}" data-role="responsible">
                <span>RESPONSABLE</span>
                <span class="nora-inc-tab-badge">${counts.responsible}</span>
              </button>
              <button class="nora-inc-role-tab ${this.activeRole === 'author' ? 'active' : ''}" data-role="author">
                <span>AUTOR</span>
                <span class="nora-inc-tab-badge">${counts.author}</span>
              </button>
              <button class="nora-inc-role-tab ${this.activeRole === 'reviewer' ? 'active' : ''}" data-role="reviewer">
                <span>REVISOR</span>
                <span class="nora-inc-tab-badge">${counts.reviewer}</span>
              </button>
              <button class="nora-inc-role-tab ${this.activeRole === 'all' ? 'active' : ''}" data-role="all" title="Ver todas las incidencias">
                <span>TODAS</span>
                <span class="nora-inc-tab-badge">${counts.all}</span>
              </button>
            </div>

            <!-- Search and Filter bar -->
            <div class="nora-inc-search-bar">
              <div class="nora-inc-input-wrapper">
                <span class="material-symbols-outlined" style="font-size: 17px; color: #94a3b8;">search</span>
                <input type="text" id="nora-inc-search" placeholder="Buscar código, título, especialidad..." value="${escapeHtml(this.searchTerm)}" />
                ${this.searchTerm ? `<button type="button" id="nora-inc-clear-search" class="nora-inc-clear-btn">✕</button>` : ''}
              </div>
              <select id="nora-inc-status-select" class="nora-inc-select">
                <option value="all" ${this.statusFilter === 'all' ? 'selected' : ''}>Todos</option>
                <option value="ACTIVAS" ${this.statusFilter === 'ACTIVAS' ? 'selected' : ''}>Activas</option>
                <option value="ACTIVO" ${this.statusFilter === 'ACTIVO' ? 'selected' : ''}>Activo</option>
                <option value="RESPONDIDA" ${this.statusFilter === 'RESPONDIDA' ? 'selected' : ''}>Respondida</option>
                <option value="RESUELTA" ${this.statusFilter === 'RESUELTA' ? 'selected' : ''}>Resuelta</option>
                <option value="VENCIDA" ${this.statusFilter === 'VENCIDA' ? 'selected' : ''}>Vencida</option>
                <option value="RECHAZADA" ${this.statusFilter === 'RECHAZADA' ? 'selected' : ''}>Rechazada</option>
                <option value="ACUERDO" ${this.statusFilter === 'ACUERDO' ? 'selected' : ''}>Acuerdo</option>
              </select>
            </div>
          </div>

          <!-- Cards List -->
          <div class="nora-inc-list" id="nora-inc-list-container">
            ${filtered.length === 0 ? this.renderEmptyState() : filtered.map(issue => this.renderIssueCard(issue)).join('')}
          </div>
        </div>

        <!-- Right Sliding Drawer: Details & Chat -->
        <div class="nora-inc-detail-drawer ${hasSelection ? 'open' : ''}" id="nora-inc-detail-drawer">
          ${this.selectedIssue ? this.renderDetailDrawer(this.selectedIssue) : this.renderDrawerPlaceholder()}
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderEmptyState(): string {
    const roleNames: Record<RoleFilter, string> = {
      responsible: 'como Responsable',
      author: 'como Autor',
      reviewer: 'como Revisor',
      all: 'en este proyecto'
    };

    return `
      <div class="nora-inc-empty">
        <div class="nora-inc-empty-icon">
          <span class="material-symbols-outlined" style="font-size: 38px; color: #94a3b8;">assignment_turned_in</span>
        </div>
        <div class="nora-inc-empty-title">Sin incidencias ${roleNames[this.activeRole]}</div>
        <div class="nora-inc-empty-desc">
          ${this.searchTerm || this.statusFilter !== 'all' 
            ? 'No hay registros que coincidan con los filtros de búsqueda aplicados.' 
            : 'No tienes incidencias pendientes asociadas bajo este rol en este momento.'}
        </div>
        <button type="button" class="nora-inc-refresh-btn" id="btn-inc-empty-refresh">
          <span class="material-symbols-outlined" style="font-size: 16px;">refresh</span>
          <span>Actualizar datos</span>
        </button>
      </div>
    `;
  }

  private renderDrawerPlaceholder(): string {
    return `
      <div class="nora-inc-drawer-empty">
        <span class="material-symbols-outlined" style="font-size: 48px; color: #cbd5e1;">chrome_reader_mode</span>
        <div style="font-size: 14px; font-weight: 700; color: #475569;">Selecciona una Incidencia</div>
        <div style="font-size: 12px; color: #94a3b8; max-width: 240px; text-align: center;">
          Haz clic en cualquier tarjeta de la izquierda para ver sus detalles, gestionar acciones o abrir el chat.
        </div>
      </div>
    `;
  }

  private renderIssueCard(issue: Issue): string {
    const statusB = this.getStatusBadge(issue.status);
    const degreeB = this.getDegreeBadge(issue.degreeOfAction);
    const dueInfo = this.formatDueDate(issue.dueDate);
    const createdStr = this.formatDate(issue.createdAt);
    const attCount = issue.attachments?.length || 0;
    const cmtCount = issue.comments?.length || 0;
    const isSelected = this.selectedIssue?.id === issue.id;
    const processOrSpec = issue.specialty || issue.assignedTeam || 'PROCESO AUDITADO';

    return `
      <div class="nora-inc-card ${isSelected ? 'selected' : ''}" data-issue-id="${escapeHtml(issue.id)}">
        <!-- Top Tags Row -->
        <div class="nora-inc-card-tags">
          <div class="nora-inc-code-badge" title="Código de incidencia">${escapeHtml(issue.code || 'GEN')}</div>
          
          <div class="nora-inc-status-badge" style="background: ${statusB.bg}; color: ${statusB.text}; border-color: ${statusB.border};">
            ${escapeHtml(statusB.label)}
          </div>

          ${issue.type ? `
            <div class="nora-inc-type-badge" title="${escapeHtml(issue.type)}">
              ${escapeHtml(issue.type)}
            </div>
          ` : ''}

          <div class="nora-inc-degree-badge" style="color: ${degreeB.textColor};" title="Grado de acción: ${escapeHtml(degreeB.label)}">
            <span class="nora-inc-dot" style="background: ${degreeB.dotColor};"></span>
            <span>${escapeHtml(degreeB.label)}</span>
          </div>
        </div>

        <!-- Title -->
        <div class="nora-inc-card-title">${escapeHtml(issue.title || 'Incidencia sin título')}</div>

        <!-- Description Snippet -->
        ${issue.description ? `
          <div class="nora-inc-card-desc">${escapeHtml(issue.description)}</div>
        ` : ''}

        <!-- Meta Information -->
        <div class="nora-inc-card-meta">
          <div class="nora-inc-meta-item">
            <span class="material-symbols-outlined" style="font-size: 15px; color: #64748b;">person</span>
            <div class="nora-inc-meta-text">
              <span class="nora-inc-meta-label">${escapeHtml(issue.assignedName || issue.assignedPosition || 'Sin asignar')}</span>
              <span class="nora-inc-meta-sub">${escapeHtml(processOrSpec)}</span>
            </div>
          </div>

          <div class="nora-inc-meta-row-times">
            <div class="nora-inc-time-chip" title="Fecha de creación">
              <span class="material-symbols-outlined" style="font-size: 14px;">schedule</span>
              <span>${createdStr}</span>
            </div>
            
            <div class="nora-inc-time-chip ${dueInfo.colorClass}" title="${dueInfo.text}">
              <span class="material-symbols-outlined" style="font-size: 14px;">${dueInfo.icon}</span>
              <span>${dueInfo.text}</span>
            </div>
          </div>
        </div>

        <!-- Footer Actions & Evidence counts -->
        <div class="nora-inc-card-footer">
          <div class="nora-inc-evidence-counts">
            ${attCount > 0 ? `
              <span class="nora-inc-count-pill" title="${attCount} adjuntos (fotos/videos/archivos)">
                <span class="material-symbols-outlined" style="font-size: 13px;">attach_file</span>
                <span>${attCount}</span>
              </span>
            ` : ''}
            ${cmtCount > 0 ? `
              <span class="nora-inc-count-pill" title="${cmtCount} notas o mensajes en chat">
                <span class="material-symbols-outlined" style="font-size: 13px;">chat</span>
                <span>${cmtCount}</span>
              </span>
            ` : ''}
          </div>

          <div class="nora-inc-card-btns">
            <button type="button" class="nora-inc-manage-btn" data-issue-id="${escapeHtml(issue.id)}" title="Gestionar incidencia en panel deslizable">
              <span>Gestionar</span>
              <span class="material-symbols-outlined" style="font-size: 14px;">arrow_forward</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderDetailDrawer(issue: Issue): string {
    const statusB = this.getStatusBadge(issue.status);
    const degreeB = this.getDegreeBadge(issue.degreeOfAction);
    const openUrl = `../INCIDENCIAS/?empresa=${encodeURIComponent(this.companyId)}&project=${encodeURIComponent(this.projectId)}&driveFolderName=${encodeURIComponent(this.driveFolderName)}&issueId=${encodeURIComponent(issue.id)}`;
    const comments = issue.comments || [];

    return `
      <div class="nora-inc-drawer-inner">
        <!-- Drawer Header -->
        <div class="nora-inc-drawer-header">
          <div class="nora-inc-drawer-top-bar">
            <button type="button" class="nora-inc-drawer-back-btn" id="btn-drawer-close" title="Cerrar detalle">
              <span class="material-symbols-outlined" style="font-size: 18px;">arrow_back</span>
              <span class="drawer-back-text">Volver</span>
            </button>
            <div class="nora-inc-drawer-badges">
              <div class="nora-inc-code-badge">${escapeHtml(issue.code || 'GEN')}</div>
              <div class="nora-inc-status-badge" style="background: ${statusB.bg}; color: ${statusB.text}; border-color: ${statusB.border};">
                ${escapeHtml(statusB.label)}
              </div>
              <div class="nora-inc-degree-badge" style="color: ${degreeB.textColor};">
                <span class="nora-inc-dot" style="background: ${degreeB.dotColor};"></span>
                <span>${escapeHtml(degreeB.label)}</span>
              </div>
            </div>
            <a href="${openUrl}" target="_blank" class="nora-inc-btn-icon" title="Abrir en pestaña completa de Incidencias">
              <span class="material-symbols-outlined" style="font-size: 16px;">open_in_new</span>
            </a>
          </div>

          <div class="nora-inc-drawer-title">${escapeHtml(issue.title || 'Incidencia')}</div>

          <!-- Drawer Two Main Tabs: DETALLES Y GESTIÓN vs CHAT Y TRAZABILIDAD -->
          <div class="nora-inc-drawer-tabs">
            <button class="nora-inc-drawer-tab ${this.activeDrawerTab === 'details' ? 'active' : ''}" data-dtab="details">
              <span class="material-symbols-outlined" style="font-size: 16px;">tune</span>
              <span>DETALLES Y GESTIÓN</span>
            </button>
            <button class="nora-inc-drawer-tab ${this.activeDrawerTab === 'chat' ? 'active' : ''}" data-dtab="chat">
              <span class="material-symbols-outlined" style="font-size: 16px;">forum</span>
              <span>CHAT Y TRAZABILIDAD</span>
              ${comments.length > 0 ? `<span class="nora-inc-tab-badge">${comments.length}</span>` : ''}
            </button>
          </div>
        </div>

        <!-- Drawer Body -->
        <div class="nora-inc-drawer-body">
          ${this.activeDrawerTab === 'details' ? this.renderDetailsTab(issue) : this.renderChatTab(issue)}
        </div>
      </div>
    `;
  }

  private renderDetailsTab(issue: Issue): string {
    const dueInfo = this.formatDueDate(issue.dueDate);
    const createdStr = this.formatDate(issue.createdAt);
    const attachments = issue.attachments || [];
    const is2d = this.is2DViewer();

    return `
      <div class="nora-inc-tab-content">
        <!-- 1. GESTIÓN DE ACCIONES (Botones idénticos a los de afuera) -->
        <div class="nora-inc-section">
          <div class="nora-inc-section-title">
            <span class="material-symbols-outlined" style="font-size: 15px; color: #2563eb;">flash_on</span>
            <span>GESTIÓN DE ACCIONES</span>
          </div>

          <div class="nora-inc-actions-grid">
            <button type="button" class="nora-act-btn act-colab" data-act="colab" title="Agregar colaborador a la incidencia">
              <span class="material-symbols-outlined" style="font-size: 14px;">group_add</span>
              <span>AGREGAR COLABORADOR</span>
            </button>

            <button type="button" class="nora-act-btn act-exec" data-act="exec" title="Redirigir incidencia a ejecutor">
              <span class="material-symbols-outlined" style="font-size: 14px;">swap_horiz</span>
              <span>REDIRIGIR A EJECUTOR</span>
            </button>

            <button type="button" class="nora-act-btn act-resp" data-act="resp" title="Reasignar responsable de la incidencia">
              <span class="material-symbols-outlined" style="font-size: 14px;">person_outline</span>
              <span>REASIGNAR RESPONSABLE</span>
            </button>

            <button type="button" class="nora-act-btn act-finish" data-act="finish" title="Finalizar respuesta técnica">
              <span class="material-symbols-outlined" style="font-size: 14px;">verified</span>
              <span>FINALIZAR RESPUESTA TÉCNICA</span>
            </button>

            <button type="button" class="nora-act-btn act-resolve" data-act="resolve" title="Cerrar y marcar como resuelta">
              <span class="material-symbols-outlined" style="font-size: 14px;">check_circle</span>
              <span>RESUELTA Y CERRADA</span>
            </button>

            <button type="button" class="nora-act-btn act-reject" data-act="reject" title="Rechazar respuesta de la incidencia">
              <span class="material-symbols-outlined" style="font-size: 14px;">cancel</span>
              <span>RECHAZAR RESPUESTA</span>
            </button>

            <button type="button" class="nora-act-btn act-agreement" data-act="agreement" title="Establecer fecha de acuerdo">
              <span class="material-symbols-outlined" style="font-size: 14px;">handshake</span>
              <span>ESTABLECER ACUERDO</span>
            </button>

            <button type="button" class="nora-act-btn act-cancel" data-act="cancel" title="Anular incidencia">
              <span class="material-symbols-outlined" style="font-size: 14px;">block</span>
              <span>ANULAR INCIDENCIA</span>
            </button>
          </div>
        </div>

        <!-- 2. DATOS COMPLETOS -->
        <div class="nora-inc-section">
          <div class="nora-inc-section-title">
            <span class="material-symbols-outlined" style="font-size: 15px; color: #475569;">info</span>
            <span>INFORMACIÓN COMPLETA</span>
          </div>

          <div class="nora-inc-info-card">
            <div class="nora-inc-info-row">
              <span class="nora-inc-info-lbl">Descripción:</span>
              <span class="nora-inc-info-val">${escapeHtml(issue.description || 'Sin descripción')}</span>
            </div>

            ${issue.suggestedAction ? `
              <div class="nora-inc-info-row">
                <span class="nora-inc-info-lbl">Acción Correctiva Sugerida:</span>
                <span class="nora-inc-info-val">${escapeHtml(issue.suggestedAction)}</span>
              </div>
            ` : ''}

            ${issue.projectImpact ? `
              <div class="nora-inc-info-row">
                <span class="nora-inc-info-lbl">Afectación del Proyecto:</span>
                <span class="nora-inc-info-val">${escapeHtml(issue.projectImpact)}</span>
              </div>
            ` : ''}

            <div class="nora-inc-info-row">
              <span class="nora-inc-info-lbl">Proceso Auditado / Especialidad:</span>
              <span class="nora-inc-info-val">${escapeHtml(issue.specialty || issue.assignedTeam || 'General')}</span>
            </div>

            <div class="nora-inc-info-row">
              <span class="nora-inc-info-lbl">Responsable Asignado:</span>
              <span class="nora-inc-info-val">${escapeHtml(issue.assignedName || issue.assignedPosition || 'Sin asignar')} (${escapeHtml(issue.assignedEmail || 'Sin correo')})</span>
            </div>

            <div class="nora-inc-info-row">
              <span class="nora-inc-info-lbl">Autor / Creador:</span>
              <span class="nora-inc-info-val">${escapeHtml(issue.creatorName || issue.authorEmail || 'Autor')}</span>
            </div>

            <div class="nora-inc-info-row">
              <span class="nora-inc-info-lbl">Fecha de Creación:</span>
              <span class="nora-inc-info-val">${createdStr}</span>
            </div>

            <div class="nora-inc-info-row">
              <span class="nora-inc-info-lbl">Vencimiento:</span>
              <span class="nora-inc-info-val ${dueInfo.colorClass}">${dueInfo.text}</span>
            </div>
          </div>
        </div>

        <!-- 3. DOCUMENTACIÓN Y EVIDENCIA (Soporte Técnico y Anexos) -->
        <div class="nora-inc-section">
          <div class="nora-inc-section-title-row">
            <div class="nora-inc-section-title">
              <span class="material-symbols-outlined" style="font-size: 15px; color: #059669;">attachment</span>
              <span>DOCUMENTACIÓN Y EVIDENCIA (${attachments.length})</span>
            </div>
            <div style="display: flex; gap: 6px; align-items: center;">
              ${(() => {
                const isDwg = this.isDwgViewer();
                const isIssueAuthor = this.filterByRole(issue, 'author');
                const canLinkDocView = !isDwg || isIssueAuthor;
                if (!canLinkDocView) return '';
                const btnColor = isDwg ? '#059669' : is2d ? '#0284c7' : '#d97706';
                const btnBg = isDwg ? 'rgba(5, 150, 105, 0.12)' : is2d ? 'rgba(2, 132, 199, 0.1)' : 'rgba(245, 158, 11, 0.1)';
                const btnBorder = isDwg ? 'rgba(5, 150, 105, 0.35)' : is2d ? 'rgba(2, 132, 199, 0.35)' : 'rgba(245, 158, 11, 0.35)';
                const btnIcon = isDwg ? 'architecture' : is2d ? 'picture_as_pdf' : 'view_in_ar';
                const btnLabel = isDwg ? '+ Vista DWG' : is2d ? '+ Vista 2D' : '+ Vista 3D';
                const btnTitle = isDwg ? 'Vincular o capturar vista DWG (solo autor de la incidencia)' : is2d ? 'Vincular o capturar vista 2D del plano' : 'Vincular o capturar vista 3D del modelo';
                return `
                  <button type="button" class="nora-inc-upload-btn" id="btn-doc-add-view" title="${btnTitle}" style="background: ${btnBg}; border-color: ${btnBorder}; color: ${btnColor}; cursor: pointer;">
                    <span class="material-symbols-outlined" style="font-size: 14px; color: ${btnColor};">${btnIcon}</span>
                    <span>${btnLabel}</span>
                  </button>
                `;
              })()}
              <label class="nora-inc-upload-btn" title="Cargar foto, video o documento local">
                <span class="material-symbols-outlined" style="font-size: 14px;">upload_file</span>
                <span>+ Cargar Local</span>
                <input type="file" id="nora-doc-file-input" style="display: none;" multiple accept="image/*,video/*,audio/*,application/pdf" />
              </label>
            </div>
          </div>

          <div class="nora-inc-docs-grid">
            ${attachments.length === 0 ? `
              <div class="nora-inc-no-docs">
                <span class="material-symbols-outlined" style="font-size: 26px; color: #cbd5e1;">folder_open</span>
                <span>Sin documentación vinculada actualmente</span>
              </div>
            ` : attachments.map(att => this.renderAttachmentItem(att)).join('')}
          </div>
        </div>
      </div>
    `;
  }

  private renderAttachmentItem(att: Attachment): string {
    const isBimView = att.category === 'bim_view' || !!(att as any).viewpointData;
    const isImage = !isBimView && (att.category === 'image' || att.type?.includes('image'));
    const isVideo = !isBimView && (att.category === 'video' || att.type?.includes('video'));
    const isAudio = !isBimView && (att.category === 'audio' || att.type?.includes('audio') || (att.name && /\.(mp3|wav|webm|m4a|ogg)$/i.test(att.name)));
    const url = att.url || att.webViewLink || (att.driveFileId ? `https://drive.google.com/file/d/${att.driveFileId}/view` : '#');
    const fileId = extractDriveFileId(att);
    const cachedBlob = (fileId && driveAudioBlobCache.get(fileId)) || (att.id && driveAudioBlobCache.get(att.id));
    const directPlayable = cachedBlob || (isPlayableDirectly(att.url) ? att.url : '');

    let previewContent = '';
    let viewKind: 'dwg' | 'pdf' | '3d' = '3d';
    if (isBimView) {
      viewKind = this.classifyViewAttachment(att);
      const badgeText = viewKind === 'dwg' ? 'VISTA 2D DWG' : viewKind === 'pdf' ? 'VISTA 2D PDF' : 'VISTA 3D BIM';
      const badgeStyle = viewKind === 'dwg' ? 'background: #059669; color: #ffffff;' : viewKind === 'pdf' ? 'background: #0284c7; color: #ffffff;' : '';
      const iconName = viewKind === 'dwg' ? 'architecture' : viewKind === 'pdf' ? 'picture_as_pdf' : 'view_in_ar';
      const iconColor = viewKind === 'dwg' ? '#059669' : viewKind === 'pdf' ? '#0284c7' : '#f59e0b';
      const tooltip = viewKind === 'dwg' ? 'Clic para abrir vista en el plano DWG' : viewKind === 'pdf' ? 'Clic para restaurar vista en el plano PDF' : 'Clic para restaurar vista en el modelo 3D';

      previewContent = `
        <div class="nora-att-bim-thumb" data-att-id="${escapeHtml(att.id)}" title="${tooltip}">
          ${att.url ? `<img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name)}" class="nora-att-img" />` : `<span class="material-symbols-outlined" style="font-size: 32px; color: ${iconColor};">${iconName}</span>`}
          <div class="nora-att-bim-overlay">
            <span class="nora-att-bim-tag" style="${badgeStyle}">${badgeText}</span>
          </div>
        </div>
      `;
    } else if (isImage) {
      previewContent = `<img src="${escapeHtml(url)}" alt="${escapeHtml(att.name)}" class="nora-att-img" />`;
    } else if (isVideo) {
      const cachedVideo = (fileId && driveVideoBlobCache.get(fileId)) || (att.id && driveVideoBlobCache.get(att.id));
      const directVideo = cachedVideo || (isPlayableDirectly(att.url) ? att.url : '');
      const embedUrl = fileId ? `https://drive.google.com/file/d/${fileId}/preview` : '';
      const playSrc = directVideo || embedUrl;

      previewContent = `
        <div class="nora-att-video-wrap nora-video-card-clickable" 
             data-embed-url="${escapeHtml(playSrc)}" 
             data-file-id="${escapeHtml(fileId)}" 
             data-title="${escapeHtml(att.name)}"
             title="Clic para reproducir video">
          <div class="nora-att-video-thumb">
            <span class="material-symbols-outlined nora-att-video-play-icon">play_circle</span>
            <span class="nora-att-video-label">Ver Video</span>
          </div>
          <button type="button" class="nora-video-card-expand-btn" title="Reproducir video en pantalla grande">
            <span class="material-symbols-outlined" style="font-size: 16px;">fullscreen</span>
          </button>
        </div>
      `;
    } else if (isAudio) {
      previewContent = `
        <div class="nora-att-audio-wrap" data-att-id="${escapeHtml(att.id)}">
          <audio controls class="nora-att-audio" preload="none" 
                 data-att-id="${escapeHtml(att.id)}" 
                 data-file-id="${escapeHtml(fileId)}" 
                 data-mime="${escapeHtml(att.type || 'audio/webm')}"
                 ${directPlayable ? `src="${escapeHtml(directPlayable)}"` : ''}>
          </audio>
          <div class="nora-audio-status" id="status-${escapeHtml(att.id)}" style="${directPlayable ? 'display: none;' : ''}">
            <span class="material-symbols-outlined" style="font-size: 13px; color: #f59e0b;">graphic_eq</span>
            <span>${fileId ? 'Cargando audio...' : 'Audio local'}</span>
          </div>
        </div>
      `;
    } else {
      previewContent = `
        <div class="nora-att-doc-placeholder">
          <span class="material-symbols-outlined" style="font-size: 24px; color: #3b82f6;">description</span>
          <span class="nora-att-doc-name">${escapeHtml(att.name)}</span>
        </div>
      `;
    }

    return `
      <div class="nora-att-card ${isAudio ? 'nora-att-card-audio' : ''}">
        <div class="nora-att-preview">${previewContent}</div>
        <div class="nora-att-meta">
          <span class="nora-att-name" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
          ${att.isLocalPending ? `
            <span class="nora-att-uploading-badge" title="Subiendo a Google Drive">
              <span class="material-symbols-outlined spinning" style="font-size: 11px;">sync</span>
              <span>Subiendo</span>
            </span>
          ` : isBimView ? `
            <button type="button" class="nora-att-view-3d-btn" data-att-id="${escapeHtml(att.id)}" style="${viewKind === 'dwg' ? 'background: #059669; border-color: #059669; color: #ffffff;' : viewKind === 'pdf' ? 'background: #0284c7; border-color: #0284c7; color: #ffffff;' : ''}" title="${viewKind === 'dwg' ? 'Ver vista en Visor DWG' : viewKind === 'pdf' ? 'Abrir vista en Visor PDF' : 'Abrir vista en Visor 3D'}">
              <span class="material-symbols-outlined" style="font-size: 14px;">${viewKind === 'dwg' ? 'architecture' : viewKind === 'pdf' ? 'picture_as_pdf' : 'view_in_ar'}</span>
              <span>${viewKind === 'dwg' ? 'Ver DWG' : viewKind === 'pdf' ? 'Ver PDF' : 'Ver 3D'}</span>
            </button>
          ` : isAudio ? `
            <span class="nora-att-audio-chip" title="Reproducción directa en visor">
              <span class="material-symbols-outlined" style="font-size: 13px;">mic</span>
              <span>Audio</span>
            </span>
          ` : `
            <a href="${escapeHtml(url)}" target="_blank" class="nora-att-link" title="Abrir archivo">
              <span class="material-symbols-outlined" style="font-size: 14px;">open_in_new</span>
            </a>
          `}
        </div>
      </div>
    `;
  }

  private renderChatTab(issue: Issue): string {
    const comments = issue.comments || [];
    const is2d = this.is2DViewer();

    return `
      <div class="nora-inc-chat-wrapper">
        <!-- Messages Feed -->
        <div class="nora-inc-chat-feed" id="nora-inc-chat-feed">
          ${comments.length === 0 ? `
            <div class="nora-inc-chat-empty">
              <span class="material-symbols-outlined" style="font-size: 36px; color: #cbd5e1;">chat_bubble_outline</span>
              <span>No hay comentarios ni trazabilidad aún. Escribe el primer mensaje abajo.</span>
            </div>
          ` : comments.map(c => this.renderCommentMessage(c)).join('')}
        </div>

        <!-- Recording Banner (when microphone active) -->
        ${this.isRecording ? `
          <div class="nora-inc-recording-banner">
            <span class="nora-recording-dot"></span>
            <span>Grabando audio: ${this.formatRecordingTime(this.recordingSeconds)}</span>
            <button type="button" id="btn-cancel-voice" class="nora-rec-cancel-btn">Cancelar</button>
          </div>
        ` : ''}

        <!-- Chat Input Bar -->
        <div class="nora-inc-chat-input-bar">
          <input type="file" id="nora-chat-file-input" style="display: none;" accept="image/*,video/*,audio/*,application/pdf" />

          <button type="button" class="nora-chat-btn-icon" id="btn-chat-attach" title="Adjuntar archivo o imagen">
            <span class="material-symbols-outlined" style="font-size: 18px;">attach_file</span>
          </button>

          <button type="button" class="nora-chat-btn-icon" id="btn-chat-add-view" title="${this.isDwgViewer() ? 'Vincular vista DWG en el chat' : is2d ? 'Vincular vista 2D del plano en el chat' : 'Vincular vista 3D en el chat'}" style="color: ${this.isDwgViewer() ? '#059669' : is2d ? '#0284c7' : '#f59e0b'};">
            <span class="material-symbols-outlined" style="font-size: 18px; color: ${this.isDwgViewer() ? '#059669' : is2d ? '#0284c7' : '#f59e0b'};">${this.isDwgViewer() ? 'architecture' : is2d ? 'picture_as_pdf' : 'view_in_ar'}</span>
          </button>

          <button type="button" class="nora-chat-btn-icon ${this.isRecording ? 'recording' : ''}" id="btn-chat-mic" title="${this.isRecording ? 'Detener y enviar audio' : 'Grabar nota de voz con micrófono'}">
            <span class="material-symbols-outlined" style="font-size: 18px;">${this.isRecording ? 'stop_circle' : 'mic'}</span>
          </button>

          <textarea id="nora-chat-textarea" placeholder="Escribe un mensaje de trazabilidad..." rows="1"></textarea>

          <button type="button" class="nora-chat-send-btn" id="btn-chat-send" title="Enviar mensaje">
            <span class="material-symbols-outlined" style="font-size: 16px;">send</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderCommentMessage(c: Comment): string {
    const timeStr = this.formatDate(c.createdAt);
    const hasAttachments = c.attachments && c.attachments.length > 0;
    const isMe = this.currentUser?.email && c.userId && (c.userId.toLowerCase() === this.currentUser.email.toLowerCase() || c.userName === this.currentUser.name);

    return `
      <div class="nora-comment-row ${isMe ? 'me' : 'other'}">
        <div class="nora-comment-avatar" title="${escapeHtml(c.userName)}">
          ${escapeHtml((c.userName || 'U').slice(0, 2).toUpperCase())}
        </div>
        <div class="nora-comment-bubble">
          <div class="nora-comment-header">
            <span class="nora-comment-author">${escapeHtml(c.userName || 'Usuario')}</span>
            <span class="nora-comment-time">${timeStr}</span>
          </div>
          ${c.text ? `<div class="nora-comment-text">${escapeHtml(c.text)}</div>` : ''}

          ${hasAttachments ? `
            <div class="nora-comment-attachments">
              ${c.attachments!.map(att => {
                if (att.category === 'audio' || att.type?.includes('audio') || (att.name && /\.(mp3|wav|webm|m4a|ogg)$/i.test(att.name))) {
                  const fileId = extractDriveFileId(att);
                  const cachedBlob = (fileId && driveAudioBlobCache.get(fileId)) || (att.id && driveAudioBlobCache.get(att.id));
                  const directPlayable = cachedBlob || (isPlayableDirectly(att.url) ? att.url : '');

                  return `
                    <div class="nora-audio-msg" data-att-id="${escapeHtml(att.id)}">
                      <audio controls preload="none" 
                             data-att-id="${escapeHtml(att.id)}" 
                             data-file-id="${escapeHtml(fileId)}" 
                             data-mime="${escapeHtml(att.type || 'audio/webm')}"
                             ${directPlayable ? `src="${escapeHtml(directPlayable)}"` : ''}>
                      </audio>
                      <div class="nora-audio-status" id="status-${escapeHtml(att.id)}" style="${directPlayable ? 'display: none;' : ''}">
                        <span class="material-symbols-outlined" style="font-size: 13px; color: #f59e0b;">graphic_eq</span>
                        <span>${fileId ? 'Cargando nota de voz...' : 'Nota de voz'}</span>
                      </div>
                      ${att.isLocalPending ? `<span class="nora-chat-pending"><span class="material-symbols-outlined spinning" style="font-size:11px;">sync</span> Subiendo nota de voz a Drive...</span>` : ''}
                    </div>
                  `;
                }
                if (att.category === 'bim_view' || (att as any).viewpointData) {
                  const kind = this.classifyViewAttachment(att);
                  const tagText = kind === 'dwg' ? 'VISTA 2D DWG' : kind === 'pdf' ? 'VISTA 2D PDF' : 'VISTA 3D BIM';
                  const btnText = kind === 'dwg' ? 'Ver DWG' : kind === 'pdf' ? 'Ver PDF' : 'Ver 3D';
                  const iconName = kind === 'dwg' ? 'architecture' : kind === 'pdf' ? 'picture_as_pdf' : 'view_in_ar';
                  const iconColor = kind === 'dwg' ? '#059669' : kind === 'pdf' ? '#0284c7' : '#f59e0b';
                  const tagBg = kind === 'dwg' ? '#059669' : kind === 'pdf' ? '#0284c7' : '#d97706';
                  const btnTitle = kind === 'dwg' ? 'Ver en Visor DWG' : kind === 'pdf' ? 'Ver en Visor PDF' : 'Ver en 3D';
                  return `
                    <div class="nora-bim-view-msg-wrap">
                      <div class="nora-bim-view-card" data-att-id="${escapeHtml(att.id)}">
                        ${att.url ? `<img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name)}" class="nora-bim-view-thumb" />` : `<span class="material-symbols-outlined" style="font-size: 28px; color: ${iconColor};">${iconName}</span>`}
                        <div class="nora-bim-view-info">
                          <span class="nora-bim-view-tag" style="background: ${tagBg};">${tagText}</span>
                          <span class="nora-bim-view-title">${escapeHtml(att.name)}</span>
                          <button type="button" class="nora-att-view-3d-btn" data-att-id="${escapeHtml(att.id)}" style="${kind === 'dwg' ? 'background: #059669; border-color: #059669; color: #ffffff;' : kind === 'pdf' ? 'background: #0284c7; border-color: #0284c7; color: #ffffff;' : ''}" title="${btnTitle}">
                            <span class="material-symbols-outlined" style="font-size: 13px;">${kind === 'dwg' ? 'architecture' : kind === 'pdf' ? 'picture_as_pdf' : 'visibility'}</span>
                            <span>${btnText}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  `;
                }
                if (att.category === 'video' || att.type?.includes('video') || (att.name && /\.(mp4|webm|mov|mkv)$/i.test(att.name))) {
                  const fileId = extractDriveFileId(att);
                  const cachedVideo = (fileId && driveVideoBlobCache.get(fileId)) || (att.id && driveVideoBlobCache.get(att.id));
                  const directVideo = cachedVideo || (isPlayableDirectly(att.url) ? att.url : '');
                  const embedUrl = fileId ? `https://drive.google.com/file/d/${fileId}/preview` : '';
                  const playSrc = directVideo || embedUrl;

                  return `
                    <div class="nora-video-msg">
                      <div class="nora-chat-video-wrap">
                        ${directVideo ? `
                          <video controls playsinline preload="auto" src="${escapeHtml(directVideo)}" class="nora-chat-video"></video>
                        ` : embedUrl ? `
                          <iframe src="${escapeHtml(embedUrl)}" class="nora-chat-video-iframe" allow="autoplay; fullscreen" loading="lazy"></iframe>
                        ` : `
                          <div class="nora-video-error">Video no disponible</div>
                        `}
                      </div>
                      <div class="nora-video-msg-footer">
                        <span class="nora-video-name truncate" title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
                        <div class="nora-video-actions">
                          ${playSrc ? `
                            <button type="button" class="nora-video-expand-btn" data-video-src="${escapeHtml(playSrc)}" data-file-id="${escapeHtml(fileId)}" data-title="${escapeHtml(att.name)}" title="Ampliar a pantalla grande">
                              <span class="material-symbols-outlined" style="font-size: 15px;">fullscreen</span>
                              <span style="font-size: 10px; font-weight: 700;">Ampliar</span>
                            </button>
                          ` : ''}
                          ${fileId ? `
                            <a href="https://drive.google.com/file/d/${escapeHtml(fileId)}/view" target="_blank" class="nora-video-open-btn" title="Abrir video en Google Drive">
                              <span class="material-symbols-outlined" style="font-size: 14px;">open_in_new</span>
                            </a>
                          ` : ''}
                        </div>
                      </div>
                      ${att.isLocalPending ? `<span class="nora-chat-pending"><span class="material-symbols-outlined spinning" style="font-size:11px;">sync</span> Subiendo video a Drive...</span>` : ''}
                    </div>
                  `;
                }
                if (att.category === 'image' || att.type?.includes('image')) {
                  return `
                    <div class="nora-img-msg-wrap">
                      <a href="${escapeHtml(att.url)}" target="_blank" class="nora-img-msg">
                        <img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name)}" />
                      </a>
                      ${att.isLocalPending ? `<span class="nora-chat-pending"><span class="material-symbols-outlined spinning" style="font-size:11px;">sync</span> Subiendo foto a Drive...</span>` : ''}
                    </div>
                  `;
                }
                return `
                  <div class="nora-file-msg-wrap">
                    <a href="${escapeHtml(att.url)}" target="_blank" class="nora-file-msg">
                      <span class="material-symbols-outlined" style="font-size: 15px;">description</span>
                      <span>${escapeHtml(att.name)}</span>
                    </a>
                    ${att.isLocalPending ? `<span class="nora-chat-pending"><span class="material-symbols-outlined spinning" style="font-size:11px;">sync</span> Subiendo archivo a Drive...</span>` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  private formatRecordingTime(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  private bindResizeHandle() {
    const handle = this.container.querySelector<HTMLElement>('#incidencias-resize-handle');
    const rightPanel = document.getElementById('properties-panel');
    if (!handle || !rightPanel) return;

    let isDragging = false;
    let startX = 0;
    let startWidth = 0;

    const onMouseDown = (e: MouseEvent) => {
      if (this.isMaximized) return;
      isDragging = true;
      startX = e.clientX;
      startWidth = rightPanel.offsetWidth;
      handle.classList.add('active');
      document.body.style.cursor = 'ew-resize';
      document.body.style.userSelect = 'none';

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      const dx = startX - e.clientX; // Dragging left increases width
      const newWidth = Math.max(420, Math.min(window.innerWidth - 10, startWidth + dx));
      this.customWidth = newWidth;
      rightPanel.style.width = `${newWidth}px`;
      document.documentElement.style.setProperty('--properties-width', `${newWidth}px`);
    };

    const onMouseUp = () => {
      if (!isDragging) return;
      isDragging = false;
      handle.classList.remove('active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem('nora_incidencias_panel_width', String(this.customWidth));

      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    handle.addEventListener('mousedown', onMouseDown);
  }

  private toggleMaximize() {
    this.isMaximized = !this.isMaximized;
    const rightPanel = document.getElementById('properties-panel');
    if (rightPanel) {
      if (this.isMaximized) {
        rightPanel.classList.add('incidencias-maximized');
        rightPanel.style.width = '100vw';
      } else {
        rightPanel.classList.remove('incidencias-maximized');
        const appliedWidth = Math.min(Math.max(this.customWidth, 420), window.innerWidth);
        rightPanel.style.width = `${appliedWidth}px`;
      }
    }
    this.render();
  }

  private bindEvents() {
    // Role filter tabs
    const roleTabs = this.container.querySelectorAll<HTMLButtonElement>('.nora-inc-role-tab');
    roleTabs.forEach(tab => {
      tab.addEventListener('click', (e) => {
        e.preventDefault();
        const role = tab.getAttribute('data-role') as RoleFilter;
        if (role && this.activeRole !== role) {
          this.activeRole = role;
          this.render();
        }
      });
    });

    // Expand/Collapse panel toggle
    const toggleExpandBtn = this.container.querySelector<HTMLButtonElement>('#btn-inc-toggle-expand');
    if (toggleExpandBtn) {
      toggleExpandBtn.addEventListener('click', () => {
        this.isExpanded = !this.isExpanded;
        this.render();
      });
    }

    // Search input
    const searchInput = this.container.querySelector<HTMLInputElement>('#nora-inc-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchTerm = (e.target as HTMLInputElement).value;
        const list = this.container.querySelector('#nora-inc-list-container');
        if (list) {
          const filtered = this.getFilteredIssues();
          list.innerHTML = filtered.length === 0 ? this.renderEmptyState() : filtered.map(i => this.renderIssueCard(i)).join('');
          this.bindCardClicks();
        }
      });
    }

    // Clear search
    const clearBtn = this.container.querySelector<HTMLButtonElement>('#nora-inc-clear-search');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        this.searchTerm = '';
        this.render();
      });
    }

    // Status filter select
    const statusSelect = this.container.querySelector<HTMLSelectElement>('#nora-inc-status-select');
    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        this.statusFilter = (e.target as HTMLSelectElement).value;
        this.render();
      });
    }

    // Maximize button
    const maxBtn = this.container.querySelector<HTMLButtonElement>('#btn-inc-maximize');
    if (maxBtn) {
      maxBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.toggleMaximize();
      });
    }

    this.bindResizeHandle();

    // Close panel button
    const closePanelBtn = this.container.querySelector<HTMLButtonElement>('#btn-inc-close-panel');
    if (closePanelBtn && this.options.onClose) {
      closePanelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.options.onClose?.();
      });
    }

    // New Hallazgo button
    const newHallazgoBtn = this.container.querySelector<HTMLButtonElement>('#btn-inc-new-hallazgo');
    if (newHallazgoBtn) {
      newHallazgoBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openCreateIssueModal();
      });
    }

    // Sync button
    const syncBtn = this.container.querySelector<HTMLButtonElement>('#btn-inc-sync');
    if (syncBtn) {
      syncBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.syncWithDrive();
      });
    }

    // Refresh button in empty state
    const emptyRefresh = this.container.querySelector<HTMLButtonElement>('#btn-inc-empty-refresh');
    if (emptyRefresh) {
      emptyRefresh.addEventListener('click', () => this.syncWithDrive());
    }

    // Restore and track scroll position of the list container
    const listContainer = this.container.querySelector<HTMLElement>('#nora-inc-list-container');
    if (listContainer) {
      if (this.lastListScrollTop > 0) {
        listContainer.scrollTop = this.lastListScrollTop;
      }
      listContainer.addEventListener('scroll', () => {
        this.lastListScrollTop = listContainer.scrollTop;
      }, { passive: true });
    }

    this.bindCardClicks();
    this.bindDrawerEvents();
  }

  private bindCardClicks() {
    const saveScroll = () => {
      const list = this.container.querySelector<HTMLElement>('#nora-inc-list-container');
      if (list) this.lastListScrollTop = list.scrollTop;
    };

    const cards = this.container.querySelectorAll<HTMLElement>('.nora-inc-card');
    cards.forEach(card => {
      card.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('a') || target.closest('button')) return; // ignore native link clicks
        saveScroll();
        const issueId = card.getAttribute('data-issue-id');
        if (issueId) {
          const match = this.issues.find(i => i.id === issueId);
          if (match) {
            this.selectedIssue = match;
            this.isExpanded = true;
            this.render();
          }
        }
      });
    });

    const manageBtns = this.container.querySelectorAll<HTMLButtonElement>('.nora-inc-manage-btn');
    manageBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        saveScroll();
        const issueId = btn.getAttribute('data-issue-id');
        if (issueId) {
          const match = this.issues.find(i => i.id === issueId);
          if (match) {
            this.selectedIssue = match;
            this.isExpanded = true;
            this.render();
          }
        }
      });
    });
  }

  private bindDrawerEvents() {
    // Close drawer / Back button
    const backBtn = this.container.querySelector<HTMLButtonElement>('#btn-drawer-close');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        this.selectedIssue = null;
        this.render();
      });
    }

    // Drawer Tabs: details vs chat
    const drawerTabs = this.container.querySelectorAll<HTMLButtonElement>('.nora-inc-drawer-tab');
    drawerTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const dtab = tab.getAttribute('data-dtab') as DrawerTab;
        if (dtab && this.activeDrawerTab !== dtab) {
          this.activeDrawerTab = dtab;
          this.render();
        }
      });
    });

    // Action buttons in Details tab
    const actionBtns = this.container.querySelectorAll<HTMLButtonElement>('.nora-act-btn');
    actionBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-act');
        if (act && this.selectedIssue) {
          this.handleIssueAction(act, this.selectedIssue);
        }
      });
    });

    // Upload local file in Documentation section
    const docInput = this.container.querySelector<HTMLInputElement>('#nora-doc-file-input');
    if (docInput) {
      docInput.addEventListener('change', (e) => {
        const files = (e.target as HTMLInputElement).files;
        if (files && files.length > 0 && this.selectedIssue) {
          this.handleUploadFiles(files, this.selectedIssue, false);
        }
      });
    }

    // Chat actions
    const sendBtn = this.container.querySelector<HTMLButtonElement>('#btn-chat-send');
    const textarea = this.container.querySelector<HTMLTextAreaElement>('#nora-chat-textarea');
    if (sendBtn && textarea) {
      sendBtn.addEventListener('click', () => {
        const text = textarea.value.trim();
        if (text && this.selectedIssue) {
          this.sendChatMessage(text, this.selectedIssue);
          textarea.value = '';
        }
      });
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const text = textarea.value.trim();
          if (text && this.selectedIssue) {
            this.sendChatMessage(text, this.selectedIssue);
            textarea.value = '';
          }
        }
      });
    }

    // Chat attach button
    const attachBtn = this.container.querySelector<HTMLButtonElement>('#btn-chat-attach');
    const chatFileInput = this.container.querySelector<HTMLInputElement>('#nora-chat-file-input');
    if (attachBtn && chatFileInput) {
      attachBtn.addEventListener('click', () => chatFileInput.click());
      chatFileInput.addEventListener('change', (e) => {
        const files = (e.target as HTMLInputElement).files;
        if (files && files.length > 0 && this.selectedIssue) {
          this.handleUploadFiles(files, this.selectedIssue, true);
        }
      });
    }

    // Voice recording with microphone
    const micBtn = this.container.querySelector<HTMLButtonElement>('#btn-chat-mic');
    if (micBtn) {
      micBtn.addEventListener('click', () => {
        if (!this.isRecording) {
          this.startVoiceRecording();
        } else {
          this.stopVoiceRecording(true);
        }
      });
    }

    const cancelVoiceBtn = this.container.querySelector<HTMLButtonElement>('#btn-cancel-voice');
    if (cancelVoiceBtn) {
      cancelVoiceBtn.addEventListener('click', () => {
        this.stopVoiceRecording(false);
      });
    }

    // Doc + Vista 3D button
    const docAddViewBtn = this.container.querySelector<HTMLButtonElement>('#btn-doc-add-view');
    if (docAddViewBtn) {
      docAddViewBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openBimViewPickerModal('docs');
      });
    }

    // Chat + Vista 3D button
    const chatAddViewBtn = this.container.querySelector<HTMLButtonElement>('#btn-chat-add-view');
    if (chatAddViewBtn) {
      chatAddViewBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openBimViewPickerModal('chat');
      });
    }

    // 3D View restore buttons in drawer and chat
    const view3dBtns = this.container.querySelectorAll<HTMLElement>('.nora-att-view-3d-btn, .nora-att-bim-thumb, .nora-bim-view-card');
    view3dBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const attId = btn.getAttribute('data-att-id');
        if (!attId || !this.selectedIssue) return;
        const allAtts = [
          ...(this.selectedIssue.attachments || []),
          ...(this.selectedIssue.comments || []).flatMap(c => c.attachments || [])
        ];
        const att = allAtts.find(a => a.id === attId);
        if (att && ((att as any).viewpointData || att.category === 'bim_view')) {
          const vp = (att as any).viewpointData || att;
          const kind = this.classifyViewAttachment(att);
          const canRestoreLocally =
            (kind === 'dwg' && this.isDwgViewer()) ||
            (kind === 'pdf' && this.is2DViewer()) ||
            (kind === '3d' && !this.isDwgViewer() && !this.is2DViewer());
          if (canRestoreLocally) {
            this.options.onRestoreViewpoint?.(vp);
            this.showToast(kind === 'dwg' ? '📐 Vista DWG restaurada en el plano' : kind === 'pdf' ? '👁️ Vista 2D restaurada en el plano' : '👁️ Vista 3D restaurada en el modelo');
          } else {
            this.openExternalViewerForView(kind, vp);
          }
        } else {
          this.showToast('⚠️ No se encontraron datos para restaurar esta vista');
        }
      });
    });

    // Wire up inline audio players for direct playback
    this.bindAudioPlayers();
    // Wire up inline video players for direct playback with controls and maximize
    this.bindVideoPlayers();

    // Scroll chat to bottom
    const chatFeed = this.container.querySelector('#nora-inc-chat-feed');
    if (chatFeed) {
      chatFeed.scrollTop = chatFeed.scrollHeight;
    }
  }

  private bindVideoPlayers() {
    // 1. Expand buttons in chat
    const chatExpandBtns = this.container.querySelectorAll<HTMLButtonElement>('.nora-video-expand-btn');
    chatExpandBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const src = btn.getAttribute('data-video-src');
        const title = btn.getAttribute('data-title') || 'Video';
        const fileId = btn.getAttribute('data-file-id') || '';
        if (src) {
          openVideoLightboxModal(src, title, fileId);
        }
      });
    });

    // 2. Video cards in documentation grid
    const docVideoCards = this.container.querySelectorAll<HTMLElement>('.nora-video-card-clickable');
    docVideoCards.forEach(card => {
      card.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const src = card.getAttribute('data-embed-url');
        const title = card.getAttribute('data-title') || 'Video';
        const fileId = card.getAttribute('data-file-id') || '';
        if (src) {
          openVideoLightboxModal(src, title, fileId);
        }
      });
    });
  }

  private bindAudioPlayers() {
    const audioEls = this.container.querySelectorAll<HTMLAudioElement>('audio[data-file-id]');
    audioEls.forEach(audio => {
      const fileId = audio.getAttribute('data-file-id') || '';
      const attId = audio.getAttribute('data-att-id') || '';
      const mime = audio.getAttribute('data-mime') || 'audio/webm';
      const statusEl = this.container.querySelector<HTMLElement>(`#status-${attId}`);

      const ensureAudioSource = async (): Promise<boolean> => {
        if (audio.src && isPlayableDirectly(audio.src)) {
          if (statusEl) statusEl.style.display = 'none';
          return true;
        }
        if (!fileId) {
          if (statusEl) {
            statusEl.style.display = 'flex';
            statusEl.textContent = 'Audio local';
          }
          return false;
        }
        try {
          if (statusEl) {
            statusEl.style.display = 'flex';
            statusEl.innerHTML = `<span class="material-symbols-outlined spinning" style="font-size:13px; color:#f59e0b;">sync</span><span>Descargando audio...</span>`;
          }
          const blobUrl = await fetchDriveAudioAsBlobUrl(fileId, mime);
          if (attId) driveAudioBlobCache.set(attId, blobUrl);
          audio.src = blobUrl;
          if (statusEl) {
            statusEl.style.display = 'none';
          }
          return true;
        } catch (err) {
          console.warn('[IncidenciasPanel] Error al obtener audio de Drive:', err);
          if (statusEl) {
            statusEl.style.display = 'flex';
            statusEl.innerHTML = `<span class="material-symbols-outlined" style="font-size:13px; color:#ef4444;">error</span><span style="color:#ef4444;">No disponible</span>`;
          }
          return false;
        }
      };

      // Auto-resolve audio in background if not already playable
      if (fileId && (!audio.src || !isPlayableDirectly(audio.src))) {
        ensureAudioSource();
      }

      // Intercept play event if clicked before background download completes
      audio.addEventListener('play', async (e) => {
        if (!audio.src || !isPlayableDirectly(audio.src)) {
          e.preventDefault();
          audio.pause();
          const ok = await ensureAudioSource();
          if (ok) {
            try {
              await audio.play();
            } catch (_) {}
          }
        }
      });
    });
  }

  public getIssueMemberEmails(issue: Issue): string[] {
    const emails = new Set<string>();
    const members = (this.getCompanyMembers ? this.getCompanyMembers() : []) || [];

    const resolveEmail = (val?: string) => {
      if (!val || typeof val !== 'string') return;
      const clean = val.trim().toLowerCase();
      if (clean.includes('@')) {
        emails.add(clean);
        return;
      }
      // Look up member by id, username or name
      const found = members.find((m: any) =>
        (m.email && m.email.toLowerCase() === clean) ||
        (m.username && m.username.toLowerCase() === clean) ||
        (m.id && String(m.id).toLowerCase() === clean) ||
        (m.name && m.name.toLowerCase() === clean)
      );
      if (found?.email && String(found.email).includes('@')) {
        emails.add(String(found.email).trim().toLowerCase());
      }
    };

    resolveEmail(issue.authorEmail);
    resolveEmail(issue.creatorId);
    resolveEmail(issue.creatorName);
    resolveEmail(issue.assignedEmail);
    resolveEmail(issue.assignedName);
    if (Array.isArray(issue.reviewerEmails)) {
      issue.reviewerEmails.forEach(e => resolveEmail(e));
    }
    if (Array.isArray(issue.reviewers)) {
      issue.reviewers.forEach(e => resolveEmail(e));
    }
    if (Array.isArray(issue.collaborators)) {
      issue.collaborators.forEach(c => resolveEmail(c?.email || (c as any)?.userId || (c as any)?.name));
    }
    if (issue.executor?.email) {
      resolveEmail(issue.executor.email);
    }
    if (this.currentUser?.email) {
      resolveEmail(this.currentUser.email);
    }
    return Array.from(emails);
  }

  private openBimViewPickerModal(target: 'docs' | 'chat') {
    if (!this.selectedIssue) {
      this.showToast('Selecciona una incidencia primero');
      return;
    }

    const currentView = this.options.captureCurrentView ? this.options.captureCurrentView() : null;
    let savedViews = this.options.getSavedViews ? this.options.getSavedViews() : [];

    // Fallback: If savedViews is empty or missing, read directly from localStorage
    if (!savedViews || savedViews.length === 0) {
      try {
        const raw = localStorage.getItem(`nora_pdf_viewpoints_${this.projectId}`) ||
                    localStorage.getItem(`nora_viewpoints_${this.projectId}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            savedViews = parsed.map(v => ({
              id: v.id,
              title: v.title || v.name || 'Vista',
              previewImage: v.previewImage || v.thumbnail || '',
              viewpointData: v
            }));
          }
        }
      } catch (_) {}
    }

    if (!currentView && savedViews.length === 0) {
      alert('No se detectó el estado 3D del visor ni vistas guardadas en el proyecto.');
      return;
    }

    const existing = document.getElementById('nora-panel-bim-picker-modal');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'nora-panel-bim-picker-modal';
    overlay.style.position = 'fixed';
    overlay.style.inset = '0';
    overlay.style.zIndex = '999999';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.padding = '16px';
    overlay.style.background = 'rgba(0, 0, 0, 0.7)';
    overlay.style.backdropFilter = 'blur(6px)';

    const card = document.createElement('div');
    card.style.background = '#ffffff';
    card.style.borderRadius = '16px';
    card.style.maxWidth = '480px';
    card.style.width = '100%';
    card.style.boxShadow = '0 25px 50px -12px rgba(0, 0, 0, 0.4)';
    card.style.border = '1px solid #e2e8f0';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.overflow = 'hidden';

    if (target === 'docs' && this.isDwgViewer() && this.selectedIssue && !this.filterByRole(this.selectedIssue, 'author')) {
      this.showToast('⚠️ Solo el creador de la incidencia puede vincular vistas DWG en la documentación.');
      return;
    }

    const isDwgViewer = this.isDwgViewer();
    const is2dViewer = this.is2DViewer();
    const primaryColor = isDwgViewer ? '#059669' : is2dViewer ? '#0284c7' : '#d97706';
    const primaryBg = isDwgViewer ? 'rgba(5, 150, 105, 0.12)' : is2dViewer ? 'rgba(2, 132, 199, 0.12)' : 'rgba(245, 158, 11, 0.12)';
    const primarySoftBg = isDwgViewer ? 'rgba(5, 150, 105, 0.06)' : is2dViewer ? 'rgba(2, 132, 199, 0.06)' : 'rgba(245, 158, 11, 0.06)';
    const primaryBorder = isDwgViewer ? 'rgba(5, 150, 105, 0.25)' : is2dViewer ? 'rgba(2, 132, 199, 0.25)' : 'rgba(245, 158, 11, 0.25)';
    const primaryTextDark = isDwgViewer ? '#047857' : is2dViewer ? '#0369a1' : '#b45309';
    const primaryIcon = isDwgViewer ? 'architecture' : is2dViewer ? 'picture_as_pdf' : 'view_in_ar';
    const modalTitle = isDwgViewer ? 'Vincular Vista DWG' : is2dViewer ? 'Vincular Vista 2D' : 'Vincular Vista 3D';
    const modalSubtitle = target === 'chat'
      ? (isDwgViewer ? 'Adjuntar vista DWG al chat de trazabilidad' : is2dViewer ? 'Adjuntar vista 2D del plano al chat' : 'Adjuntar punto de vista al chat')
      : (isDwgViewer ? 'Agregar vista DWG a documentación de la incidencia' : is2dViewer ? 'Agregar vista 2D a documentación' : 'Agregar vista 3D a documentación');

    const header = document.createElement('div');
    header.style.padding = '16px 20px';
    header.style.borderBottom = '1px solid #f1f5f9';
    header.style.display = 'flex';
    header.style.justifyContent = 'space-between';
    header.style.alignItems = 'center';

    header.innerHTML = `
      <div style="display: flex; align-items: center; gap: 10px;">
        <div style="width: 36px; height: 36px; border-radius: 10px; background: ${primaryBg}; border: 1px solid ${primaryBorder}; display: flex; align-items: center; justify-content: center;">
          <span class="material-symbols-outlined" style="font-size: 20px; color: ${primaryColor};">${primaryIcon}</span>
        </div>
        <div>
          <h3 style="margin: 0; font-size: 13px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.05em; color: #0f172a;">${modalTitle}</h3>
          <p style="margin: 2px 0 0 0; font-size: 11px; color: #64748b;">${modalSubtitle}</p>
        </div>
      </div>
      <button type="button" id="nora-picker-close-btn" style="background: transparent; border: none; cursor: pointer; padding: 4px; border-radius: 8px; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
        <span class="material-symbols-outlined" style="font-size: 20px;">close</span>
      </button>
    `;

    const body = document.createElement('div');
    body.style.padding = '16px 20px';
    body.style.display = 'flex';
    body.style.flexDirection = 'column';
    body.style.gap = '10px';
    body.style.maxHeight = '360px';
    body.style.overflowY = 'auto';

    const onSelectView = (viewObj: any, defaultTitle: string) => {
      overlay.remove();
      this.attachBimViewToIssue(viewObj, defaultTitle, target);
    };

    if (currentView) {
      const currentBtn = document.createElement('div');
      currentBtn.style.padding = '12px 14px';
      currentBtn.style.borderRadius = '12px';
      currentBtn.style.border = `1px solid ${primaryBorder}`;
      currentBtn.style.background = primarySoftBg;
      currentBtn.style.cursor = 'pointer';
      currentBtn.style.display = 'flex';
      currentBtn.style.alignItems = 'center';
      currentBtn.style.gap = '12px';
      currentBtn.style.transition = 'all 0.15s ease';

      currentBtn.onmouseenter = () => { currentBtn.style.background = primaryBg; currentBtn.style.borderColor = primaryColor; };
      currentBtn.onmouseleave = () => { currentBtn.style.background = primarySoftBg; currentBtn.style.borderColor = primaryBorder; };

      currentBtn.innerHTML = `
        <div style="width: 52px; height: 52px; border-radius: 8px; overflow: hidden; background: ${primaryBg}; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid ${primaryBorder};">
          ${currentView.thumbnail ? `<img src="${escapeHtml(currentView.thumbnail)}" style="width: 100%; height: 100%; object-fit: cover;" alt="Preview" />` : `<span class="material-symbols-outlined" style="font-size: 24px; color: ${primaryColor};">${primaryIcon}</span>`}
        </div>
        <div style="flex: 1; min-width: 0;">
          <div style="font-size: 12px; font-weight: 800; text-transform: uppercase; color: ${primaryTextDark}; letter-spacing: 0.02em;">📸 ${isDwgViewer ? 'Vista DWG Actual del Plano' : is2dViewer ? 'Vista 2D Actual del Plano' : 'Vista 3D Actual en Pantalla'}</div>
          <div style="font-size: 11px; color: #64748b; margin-top: 2px;">${isDwgViewer ? 'Captura el encuadre, capas, cotas y anotaciones actuales del DWG' : is2dViewer ? 'Captura el encuadre, escala y anotaciones actuales del plano' : 'Captura la perspectiva y elementos visibles actuales del modelo'}</div>
        </div>
      `;
      currentBtn.onclick = () => onSelectView(currentView, isDwgViewer ? 'Vista DWG Actual' : is2dViewer ? 'Vista 2D Actual' : 'Vista 3D Actual');
      body.appendChild(currentBtn);
    }

    if (savedViews.length > 0) {
      const savedTitle = document.createElement('div');
      savedTitle.style.fontSize = '10px';
      savedTitle.style.fontWeight = '900';
      savedTitle.style.textTransform = 'uppercase';
      savedTitle.style.letterSpacing = '0.08em';
      savedTitle.style.color = '#94a3b8';
      savedTitle.style.marginTop = '6px';
      savedTitle.textContent = isDwgViewer ? 'Vistas DWG Guardadas' : is2dViewer ? 'Vistas 2D Guardadas en el Plano' : 'Vistas Guardadas en el Proyecto';
      body.appendChild(savedTitle);

      savedViews.forEach(sv => {
        const item = document.createElement('div');
        item.style.padding = '10px 12px';
        item.style.borderRadius = '12px';
        item.style.border = '1px solid #e2e8f0';
        item.style.background = '#f8fafc';
        item.style.cursor = 'pointer';
        item.style.display = 'flex';
        item.style.alignItems = 'center';
        item.style.gap = '12px';
        item.style.transition = 'all 0.15s ease';

        item.onmouseenter = () => { item.style.background = '#f1f5f9'; item.style.borderColor = '#cbd5e1'; };
        item.onmouseleave = () => { item.style.background = '#f8fafc'; item.style.borderColor = '#e2e8f0'; };

        item.innerHTML = `
          <div style="width: 44px; height: 44px; border-radius: 8px; overflow: hidden; background: #e2e8f0; display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid #cbd5e1;">
            ${sv.previewImage ? `<img src="${escapeHtml(sv.previewImage)}" style="width: 100%; height: 100%; object-fit: cover;" alt="Preview" />` : `<span class="material-symbols-outlined" style="font-size: 22px; color: ${primaryColor};">${primaryIcon}</span>`}
          </div>
          <div style="flex: 1; min-width: 0;">
            <div style="font-size: 12px; font-weight: 700; color: #1e293b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(sv.title)}</div>
            <div style="font-size: 10px; color: #94a3b8;">${isDwgViewer ? 'Vista DWG guardada' : is2dViewer ? 'Vista 2D guardada del plano' : 'Vista guardada del proyecto'}</div>
          </div>
        `;
        item.onclick = () => onSelectView(sv, sv.title);
        body.appendChild(item);
      });
    }

    card.appendChild(header);
    card.appendChild(body);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    card.querySelector('#nora-picker-close-btn')?.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
  }

  private async attachBimViewToIssue(viewObj: any, defaultTitle: string, target: 'docs' | 'chat') {
    if (!this.selectedIssue) return;
    const issue = this.selectedIssue;

    const attId = 'att_bim_' + Date.now();
    const name = viewObj.title || viewObj.name || defaultTitle;
    const thumb = viewObj.previewImage || viewObj.thumbnail || '';
    const vpData = viewObj.viewpointData || viewObj;
    const isDwg = vpData?.type === '2d_dwg' || !!vpData?.dwgState || this.isDwgViewer();
    const is2D = !isDwg && (vpData?.type === '2d_pdf' || !!vpData?.pdfState || this.is2DViewer());
    const prefix = isDwg ? 'Vista DWG' : is2D ? 'Vista 2D' : 'Vista 3D';
    let finalName = name;
    if (!finalName.startsWith('Vista DWG') && !finalName.startsWith('Vista 2D') && !finalName.startsWith('Vista 3D')) {
      finalName = `${prefix}: ${finalName}`;
    }

    const newAtt: Attachment = {
      id: attId,
      name: finalName,
      url: thumb,
      type: 'application/json',
      category: 'bim_view',
      viewpointData: vpData
    };

    // Auto-share with all members of the hallazgo: autor, responsable, revisores
    const memberEmails = this.getIssueMemberEmails(issue);
    if (vpData) {
      vpData.sharedWith = Array.from(new Set([...(vpData.sharedWith || []), ...memberEmails]));
      vpData.sharedAccess = memberEmails.map(email => ({ userId: email, permission: 'view' }));
      vpData.status = 'COMPARTIDO';
    }
    this.options.onShareViewpoint?.(vpData, memberEmails);

    let updatedIssue: Issue;
    if (target === 'chat') {
      const newComment: Comment = {
        id: 'cmt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        userId: this.currentUser?.email || 'user',
        userName: this.currentUser?.name || this.currentUser?.email || 'Usuario',
        text: isDwg ? `📐 Vista DWG vinculada: ${newAtt.name}` : is2D ? `👁️ Vista 2D vinculada: ${newAtt.name}` : `👁️ Vista 3D vinculada: ${newAtt.name}`,
        createdAt: new Date().toISOString(),
        attachments: [newAtt]
      };
      updatedIssue = {
        ...issue,
        attachments: [...(issue.attachments || []), newAtt],
        comments: [...(issue.comments || []), newComment],
        updatedAt: new Date().toISOString()
      };
    } else {
      updatedIssue = {
        ...issue,
        attachments: [...(issue.attachments || []), newAtt],
        updatedAt: new Date().toISOString()
      };
    }

    const updatedIssues = this.issues.map(i => i.id === updatedIssue.id ? updatedIssue : i);
    this.persistAndBroadcast(updatedIssues, updatedIssue);
    this.showToast(target === 'chat'
      ? (isDwg ? '📐 Vista DWG enviada en el chat' : is2D ? '👁️ Vista 2D enviada en el chat' : '👁️ Vista 3D enviada en el chat')
      : (isDwg ? '📐 Vista DWG vinculada a documentación' : is2D ? '🎯 Vista 2D vinculada a documentación' : '🎯 Vista 3D vinculada a documentación'));
    this.render();
  }

  // --- Voice Recording Logic ---
  private async startVoiceRecording() {
    if (!navigator.mediaDevices?.getUserMedia) {
      alert('Tu navegador no permite acceso al micrófono.');
      return;
    }
    try {
      this.audioChunks = [];
      this.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let mimeType = 'audio/webm';
      if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) mimeType = 'audio/webm;codecs=opus';
      else if (MediaRecorder.isTypeSupported('audio/mp4')) mimeType = 'audio/mp4';

      try {
        this.mediaRecorder = new MediaRecorder(this.audioStream, { mimeType });
      } catch (_) {
        this.mediaRecorder = new MediaRecorder(this.audioStream);
      }

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.audioChunks.push(e.data);
      };

      this.recordingSeconds = 0;
      this.isRecording = true;
      this.render();

      this.recordingTimer = window.setInterval(() => {
        this.recordingSeconds++;
        const banner = this.container.querySelector('.nora-inc-recording-banner span:nth-child(2)');
        if (banner) banner.textContent = `Grabando audio: ${this.formatRecordingTime(this.recordingSeconds)}`;
      }, 1000);

      this.mediaRecorder.start(250);
    } catch (err) {
      console.error('Error starting voice recording:', err);
      alert('No se pudo acceder al micrófono. Por favor verifica los permisos.');
    }
  }

  private async stopVoiceRecording(save: boolean) {
    if (this.recordingTimer) {
      clearInterval(this.recordingTimer);
      this.recordingTimer = null;
    }

    if (!this.mediaRecorder) {
      this.isRecording = false;
      this.render();
      return;
    }

    this.mediaRecorder.onstop = async () => {
      if (this.audioStream) {
        this.audioStream.getTracks().forEach(t => t.stop());
        this.audioStream = null;
      }
      this.isRecording = false;

      if (save && this.audioChunks.length > 0 && this.selectedIssue) {
        const mimeType = this.mediaRecorder?.mimeType || 'audio/webm';
        const isMp4 = mimeType.includes('mp4');
        const ext = isMp4 ? '.m4a' : '.webm';
        const blob = new Blob(this.audioChunks, { type: mimeType });
        const name = `Nota_Voz_${Date.now()}${ext}`;
        const localBlobUrl = URL.createObjectURL(blob);
        const attId = 'att_audio_' + Date.now();
        driveAudioBlobCache.set(attId, localBlobUrl);

        const newAtt: Attachment = {
          id: attId,
          name,
          type: mimeType,
          url: localBlobUrl,
          category: 'audio',
          isLocalPending: true
        };

        const newComment: Comment = {
          id: 'cmt_' + Date.now(),
          userId: this.currentUser?.email || 'user',
          userName: this.currentUser?.name || this.currentUser?.email || 'Usuario',
          text: '🎤 Nota de voz grabada',
          createdAt: new Date().toISOString(),
          attachments: [newAtt]
        };

        const updatedIssue: Issue = {
          ...this.selectedIssue!,
          attachments: [...(this.selectedIssue!.attachments || []), newAtt],
          comments: [...(this.selectedIssue!.comments || []), newComment],
          updatedAt: new Date().toISOString()
        };

        const updatedIssues = this.issues.map(i => i.id === updatedIssue.id ? updatedIssue : i);
        this.persistAndBroadcast(updatedIssues, updatedIssue);
        this.render();

        // Background upload to Drive
        this.uploadAttachmentToDrive(blob, newAtt, updatedIssue.id);
      } else {
        this.render();
      }
      this.mediaRecorder = null;
      this.audioChunks = [];
    };

    if (this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
  }

  // --- File Upload Logic ---
  private async handleUploadFiles(files: FileList, issue: Issue, isForChat: boolean) {
    const newAttachments: Attachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const localBlobUrl = URL.createObjectURL(file);
      let cat: Attachment['category'] = 'file';
      if (file.type.startsWith('image/')) cat = 'image';
      else if (file.type.startsWith('video/')) cat = 'video';
      else if (file.type.startsWith('audio/')) cat = 'audio';

      const attId = 'att_' + Date.now() + '_' + i + '_' + Math.random().toString(36).substring(2, 6);
      if (cat === 'audio') {
        driveAudioBlobCache.set(attId, localBlobUrl);
      } else if (cat === 'video') {
        driveVideoBlobCache.set(attId, localBlobUrl);
      }

      newAttachments.push({
        id: attId,
        name: file.name,
        type: file.type || 'application/octet-stream',
        url: localBlobUrl,
        category: cat,
        isLocalPending: true
      });
    }

    let updatedIssue: Issue;
    if (isForChat) {
      const newComment: Comment = {
        id: 'cmt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        userId: this.currentUser?.email || 'user',
        userName: this.currentUser?.name || this.currentUser?.email || 'Usuario',
        text: `📎 Archivos adjuntos (${newAttachments.length})`,
        createdAt: new Date().toISOString(),
        attachments: newAttachments
      };
      updatedIssue = {
        ...issue,
        attachments: [...(issue.attachments || []), ...newAttachments],
        comments: [...(issue.comments || []), newComment],
        updatedAt: new Date().toISOString()
      };
    } else {
      updatedIssue = {
        ...issue,
        attachments: [...(issue.attachments || []), ...newAttachments],
        updatedAt: new Date().toISOString()
      };
    }

    const updatedIssues = this.issues.map(i => i.id === updatedIssue.id ? updatedIssue : i);
    this.persistAndBroadcast(updatedIssues, updatedIssue);
    this.render();

    // Trigger background uploads to Drive for each file
    for (let i = 0; i < files.length; i++) {
      this.uploadAttachmentToDrive(files[i], newAttachments[i], issue.id);
    }
  }

  private async uploadAttachmentToDrive(file: File | Blob, att: Attachment, issueId: string) {
    try {
      const folderId = await resolveProjectFolderId(this.companyId, this.projectId, this.driveFolderName);
      const driveResult = await uploadFileToDrive(file, att.name, att.type, folderId);

      if (driveResult.id) {
        driveAudioBlobCache.set(driveResult.id, att.url);
        driveAudioBlobCache.set(att.id, att.url);
        driveVideoBlobCache.set(driveResult.id, att.url);
        driveVideoBlobCache.set(att.id, att.url);
      }

      const issue = this.issues.find(i => i.id === issueId);
      if (issue) {
        if (issue.attachments) {
          const found = issue.attachments.find(a => a.id === att.id || a.name === att.name);
          if (found) {
            found.driveFileId = driveResult.id;
            found.webViewLink = driveResult.webViewLink;
            if (!isPlayableDirectly(found.url)) {
              found.url = driveResult.url;
            }
            found.isLocalPending = false;
          }
        }
        if (issue.comments) {
          for (const c of issue.comments) {
            if (c.attachments) {
              const found = c.attachments.find(a => a.id === att.id || a.name === att.name);
              if (found) {
                found.driveFileId = driveResult.id;
                found.webViewLink = driveResult.webViewLink;
                found.url = driveResult.url;
                found.isLocalPending = false;
              }
            }
          }
        }

        issue.updatedAt = new Date().toISOString();
        if (this.selectedIssue?.id === issueId) {
          this.selectedIssue = { ...issue };
        }

        this.persistAndBroadcast(this.issues, issue);
        this.render();
      }
    } catch (err) {
      console.error('[IncidenciasPanel] Error subiendo adjunto a Drive:', err);
      att.isLocalPending = false;
      this.render();
    }
  }

  // --- Send Chat Message ---
  private sendChatMessage(text: string, issue: Issue) {
    const newComment: Comment = {
      id: 'cmt_' + Date.now(),
      userId: this.currentUser?.email || 'user',
      userName: this.currentUser?.name || this.currentUser?.email || 'Usuario',
      text,
      createdAt: new Date().toISOString()
    };

    const updatedIssue: Issue = {
      ...issue,
      comments: [...(issue.comments || []), newComment],
      updatedAt: new Date().toISOString()
    };

    const updatedIssues = this.issues.map(i => i.id === updatedIssue.id ? updatedIssue : i);
    this.persistAndBroadcast(updatedIssues, updatedIssue);
    this.render();
  }

  // --- Issue Action Handlers ---
  private handleIssueAction(action: string, issue: Issue) {
    const user = this.currentUser;
    const authorName = user?.name || user?.email || 'Usuario';

    switch (action) {
      case 'colab': {
        const email = prompt('Ingresa el correo del colaborador a agregar:');
        if (!email || !email.trim()) return;
        const newColab = { name: email.split('@')[0], email: email.trim(), at: new Date().toISOString() };
        const updatedColabs = [...(issue.collaborators || []), newColab];
        this.applyActionUpdate(issue, {
          collaborators: updatedColabs
        }, `👤 Colaborador agregado: ${email.trim()}`);
        break;
      }
      case 'exec': {
        const email = prompt('Ingresa el correo del nuevo ejecutor:');
        if (!email || !email.trim()) return;
        this.applyActionUpdate(issue, {
          executor: { name: email.split('@')[0], position: 'Ejecutor', email: email.trim(), at: new Date().toISOString() }
        }, `➡️ Redirigida a ejecutor: ${email.trim()}`);
        break;
      }
      case 'resp': {
        const email = prompt('Ingresa el correo del nuevo responsable principal:');
        if (!email || !email.trim()) return;
        this.applyActionUpdate(issue, {
          assignedName: email.split('@')[0],
          assignedEmail: email.trim()
        }, `🔄 Responsable principal reasignado a: ${email.trim()}`);
        break;
      }
      case 'finish': {
        if (!confirm('¿Deseas finalizar la respuesta técnica de esta incidencia?')) return;
        this.applyActionUpdate(issue, { status: 'RESPONDIDA' }, `✅ Respuesta técnica finalizada por ${authorName}`);
        break;
      }
      case 'resolve': {
        if (!confirm('¿Marcar la incidencia como RESUELTA Y CERRADA?')) return;
        this.applyActionUpdate(issue, { status: 'RESUELTA' }, `🏁 Incidencia resuelta y cerrada por ${authorName}`);
        break;
      }
      case 'reject': {
        const reason = prompt('Motivo de rechazo de la respuesta:');
        if (reason === null) return;
        this.applyActionUpdate(issue, { status: 'RECHAZADA', rejectionReason: reason }, `❌ Respuesta rechazada: ${reason}`);
        break;
      }
      case 'agreement': {
        const dateStr = prompt('Establecer fecha de acuerdo (AAAA-MM-DD):', new Date().toISOString().slice(0, 10));
        if (!dateStr) return;
        this.applyActionUpdate(issue, { status: 'ACUERDO', agreementDate: dateStr }, `🤝 Acuerdo establecido hasta el ${dateStr}`);
        break;
      }
      case 'cancel': {
        const reason = prompt('Motivo de anulación de la incidencia:');
        if (reason === null) return;
        this.applyActionUpdate(issue, { status: 'ANULADA', rejectionReason: reason }, `🚫 Incidencia anulada: ${reason}`);
        break;
      }
    }
  }

  private applyActionUpdate(issue: Issue, changes: Partial<Issue>, logMessage: string) {
    const authorName = this.currentUser?.name || this.currentUser?.email || 'Sistema';
    const systemComment: Comment = {
      id: 'cmt_' + Date.now(),
      userId: this.currentUser?.email || 'system',
      userName: authorName,
      text: logMessage,
      createdAt: new Date().toISOString()
    };

    const updatedIssue: Issue = {
      ...issue,
      ...changes,
      comments: [...(issue.comments || []), systemComment],
      updatedAt: new Date().toISOString()
    };

    const updatedIssues = this.issues.map(i => i.id === updatedIssue.id ? updatedIssue : i);
    this.persistAndBroadcast(updatedIssues, updatedIssue);
    this.render();
  }
}

function escapeHtml(str?: string): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
