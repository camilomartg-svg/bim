export type ViewAttachmentKind = 'dwg' | 'pdf' | '3d';

export function isDwg2DViewAttachment(att: any): boolean {
  if (!att) return false;
  const vp = att.viewpointData || att;
  const name = String(att.name || vp?.title || '').toLowerCase();
  const vpId = String(vp?.id || att.viewpointId || att.id || '').toLowerCase();
  return (
    vp?.type === '2d_dwg' ||
    Boolean(vp?.dwgState) ||
    vpId.startsWith('vp_dwg_') ||
    name.includes('vista dwg') ||
    name.includes('2d dwg') ||
    att.category === 'plan_dwg'
  );
}

export function isPdf2DViewAttachment(att: any): boolean {
  if (!att || isDwg2DViewAttachment(att)) return false;
  const vp = att.viewpointData || att;
  const name = String(att.name || vp?.title || '').toLowerCase();
  const vpId = String(vp?.id || att.viewpointId || att.id || '').toLowerCase();
  return (
    vp?.type === '2d_pdf' ||
    Boolean(vp?.pdfState) ||
    vpId.startsWith('vp_2d_') ||
    name.includes('vista 2d') ||
    name.includes('2d pdf') ||
    att.category === 'plan_pdf'
  );
}

export function getViewAttachmentKind(att: any): ViewAttachmentKind {
  if (isDwg2DViewAttachment(att)) return 'dwg';
  if (isPdf2DViewAttachment(att)) return 'pdf';
  return '3d';
}

export function getParentViewerKind(): ViewAttachmentKind | null {
  try {
    const ref = String(document.referrer || '').toLowerCase();
    if (ref.includes('vsr_dwg')) return 'dwg';
    if (ref.includes('vsr_pdf')) return 'pdf';
    if (ref.includes('vsr_ifc')) return '3d';
  } catch {}
  return null;
}

export function buildViewerUrlForAttachment(
  att: any,
  companyId?: string,
  projectId?: string
): { url: string; kind: ViewAttachmentKind; is2DPdf: boolean; is2DDwg: boolean } {
  const kind = getViewAttachmentKind(att);
  const vpData = att?.viewpointData || att;
  const currentParams = new URLSearchParams(window.location.search);

  const cId = companyId || currentParams.get('empresa') || '';
  const pId = projectId || currentParams.get('project') || '';
  const driveFolder = currentParams.get('driveFolderName') || '';
  const driveFolderId = currentParams.get('driveFolderId') || '';
  const driveScriptUrl = currentParams.get('driveScriptUrl') || '';

  const targetParams = new URLSearchParams();
  if (cId) targetParams.set('empresa', cId);
  if (pId) targetParams.set('project', pId);
  if (driveFolder) targetParams.set('driveFolderName', driveFolder);
  if (driveFolderId) targetParams.set('driveFolderId', driveFolderId);
  if (driveScriptUrl) targetParams.set('driveScriptUrl', driveScriptUrl);

  if (kind === 'dwg') {
    const vpId = vpData?.id || att?.viewpointId || '';
    if (vpId) targetParams.set('viewpointId', String(vpId));
    const dwgFileId = vpData?.dwgState?.fileId || '';
    const dwgFilename = vpData?.dwgState?.filename || vpData?.dwgState?.drawingName || '';
    if (dwgFileId) targetParams.set('fileId', String(dwgFileId));
    if (dwgFilename) targetParams.set('file', String(dwgFilename));
    return {
      url: `../VSR_DWGA/?${targetParams.toString()}`,
      kind: 'dwg',
      is2DPdf: false,
      is2DDwg: true
    };
  }

  if (kind === 'pdf') {
    const vpId = vpData?.id || att?.viewpointId || '';
    if (vpId) targetParams.set('viewpointId', String(vpId));
    const pdfFileId = vpData?.pdfState?.fileId || '';
    const pdfFilename = vpData?.pdfState?.filename || vpData?.pdfState?.drawingName || '';
    if (pdfFileId) targetParams.set('fileId', String(pdfFileId));
    if (pdfFilename) targetParams.set('file', String(pdfFilename));
    return {
      url: `../VSR_PDFA/?${targetParams.toString()}`,
      kind: 'pdf',
      is2DPdf: true,
      is2DDwg: false
    };
  }

  return {
    url: `../VSR_IFCA/?${targetParams.toString()}`,
    kind: '3d',
    is2DPdf: false,
    is2DDwg: false
  };
}

export function openAttachmentInAppropriateViewer(
  att: any,
  companyId?: string,
  projectId?: string
): { openedViaParent: boolean; kind: ViewAttachmentKind; is2DPdf: boolean; is2DDwg: boolean } {
  const kind = getViewAttachmentKind(att);
  const vpData = att?.viewpointData;
  const viewpointPayload = vpData || att;

  try {
    if (kind === 'dwg') {
      localStorage.setItem('nora_pending_dwg_viewpoint', JSON.stringify(viewpointPayload));
      localStorage.removeItem('nora_pending_viewpoint');
      localStorage.removeItem('nora_pending_pdf_viewpoint');
    } else if (kind === 'pdf') {
      localStorage.setItem('nora_pending_pdf_viewpoint', JSON.stringify(viewpointPayload));
      localStorage.removeItem('nora_pending_viewpoint');
      localStorage.removeItem('nora_pending_dwg_viewpoint');
    } else {
      localStorage.setItem('nora_pending_viewpoint', JSON.stringify(viewpointPayload));
    }
  } catch (e) {
    console.warn('Could not store pending viewpoint:', e);
  }

  const { url } = buildViewerUrlForAttachment(att, companyId, projectId);
  const inIframe = Boolean(window.parent && window.parent !== window);

  if (inIframe) {
    const parentKind = getParentViewerKind();
    const compatibleWithParent = parentKind === null || parentKind === kind;

    if (compatibleWithParent) {
      try {
        window.parent.postMessage({
          type: 'NORA_APPLY_VIEWPOINT',
          viewpoint: viewpointPayload,
          viewpointData: viewpointPayload,
          viewpointId: att?.viewpointId || att?.id
        }, '*');
      } catch (e) {
        console.warn('postMessage error:', e);
      }
      return { openedViaParent: true, kind, is2DPdf: kind === 'pdf', is2DDwg: kind === 'dwg' };
    }

    // Embedded in a different viewer (e.g. DWG view clicked inside 3D or PDF viewer): open the right viewer in a new tab
    window.open(url, '_blank', 'noopener,noreferrer');
    return { openedViaParent: false, kind, is2DPdf: kind === 'pdf', is2DDwg: kind === 'dwg' };
  }

  window.location.href = url;
  return { openedViaParent: false, kind, is2DPdf: kind === 'pdf', is2DDwg: kind === 'dwg' };
}
