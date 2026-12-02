export function isPdf2DViewAttachment(att: any): boolean {
  if (!att) return false;
  const vp = att.viewpointData;
  const name = String(att.name || '').toLowerCase();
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

export function buildViewerUrlForAttachment(
  att: any,
  companyId?: string,
  projectId?: string
): { url: string; is2DPdf: boolean } {
  const is2DPdf = isPdf2DViewAttachment(att);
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

  if (is2DPdf) {
    const vpId = vpData?.id || att?.viewpointId || '';
    if (vpId) targetParams.set('viewpointId', String(vpId));
    const pdfFileId = vpData?.pdfState?.fileId || '';
    const pdfFilename = vpData?.pdfState?.filename || vpData?.pdfState?.drawingName || '';
    if (pdfFileId) targetParams.set('fileId', String(pdfFileId));
    if (pdfFilename) targetParams.set('file', String(pdfFilename));
    return {
      url: `../VSR_PDFA/?${targetParams.toString()}`,
      is2DPdf: true
    };
  }

  return {
    url: `../VSR_IFCA/?${targetParams.toString()}`,
    is2DPdf: false
  };
}

export function openAttachmentInAppropriateViewer(
  att: any,
  companyId?: string,
  projectId?: string
): { openedViaParent: boolean; is2DPdf: boolean } {
  const is2DPdf = isPdf2DViewAttachment(att);
  const vpData = att?.viewpointData;
  const viewpointPayload = vpData || att;

  try {
    if (is2DPdf) {
      localStorage.setItem('nora_pending_pdf_viewpoint', JSON.stringify(viewpointPayload));
      localStorage.removeItem('nora_pending_viewpoint');
    } else {
      localStorage.setItem('nora_pending_viewpoint', JSON.stringify(viewpointPayload));
    }
  } catch (e) {
    console.warn('Could not store pending viewpoint:', e);
  }

  const { url } = buildViewerUrlForAttachment(att, companyId, projectId);
  const inIframe = Boolean(window.parent && window.parent !== window);

  if (inIframe) {
    const ref = String(document.referrer || '').toLowerCase();
    const parentIsPdfViewer = ref.includes('vsr_pdf');
    const parentIs3DViewer = ref.includes('vsr_ifc');
    const compatibleWithParent =
      (is2DPdf && parentIsPdfViewer) ||
      (!is2DPdf && parentIs3DViewer) ||
      (!parentIsPdfViewer && !parentIs3DViewer);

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
      return { openedViaParent: true, is2DPdf };
    }

    // Embedded in the opposite viewer (e.g. 2D PDF clicked inside 3D viewer): open the right viewer in a new tab
    window.open(url, '_blank', 'noopener,noreferrer');
    return { openedViaParent: false, is2DPdf };
  }

  window.location.href = url;
  return { openedViaParent: false, is2DPdf };
}
