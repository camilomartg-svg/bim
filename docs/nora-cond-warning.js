(function () {
  if (window.__noraCondWarningLoaded) return;
  window.__noraCondWarningLoaded = true;

  const qs = new URLSearchParams(window.location.search);
  const emp = qs.get('empresa') || 'default';
  const proj = qs.get('project') || 'default';
  const appKey = (`nora_approvals_${emp}_${proj}`).replace(/[^a-zA-Z0-9_-]/g, '_');

  let approvalsCache = null;
  let dismissedForFile = {};
  let expanded = false;
  let lastMatchedFile = '';

  const baseName = (name) => String(name || '').replace(/\.[^.]+$/, '').toLowerCase().trim();
  const isModelExt = (name) => /\.(ifc|rvt|frag)$/i.test(String(name || ''));

  const loadApprovals = async () => {
    if (approvalsCache !== null) return approvalsCache;
    let list = [];
    try {
      if (window.NoraDriveStore && typeof window.NoraDriveStore.getJson === 'function') {
        const res = await window.NoraDriveStore.getJson(`config-${appKey}.json`).catch(() => null);
        if (Array.isArray(res)) list = res;
      }
    } catch (e) {}
    if (list.length === 0) {
      try { list = JSON.parse(localStorage.getItem(appKey) || '[]') || []; } catch (e) {}
    }
    approvalsCache = Array.isArray(list) ? list : [];
    return approvalsCache;
  };

  const loadIssuesMap = () => {
    const map = {};
    try {
      const raw = localStorage.getItem(`nora_incidents_${emp}_${proj}`);
      const arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) arr.forEach(it => { if (it && it.id) map[it.id] = it; });
    } catch (e) {}
    return map;
  };

  const getActiveTabState = () => {
    try {
      const btns = Array.from(document.querySelectorAll('button'));
      for (const b of btns) {
        const t = (b.textContent || '').trim().toUpperCase();
        if (t !== 'PUBLICADO' && t !== 'COMPARTIDO' && t !== 'EN PROGRESO') continue;
        const cls = String(b.className || '');
        const st = String(b.getAttribute('style') || '');
        if (/active|selected|emerald|sky|blue-600|amber-500/i.test(cls) || /border-color|background:\s*(rgb|#)/i.test(st)) {
          if (t === 'PUBLICADO') return 'PUBLICADO';
          if (t === 'COMPARTIDO') return 'COMPARTIDO';
          if (t === 'EN PROGRESO') return 'EN_PROGRESO';
        }
      }
    } catch (e) {}
    return '';
  };

  const getOpenConditionsForFile = (fileName, approvals) => {
    if (!fileName || !Array.isArray(approvals) || approvals.length === 0) return [];
    const activeTab = getActiveTabState();
    if (activeTab === 'EN_PROGRESO') return [];

    const fnLower = String(fileName).toLowerCase().trim();
    const fnBase = baseName(fnLower);
    const fnIsModel = isModelExt(fnLower);
    const issuesMap = loadIssuesMap();

    const fileMatches = (item) => {
      if (!item || !Array.isArray(item.files)) return false;
      return item.files.some(f => {
        const fName = String((f && f.name) || f || '').toLowerCase().trim();
        if (!fName) return false;
        if (fName === fnLower) return true;
        if (fnIsModel && isModelExt(fName) && baseName(fName) === fnBase) return true;
        return false;
      });
    };

    const sorted = [...approvals]
      .filter(fileMatches)
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    let targetItem = null;
    if (activeTab === 'PUBLICADO') {
      targetItem = sorted.find(it => it.status === 'APROBADO_PUBLICADO') || null;
    } else if (activeTab === 'COMPARTIDO') {
      targetItem = sorted.find(it => it.status === 'APROBADO_LIDER') || null;
    } else {
      targetItem = sorted.find(it => it.status === 'APROBADO_PUBLICADO')
        || sorted.find(it => it.status === 'APROBADO_LIDER')
        || null;
    }
    if (!targetItem) return [];

    const out = [];
    const seen = new Set();
    const item = targetItem;
    const stamps = []
      .concat(Array.isArray(item.frozenApprovers) ? item.frozenApprovers : [])
      .concat([
        item.leaderApproval ? { roleLabel: 'Líder de Equipo', ...item.leaderApproval } : null,
        item.deliveryLeaderApproval ? { roleLabel: 'Líder de Entrega', ...item.deliveryLeaderApproval } : null,
        item.projectAdminApproval ? { roleLabel: 'Administrador del Proyecto', ...item.projectAdminApproval } : null
      ])
      .concat(item.extraApprovals && typeof item.extraApprovals === 'object'
        ? Object.values(item.extraApprovals).map(a => (a ? { roleLabel: a.roleLabel || 'Equipo BIM', ...a } : null))
        : []);

    stamps.forEach(st => {
      if (!st || !st.conditionsNote) return;
      const apEmail = String(st.email || '').toLowerCase().trim();
      const k = `${item.id}||${apEmail}`;
      if (seen.has(k)) return;
      seen.add(k);

      const safeItemId = String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeEmail = apEmail.replace(/[^a-zA-Z0-9]/g, '_');
      const issueId = `pub_cond_${safeItemId}_${safeEmail}`;
      const linked = issuesMap[issueId] || null;
      const isResolved = Boolean(linked && String(linked.status || '').toUpperCase() === 'RESUELTA');
      if (isResolved) return;

      out.push({
        transmittalId: item.transmittalId || item.id,
        revision: item.revision || 'Rev. 01',
        purpose: item.purpose || 'Publicado',
        approverName: st.name || apEmail || 'Aprobador',
        roleLabel: st.roleLabel || 'Aprobador',
        note: String(st.conditionsNote),
        issueId,
        issueCode: (linked && linked.code) || `${item.transmittalId || 'PUB'}-COND`
      });
    });

    return out;
  };

  const renderBanner = (fileName, conditions) => {
    let el = document.getElementById('nora-cond-warning-banner');
    if (!conditions || conditions.length === 0 || dismissedForFile[fileName]) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'nora-cond-warning-banner';
      el.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:99990;max-width:560px;width:calc(100vw - 32px);font-family:Inter,system-ui,sans-serif;pointer-events:auto;';
      document.body.appendChild(el);
    }

    const incBase = new URL('../INCIDENCIAS/', window.location.href);
    if (qs.get('empresa')) incBase.searchParams.set('empresa', qs.get('empresa'));
    if (qs.get('project')) incBase.searchParams.set('project', qs.get('project'));
    if (qs.get('driveFolderName')) incBase.searchParams.set('driveFolderName', qs.get('driveFolderName'));

    const detailsHtml = expanded ? `
      <div style="margin-top:8px;padding-top:8px;border-top:1px solid #fcd34d;display:grid;gap:6px;max-height:220px;overflow:auto;">
        ${conditions.map(c => {
          const link = new URL(incBase.toString());
          link.searchParams.set('issueId', c.issueId);
          return `
            <div style="background:#fff;border:1px solid #fde68a;border-radius:8px;padding:8px;font-size:11px;color:#78350f;">
              <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
                <strong>${c.approverName} (${c.roleLabel})</strong>
                <a href="${link.toString()}" target="_blank" style="color:#b45309;font-weight:700;text-decoration:none;">${c.issueCode} →</a>
              </div>
              <div style="white-space:pre-wrap;line-height:1.4;color:#451a03;">${c.note.replace(/</g, '&lt;')}</div>
            </div>`;
        }).join('')}
      </div>` : '';

    el.innerHTML = `
      <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:12px;padding:9px 12px;box-shadow:0 10px 25px rgba(245,158,11,0.22);color:#78350f;font-size:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <span style="font-size:14px;line-height:1;">⚠</span>
            <strong style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.03em;">Aprobado con condiciones (${conditions.length})</strong>
            <span style="font-size:10.5px;color:#92400e;">· ${conditions[0].transmittalId} (${conditions[0].revision})</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button type="button" id="nora-cond-toggle" style="border:1px solid #f59e0b;background:#fef3c7;color:#92400e;border-radius:6px;padding:2px 8px;font-size:10.5px;font-weight:700;cursor:pointer;">${expanded ? 'Ocultar' : 'Ver condiciones'}</button>
            <button type="button" id="nora-cond-close" title="Cerrar aviso" style="border:0;background:transparent;color:#b45309;font-size:16px;font-weight:700;line-height:1;cursor:pointer;padding:0 2px;">×</button>
          </div>
        </div>
        ${detailsHtml}
      </div>`;

    const tgl = el.querySelector('#nora-cond-toggle');
    if (tgl) tgl.onclick = () => { expanded = !expanded; renderBanner(fileName, conditions); };
    const cls = el.querySelector('#nora-cond-close');
    if (cls) cls.onclick = () => { dismissedForFile[fileName] = true; el.remove(); };
  };

  const checkFile = async (fileName) => {
    const clean = String(fileName || '').trim();
    if (!clean) return;
    if (clean === lastMatchedFile && document.getElementById('nora-cond-warning-banner')) return;
    lastMatchedFile = clean;
    expanded = false;
    const approvals = await loadApprovals();
    const conds = getOpenConditionsForFile(clean, approvals);
    renderBanner(clean, conds);
  };

  const extractFileFromElement = (el) => {
    if (!el) return '';
    const txt = (el.textContent || '').trim();
    const m = txt.match(/([^\n\r]+?\.(?:pdf|dwg|dxf|ifc|rvt|frag))/i);
    return m ? m[1].trim() : '';
  };

  document.addEventListener('click', (ev) => {
    const target = ev.target && ev.target.closest && ev.target.closest('button, li, [role="button"], .cursor-pointer, div');
    if (!target) return;
    const f = extractFileFromElement(target);
    if (f && f.length < 180) {
      checkFile(f);
    }
  }, true);

  window.addEventListener('DOMContentLoaded', () => {
    const urlFile = qs.get('file');
    if (urlFile) checkFile(decodeURIComponent(urlFile));
  });
})();
