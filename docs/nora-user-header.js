/**
 * nora-user-header.js - Componente Unificado de Usuario y Representación
 * Muestra el avatar con inicial, nombre del usuario, indicador de empresa representada
 * y menú desplegable de sesión activa con opción de cambiar de empresa en el proyecto.
 */

(function () {
  'use strict';

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getQueryParam(name) {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get(name) || '';
    } catch (_) {
      return '';
    }
  }

  function getActiveUser() {
    try {
      return JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null');
    } catch (_) {
      return null;
    }
  }

  async function loadAllEmpresas() {
    if (Array.isArray(window.allEmpresasGlobal) && window.allEmpresasGlobal.length) {
      return window.allEmpresasGlobal;
    }
    try {
      const res = await fetch('empresas.json');
      if (res.ok) {
        const data = await res.json();
        window.allEmpresasGlobal = data;
        return data;
      }
    } catch (_) {}
    return [];
  }

  function getProjectRepCompany(projectSlug, projectId, userEmail) {
    const cleanEmail = String(userEmail || '').toLowerCase().trim();
    if (projectSlug) {
      const saved = localStorage.getItem(`project_rep_company_${projectSlug}_${cleanEmail}`);
      if (saved) return saved;
    }
    if (projectId) {
      const saved = localStorage.getItem(`project_rep_company_${projectId}_${cleanEmail}`);
      if (saved) return saved;
    }
    return '';
  }

  function saveProjectRepCompany(projectSlug, projectId, userEmail, companyName) {
    const cleanEmail = String(userEmail || '').toLowerCase().trim();
    if (projectSlug) {
      localStorage.setItem(`project_rep_company_${projectSlug}_${cleanEmail}`, companyName);
    }
    if (projectId) {
      localStorage.setItem(`project_rep_company_${projectId}_${cleanEmail}`, companyName);
    }
  }

  function ensureModalExists(userCompanies, currentRep, onSave) {
    let modal = document.getElementById('rep-company-modal-global');
    if (modal) {
      modal.remove();
    }

    modal = document.createElement('div');
    modal.id = 'rep-company-modal-global';
    modal.className = 'fixed inset-0 z-[10000] hidden items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-200';
    modal.style.zIndex = '10000';

    modal.innerHTML = `
      <div class="relative w-full max-w-md bg-white dark:bg-zinc-900 rounded-3xl shadow-2xl border border-zinc-200/80 dark:border-zinc-800 p-6 space-y-5 animate-in zoom-in-95 duration-200 text-left">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <span class="material-symbols-outlined text-2xl">domain</span>
          </div>
          <div>
            <h3 class="text-base font-black text-slate-900 dark:text-white leading-tight">¿Qué Empresa Representas?</h3>
            <p class="text-xs text-slate-500 dark:text-slate-400">Selecciona con qué empresa interactúas en este proyecto:</p>
          </div>
        </div>

        <div id="rep-company-options-list-global" class="space-y-2 max-h-60 overflow-y-auto pr-1">
          <!-- Opciones dinámicas -->
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <button type="button" id="rep-modal-cancel-btn" class="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors">Cancelar</button>
          <button type="button" id="rep-modal-save-btn" class="px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-black text-white dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-100 text-xs font-black uppercase tracking-wider shadow-lg transition-all">Guardar Representación</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const optionsContainer = document.getElementById('rep-company-options-list-global');
    optionsContainer.innerHTML = '';

    let selectedCompany = currentRep || (userCompanies[0] ? userCompanies[0].name : '');

    userCompanies.forEach(comp => {
      const isSelected = comp.name.toLowerCase() === selectedCompany.toLowerCase();
      const item = document.createElement('label');
      item.className = `flex items-center justify-between p-3.5 rounded-2xl border cursor-pointer transition-all ${
        isSelected
          ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/20 text-indigo-900 dark:text-indigo-200'
          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 text-slate-700 dark:text-slate-300'
      }`;
      item.innerHTML = `
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-xs font-bold uppercase text-zinc-600 dark:text-zinc-400">
            ${escapeHtml((comp.code || comp.name.substring(0, 2)).toUpperCase())}
          </div>
          <span class="text-xs font-bold">${escapeHtml(comp.name)}</span>
        </div>
        <input type="radio" name="rep-company-radio-global" value="${escapeHtml(comp.name)}" ${isSelected ? 'checked' : ''} class="w-4 h-4 text-indigo-600 border-zinc-300 dark:border-zinc-700 focus:ring-indigo-500">
      `;

      item.querySelector('input').addEventListener('change', (e) => {
        selectedCompany = e.target.value;
        optionsContainer.querySelectorAll('label').forEach(lbl => {
          lbl.classList.remove('border-indigo-600', 'bg-indigo-50/50', 'dark:bg-indigo-950/20', 'text-indigo-900', 'dark:text-indigo-200');
          lbl.classList.add('border-zinc-200', 'dark:border-zinc-800', 'text-slate-700', 'dark:text-slate-300');
        });
        item.classList.remove('border-zinc-200', 'dark:border-zinc-800', 'text-slate-700', 'dark:text-slate-300');
        item.classList.add('border-indigo-600', 'bg-indigo-50/50', 'dark:bg-indigo-950/20', 'text-indigo-900', 'dark:text-indigo-200');
      });

      optionsContainer.appendChild(item);
    });

    document.getElementById('rep-modal-cancel-btn').addEventListener('click', () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    });

    document.getElementById('rep-modal-save-btn').addEventListener('click', () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      if (typeof onSave === 'function') {
        onSave(selectedCompany);
      }
    });

    return modal;
  }

  async function renderUserHeader(targetContainer) {
    if (!targetContainer) return;

    const userAccount = getActiveUser();
    if (!userAccount) {
      targetContainer.classList.add('hidden');
      return;
    }

    const userName = userAccount.name || userAccount.nombre || userAccount.username || 'Usuario';
    const userEmail = userAccount.email || userAccount.username || '';
    const userInitial = (userName.trim()[0] || 'U').toUpperCase();
    let userPhotoUrl = userAccount.picture || '';
    if (!userPhotoUrl && userEmail) {
      try {
        const cachedSig = JSON.parse(localStorage.getItem('nora_user_sig_v1_' + userEmail.toLowerCase().trim()) || 'null');
        if (cachedSig && (cachedSig.photoDataUrl || cachedSig.photoUrl)) {
          userPhotoUrl = cachedSig.photoDataUrl || cachedSig.photoUrl;
        }
      } catch (_) {}
    }

    const empParamVal = getQueryParam('empresa');
    const projectSlug = getQueryParam('project');

    // Determinar empresa de representación
    const allEmpresas = await loadAllEmpresas();
    const cleanEmail = userEmail.toLowerCase().trim();

    // Empresas a las que pertenece el usuario
    const userCompanies = (Array.isArray(allEmpresas) ? allEmpresas : []).filter(c => {
      const inAdmins = Array.isArray(c.admins) && c.admins.some(a => String(a).toLowerCase().trim() === cleanEmail);
      const inMembers = Array.isArray(c.members) && c.members.some(m => String(m.email || m.username || '').toLowerCase().trim() === cleanEmail);
      return inAdmins || inMembers;
    });

    let currentRep = getProjectRepCompany(projectSlug, '', cleanEmail);

    if (!currentRep) {
      const isUserCompany = (nameOrId) => {
        if (!nameOrId) return false;
        const norm = String(nameOrId).toLowerCase().trim();
        return userCompanies.some(c =>
          (c.id && String(c.id).toLowerCase().trim() === norm) ||
          (c.name && String(c.name).toLowerCase().trim() === norm)
        );
      };
      if (userAccount.empresaRepresentada && isUserCompany(userAccount.empresaRepresentada)) {
        currentRep = userAccount.empresaRepresentada;
      } else if (empParamVal) {
        const found = userCompanies.find(e => e.id === empParamVal || (e.name && e.name.toLowerCase() === empParamVal.toLowerCase()));
        if (found) currentRep = found.name;
      } else if ((userAccount.empresaUsuario || userAccount.empresa) && isUserCompany(userAccount.empresaUsuario || userAccount.empresa)) {
        currentRep = userAccount.empresaUsuario || userAccount.empresa;
      } else if (userCompanies.length > 0) {
        currentRep = userCompanies[0].name;
      }
    }

    targetContainer.classList.remove('hidden');
    targetContainer.className = 'relative flex items-center gap-2';
    targetContainer.innerHTML = `
      <div id="nora-header-user-btn" class="flex items-center gap-2 bg-white/90 dark:bg-zinc-800/90 border border-slate-200/90 dark:border-zinc-700/80 rounded-full py-1 px-3 shadow-sm hover:shadow transition-all cursor-pointer select-none">
        <div class="w-6 h-6 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 flex items-center justify-center text-[10px] font-black uppercase shadow-inner shrink-0 overflow-hidden">
          ${userPhotoUrl ? `<img src="${escapeHtml(userPhotoUrl)}" alt="${escapeHtml(userName)}" class="w-full h-full object-cover" onerror="this.remove();" />` : escapeHtml(userInitial)}
        </div>
        <div class="flex flex-col text-left">
          <span class="text-xs font-bold text-slate-800 dark:text-white leading-tight truncate max-w-[140px] sm:max-w-[180px]">${escapeHtml(userName)}</span>
          <span class="text-[9px] font-bold text-zinc-500 dark:text-zinc-400 flex items-center gap-1 truncate max-w-[140px] sm:max-w-[180px]">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
            <span id="nora-header-rep-badge">${escapeHtml(currentRep || 'Representación')}</span>
          </span>
        </div>
        <span class="material-symbols-outlined text-[16px] text-zinc-400 dark:text-zinc-500 ml-0.5">expand_more</span>
      </div>

      <!-- Dropdown Menú de Usuario -->
      <div id="nora-header-dropdown-menu" class="hidden absolute right-0 top-full mt-2 w-72 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl p-3 z-[9999] animate-in fade-in zoom-in-95 duration-150 text-left" style="z-index: 9999;">
        <div class="px-2.5 py-2 border-b border-zinc-100 dark:border-zinc-800">
          <p class="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Sesión Activa</p>
          <p class="text-xs font-bold text-zinc-900 dark:text-white truncate">${escapeHtml(userName)}</p>
          <p class="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">${escapeHtml(userEmail)}</p>
        </div>

        <!-- Empresa que representa -->
        <div class="p-2.5 my-2 bg-zinc-50 dark:bg-zinc-800/60 rounded-xl border border-zinc-200/60 dark:border-zinc-700/60 space-y-1">
          <div class="flex items-center justify-between">
            <span class="text-[9px] font-black uppercase tracking-wider text-zinc-400">En este proyecto:</span>
            ${userCompanies.length > 1 ? '<button id="nora-btn-change-rep" type="button" class="text-[9px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline">Cambiar</button>' : ''}
          </div>
          <p class="text-xs font-extrabold text-zinc-800 dark:text-zinc-100 flex items-center gap-1.5 truncate">
            <span class="material-symbols-outlined text-[14px] text-emerald-500 shrink-0">domain</span>
            <span id="nora-dropdown-rep-badge">${escapeHtml(currentRep || 'Sin definir')}</span>
          </p>
        </div>

        <div class="pt-1 flex flex-col gap-1">
          <a href="${window.location.pathname.includes('/INCIDENCIAS') || window.location.pathname.includes('/VSR_') ? '../perfil.html' : 'perfil.html'}${empParamVal ? `?empresa=${encodeURIComponent(empParamVal)}` : ''}${projectSlug ? `&project=${encodeURIComponent(projectSlug)}` : ''}" class="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors">
            <span class="material-symbols-outlined text-[16px] text-zinc-400">badge</span>
            <span>Mi Perfil de Usuario</span>
          </a>
          <button id="nora-btn-logout" type="button" class="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors text-left w-full">
            <span class="material-symbols-outlined text-[16px]">logout</span>
            <span>Cerrar sesión</span>
          </button>
        </div>
      </div>
    `;

    const userBtn = document.getElementById('nora-header-user-btn');
    const dropdown = document.getElementById('nora-header-dropdown-menu');
    const changeRepBtn = document.getElementById('nora-btn-change-rep');
    const logoutBtn = document.getElementById('nora-btn-logout');

    if (userBtn && dropdown) {
      userBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdown.classList.toggle('hidden');
      });

      document.addEventListener('click', (e) => {
        if (!targetContainer.contains(e.target)) {
          dropdown.classList.add('hidden');
        }
      });
    }

    if (changeRepBtn) {
      changeRepBtn.addEventListener('click', () => {
        dropdown.classList.add('hidden');
        const modal = ensureModalExists(userCompanies, currentRep, (newRep) => {
          currentRep = newRep;
          saveProjectRepCompany(projectSlug, '', cleanEmail, newRep);
          const badge1 = document.getElementById('nora-header-rep-badge');
          const badge2 = document.getElementById('nora-dropdown-rep-badge');
          if (badge1) badge1.textContent = newRep;
          if (badge2) badge2.textContent = newRep;
        });
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        sessionStorage.removeItem('userAccount');
        localStorage.removeItem('userAccount');
        window.location.reload();
      });
    }
  }

  window.NoraUserHeader = {
    init: function (containerSelector) {
      let target = null;
      if (containerSelector) {
        target = typeof containerSelector === 'string' ? document.querySelector(containerSelector) : containerSelector;
      }
      if (!target) {
        target = document.getElementById('auth-container') ||
                 document.getElementById('user-header-container') ||
                 document.getElementById('user-role-badge') ||
                 document.querySelector('.nora-user-header-slot');
      }
      if (target) {
        renderUserHeader(target);
      }
    }
  };

  // Auto-inicialización si el elemento estándar existe
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.NoraUserHeader.init());
  } else {
    window.NoraUserHeader.init();
  }

  // Notificación de solicitudes pendientes para Administradores de Empresa (Campana arriba a la derecha)
  async function checkPendingCompanyRequests() {
    try {
      const ua = JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null');
      const email = (ua && (ua.username || ua.email) ? String(ua.username || ua.email) : '').toLowerCase().trim();
      if (!email) return;

      const res = await fetch('empresas.json?t=' + Date.now());
      if (!res.ok) return;
      const empresas = await res.json();
      if (!Array.isArray(empresas)) return;

      const adminCompanies = empresas.filter(c =>
        !c.deleted &&
        Array.isArray(c.admins) &&
        c.admins.some(a => String(a).toLowerCase().trim() === email) &&
        Array.isArray(c.pendingMembers) &&
        c.pendingMembers.length > 0
      );

      document.getElementById('nora-pending-join-toast')?.remove();
      document.getElementById('nora-bell-wrapper')?.remove();

      let pendingApprovals = [];
      try {
        const up = new URLSearchParams(window.location.search);
        const empP = up.get('empresa');
        const projP = up.get('project');
        if (empP && projP && window.NoraDriveStore && typeof window.NoraDriveStore.getJson === 'function') {
          const appKey = `nora_approvals_${empP}_${projP}`.replace(/[^a-zA-Z0-9_-]/g, '_');
          const appList = await window.NoraDriveStore.getJson(`config-${appKey}.json`, { force: true }).catch(() => []);
          if (Array.isArray(appList)) {
            pendingApprovals = appList.filter(a => a && a.status !== 'APROBADO_LIDER' && a.status !== 'APROBADO_PUBLICADO');
          }
        }
        if (pendingApprovals.length === 0 && window.NoraDriveStore && typeof window.NoraDriveStore.getJson === 'function') {
          const centralList = await window.NoraDriveStore.getJson('config-notificaciones-aprobaciones.json', { force: true }).catch(() => []);
          if (Array.isArray(centralList)) {
            const isSuper = String(ua.rol || ua.role || ua.tipo || '').toLowerCase().includes('super');
            const myCompanyIds = new Set((companies || []).filter(c => {
              if (isSuper) return true;
              const inAdmins = Array.isArray(c.admins) && c.admins.some(a => String(a || '').toLowerCase().trim() === email);
              const inMembers = Array.isArray(c.members) && c.members.some(m => String((m && (m.email || m)) || '').toLowerCase().trim() === email);
              return inAdmins || inMembers;
            }).map(c => c.id));
            pendingApprovals = centralList.filter(a => a && a.status !== 'APROBADO_LIDER' && a.status !== 'APROBADO_PUBLICADO' && (isSuper || !a.empresa || myCompanyIds.has(a.empresa)));
          }
        }
        if (pendingApprovals.length === 0) {
          const globalList = JSON.parse(localStorage.getItem('nora_global_pending_approvals_v1') || '[]') || [];
          if (Array.isArray(globalList)) {
            pendingApprovals = globalList.filter(a => a && a.status !== 'APROBADO_LIDER' && a.status !== 'APROBADO_PUBLICADO');
          }
        }
      } catch (e) {}

      const totalPending = adminCompanies.reduce((acc, c) => acc + c.pendingMembers.length, 0) + pendingApprovals.length;
      const seenKey = 'nora_seen_notifs_' + email;
      let seenIds = [];
      try { seenIds = JSON.parse(localStorage.getItem(seenKey) || '[]') || []; } catch (e) {}
      const currentNotifIds = [
        ...adminCompanies.flatMap(c => c.pendingMembers.map(pm => 'join_' + c.id + '_' + pm.email)),
        ...pendingApprovals.map(pa => 'app_' + pa.id + '_' + pa.status)
      ];
      const unreadCount = currentNotifIds.filter(id => !seenIds.includes(id)).length;

      const bellWrapper = document.createElement('div');
      bellWrapper.id = 'nora-bell-wrapper';
      const headerTarget = document.getElementById('auth-container') ||
                           document.getElementById('user-header-container') ||
                           document.getElementById('user-role-badge') ||
                           document.querySelector('.nora-user-header-slot');
      const headerRow = headerTarget ? headerTarget.parentElement : null;

      if (headerRow) {
        bellWrapper.style.cssText = 'position:relative;display:inline-flex;align-items:center;z-index:9998;font-family:Inter,sans-serif;flex-shrink:0;';
      } else {
        bellWrapper.style.cssText = 'position:fixed;top:14px;right:18px;z-index:9998;font-family:Inter,sans-serif;';
      }

      const itemsHtml = totalPending > 0
        ? adminCompanies.map(c => c.pendingMembers.map(pm => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid #f1f5f9;">
              <div style="min-width:0;">
                <div style="font-size:12px;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pm.name || pm.email}</div>
                <div style="font-size:11px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pm.email} • ${c.name}</div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;">
                <button onclick="window._noraHandleJoinRequest('${c.id}','${pm.email}',true)" style="background:#10b981;color:#fff;border:none;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">Aceptar</button>
                <button onclick="window._noraHandleJoinRequest('${c.id}','${pm.email}',false)" style="background:#f1f5f9;color:#475569;border:none;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">Rechazar</button>
              </div>
            </div>
          `).join('')).join('')
        : '<div style="padding:10px 0;font-size:12px;color:#94a3b8;text-align:center;">Sin solicitudes pendientes</div>';

      bellWrapper.innerHTML = `
        <button type="button" onclick="const dd=document.getElementById('nora-bell-dropdown'); dd.style.display = dd.style.display === 'block' ? 'none' : 'block'; const b=document.getElementById('nora-bell-badge'); if(b) b.style.display='none'; try{localStorage.setItem('${seenKey}', JSON.stringify(${JSON.stringify(currentNotifIds).replace(/"/g, '&quot;')}));}catch(e){}"
          style="position:relative;width:36px;height:36px;border-radius:9999px;background:#fff;border:1px solid #e2e8f0;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,0.08);" title="Notificaciones">
          <span class="material-symbols-outlined" style="font-size:20px;color:#334155;">notifications</span>
          ${unreadCount > 0 ? `<span id="nora-bell-badge" style="position:absolute;top:-4px;right:-4px;min-width:18px;height:18px;padding:0 4px;border-radius:9999px;background:#dc2626;color:#fff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;">${unreadCount}</span>` : ''}
        </button>
        <div id="nora-bell-dropdown" style="display:none;position:absolute;top:44px;right:0;width:340px;max-width:90vw;background:#fff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 20px 25px -5px rgba(0,0,0,0.12);padding:14px;">
          <div style="font-size:11px;font-weight:800;color:#0f172a;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">Solicitudes de ingreso</div>
          ${itemsHtml}
          ${pendingApprovals.length > 0 ? `
            <div style="font-size:11px;font-weight:800;color:#0f172a;text-transform:uppercase;letter-spacing:0.04em;margin:10px 0 6px;padding-top:8px;border-top:1px solid #e2e8f0;">Aprobaciones a Compartido</div>
            ${pendingApprovals.map(pa => {
              const up = new URLSearchParams(window.location.search);
              const targetUrl = pa.uploadSearch ? `upload.html${pa.uploadSearch}` : (pa._uploadSearch ? `upload.html${pa._uploadSearch}` : `upload.html?empresa=${encodeURIComponent(up.get('empresa') || '')}&project=${encodeURIComponent(up.get('project') || '')}&openApprovals=1`);
              return `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid #f1f5f9;">
                <div style="min-width:0;">
                  <div style="font-size:12px;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pa.authorName || 'Publicación'} (${(pa.files || []).length} arch.)</div>
                  <div style="font-size:11px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pa.description || ''}</div>
                </div>
                <a href="${targetUrl}" style="background:#2563eb;color:#fff;text-decoration:none;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;flex-shrink:0;">Revisar</a>
              </div>`;
            }).join('')}
          ` : ''}
        </div>
      `;
      if (headerRow) {
        headerRow.appendChild(bellWrapper);
      } else {
        document.body.appendChild(bellWrapper);
      }
    } catch (e) {}
  }

  window._noraHandleJoinRequest = async function(companyId, reqEmail, accept) {
    document.getElementById('nora-pending-join-toast')?.remove();
    const dd = document.getElementById('nora-bell-dropdown');
    if (dd) dd.style.display = 'none';
    try {
      const list = window.NoraDriveStore
        ? await window.NoraDriveStore.getJson('empresas.json', { force: true })
        : await (await fetch('empresas.json?t=' + Date.now())).json();
      if (!Array.isArray(list)) return;

      const comp = list.find(c => c.id === companyId);
      if (!comp) return;
      const cleanReq = String(reqEmail || '').toLowerCase().trim();
      const reqObj = (comp.pendingMembers || []).find(p => String(p.email || '').toLowerCase().trim() === cleanReq);
      const reqName = (reqObj && reqObj.name) ? reqObj.name : cleanReq.split('@')[0];
      comp.pendingMembers = (comp.pendingMembers || []).filter(p => String(p.email || '').toLowerCase().trim() !== cleanReq);
      if (accept) {
        if (!Array.isArray(comp.members)) comp.members = [];
        const alreadyMember = comp.members.some(m => (typeof m === 'string' ? m : m?.email || '').toLowerCase().trim() === cleanReq);
        if (!alreadyMember) {
          comp.members.push({
            name: reqName,
            email: cleanReq,
            role: 'MIEMBRO',
            empresaUsuario: comp.name,
            especialidad: '',
            cargo: ''
          });
        }
      }
      if (window.NoraDriveStore) {
        await window.NoraDriveStore.saveJson('empresas.json', list);
        if (accept && typeof window.NoraDriveStore.postAction === 'function') {
          window.NoraDriveStore.postAction({
            action: 'saveUser',
            email: cleanReq,
            nombre: reqName,
            rol: 'MIEMBRO',
            empresa: comp.name,
            estado: 'APROBADO'
          }).catch(() => {});
        }
      }
      checkPendingCompanyRequests();
    } catch (e) {
      alert('Error procesando solicitud: ' + (e?.message || e));
    }
  };

  async function enforceProfileOnboarding() {
    try {
      const path = (window.location.pathname || '').toLowerCase();
      if (path.includes('inse.html') || path.includes('index.html')) return;

      const ua = JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null');
      const email = (ua && (ua.username || ua.email) ? String(ua.username || ua.email) : '').toLowerCase().trim();
      if (!email) return;

      // Fuente de verdad: flags guardados por NoraSignature (hasPhoto / hasSignature / picture)
      let hasPhoto = Boolean(ua.hasPhoto || ua.picture || ua.photo || ua.avatar);
      let hasSignature = Boolean(ua.hasSignature || ua.signature || ua.firma || ua.signatureDataUrl || ua.signatureUrl);
      let verified = hasPhoto && hasSignature;

      // Si algún dato parece faltar, confirmarlo contra el registro real (local + Drive) antes de mostrar nada
      if (!verified) {
        try {
          if (!window.NoraSignature) {
            await new Promise((resolve) => {
              const s = document.createElement('script');
              s.src = 'nora-user-signature.js';
              s.onload = resolve;
              s.onerror = resolve;
              document.head.appendChild(s);
            });
          }
          if (window.NoraSignature && typeof window.NoraSignature.loadUserIdentity === 'function') {
            const rec = await window.NoraSignature.loadUserIdentity(email);
            if (rec) {
              hasPhoto = hasPhoto || Boolean(rec.photoDataUrl || rec.photoUrl);
              hasSignature = hasSignature || Boolean(rec.signatureDataUrl || rec.signatureUrl);
            }
            verified = true;
          }
        } catch (e) {
          // No se pudo verificar: no molestar al usuario con un banner falso
          return;
        }
        if (!verified) return;
      }

      const rawCompany = ua.company || ua.companyName || ua.empresa || '';
      let hasCompany = Boolean(rawCompany && String(rawCompany).trim() && String(rawCompany).trim().toLowerCase() !== 'sin empresa asignada');

      if (!hasCompany) {
        try {
          const empresas = (window.NoraDriveStore && window.NoraDriveStore.getJson)
            ? await window.NoraDriveStore.getJson('empresas.json')
            : await (await fetch('empresas.json?t=' + Date.now())).json();
          if (Array.isArray(empresas)) {
            hasCompany = empresas.some(c => !c.deleted && (
              (Array.isArray(c.admins) && c.admins.some(a => String((a && a.email) || a || '').toLowerCase().trim() === email)) ||
              (Array.isArray(c.members) && c.members.some(m => String((m && m.email) || m || '').toLowerCase().trim() === email)) ||
              (Array.isArray(c.pendingMembers) && c.pendingMembers.some(p => String((p && p.email) || p || '').toLowerCase().trim() === email))
            ));
          }
        } catch (e) {
          return;
        }
      }

      const missing = [];
      if (!hasPhoto) missing.push('Foto de perfil');
      if (!hasSignature) missing.push('Firma digital');
      if (!hasCompany) missing.push('Empresa');

      const existingBanner = document.getElementById('nora-mandatory-profile-banner');
      if (missing.length === 0) {
        if (existingBanner) existingBanner.remove();
        return;
      }
      if (missing.length > 0 && !path.includes('perfil.html')) {
        let banner = document.getElementById('nora-mandatory-profile-banner');
        if (!banner) {
          banner = document.createElement('div');
          banner.id = 'nora-mandatory-profile-banner';
          banner.style.cssText = 'position:sticky;top:0;left:0;right:0;z-index:99999;background:#dc2626;color:#ffffff;padding:10px 16px;font-family:Inter,sans-serif;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:12px;box-shadow:0 4px 12px rgba(220,38,38,0.35);';
          banner.innerHTML = `
            <span>⚠️ Perfil incompleto. Debes registrar: ${missing.join(', ')}.</span>
            <a href="perfil.html" style="background:#ffffff;color:#dc2626;padding:4px 12px;border-radius:8px;text-decoration:none;font-weight:800;font-size:11px;text-transform:uppercase;">Completar Perfil</a>
          `;
          document.body.prepend(banner);
        }
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      checkPendingCompanyRequests();
      setTimeout(enforceProfileOnboarding, 2500);
    });
  } else {
    checkPendingCompanyRequests();
    setTimeout(enforceProfileOnboarding, 2500);
  }

})();
