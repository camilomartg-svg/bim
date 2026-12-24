// =========================================================================
// GESTOR DE EQUIPOS DEL PROYECTO (ESTÁNDAR ISO 19650-2) - NORA CDE
// =========================================================================

(function () {
  'use strict';

  // --- ESTADO GLOBAL ---
  let companyId = '';
  let projectSlug = '';
  let currentCompany = null;
  let configUrl = '';
  let fullConfig = { portal: { name: 'nora CDE' }, projects: [] };
  let activeProject = null;
  
  let currentUser = null;
  let userRoleType = 'VIEWER'; // 'SUPER_ADMIN' | 'COMPANY_ADMIN' | 'PROJECT_ADMIN' | 'DELIVERY_LEAD' | 'MEMBER' | 'VIEWER'
  let canManageProjectAdmins = false;
  let canManageProjectStructure = false;
  let canCreateDeliveryTeams = false;
  let canCreateReceiverTeams = false;
  let canManageDeliveryTeams = false;
  let canManageReceiverTeams = false;

  let allDirectoryUsers = [];
  let allCompaniesList = [];

  // --- ESTADO DEL DIAGRAMA (ZOOM, PAN Y VISTAS) ---
  let diagramViewMode = 'radial'; // 'radial' | 'cards'
  let selectedNode = { type: 'project', id: null };
  let zoomScale = 1.0;
  const MIN_ZOOM = 0.3;
  const MAX_ZOOM = 3.0;
  const ZOOM_STEP = 0.1;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let startX = 0;
  let startY = 0;

  const GOOGLE_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec';

  // --- SELECCIÓN DE ELEMENTOS DOM ---
  const el = {
    backBtn: document.getElementById('back-btn'),
    breadcrumbEmpresa: document.getElementById('breadcrumb-empresa'),
    breadcrumbProyecto: document.getElementById('breadcrumb-proyecto'),
    userRoleBadge: document.getElementById('user-role-badge'),
    userDisplayName: document.getElementById('user-display-name'),
    userDisplayRole: document.getElementById('user-display-role'),
    themeToggle: document.getElementById('theme-toggle'),
    saveBtn: document.getElementById('save-btn'),
    githubTokenBtn: document.getElementById('github-token-btn'),
    githubPatInput: document.getElementById('github-pat-input'),
    
    // Metrics
    metricTotalMembers: document.getElementById('metric-total-members'),
    metricProjectAdmins: document.getElementById('metric-project-admins'),
    metricDeliveryTeams: document.getElementById('metric-delivery-teams'),
    metricTaskTeams: document.getElementById('metric-task-teams'),

    // Governance banner
    governanceTitle: document.getElementById('governance-title'),
    governanceDesc: document.getElementById('governance-desc'),
    userPermissionPill: document.getElementById('user-permission-pill'),

    // Diagram stage
    diagramDeliveryClusters: document.getElementById('diagram-delivery-clusters'),
    diagramAdminName: document.getElementById('diagram-admin-name'),
    diagramAdminCount: document.getElementById('diagram-admin-count'),
    isoDiagramCanvas: document.getElementById('iso-diagram-canvas'),
    isoDiagramSvg: document.getElementById('iso-diagram-svg'),
    isoDiagramNodes: document.getElementById('iso-diagram-nodes'),
    diagramTooltip: document.getElementById('diagram-tooltip'),
    isoDiagramRadialView: document.getElementById('iso-diagram-radial-view'),
    isoDiagramCardView: document.getElementById('iso-diagram-card-view'),
    isoDiagramViewportWrapper: document.getElementById('iso-diagram-viewport-wrapper'),
    diagramRadialControls: document.getElementById('diagram-radial-controls'),

    // Tab panels & containers
    projectAdminsContainer: document.getElementById('project-admins-container'),
    adminActionControls: document.getElementById('admin-action-controls'),
    deliveryTeamsContainer: document.getElementById('delivery-teams-container'),
    deliveryActionControls: document.getElementById('delivery-action-controls'),
    receiverTeamsContainer: document.getElementById('receiver-teams-container'),
    receiverActionControls: document.getElementById('receiver-action-controls'),
    taskTeamsContainer: document.getElementById('task-teams-container'),
    taskActionControls: document.getElementById('task-action-controls'),
    
    // Directory
    directorySearchInput: document.getElementById('directory-search-input'),
    directoryRoleFilter: document.getElementById('directory-role-filter'),
    directoryTableBody: document.getElementById('directory-table-body'),
    addMemberBtn: document.getElementById('add-member-btn'),
    exportExcelBtn: document.getElementById('export-excel-btn'),

    // Toast
    toastBanner: document.getElementById('toast-banner'),
    toastIcon: document.getElementById('toast-icon'),
    toastMessage: document.getElementById('toast-message')
  };

  // --- HELPERS DE USUARIOS Y EMPRESAS ---
  function getUserRegisteredCompany(email) {
    if (!email) return 'Sin Empresa';
    const clean = email.toLowerCase().trim();

    // 0. Si el usuario tiene una empresa que representa específicamente en este proyecto:
    const repCompany = activeProject?.iso19650?.memberCompanies?.[clean] ||
                       activeProject?.memberCompanies?.[clean] ||
                       localStorage.getItem(`project_rep_company_${projectSlug}_${clean}`) ||
                       localStorage.getItem(`project_rep_company_${activeProject?.id}_${clean}`);
    if (repCompany) return repCompany;

    // 1. Revisar si pertenece como MIEMBRO o ADMINISTRADOR a otra empresa en allCompaniesList
    if (Array.isArray(allCompaniesList)) {
      for (const comp of allCompaniesList) {
        if (comp.deleted) continue;
        if (Array.isArray(comp.members)) {
          const found = comp.members.find(m => m.email && m.email.toLowerCase().trim() === clean && m.role !== 'INVITADO');
          if (found && found.empresaUsuario && found.empresaUsuario.trim()) return found.empresaUsuario.trim();
          if (found && comp.name) return comp.name.trim();
        }
        if (Array.isArray(comp.admins) && comp.admins.some(a => a.toLowerCase().trim() === clean)) {
          return comp.name.trim();
        }
      }
    }

    const companyMembers = Array.isArray(currentCompany?.members) ? currentCompany.members : [];
    const curCompMember = companyMembers.find(cm => cm.email && cm.email.toLowerCase().trim() === clean);
    if (curCompMember) {
      if (curCompMember.empresaUsuario && curCompMember.empresaUsuario.trim()) return curCompMember.empresaUsuario.trim();
      if (curCompMember.role === 'ADMINISTRADOR_EMPRESA' || curCompMember.role === 'MIEMBRO') return currentCompany?.name || 'Empresa';
    }

    if (Array.isArray(allCompaniesList)) {
      for (const comp of allCompaniesList) {
        if (comp.deleted) continue;
        if (Array.isArray(comp.members)) {
          const found = comp.members.find(m => m.email && m.email.toLowerCase().trim() === clean);
          if (found && found.empresaUsuario && found.empresaUsuario.trim()) return found.empresaUsuario.trim();
        }
      }
    }
    return 'Sin Empresa';
  }

  function getUserRegisteredName(email) {
    if (!email) return '';
    const clean = email.toLowerCase().trim();

    // 1. Si es el usuario actual en sesión, usar directamente currentUser.name
    const currentEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    if (clean === currentEmail && currentUser?.name && currentUser.name.trim() && currentUser.name.trim().toLowerCase() !== 'nuevo usuario' && currentUser.name.trim().toLowerCase() !== clean) {
      return currentUser.name.trim();
    }

    // 2. Revisar si en localStorage / sessionStorage userAccount tiene name para este correo
    try {
      const sessionAcc = JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null');
      if (sessionAcc && (sessionAcc.username || sessionAcc.email || '').toLowerCase().trim() === clean && sessionAcc.name && sessionAcc.name.trim() && sessionAcc.name.trim().toLowerCase() !== 'nuevo usuario' && sessionAcc.name.trim().toLowerCase() !== clean) {
        return sessionAcc.name.trim();
      }
    } catch (e) {}

    // 3. Revisar en allDirectoryUsers
    if (Array.isArray(allDirectoryUsers)) {
      const dirUser = allDirectoryUsers.find(du => du.email && du.email.toLowerCase().trim() === clean);
      const dName = dirUser?.nombre || dirUser?.name || dirUser?.Nombre;
      if (dName && dName.trim() && dName.trim().toLowerCase() !== 'nuevo usuario' && dName.trim().toLowerCase() !== clean) {
        return dName.trim();
      }
    }

    // 4. Revisar en miembros de la empresa actual
    const companyMembers = Array.isArray(currentCompany?.members) ? currentCompany.members : [];
    const curCompMember = companyMembers.find(cm => cm.email && cm.email.toLowerCase().trim() === clean);
    const cmName = curCompMember?.name || curCompMember?.nombre;
    if (cmName && cmName.trim() && cmName.trim().toLowerCase() !== 'nuevo usuario' && cmName.trim().toLowerCase() !== clean) {
      return cmName.trim();
    }

    // 5. Revisar en todas las empresas
    if (Array.isArray(allCompaniesList)) {
      for (const comp of allCompaniesList) {
        if (comp.deleted) continue;
        if (Array.isArray(comp.members)) {
          const found = comp.members.find(m => m.email && m.email.toLowerCase().trim() === clean);
          const fName = found?.name || found?.nombre;
          if (fName && fName.trim() && fName.trim().toLowerCase() !== 'nuevo usuario' && fName.trim().toLowerCase() !== clean) {
            return fName.trim();
          }
        }
      }
    }

    // 6. Super Administrador principal conocido
    if (clean === 'imagina3ddesign@gmail.com') {
      return 'Camilo Martinez';
    }

    return clean.split('@')[0];
  }

  function getUserMetadata(email) {
    const clean = (email || '').toLowerCase().trim();
    const name = getUserRegisteredName(clean);
    const company = getUserRegisteredCompany(clean);
    
    // Directory details
    const dirUser = Array.isArray(allDirectoryUsers) ? allDirectoryUsers.find(du => du.email && du.email.toLowerCase().trim() === clean) : null;
    const compMember = Array.isArray(currentCompany?.members) ? currentCompany.members.find(m => m.email && m.email.toLowerCase().trim() === clean) : null;

    const cargo = compMember?.cargo || dirUser?.cargo || dirUser?.especialidad || 'Participante';
    const especialidad = dirUser?.especialidad || compMember?.especialidad || '';

    return { email: clean, name, company, cargo, especialidad };
  }

  // --- NOTIFICACIONES TOAST ---
  window.showToast = function (message, type = 'info') {
    if (!el.toastBanner || !el.toastMessage) return;
    el.toastMessage.textContent = message;
    el.toastBanner.className = 'fixed bottom-6 right-6 z-50 rounded-2xl p-4 shadow-xl flex items-start gap-3 transition-all duration-300 transform translate-y-0 opacity-100 max-w-md w-full border';
    
    if (type === 'success') {
      el.toastBanner.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/90', 'dark:text-emerald-200', 'dark:border-emerald-800');
      if (el.toastIcon) el.toastIcon.textContent = 'check_circle';
    } else if (type === 'error') {
      el.toastBanner.classList.add('bg-rose-50', 'text-rose-800', 'border-rose-200', 'dark:bg-rose-950/90', 'dark:text-rose-200', 'dark:border-rose-800');
      if (el.toastIcon) el.toastIcon.textContent = 'error';
    } else {
      el.toastBanner.classList.add('bg-blue-50', 'text-blue-800', 'border-blue-200', 'dark:bg-slate-900/90', 'dark:text-blue-200', 'dark:border-slate-800');
      if (el.toastIcon) el.toastIcon.textContent = 'info';
    }

    setTimeout(window.hideToast, 4500);
  };

  window.hideToast = function () {
    if (!el.toastBanner) return;
    el.toastBanner.className = 'fixed bottom-6 right-6 z-50 transform translate-y-20 opacity-0 transition-all duration-300 max-w-md w-full rounded-2xl p-4 shadow-xl flex items-start gap-3';
  };

  // --- TEMA CLARO / OSCURO ---
  function applyTheme(theme) {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
      if (el.themeToggle) el.themeToggle.querySelector('.material-symbols-outlined').textContent = 'light_mode';
    } else {
      document.documentElement.classList.remove('dark');
      if (el.themeToggle) el.themeToggle.querySelector('.material-symbols-outlined').textContent = 'dark_mode';
    }
  }

  const savedTheme = localStorage.getItem('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(savedTheme);
  if (el.themeToggle) {
    el.themeToggle.addEventListener('click', () => {
      const nextTheme = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
      localStorage.setItem('theme', nextTheme);
      applyTheme(nextTheme);
    });
  }

  // --- NAVEGACIÓN ENTRE TABS ---
  window.switchTab = function (targetTab) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const tabId = btn.getAttribute('data-tab');
      const isDelivery = (tabId === 'delivery' || tabId === 'tasks');
      const isReceiver = (tabId === 'receiver' || tabId === 'receiver-tasks');

      btn.classList.remove(
        'active', 'bg-slate-900', 'text-white', 'dark:bg-white', 'dark:text-slate-900', 'shadow-sm',
        'bg-purple-600', 'hover:bg-purple-700', 'ring-1', 'ring-purple-500',
        'bg-amber-600', 'hover:bg-amber-700', 'ring-1', 'ring-amber-500'
      );

      if (tabId === targetTab) {
        btn.classList.add('active', 'text-white', 'shadow-sm');
        if (isDelivery) {
          btn.classList.add('bg-purple-600', 'hover:bg-purple-700', 'ring-1', 'ring-purple-500');
        } else if (isReceiver) {
          btn.classList.add('bg-amber-600', 'hover:bg-amber-700', 'ring-1', 'ring-amber-500');
        } else {
          btn.classList.add('bg-slate-900', 'dark:bg-white', 'dark:text-slate-900');
        }
      } else {
        if (isDelivery) {
          btn.className = 'tab-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all text-purple-700 dark:text-purple-300 bg-purple-50/60 dark:bg-purple-950/30 hover:bg-purple-100 dark:hover:bg-purple-900/50 border border-purple-200 dark:border-purple-800 whitespace-nowrap';
        } else if (isReceiver) {
          btn.className = 'tab-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all text-amber-700 dark:text-amber-300 bg-amber-50/60 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/50 border border-amber-200 dark:border-amber-800 whitespace-nowrap';
        } else {
          btn.className = 'tab-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap';
        }
      }
    });

    document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.add('hidden'));
    const activePanel = document.getElementById(`tab-content-${targetTab}`);
    if (activePanel) activePanel.classList.remove('hidden');
  };

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab');
      window.switchTab(target);
    });
  });

  // --- MODALES (OPEN / CLOSE) ---
  window.openModal = function (modalId) {
    const m = document.getElementById(modalId);
    if (m) m.classList.remove('hidden');
  };

  window.closeModal = function (modalId) {
    const m = document.getElementById(modalId);
    if (m) m.classList.add('hidden');
  };

  // --- EVALUACIÓN DE ROLES Y PERMISOS ISO 19650 ---
  function evaluatePermissions() {
    currentUser = JSON.parse(sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount') || 'null');
    const email = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();

    const superAdmins = ['imagina3ddesign@gmail.com', 'mcmartinezg@unal.edu.co'];
    const isSuperAdmin = superAdmins.includes(email) || currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'SUPER_ADMINISTRADOR';

    const companyAdmins = Array.isArray(currentCompany?.admins) ? currentCompany.admins.map(a => a.toLowerCase().trim()) : [];
    const memberMatch = Array.isArray(currentCompany?.members) ? currentCompany.members.find(m => m.email && m.email.toLowerCase().trim() === email) : null;
    const isMemberAdmin = memberMatch && (memberMatch.role === 'ADMINISTRADOR_EMPRESA' || memberMatch.role === 'ADMINISTRADOR');

    const isCompanyAdmin = isSuperAdmin || companyAdmins.includes(email) || isMemberAdmin || (currentUser?.adminEmpresaId && currentUser?.adminEmpresaId === companyId && (currentUser?.role === 'ADMINISTRADOR_EMPRESA' || currentUser?.role === 'SUPER_ADMINISTRADOR' || currentUser?.role === 'SUPER_ADMIN'));

    const projectAdmins = Array.isArray(activeProject?.iso19650?.projectAdmins)
      ? activeProject.iso19650.projectAdmins.map(a => a.toLowerCase().trim())
      : [];
    const isProjectAdmin = isCompanyAdmin || projectAdmins.includes(email);

    // Is Principal Lead in Delivery vs Specific Delivery Team Leader
    const deliveryLeadEmail = (activeProject?.iso19650?.liderEquipoEntrega || '').toLowerCase().trim();
    const isPrincipalDeliveryLead = (email && email === deliveryLeadEmail);
    const myDeliveryTeams = (activeProject?.iso19650?.deliveryTeams || []).filter(dt => (dt.leadEmail || '').toLowerCase().trim() === email);
    const isSpecificDeliveryTeamLead = myDeliveryTeams.length > 0;

    // Is Principal Lead in Obra / Receiver vs Specific Receiver Team Leader
    const obraDirectorEmail = (activeProject?.iso19650?.directorDeObra || '').toLowerCase().trim();
    const isPrincipalObraLead = (email && email === obraDirectorEmail);
    const myReceiverTeams = (activeProject?.iso19650?.receiverTeams || []).filter(rt => (rt.leadEmail || '').toLowerCase().trim() === email);
    const isSpecificReceiverTeamLead = myReceiverTeams.length > 0;

    // Check project member
    const isMember = (activeProject?.members || []).map(m => m.toLowerCase().trim()).includes(email);

    if (isSuperAdmin) userRoleType = 'SUPER_ADMIN';
    else if (isCompanyAdmin) userRoleType = 'COMPANY_ADMIN';
    else if (isProjectAdmin) userRoleType = 'PROJECT_ADMIN';
    else if (isPrincipalDeliveryLead) userRoleType = 'DELIVERY_LEAD';
    else if (isPrincipalObraLead) userRoleType = 'OBRA_LEAD';
    else if (isSpecificDeliveryTeamLead) userRoleType = 'TEAM_LEAD_DELIVERY';
    else if (isSpecificReceiverTeamLead) userRoleType = 'TEAM_LEAD_RECEIVER';
    else if (isMember) userRoleType = 'MEMBER';
    else userRoleType = 'VIEWER';

    // Governance capabilities
    // 1. Admin Proyecto: Nombrado por Empresa o Super Admin
    canManageProjectAdmins = isSuperAdmin || isCompanyAdmin;
    // 2. Líderes de Entrega y Obra: Nombrados por Admin Proyecto, Empresa o Super Admin
    canManageProjectStructure = isSuperAdmin || isCompanyAdmin || isProjectAdmin;
    // 3. Crear equipos de entrega: solo Admin Proyecto hacia arriba o Líder Principal de Entrega
    canCreateDeliveryTeams = canManageProjectStructure || isPrincipalDeliveryLead;
    // 4. Crear equipos receptores: solo Admin Proyecto hacia arriba o Líder Principal de Obra
    canCreateReceiverTeams = canManageProjectStructure || isPrincipalObraLead;

    // Compatibility aliases
    canManageDeliveryTeams = canCreateDeliveryTeams;
    canManageReceiverTeams = canCreateReceiverTeams;

    // Update UI headers & badges
    const registeredName = getUserRegisteredName(email);
    const displayName = (currentUser?.name && currentUser.name.trim() && currentUser.name.trim().toLowerCase() !== 'nuevo usuario' && currentUser.name.trim().toLowerCase() !== email.toLowerCase())
      ? currentUser.name.trim()
      : (registeredName || email || 'Invitado');
    if (el.userDisplayName) el.userDisplayName.textContent = displayName;
    if (el.userDisplayRole) {
      if (isSuperAdmin) el.userDisplayRole.textContent = 'Super Administrador';
      else if (isCompanyAdmin) el.userDisplayRole.textContent = 'Admin Empresa';
      else if (isProjectAdmin) el.userDisplayRole.textContent = 'Admin Proyecto (Adjudicador A)';
      else if (isPrincipalDeliveryLead) el.userDisplayRole.textContent = 'Líder Entrega (Principal B)';
      else if (isPrincipalObraLead) el.userDisplayRole.textContent = 'Líder Obra (Receptor D)';
      else if (isSpecificDeliveryTeamLead) el.userDisplayRole.textContent = `Líder de Equipo (${myDeliveryTeams[0]?.name || 'Entrega'})`;
      else if (isSpecificReceiverTeamLead) el.userDisplayRole.textContent = `Líder de Equipo (${myReceiverTeams[0]?.name || 'Receptor'})`;
      else if (isMember) el.userDisplayRole.textContent = 'Miembro Proyecto';
      else el.userDisplayRole.textContent = 'Visitante / Lector';
    }

    if (el.userPermissionPill) {
      if (canManageProjectAdmins) {
        el.userPermissionPill.textContent = 'CONTROL TOTAL (EMPRESA)';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
      } else if (canManageProjectStructure) {
        el.userPermissionPill.textContent = 'ADMIN PROYECTO (ADJUDICADOR)';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-sky-500/20 text-sky-300 border border-sky-500/30';
      } else if (isPrincipalDeliveryLead) {
        el.userPermissionPill.textContent = 'LÍDER ENTREGA (ADJUDICATARIO)';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-indigo-500/20 text-indigo-300 border border-indigo-500/30';
      } else if (isPrincipalObraLead) {
        el.userPermissionPill.textContent = 'LÍDER OBRA (RECEPTOR)';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-amber-500/20 text-amber-300 border border-amber-500/30';
      } else if (isSpecificDeliveryTeamLead) {
        el.userPermissionPill.textContent = 'LÍDER EQUIPO ENTREGA';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-purple-500/20 text-purple-300 border border-purple-500/30';
      } else if (isSpecificReceiverTeamLead) {
        el.userPermissionPill.textContent = 'LÍDER EQUIPO RECEPTOR';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-amber-500/20 text-amber-300 border border-amber-500/30';
      } else {
        el.userPermissionPill.textContent = 'MODO LECTURA';
        el.userPermissionPill.className = 'shrink-0 px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest bg-white/10 text-slate-300 border border-white/10';
      }
    }
    // Toggle Action Controls visibility
    const btnDesignateProjAdmin = document.getElementById('btn-designate-project-admin');
    const btnDesignateDeliveryLead = document.getElementById('btn-designate-delivery-leader');
    const btnDesignateObraDirector = document.getElementById('btn-designate-obra-director');
    if (btnDesignateProjAdmin) btnDesignateProjAdmin.style.display = canManageProjectAdmins ? 'inline-flex' : 'none';
    if (btnDesignateDeliveryLead) btnDesignateDeliveryLead.style.display = canManageProjectStructure ? 'inline-flex' : 'none';
    if (btnDesignateObraDirector) btnDesignateObraDirector.style.display = canManageProjectStructure ? 'inline-flex' : 'none';

    if (el.adminActionControls) el.adminActionControls.style.display = (canManageProjectAdmins || canManageProjectStructure) ? 'flex' : 'none';
    if (el.deliveryActionControls) el.deliveryActionControls.style.display = canCreateDeliveryTeams ? 'flex' : 'none';
    if (el.receiverActionControls) el.receiverActionControls.style.display = canCreateReceiverTeams ? 'flex' : 'none';
    if (el.taskActionControls) el.taskActionControls.style.display = (canCreateDeliveryTeams || isSpecificDeliveryTeamLead) ? 'flex' : 'none';
    const addTeamBtn = document.getElementById('add-team-btn');
    if (addTeamBtn) addTeamBtn.style.display = (canCreateDeliveryTeams || isSpecificDeliveryTeamLead) ? 'flex' : 'none';
    const newTeamNameInput = document.getElementById('new-team-name');
    if (newTeamNameInput) newTeamNameInput.style.display = (canCreateDeliveryTeams || isSpecificDeliveryTeamLead) ? 'block' : 'none';
    const btnCreateReceiverTaskTeam = document.getElementById('btn-create-receiver-task-team');
    if (btnCreateReceiverTaskTeam) btnCreateReceiverTaskTeam.style.display = (canCreateReceiverTeams || isSpecificReceiverTeamLead) ? 'flex' : 'none';
    if (el.addMemberBtn) el.addMemberBtn.style.display = canManageProjectStructure ? 'inline-flex' : 'none';
    if (el.saveBtn) el.saveBtn.style.display = (canManageProjectStructure || isPrincipalDeliveryLead || isPrincipalObraLead || isSpecificDeliveryTeamLead || isSpecificReceiverTeamLead) ? 'inline-flex' : 'none';
  }

  // --- OBTENER CONJUNTO DE USUARIOS CON ROLES SUPERIORES (A EXCLUIR DE TAREAS) ---
  // Excluye: Súper Admin, Admin Empresa, Admin Proyecto (A), Líder Entrega (B), Líder Obra/Receptor (D), y Líderes de Equipo (dt.leadEmail, rt.leadEmail)
  function getExcludedHigherRoleSet() {
    const set = new Set();

    // 1. Super Administradores
    const superAdmins = ['imagina3ddesign@gmail.com', 'mcmartinezg@unal.edu.co'];
    superAdmins.forEach(e => set.add(e.toLowerCase().trim()));
    if (currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'SUPER_ADMINISTRADOR') {
      const myEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
      if (myEmail) set.add(myEmail);
    }
    if (Array.isArray(allDirectoryUsers)) {
      allDirectoryUsers.forEach(u => {
        if (u.email && (u.rol === 'SUPER_ADMINISTRADOR' || u.rol === 'SUPER_ADMIN')) {
          set.add(u.email.toLowerCase().trim());
        }
      });
    }

    // 2. Administradores de Empresa
    if (Array.isArray(currentCompany?.admins)) {
      currentCompany.admins.forEach(a => a && set.add(a.toLowerCase().trim()));
    }
    if (Array.isArray(currentCompany?.members)) {
      currentCompany.members.forEach(m => {
        if (m.email && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR')) {
          set.add(m.email.toLowerCase().trim());
        }
      });
    }

    // 3. Administradores de Proyecto (Rol A)
    if (Array.isArray(activeProject?.iso19650?.projectAdmins)) {
      activeProject.iso19650.projectAdmins.forEach(a => a && set.add(a.toLowerCase().trim()));
    }

    // 4. Líderes Globales (Rol B Líder Entrega, Rol D Líder Obra/Receptor)
    if (activeProject?.iso19650?.liderEquipoEntrega) {
      set.add(activeProject.iso19650.liderEquipoEntrega.toLowerCase().trim());
    }
    if (activeProject?.iso19650?.directorDeObra) {
      set.add(activeProject.iso19650.directorDeObra.toLowerCase().trim());
    }

    // 5. Líderes de Equipo (Entrega y Receptor)
    if (Array.isArray(activeProject?.iso19650?.deliveryTeams)) {
      activeProject.iso19650.deliveryTeams.forEach(dt => {
        if (dt.leadEmail) set.add(dt.leadEmail.toLowerCase().trim());
      });
    }
    if (Array.isArray(activeProject?.iso19650?.receiverTeams)) {
      activeProject.iso19650.receiverTeams.forEach(rt => {
        if (rt.leadEmail) set.add(rt.leadEmail.toLowerCase().trim());
      });
    }

    return set;
  }

  // --- INICIALIZACIÓN DE LA ESTRUCTURA ISO 19650 ---
  function normalizeProjectIsoStructure() {
    if (!activeProject) return;

    // Purgar estrictamente: solo miembros pertenecientes a la empresa actual pueden ser miembros autorizados del proyecto
    if (activeProject && currentCompany) {
      const compValidEmails = new Set();
      if (Array.isArray(currentCompany.members)) {
        currentCompany.members.forEach(m => {
          if (m && m.email) compValidEmails.add(String(m.email).toLowerCase().trim());
        });
      }
      if (Array.isArray(currentCompany.admins)) {
        currentCompany.admins.forEach(a => {
          if (a) compValidEmails.add(String(a).toLowerCase().trim());
        });
      }

      if (compValidEmails.size > 0 && Array.isArray(activeProject.members)) {
        const initialCount = activeProject.members.length;
        activeProject.members = activeProject.members.filter(pm => {
          const email = (typeof pm === 'string' ? pm : pm?.email || '').toLowerCase().trim();
          return compValidEmails.has(email);
        });

        // Depurar también de los equipos ISO
        if (activeProject.iso19650) {
          if (Array.isArray(activeProject.iso19650.deliveryTeams)) {
            activeProject.iso19650.deliveryTeams.forEach(dt => {
              if (Array.isArray(dt.members)) {
                dt.members = dt.members.filter(m => compValidEmails.has(String(m).toLowerCase().trim()));
              }
              if (dt.leadEmail && !compValidEmails.has(dt.leadEmail.toLowerCase().trim())) {
                dt.leadEmail = '';
              }
            });
          }
          if (Array.isArray(activeProject.iso19650.receiverTeams)) {
            activeProject.iso19650.receiverTeams.forEach(rt => {
              if (Array.isArray(rt.members)) {
                rt.members = rt.members.filter(m => compValidEmails.has(String(m).toLowerCase().trim()));
              }
              if (rt.leadEmail && !compValidEmails.has(rt.leadEmail.toLowerCase().trim())) {
                rt.leadEmail = '';
              }
            });
          }
          if (activeProject.iso19650.liderEquipoEntrega && !compValidEmails.has(activeProject.iso19650.liderEquipoEntrega.toLowerCase().trim())) {
            activeProject.iso19650.liderEquipoEntrega = '';
          }
          if (activeProject.iso19650.directorDeObra && !compValidEmails.has(activeProject.iso19650.directorDeObra.toLowerCase().trim())) {
            activeProject.iso19650.directorDeObra = '';
          }
          if (Array.isArray(activeProject.iso19650.projectAdmins)) {
            activeProject.iso19650.projectAdmins = activeProject.iso19650.projectAdmins.filter(a => compValidEmails.has(String(a).toLowerCase().trim()));
          }
        }

        if (activeProject.members.length !== initialCount) {
          console.log('[ISO-19650] Depurados ' + (initialCount - activeProject.members.length) + ' miembros que no pertenecen a ' + currentCompany.name);
          setTimeout(() => { if (typeof saveProjectToDrive === 'function') saveProjectToDrive(true); }, 500);
        }
      }
    }

    if (!Array.isArray(activeProject.members)) {
      activeProject.members = [];
    }

    if (!activeProject.iso19650 || typeof activeProject.iso19650 !== 'object') {
      activeProject.iso19650 = {
        projectAdmins: [],
        liderEquipoEntrega: '',
        directorDeObra: '',
        deliveryTeams: [],
        receiverTeams: []
      };
    }

    if (!Array.isArray(activeProject.iso19650.projectAdmins)) {
      activeProject.iso19650.projectAdmins = [];
    }

    if (!activeProject.iso19650.liderEquipoEntrega) {
      activeProject.iso19650.liderEquipoEntrega = '';
    }

    if (!activeProject.iso19650.directorDeObra) {
      activeProject.iso19650.directorDeObra = '';
    }

    if (!Array.isArray(activeProject.iso19650.deliveryTeams)) {
      activeProject.iso19650.deliveryTeams = [];
    }

    if (!Array.isArray(activeProject.iso19650.receiverTeams)) {
      activeProject.iso19650.receiverTeams = [];
    }

    // Garantizar que la gobernanza no mantenga usuarios que ya no son miembros del proyecto
    const currentMemberSet = new Set(activeProject.members.map(m => (typeof m === 'string' ? m : m?.email || '').toLowerCase().trim()));
    if (activeProject.iso19650.liderEquipoEntrega && !currentMemberSet.has(activeProject.iso19650.liderEquipoEntrega.toLowerCase().trim())) {
      console.log('[ISO-19650] Limpiando liderEquipoEntrega que no está en miembros:', activeProject.iso19650.liderEquipoEntrega);
      activeProject.iso19650.liderEquipoEntrega = '';
    }
    if (activeProject.iso19650.directorDeObra && !currentMemberSet.has(activeProject.iso19650.directorDeObra.toLowerCase().trim())) {
      console.log('[ISO-19650] Limpiando directorDeObra que no está en miembros:', activeProject.iso19650.directorDeObra);
      activeProject.iso19650.directorDeObra = '';
    }
    if (Array.isArray(activeProject.iso19650.projectAdmins)) {
      activeProject.iso19650.projectAdmins = activeProject.iso19650.projectAdmins.filter(a => currentMemberSet.has(String(a).toLowerCase().trim()));
    }
    if (activeProject.iso19650.memberBranches) {
      for (const k of Object.keys(activeProject.iso19650.memberBranches)) {
        if (!currentMemberSet.has(k.toLowerCase().trim())) {
          delete activeProject.iso19650.memberBranches[k];
        }
      }
    }

    activeProject.iso19650.deliveryTeams.forEach(dt => {
      if (!Array.isArray(dt.taskTeams)) dt.taskTeams = [];
      if (!Array.isArray(dt.members)) dt.members = [];
    });

    activeProject.iso19650.receiverTeams.forEach(rt => {
      if (!Array.isArray(rt.taskTeams)) rt.taskTeams = [];
      if (!Array.isArray(rt.members)) rt.members = [];
    });

    const normalizeName = str => (str || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();

    // 1. Recopilar nombres de equipos de tarea (subdivisiones) existentes en equipos de entrega y receptores
    const allTaskTeamNames = new Set();
    activeProject.iso19650.deliveryTeams.forEach(dt => {
      (dt.taskTeams || []).forEach(tt => {
        if (tt && tt.name) allTaskTeamNames.add(normalizeName(tt.name));
      });
    });
    activeProject.iso19650.receiverTeams.forEach(rt => {
      (rt.taskTeams || []).forEach(tt => {
        if (tt && tt.name) allTaskTeamNames.add(normalizeName(tt.name));
      });
    });

    // 2. Podar equipos de entrega y recepción espurios creados por error a partir de subdivisiones/tareas
    let prunedSpuriousTeams = false;
    if (allTaskTeamNames.size > 0) {
      const origDelivLen = activeProject.iso19650.deliveryTeams.length;
      activeProject.iso19650.deliveryTeams = activeProject.iso19650.deliveryTeams.filter(dt => {
        const norm = normalizeName(dt.name || '');
        // Si el nombre coincide con un equipo de tarea existente y NO tiene subdivisiones propias, es un clon erróneo
        if (allTaskTeamNames.has(norm) && (!Array.isArray(dt.taskTeams) || dt.taskTeams.length === 0)) {
          console.warn(`[ISO19650] Podando equipo de entrega erróneo "${dt.name}" (es en realidad una subdivisión / equipo de tarea)`);
          return false;
        }
        return true;
      });
      if (activeProject.iso19650.deliveryTeams.length !== origDelivLen) prunedSpuriousTeams = true;

      const origRecLen = activeProject.iso19650.receiverTeams.length;
      activeProject.iso19650.receiverTeams = activeProject.iso19650.receiverTeams.filter(rt => {
        const norm = normalizeName(rt.name || '');
        if (allTaskTeamNames.has(norm) && (!Array.isArray(rt.taskTeams) || rt.taskTeams.length === 0)) {
          console.warn(`[ISO19650] Podando equipo receptor erróneo "${rt.name}" (es en realidad una subdivisión / equipo de tarea)`);
          return false;
        }
        return true;
      });
      if (activeProject.iso19650.receiverTeams.length !== origRecLen) prunedSpuriousTeams = true;
    }

    if (!activeProject.iso19650.memberBranches || typeof activeProject.iso19650.memberBranches !== 'object') {
      activeProject.iso19650.memberBranches = {};
    }
    (activeProject.iso19650.deliveryTeams || []).forEach(dt => {
      (dt.members || []).forEach(m => {
        const clean = (m || '').toLowerCase().trim();
        if (clean && !activeProject.iso19650.memberBranches[clean]) {
          activeProject.iso19650.memberBranches[clean] = 'delivery';
        }
      });
    });
    (activeProject.iso19650.receiverTeams || []).forEach(rt => {
      (rt.members || []).forEach(m => {
        const clean = (m || '').toLowerCase().trim();
        if (clean && !activeProject.iso19650.memberBranches[clean]) {
          activeProject.iso19650.memberBranches[clean] = 'receiver';
        }
      });
    });

    // Sincronizar/migrar desde activeProject.equiposDeTarea (ÚNICAMENTE si NO existen equipos de entrega en el proyecto)
    const hasDeliveryTeams = Array.isArray(activeProject.iso19650.deliveryTeams) && activeProject.iso19650.deliveryTeams.length > 0;
    if (!hasDeliveryTeams && Array.isArray(activeProject.equiposDeTarea) && activeProject.equiposDeTarea.length > 0) {
      activeProject.equiposDeTarea.forEach((t, idx) => {
        if (!t.name) return;
        const nameUpper = t.name.toUpperCase().trim();
        const tMembers = Array.isArray(t.members) ? t.members.map(m => m.toLowerCase().trim()) : [];

        const normTarget = normalizeName(nameUpper);
        let dt = activeProject.iso19650.deliveryTeams.find(d => normalizeName(d.name || '') === normTarget);
        if (!dt) {
          dt = {
            id: 'deliv-' + idx + '-' + Date.now(),
            name: t.name.trim(),
            leadEmail: tMembers[0] || '',
            description: 'Equipo de entrega asignado a la producción de información.',
            members: [...tMembers],
            taskTeams: []
          };
          activeProject.iso19650.deliveryTeams.push(dt);
        } else {
          tMembers.forEach(m => {
            if (!dt.members.map(dm => dm.toLowerCase().trim()).includes(m)) {
              dt.members.push(m);
            }
          });
          if (!dt.leadEmail && tMembers.length > 0) {
            dt.leadEmail = tMembers[0];
          }
        }

        tMembers.forEach(m => {
          if (!activeProject.members.map(pm => pm.toLowerCase().trim()).includes(m)) {
            activeProject.members.push(m);
          }
        });
      });
    }

    // Garantizar regla ISO 19650: una persona NO puede pertenecer a dos equipos simultáneamente
    let dedupedMembers = false;
    const deliveryTeamsList = activeProject.iso19650.deliveryTeams || [];
    const receiverTeamsList = activeProject.iso19650.receiverTeams || [];
    const memberBranchesMap = activeProject.iso19650.memberBranches || {};

    const allTeamEmails = new Set();
    deliveryTeamsList.forEach(dt => {
      if (dt.leadEmail) allTeamEmails.add(String(dt.leadEmail).toLowerCase().trim());
      (dt.members || []).forEach(m => m && allTeamEmails.add(String(m).toLowerCase().trim()));
      (dt.taskTeams || []).forEach(tt => (tt.members || []).forEach(m => m && allTeamEmails.add(String(m).toLowerCase().trim())));
    });
    receiverTeamsList.forEach(rt => {
      if (rt.leadEmail) allTeamEmails.add(String(rt.leadEmail).toLowerCase().trim());
      (rt.members || []).forEach(m => m && allTeamEmails.add(String(m).toLowerCase().trim()));
      (rt.taskTeams || []).forEach(tt => (tt.members || []).forEach(m => m && allTeamEmails.add(String(m).toLowerCase().trim())));
    });

    allTeamEmails.forEach(email => {
      const memberships = [];
      deliveryTeamsList.forEach((dt, idx) => {
        const isLead = (dt.leadEmail || '').toLowerCase().trim() === email;
        const isMem = (dt.members || []).some(m => (m || '').toLowerCase().trim() === email);
        const matchingTasks = (dt.taskTeams || []).filter(tt => (tt.members || []).some(m => (m || '').toLowerCase().trim() === email));
        if (isLead || isMem || matchingTasks.length > 0) {
          memberships.push({
            branch: 'delivery',
            team: dt,
            isLead,
            matchingTasks,
            order: idx
          });
        }
      });
      receiverTeamsList.forEach((rt, idx) => {
        const isLead = (rt.leadEmail || '').toLowerCase().trim() === email;
        const isMem = (rt.members || []).some(m => (m || '').toLowerCase().trim() === email);
        const matchingTasks = (rt.taskTeams || []).filter(tt => (tt.members || []).some(m => (m || '').toLowerCase().trim() === email));
        if (isLead || isMem || matchingTasks.length > 0) {
          memberships.push({
            branch: 'receiver',
            team: rt,
            isLead,
            matchingTasks,
            order: 1000 + idx
          });
        }
      });

      const hasMultiParent = memberships.length > 1;
      const hasMultiTask = memberships.some(ms => ms.matchingTasks.length > 1);
      if (!hasMultiParent && !hasMultiTask) return;

      dedupedMembers = true;
      const preferredBranch = memberBranchesMap[email];

      // Prioridad para elegir el equipo ganador:
      // 1. Rama asignada en Personal Proyecto (si coincide)
      // 2. Equipo donde es líder
      // 3. Equipo donde está asignado a un equipo de tarea activo
      // 4. Último equipo encontrado
      const sorted = [...memberships].sort((a, b) => {
        const aBranchMatch = preferredBranch ? (a.branch === preferredBranch ? 1 : 0) : 0;
        const bBranchMatch = preferredBranch ? (b.branch === preferredBranch ? 1 : 0) : 0;
        if (bBranchMatch !== aBranchMatch) return bBranchMatch - aBranchMatch;
        if ((b.isLead ? 1 : 0) !== (a.isLead ? 1 : 0)) return (b.isLead ? 1 : 0) - (a.isLead ? 1 : 0);
        const aHasTask = a.matchingTasks.length > 0 ? 1 : 0;
        const bHasTask = b.matchingTasks.length > 0 ? 1 : 0;
        if (bHasTask !== aHasTask) return bHasTask - aHasTask;
        return b.order - a.order;
      });

      const winner = sorted[0];
      const keepTaskId = winner.matchingTasks.length > 0
        ? winner.matchingTasks[winner.matchingTasks.length - 1].id
        : undefined;

      if (winner.branch === 'delivery') {
        removeUserFromOtherTeams(email, {
          deliveryTeamId: winner.team.id,
          deliveryTaskId: keepTaskId
        });
      } else {
        removeUserFromOtherTeams(email, {
          receiverTeamId: winner.team.id,
          receiverTaskId: keepTaskId
        });
      }
    });

    // Normalizar miembros de equipos de tarea (asegurando que solo permanezcan miembros válidos de su equipo padre sin sobrescribir asignaciones)
    (activeProject.iso19650.deliveryTeams || []).forEach(dt => {
      const dtMembersSet = new Set((dt.members || []).map(m => m.toLowerCase().trim()));
      (dt.taskTeams || []).forEach(tt => {
        if (!Array.isArray(tt.members)) tt.members = [];
        tt.members = tt.members.filter(m => dtMembersSet.has((m || '').toLowerCase().trim()));
      });
    });

    (activeProject.iso19650.receiverTeams || []).forEach(rt => {
      const rtMembersSet = new Set((rt.members || []).map(m => m.toLowerCase().trim()));
      (rt.taskTeams || []).forEach(tt => {
        if (!Array.isArray(tt.members)) tt.members = [];
        tt.members = tt.members.filter(m => rtMembersSet.has((m || '').toLowerCase().trim()));
      });
    });

    if (prunedSpuriousTeams || dedupedMembers) {
      if (dedupedMembers) syncBackToEquiposDeTarea();
      setTimeout(() => {
        saveProjectToDrive(true);
        syncTeams();
      }, 500);
    }
  }

  // Helper central: garantiza exclusividad de equipo (al cambiar a alguien de equipo, sale del equipo anterior)
  function removeUserFromOtherTeams(email, keep = {}) {
    if (!activeProject || !activeProject.iso19650) return [];
    const cleanEmail = String(email || '').toLowerCase().trim();
    if (!cleanEmail) return [];

    const removedFrom = [];
    const keepDeliveryId = keep.deliveryTeamId || null;
    const keepReceiverId = keep.receiverTeamId || null;
    const hasKeepDeliveryTask = Object.prototype.hasOwnProperty.call(keep, 'deliveryTaskId') && keep.deliveryTaskId !== undefined;
    const hasKeepReceiverTask = Object.prototype.hasOwnProperty.call(keep, 'receiverTaskId') && keep.receiverTaskId !== undefined;

    (activeProject.iso19650.deliveryTeams || []).forEach(dt => {
      if (dt.id !== keepDeliveryId) {
        let wasHere = false;
        if (Array.isArray(dt.members)) {
          const before = dt.members.length;
          dt.members = dt.members.filter(m => String(m || '').toLowerCase().trim() !== cleanEmail);
          if (dt.members.length !== before) wasHere = true;
        }
        if ((dt.leadEmail || '').toLowerCase().trim() === cleanEmail) {
          dt.leadEmail = '';
          wasHere = true;
        }
        (dt.taskTeams || []).forEach(tt => {
          if (Array.isArray(tt.members)) {
            const before = tt.members.length;
            tt.members = tt.members.filter(m => String(m || '').toLowerCase().trim() !== cleanEmail);
            if (tt.members.length !== before) wasHere = true;
          }
        });
        if (wasHere && dt.name) removedFrom.push(dt.name);
      } else if (hasKeepDeliveryTask) {
        (dt.taskTeams || []).forEach(tt => {
          if (tt.id !== keep.deliveryTaskId && Array.isArray(tt.members)) {
            const before = tt.members.length;
            tt.members = tt.members.filter(m => String(m || '').toLowerCase().trim() !== cleanEmail);
            if (tt.members.length !== before && tt.name) removedFrom.push(tt.name);
          }
        });
      }
    });

    (activeProject.iso19650.receiverTeams || []).forEach(rt => {
      if (rt.id !== keepReceiverId) {
        let wasHere = false;
        if (Array.isArray(rt.members)) {
          const before = rt.members.length;
          rt.members = rt.members.filter(m => String(m || '').toLowerCase().trim() !== cleanEmail);
          if (rt.members.length !== before) wasHere = true;
        }
        if ((rt.leadEmail || '').toLowerCase().trim() === cleanEmail) {
          rt.leadEmail = '';
          wasHere = true;
        }
        (rt.taskTeams || []).forEach(tt => {
          if (Array.isArray(tt.members)) {
            const before = tt.members.length;
            tt.members = tt.members.filter(m => String(m || '').toLowerCase().trim() !== cleanEmail);
            if (tt.members.length !== before) wasHere = true;
          }
        });
        if (wasHere && rt.name) removedFrom.push(rt.name);
      } else if (hasKeepReceiverTask) {
        (rt.taskTeams || []).forEach(tt => {
          if (tt.id !== keep.receiverTaskId && Array.isArray(tt.members)) {
            const before = tt.members.length;
            tt.members = tt.members.filter(m => String(m || '').toLowerCase().trim() !== cleanEmail);
            if (tt.members.length !== before && tt.name) removedFrom.push(tt.name);
          }
        });
      }
    });

    return removedFrom;
  }

  // Mantener equiposDeTarea como reflejo ordenado de las subdivisiones y equipos de entrega
  function syncBackToEquiposDeTarea() {
    if (!activeProject) return;
    if (!activeProject.iso19650 || !Array.isArray(activeProject.iso19650.deliveryTeams)) return;

    const allTasks = [];
    activeProject.iso19650.deliveryTeams.forEach(dt => {
      if (Array.isArray(dt.taskTeams) && dt.taskTeams.length > 0) {
        dt.taskTeams.forEach(tt => {
          allTasks.push({
            id: tt.id,
            name: (tt.name || '').trim(),
            discipline: tt.discipline || 'General',
            deliveryTeamId: dt.id,
            deliveryTeamName: dt.name || '',
            members: Array.isArray(tt.members) ? [...tt.members] : []
          });
        });
      } else {
        allTasks.push({
          id: dt.id,
          name: (dt.name || '').trim(),
          discipline: 'General',
          deliveryTeamId: dt.id,
          deliveryTeamName: dt.name || '',
          members: Array.isArray(dt.members) ? [...dt.members] : []
        });
      }
    });

    activeProject.equiposDeTarea = allTasks;
  }

  // --- CARGA DE DATOS ---
  async function init() {
    evaluatePermissions();

    const params = new URLSearchParams(window.location.search);
    companyId = params.get('empresa') || '';
    projectSlug = params.get('project') || '';

    // 1. Cargar Empresas
    let companies = [];
    try {
      const empRes = await fetch('empresas.json?t=' + Date.now());
      if (empRes.ok) {
        companies = await empRes.json();
        allCompaniesList = companies;
      }
    } catch (e) {
      console.warn('Error cargando empresas.json:', e);
    }

    if (!companyId && projectSlug) {
      for (const c of companies) {
        if (!c.deleted && c.configUrl) {
          try {
            const testRes = await fetch(c.configUrl + '?t=' + Date.now());
            if (testRes.ok) {
              const testConf = await testRes.json();
              if (testConf.projects && testConf.projects.some(p => p.slug === projectSlug)) {
                companyId = c.id;
                break;
              }
            }
          } catch (err) {}
        }
      }
      if (!companyId) {
        const firstActive = companies.find(c => !c.deleted) || companies[0];
        companyId = firstActive ? firstActive.id : 'empresa3';
      }
    }

    const cleanCompanyId = decodeURIComponent(companyId).trim();
    currentCompany = companies.find(c => 
      c.id === cleanCompanyId || 
      c.id === companyId || 
      (c.name && c.name.toLowerCase() === cleanCompanyId.toLowerCase())
    ) || { id: companyId || 'nora', name: 'Nora CDE', configUrl: 'portal-config.json' };
    configUrl = currentCompany.configUrl || 'portal-config.json';

    // 2. Breadcrumbs
    if (el.breadcrumbEmpresa) el.breadcrumbEmpresa.textContent = (currentCompany.name || 'EMPRESA').toUpperCase();
    if (el.backBtn) {
      el.backBtn.addEventListener('click', () => {
        const dest = `project-landing.html?project=${encodeURIComponent(projectSlug)}${companyId ? `&empresa=${encodeURIComponent(companyId)}` : ''}`;
        window.location.href = dest;
      });
    }

    // 3. Cargar Proyecto desde Google Drive (Sincronización en tiempo real sin bloqueo de GitHub)
    let loadedFromDrive = false;
    try {
      const driveQuery = new URLSearchParams({
        action: 'getProjectConfig',
        empresa: (currentCompany && currentCompany.name) || companyId || '',
        companyId: companyId || '',
        proyecto: projectSlug || '',
        projectName: (projectSlug ? projectSlug.replace(/[-_]/g, ' ') : '')
      });
      const driveCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const driveTimer = driveCtrl ? setTimeout(() => driveCtrl.abort(), 5000) : null;
      const driveRes = await fetch(`${GOOGLE_SCRIPT_URL}?${driveQuery.toString()}`, driveCtrl ? { signal: driveCtrl.signal } : undefined);
      if (driveTimer) clearTimeout(driveTimer);
      if (driveRes.ok) {
        const driveData = await driveRes.json();
        if (driveData && driveData.status === 'success' && driveData.data) {
          activeProject = driveData.data;
          loadedFromDrive = true;
          try {
            localStorage.setItem('activeProject', JSON.stringify(activeProject));
            sessionStorage.setItem('activeProject', JSON.stringify(activeProject));
            localStorage.setItem('cached_project_iso_data', JSON.stringify(activeProject));
          } catch (e) {}
          console.log('✅ Proyecto cargado exitosamente desde Google Drive:', activeProject.name);
        }
      }
    } catch (err) {
      console.warn('Consulta a Google Drive omitida o no disponible, usando repositorio:', err);
    }

    // 4. Cargar Portal Config (como base de respaldo)
    try {
      const confRes = await fetch(configUrl + '?t=' + Date.now());
      if (confRes.ok) {
        fullConfig = await confRes.json();
      }
    } catch (e) {
      console.warn('Error cargando portal config:', e);
    }

    if (!fullConfig || typeof fullConfig !== 'object') {
      fullConfig = { portal: { name: 'nora CDE' }, projects: [] };
    }
    if (!Array.isArray(fullConfig.projects)) fullConfig.projects = [];

    if (!loadedFromDrive || !activeProject) {
      activeProject = fullConfig.projects.find(p => p.slug === projectSlug) ||
                      fullConfig.projects.find(p => (p.slug && projectSlug && p.slug.toLowerCase() === projectSlug.toLowerCase())) ||
                      fullConfig.projects.find(p => (p.name && projectSlug && p.name.toLowerCase() === projectSlug.replace(/[-_]/g, ' ').toLowerCase()));
      if (!activeProject) {
        activeProject = {
          name: (projectSlug ? projectSlug.replace(/[-_]/g, ' ') : 'Proyecto').toUpperCase(),
          slug: projectSlug || 'nuevo-proyecto',
          members: [],
          iso19650: {
            projectAdmins: [],
            deliveryTeams: [],
            siteTeams: []
          }
        };
        fullConfig.projects.push(activeProject);
      }
      // Si se cargó desde archivo local/repo, respaldarlo en Drive automáticamente
      setTimeout(() => {
        saveProjectToDrive(true);
      }, 1200);
    } else {
      // Sincronizar activeProject en fullConfig en memoria
      const existingIdx = fullConfig.projects.findIndex(p => p.slug === activeProject.slug || (activeProject.name && p.name && p.name.toLowerCase() === activeProject.name.toLowerCase()));
      if (existingIdx !== -1) {
        fullConfig.projects[existingIdx] = activeProject;
      } else {
        fullConfig.projects.push(activeProject);
      }
    }

    if (el.breadcrumbProyecto) el.breadcrumbProyecto.textContent = (activeProject.name || projectSlug || 'PROYECTO').toUpperCase();

    normalizeProjectIsoStructure();
    evaluatePermissions();
    renderAllViews();
    setupDiagramInteractions();

    // 4 y 5. Cargar Directorio y Equipos de Tarea en paralelo en segundo plano sin bloquear el render inicial
    Promise.allSettled([
      (async () => {
        try {
          const dirRes = await fetch(GOOGLE_SCRIPT_URL);
          if (dirRes.ok) {
            allDirectoryUsers = await dirRes.json();
            const myEmail = (currentUser?.username || currentUser?.email || '').toLowerCase().trim();
            if (myEmail && Array.isArray(allDirectoryUsers)) {
              const myDir = allDirectoryUsers.find(du => du.email && du.email.toLowerCase().trim() === myEmail);
              const dirName = myDir?.nombre || myDir?.name || myDir?.Nombre;
              if (dirName && dirName.trim() && (!currentUser.name || currentUser.name === myEmail || currentUser.name.toLowerCase() === 'nuevo usuario')) {
                currentUser.name = dirName.trim();
                try {
                  const storageLoc = localStorage.getItem('userAccount') ? localStorage : sessionStorage;
                  storageLoc.setItem('userAccount', JSON.stringify(currentUser));
                } catch (e) {}
              }
            }
            evaluatePermissions();
            renderAllViews();
          }
        } catch (e) {
          console.warn('Directorio Nora no disponible:', e);
        }
      })(),
      (async () => {
        try {
          const teamsRes = await fetch(`${GOOGLE_SCRIPT_URL}?action=getTeams&empresa=${encodeURIComponent(companyId)}&proyecto=${encodeURIComponent(projectSlug)}&t=${Date.now()}`);
          if (teamsRes.ok) {
            const remoteTeams = await teamsRes.json();
            if (Array.isArray(remoteTeams) && remoteTeams.length > 0) {
              if (!Array.isArray(activeProject.equiposDeTarea)) {
                activeProject.equiposDeTarea = [];
              }
              remoteTeams.forEach(rt => {
                const existing = activeProject.equiposDeTarea.find(lt => lt.name.toUpperCase().trim() === rt.name.toUpperCase().trim());
                if (existing) {
                  const memberSet = new Set([...(existing.members || []), ...(rt.members || [])]);
                  existing.members = Array.from(memberSet);
                } else {
                  activeProject.equiposDeTarea.push({
                    name: rt.name.toUpperCase().trim(),
                    members: rt.members || []
                  });
                }
              });
              normalizeProjectIsoStructure();
              evaluatePermissions();
              renderAllViews();
            }
          }
        } catch (err) {
          console.warn('No se pudieron obtener equipos desde Google Sheets:', err);
        }
      })()
    ]);
  }

  // --- RENDERIZADO GENERAL ---
  function renderAllViews() {
    updateMetrics();
    renderDiagramStage();
    renderAuthorizedMembersTab();
    renderProjectAdminsTab();
    renderDeliveryTeamsTab();
    renderTeamsTab();
    renderReceiverTeamsTab();
    renderReceiverTasksTab();
    renderDirectoryTab();
  }

  // --- 1. MÉTRICAS ---
  function updateMetrics() {
    if (!activeProject) return;
    const totalMembers = (activeProject.members || []).length;
    const totalAdmins = (activeProject.iso19650?.projectAdmins || []).length;
    const totalDelivery = (activeProject.iso19650?.deliveryTeams || []).length;
    
    let totalTasks = Array.isArray(activeProject.equiposDeTarea) ? activeProject.equiposDeTarea.length : 0;
    if (totalTasks === 0 && Array.isArray(activeProject.iso19650?.deliveryTeams)) {
      activeProject.iso19650.deliveryTeams.forEach(dt => {
        totalTasks += (dt.taskTeams || []).length;
      });
    }

    if (el.metricTotalMembers) el.metricTotalMembers.textContent = totalMembers;
    if (el.metricProjectAdmins) el.metricProjectAdmins.textContent = totalAdmins;
    if (el.metricDeliveryTeams) el.metricDeliveryTeams.textContent = totalDelivery;
    if (el.metricTaskTeams) el.metricTaskTeams.textContent = totalTasks;
  }

  // --- 2. DIAGRAMA VISUAL INTERACTIVO ISO 19650 ---
  function renderDiagramStage() {
    if (!activeProject) return;

    const projectAdmins = activeProject.iso19650?.projectAdmins || [];
    if (el.diagramAdminCount) {
      el.diagramAdminCount.textContent = `${projectAdmins.length} ${projectAdmins.length === 1 ? 'Administrador designado' : 'Administradores designados'}`;
    }
    if (el.diagramAdminName) {
      if (projectAdmins.length === 0) {
        el.diagramAdminName.textContent = 'Sin Administrador Asignado';
      } else if (projectAdmins.length === 1) {
        el.diagramAdminName.textContent = getUserRegisteredName(projectAdmins[0]);
      } else {
        el.diagramAdminName.textContent = `${getUserRegisteredName(projectAdmins[0])} (+${projectAdmins.length - 1})`;
      }
    }

    // Toggle view elements in DOM
    if (diagramViewMode === 'cards') {
      if (el.isoDiagramRadialView) el.isoDiagramRadialView.classList.add('hidden');
      if (el.isoDiagramCardView) el.isoDiagramCardView.classList.remove('hidden');
      if (el.diagramRadialControls) el.diagramRadialControls.classList.add('hidden');

      // Update toolbar segmented button classes
      const btnRadial = document.getElementById('btn-view-radial');
      const btnCards = document.getElementById('btn-view-cards');
      if (btnRadial) {
        btnRadial.className = 'px-3 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
      }
      if (btnCards) {
        btnCards.className = 'px-3 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm';
      }

      renderCardViewStage();
      return;
    } else {
      if (el.isoDiagramRadialView) el.isoDiagramRadialView.classList.remove('hidden');
      if (el.isoDiagramCardView) el.isoDiagramCardView.classList.add('hidden');
      if (el.diagramRadialControls) el.diagramRadialControls.classList.remove('hidden');

      // Update toolbar segmented button classes
      const btnRadial = document.getElementById('btn-view-radial');
      const btnCards = document.getElementById('btn-view-cards');
      if (btnRadial) {
        btnRadial.className = 'px-3 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm';
      }
      if (btnCards) {
        btnCards.className = 'px-3 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';
      }
    }

    if (!el.isoDiagramNodes || !el.isoDiagramSvg) return;

    // Clear SVG canvas (preserving defs)
    const defs = el.isoDiagramSvg.querySelector('defs');
    el.isoDiagramSvg.innerHTML = '';
    if (defs) el.isoDiagramSvg.appendChild(defs);

    // Clear HTML nodes container
    el.isoDiagramNodes.innerHTML = '';

    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];
    const directorEmail = (activeProject.iso19650?.directorDeObra || '').toLowerCase().trim();

    // Dynamically calculate canvas size and spacing based on the number of teams to prevent overlapping
    const N_delivery = deliveryTeams.length;
    const R_dist_delivery = N_delivery <= 1 ? 180 : Math.max(180, 85 / Math.sin(Math.PI / N_delivery));

    const N_receiver = receiverTeams.length;
    const R_dist_receiver = N_receiver <= 1 ? 180 : Math.max(180, 85 / Math.sin(Math.PI / N_receiver));

    const centerX1 = R_dist_delivery + 195;
    const centerX2 = centerX1 + R_dist_delivery + R_dist_receiver + 290;
    const canvasWidth = centerX2 + R_dist_receiver + 195;

    const centerY = Math.max(400, Math.max(R_dist_delivery, R_dist_receiver) + 220);
    const canvasHeight = centerY * 2;

    const R_outer_delivery = R_dist_delivery + 80;
    const R_outer_receiver = R_dist_receiver + 80;

    // Apply dimensions to DOM wrapper and SVG
    if (el.isoDiagramViewportWrapper) {
      el.isoDiagramViewportWrapper.style.width = `${canvasWidth}px`;
      el.isoDiagramViewportWrapper.style.height = `${canvasHeight}px`;
    }
    if (el.isoDiagramSvg) {
      el.isoDiagramSvg.setAttribute('width', canvasWidth.toString());
      el.isoDiagramSvg.setAttribute('height', canvasHeight.toString());
      el.isoDiagramSvg.setAttribute('viewBox', `0 0 ${canvasWidth} ${canvasHeight}`);
    }

    function getShortName(fullName) {
      if (!fullName) return '';
      const clean = fullName.trim();
      if (clean.toLowerCase().startsWith('sin ')) {
        return 'Sin Asignar';
      }
      const parts = clean.split(/\s+/);
      if (parts.length === 1) return parts[0];
      return `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`;
    }

    // Helper: Draw offset double-headed arrow line in SVG
    function drawOffsetLine(x1, y1, x2, y2, offset1, offset2, color = '#94a3b8', isDashed = false) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist === 0) return;
      const ux = dx / dist;
      const uy = dy / dist;
      const sx = x1 + offset1 * ux;
      const sy = y1 + offset1 * uy;
      const ex = x2 - offset2 * ux;
      const ey = y2 - offset2 * uy;

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', sx);
      line.setAttribute('y1', sy);
      line.setAttribute('x2', ex);
      line.setAttribute('y2', ey);
      line.setAttribute('stroke', color);
      line.setAttribute('stroke-width', '1.5');
      if (isDashed) {
        line.setAttribute('stroke-dasharray', '3,3');
      }
      line.setAttribute('marker-end', 'url(#arrow-bi)');
      line.setAttribute('marker-start', 'url(#arrow-bi)');
      el.isoDiagramSvg.appendChild(line);
    }

    // Helper: Setup interactive tooltip
    function setupTooltip(element, getHtmlCallback) {
      element.addEventListener('mouseenter', (e) => {
        if (!el.diagramTooltip) return;
        el.diagramTooltip.innerHTML = getHtmlCallback();
        el.diagramTooltip.classList.remove('hidden');
        el.diagramTooltip.style.opacity = '1';
        positionTooltip(e);
      });

      element.addEventListener('mousemove', (e) => {
        positionTooltip(e);
      });

      element.addEventListener('mouseleave', () => {
        if (!el.diagramTooltip) return;
        el.diagramTooltip.classList.add('hidden');
        el.diagramTooltip.style.opacity = '0';
      });
    }

    function positionTooltip(e) {
      if (!el.diagramTooltip) return;
      const tooltipWidth = el.diagramTooltip.offsetWidth || 200;
      const tooltipHeight = el.diagramTooltip.offsetHeight || 120;

      let x = e.clientX + 15;
      let y = e.clientY + 15;

      if (x + tooltipWidth > window.innerWidth) {
        x = e.clientX - tooltipWidth - 15;
      }
      if (y + tooltipHeight > window.innerHeight) {
        y = e.clientY - tooltipHeight - 15;
      }

      el.diagramTooltip.style.left = `${x}px`;
      el.diagramTooltip.style.top = `${y}px`;
    }

    // 1. Draw Outer Circles for both sides
    // Left side: Delivery Teams outer circle
    const projectCircle1 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    projectCircle1.setAttribute('cx', centerX1);
    projectCircle1.setAttribute('cy', centerY);
    projectCircle1.setAttribute('r', R_outer_delivery.toString());
    projectCircle1.setAttribute('stroke', '#cbd5e1');
    projectCircle1.setAttribute('stroke-width', '2');
    projectCircle1.setAttribute('stroke-dasharray', '5,5');
    projectCircle1.setAttribute('fill', 'none');
    projectCircle1.setAttribute('class', 'dark:stroke-slate-700/60');
    el.isoDiagramSvg.appendChild(projectCircle1);

    // Left outer circle label
    const outerCircleLabel1 = document.createElement('div');
    outerCircleLabel1.className = 'absolute px-3 py-0.5 rounded-full bg-slate-800/90 text-white font-mono text-[9px] font-black uppercase tracking-wider shadow-sm z-30 pointer-events-none';
    outerCircleLabel1.style.left = `${centerX1}px`;
    outerCircleLabel1.style.top = `${centerY - R_outer_delivery - 30}px`;
    outerCircleLabel1.style.transform = 'translateX(-50%)';
    outerCircleLabel1.innerHTML = '1. Equipos de Entrega';
    el.isoDiagramNodes.appendChild(outerCircleLabel1);

    // Right side: Receiver Teams outer circle
    const projectCircle2 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    projectCircle2.setAttribute('cx', centerX2);
    projectCircle2.setAttribute('cy', centerY);
    projectCircle2.setAttribute('r', R_outer_receiver.toString());
    projectCircle2.setAttribute('stroke', '#cbd5e1');
    projectCircle2.setAttribute('stroke-width', '2');
    projectCircle2.setAttribute('stroke-dasharray', '5,5');
    projectCircle2.setAttribute('fill', 'none');
    projectCircle2.setAttribute('class', 'dark:stroke-slate-700/60');
    el.isoDiagramSvg.appendChild(projectCircle2);

    // Right outer circle label
    const outerCircleLabel2 = document.createElement('div');
    outerCircleLabel2.className = 'absolute px-3 py-0.5 rounded-full bg-amber-800/90 text-white font-mono text-[9px] font-black uppercase tracking-wider shadow-sm z-30 pointer-events-none';
    outerCircleLabel2.style.left = `${centerX2}px`;
    outerCircleLabel2.style.top = `${centerY - R_outer_receiver - 30}px`;
    outerCircleLabel2.style.transform = 'translateX(-50%)';
    outerCircleLabel2.innerHTML = '1. Equipos Receptores';
    el.isoDiagramNodes.appendChild(outerCircleLabel2);

    // Top-Center Hub: Administrador de Proyecto (Rol A)
    const centerX_Admin = (centerX1 + centerX2) / 2;
    const centerY_Admin = Math.max(90, centerY - Math.max(R_outer_delivery, R_outer_receiver) + 20);

    // Connecting lines from Administrador de Proyecto (A) to Líder de Entrega (B) and Líder de Obra (D)
    drawOffsetLine(centerX_Admin, centerY_Admin, centerX1, centerY, 32, 30, '#0284c7', false);
    drawOffsetLine(centerX_Admin, centerY_Admin, centerX2, centerY, 32, 30, '#0284c7', false);

    // Primary coordinating line between Líder de Entrega (B) and Líder de Obra (D)
    drawOffsetLine(centerX1, centerY, centerX2, centerY, 28, 28, '#475569', true);

    // Draw Node A: Administrador del Proyecto (A)
    const nodeA = document.createElement('div');
    const isASelected = selectedNode.type === 'A';
    const aClasses = isASelected 
      ? 'ring-4 ring-indigo-500 scale-105 border-indigo-500 z-40' 
      : 'border-white dark:border-slate-800 z-30';
    nodeA.className = `absolute rounded-full bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-600 text-white font-black flex items-center justify-center cursor-pointer shadow-lg shadow-sky-500/25 hover:scale-110 transition-transform border-4 ${aClasses} select-none`;
    nodeA.style.left = `${centerX_Admin - 28}px`;
    nodeA.style.top = `${centerY_Admin - 28}px`;
    nodeA.style.width = '56px';
    nodeA.style.height = '56px';
    nodeA.innerHTML = '<span class="text-base font-black">A</span>';

    setupTooltip(nodeA, () => {
      const names = projectAdmins.map(email => getUserMetadata(email).name).join(', ') || 'Sin Administrador Asignado';
      return `<div class="p-2 text-xs space-y-1"><strong>Administrador del Proyecto:</strong><br>${names}</div>`;
    });

    nodeA.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedNode = { type: 'A', id: null };
      renderAllViews();
    });
    el.isoDiagramNodes.appendChild(nodeA);

    // Label for Node A
    const adminName = projectAdmins.length > 0 ? getUserMetadata(projectAdmins[0]).name : 'Sin Asignar';
    const labelA = document.createElement('div');
    labelA.className = 'absolute text-center pointer-events-none select-none z-30';
    labelA.style.left = `${centerX_Admin}px`;
    labelA.style.top = `${centerY_Admin + 32}px`;
    labelA.style.transform = 'translateX(-50%)';
    labelA.style.width = '140px';
    labelA.innerHTML = `
      <div class="bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded px-1.5 py-0.5 shadow-sm text-slate-800 dark:text-slate-200 text-[10px] font-extrabold truncate">${escapeHtml(getShortName(adminName))}</div>
      <div class="text-[8px] text-sky-600 dark:text-sky-400 font-bold uppercase tracking-wider mt-0.5">Admin. Proyecto (A)</div>
    `;
    el.isoDiagramNodes.appendChild(labelA);

    // 2. Draw Left Center Hub: Líder de Entrega
    const deliveryLeaderEmail = (activeProject.iso19650?.liderEquipoEntrega || '').toLowerCase().trim();
    const effectiveDeliveryLeaderEmail = deliveryLeaderEmail || (deliveryTeams.length > 0 && deliveryTeams[0].leadEmail ? deliveryTeams[0].leadEmail : '');
    const deliveryLeaderName = effectiveDeliveryLeaderEmail ? getUserMetadata(effectiveDeliveryLeaderEmail).name : 'Sin Asignar';
    const dlCardEl = document.getElementById('delivery-leader-display');
    if (dlCardEl) {
      dlCardEl.textContent = effectiveDeliveryLeaderEmail ? `${deliveryLeaderName} (${effectiveDeliveryLeaderEmail})` : 'Sin asignar';
    }

    const nodeBLeader = document.createElement('div');
    const isBLeaderSelected = selectedNode.type === 'B_LEADER';
    const bClasses = isBLeaderSelected 
      ? 'ring-4 ring-indigo-500 scale-105 border-indigo-500 z-40' 
      : 'border-white dark:border-slate-800 z-30';
    nodeBLeader.className = `absolute rounded-full bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-black flex items-center justify-center cursor-pointer shadow-lg shadow-blue-500/20 hover:scale-110 transition-transform border-4 ${bClasses} select-none`;
    nodeBLeader.style.left = `${centerX1 - 28}px`;
    nodeBLeader.style.top = `${centerY - 28}px`;
    nodeBLeader.style.width = '56px';
    nodeBLeader.style.height = '56px';
    nodeBLeader.innerHTML = '<span class="text-base font-black">B</span>';

    setupTooltip(nodeBLeader, () => {
      return `<div class="p-2 text-xs space-y-1"><strong>Líder de Entrega:</strong><br>${deliveryLeaderName}</div>`;
    });

    nodeBLeader.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedNode = { type: 'B_LEADER', id: null };
      renderAllViews();
    });
    el.isoDiagramNodes.appendChild(nodeBLeader);

    // Label for Left Hub (Líder de Entrega)
    const labelBLeaderHub = document.createElement('div');
    labelBLeaderHub.className = 'absolute text-center pointer-events-none select-none z-30';
    labelBLeaderHub.style.left = `${centerX1}px`;
    labelBLeaderHub.style.top = `${centerY + 32}px`;
    labelBLeaderHub.style.transform = 'translateX(-50%)';
    labelBLeaderHub.style.width = '130px';
    labelBLeaderHub.innerHTML = `
      <div class="bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded px-1.5 py-0.5 shadow-sm text-slate-800 dark:text-slate-200 text-[10px] font-extrabold truncate">${escapeHtml(getShortName(deliveryLeaderName))}</div>
      <div class="text-[8px] text-blue-600 dark:text-blue-400 font-bold uppercase tracking-wider mt-0.5">Líder de Entrega</div>
    `;
    el.isoDiagramNodes.appendChild(labelBLeaderHub);

    // Draw Delivery Teams (Left Side)
    if (deliveryTeams.length === 0) {
      const emptyState = document.createElement('div');
      emptyState.className = 'absolute text-center text-xs text-slate-400 italic bg-white/40 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700/60 p-4 w-72';
      emptyState.style.left = `${centerX1 - 144}px`;
      emptyState.style.top = `${centerY + 70}px`;
      emptyState.innerHTML = 'No hay Equipos de Entrega configurados.<br>Haz clic en "Equipos de Entrega" para agregar el primero.';
      el.isoDiagramNodes.appendChild(emptyState);
    } else {
      const N1 = deliveryTeams.length;
      const R_dist = R_dist_delivery;

      // Coordination ring connecting B nodes
      if (N1 >= 2) {
        const coordCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        coordCircle.setAttribute('cx', centerX1);
        coordCircle.setAttribute('cy', centerY);
        coordCircle.setAttribute('r', R_dist.toString());
        coordCircle.setAttribute('stroke', '#94a3b8');
        coordCircle.setAttribute('stroke-width', '1.5');
        coordCircle.setAttribute('stroke-dasharray', '4,4');
        coordCircle.setAttribute('fill', 'none');
        coordCircle.setAttribute('class', 'dark:stroke-slate-700/50');
        el.isoDiagramSvg.appendChild(coordCircle);
      }

      deliveryTeams.forEach((dt, i) => {
        const angle = (2 * Math.PI * i) / N1 - Math.PI / 2;
        const X_di = centerX1 + R_dist * Math.cos(angle);
        const Y_di = centerY + R_dist * Math.sin(angle);

        // Draw connection A <-> B
        drawOffsetLine(centerX1, centerY, X_di, Y_di, 28, 21, '#3b82f6');

        // Delivery Team Circle (2) enclosing B and C
        const bubble2 = document.createElement('div');
        bubble2.className = 'absolute rounded-full border border-slate-200 dark:border-slate-800 bg-slate-100/30 dark:bg-slate-900/30 shadow-inner z-10 pointer-events-none transition-all duration-300';
        bubble2.style.left = `${X_di - 70}px`;
        bubble2.style.top = `${Y_di - 70}px`;
        bubble2.style.width = '140px';
        bubble2.style.height = '140px';
        el.isoDiagramNodes.appendChild(bubble2);

        // Label "2"
        const badge2 = document.createElement('div');
        badge2.className = 'absolute h-5 w-5 rounded-full bg-slate-500/80 text-white font-mono text-[9px] font-black flex items-center justify-center shadow-sm z-30 pointer-events-none';
        badge2.style.left = `${X_di - 66}px`;
        badge2.style.top = `${Y_di - 66}px`;
        badge2.innerHTML = '2';
        el.isoDiagramNodes.appendChild(badge2);

        // B: Líder node (radius 21)
        const isBSelected = selectedNode.type === 'B' && selectedNode.id === dt.id;
        const bClasses = isBSelected 
          ? 'ring-4 ring-indigo-500 scale-105 border-indigo-500 z-40' 
          : 'border-white dark:border-slate-800 z-30';

        const nodeB = document.createElement('div');
        nodeB.className = `absolute rounded-full bg-blue-600 hover:bg-blue-700 text-white font-black flex items-center justify-center cursor-pointer shadow-md hover:scale-110 transition-transform border-2 ${bClasses} select-none`;
        nodeB.style.left = `${X_di - 21}px`;
        nodeB.style.top = `${Y_di - 21}px`;
        nodeB.style.width = '42px';
        nodeB.style.height = '42px';
        nodeB.innerHTML = '<span class="text-sm">B</span>';

        setupTooltip(nodeB, () => {
          const leaderName = dt.leadEmail ? getUserMetadata(dt.leadEmail).name : 'Sin Líder';
          return `<div class="p-2 text-xs space-y-1"><strong>Líder de Entrega:</strong><br>${leaderName}<br><span class="text-[10px] text-slate-400 font-bold">${dt.name}</span></div>`;
        });

        nodeB.addEventListener('click', (e) => {
          e.stopPropagation();
          selectedNode = { type: 'B', id: dt.id };
          renderAllViews();
        });
        el.isoDiagramNodes.appendChild(nodeB);

        // Labels for B
        // 1. Team name above bubble
        const labelBTeam = document.createElement('div');
        labelBTeam.className = 'absolute text-center pointer-events-none select-none z-30';
        labelBTeam.style.left = `${X_di}px`;
        labelBTeam.style.top = `${Y_di - 84}px`;
        labelBTeam.style.transform = 'translateX(-50%)';
        labelBTeam.style.width = '120px';
        labelBTeam.innerHTML = `<span class="px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-900 shadow-sm text-[8px] font-black uppercase tracking-wider truncate block">${escapeHtml(dt.name)}</span>`;
        el.isoDiagramNodes.appendChild(labelBTeam);

        // 2. Leader name below node B
        const leaderName = dt.leadEmail ? getUserMetadata(dt.leadEmail).name : 'Sin Líder';
        const labelBLeader = document.createElement('div');
        labelBLeader.className = 'absolute text-center pointer-events-none select-none z-30';
        labelBLeader.style.left = `${X_di}px`;
        labelBLeader.style.top = `${Y_di + 23}px`;
        labelBLeader.style.transform = 'translateX(-50%)';
        labelBLeader.style.width = '100px';
        labelBLeader.innerHTML = `<div class="bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800/80 rounded px-1 py-0.5 text-slate-700 dark:text-slate-300 text-[9px] font-bold truncate">${escapeHtml(getShortName(leaderName))}</div>`;
        el.isoDiagramNodes.appendChild(labelBLeader);

        // C: Member nodes
        const members = dt.members || [];
        const nonLeaderEmails = members.filter(m => (m || '').toLowerCase().trim() !== (dt.leadEmail || '').toLowerCase().trim());
        const M = nonLeaderEmails.length;

        if (M > 0) {
          const r_dist = 45;
          nonLeaderEmails.forEach((mEmail, j) => {
            const subAngle = (2 * Math.PI * j) / M - Math.PI / 2;
            const X_mj = X_di + r_dist * Math.cos(subAngle);
            const Y_mj = Y_di + r_dist * Math.sin(subAngle);

            // Draw connection B <-> C
            drawOffsetLine(X_di, Y_di, X_mj, Y_mj, 21, 15, '#c084fc');

            // C node
            const isCSelected = selectedNode.type === 'C' && selectedNode.id === mEmail && selectedNode.teamId === dt.id;
            const cClasses = isCSelected 
              ? 'ring-4 ring-indigo-500 scale-105 border-indigo-500 z-40' 
              : 'border-white dark:border-slate-800 z-30';

            const nodeC = document.createElement('div');
            nodeC.className = `absolute rounded-full bg-purple-600 hover:bg-purple-700 text-white font-black flex items-center justify-center cursor-pointer shadow-sm hover:scale-110 transition-transform border-2 ${cClasses} select-none`;
            nodeC.style.left = `${X_mj - 15}px`;
            nodeC.style.top = `${Y_mj - 15}px`;
            nodeC.style.width = '30px';
            nodeC.style.height = '30px';
            nodeC.innerHTML = '<span class="text-xs">C</span>';

            const mMeta = getUserMetadata(mEmail);
            setupTooltip(nodeC, () => {
              return `<div class="p-2 text-xs space-y-0.5"><strong>Adjudicatario (C):</strong><br>${mMeta.name}<br><span class="text-[10px] text-slate-400">${mMeta.cargo}</span></div>`;
            });

            const memberTeams = (dt.taskTeams || []).filter(tt => (tt.members || []).some(m => m.toLowerCase().trim() === mEmail.toLowerCase().trim()));

            // Green badge "3" if member of task teams (disciplines)
            if (memberTeams.length > 0) {
              const badge3 = document.createElement('div');
              badge3.className = 'absolute h-4 w-4 rounded-full bg-emerald-600 text-white font-mono text-[8px] font-black flex items-center justify-center border border-white dark:border-slate-800 shadow-sm z-40';
              badge3.style.left = `${X_mj + 5}px`;
              badge3.style.top = `${Y_mj - 15}px`;
              badge3.innerHTML = '3';
              el.isoDiagramNodes.appendChild(badge3);
            }

            nodeC.addEventListener('click', (e) => {
              e.stopPropagation();
              selectedNode = { type: 'C', id: mEmail, teamId: dt.id };
              renderAllViews();
            });

            el.isoDiagramNodes.appendChild(nodeC);

            // Label for C member
            const labelCMember = document.createElement('div');
            labelCMember.className = 'absolute text-center pointer-events-none select-none z-30';
            labelCMember.style.left = `${X_mj}px`;
            labelCMember.style.top = `${Y_mj + 16}px`;
            labelCMember.style.transform = 'translateX(-50%)';
            labelCMember.style.width = '80px';
            labelCMember.innerHTML = `<div class="bg-white/80 dark:bg-slate-900/80 border border-slate-200/60 dark:border-slate-700/60 rounded px-0.5 text-slate-600 dark:text-slate-400 text-[8px] font-medium truncate">${escapeHtml(getShortName(mMeta.name))}</div>`;
            el.isoDiagramNodes.appendChild(labelCMember);
          });
        }
      });
    }

    // 3. Draw Right Center Hub: D. Líder de Obra
    const nodeD = document.createElement('div');
    const isDSelected = selectedNode.type === 'D';
    const dClasses = isDSelected 
      ? 'ring-4 ring-amber-500 scale-105 border-amber-500 z-40' 
      : 'border-white dark:border-slate-800 z-30';
    nodeD.className = `absolute rounded-full bg-amber-600 hover:bg-amber-700 dark:bg-amber-500 dark:hover:bg-amber-600 text-white font-black flex items-center justify-center cursor-pointer shadow-lg shadow-amber-500/20 hover:scale-110 transition-transform border-4 ${dClasses} select-none`;
    nodeD.style.left = `${centerX2 - 28}px`;
    nodeD.style.top = `${centerY - 28}px`;
    nodeD.style.width = '56px';
    nodeD.style.height = '56px';
    nodeD.innerHTML = '<span class="text-base font-black">D</span>';

    setupTooltip(nodeD, () => {
      const name = directorEmail ? getUserMetadata(directorEmail).name : 'Sin Líder de Obra';
      return `<div class="p-2 text-xs space-y-1"><strong>Líder de Obra:</strong><br>${name}</div>`;
    });

    nodeD.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedNode = { type: 'D', id: null };
      renderAllViews();
    });
    el.isoDiagramNodes.appendChild(nodeD);

    // Label for Node D
    const directorName = directorEmail ? getUserMetadata(directorEmail).name : 'Sin Asignar';
    const rlCardEl = document.getElementById('receiver-leader-display');
    if (rlCardEl) {
      rlCardEl.textContent = directorEmail ? `${directorName} (${directorEmail})` : 'Sin asignar';
    }
    const labelD = document.createElement('div');
    labelD.className = 'absolute text-center pointer-events-none select-none z-30';
    labelD.style.left = `${centerX2}px`;
    labelD.style.top = `${centerY + 32}px`;
    labelD.style.transform = 'translateX(-50%)';
    labelD.style.width = '130px';
    labelD.innerHTML = `
      <div class="bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded px-1.5 py-0.5 shadow-sm text-slate-800 dark:text-slate-200 text-[10px] font-extrabold truncate">${escapeHtml(getShortName(directorName))}</div>
      <div class="text-[8px] text-amber-600 dark:text-amber-400 font-bold uppercase tracking-wider mt-0.5">Líder de Obra</div>
    `;
    el.isoDiagramNodes.appendChild(labelD);

    // Draw Receiver Teams (Right Side)
    if (receiverTeams.length === 0) {
      const emptyState = document.createElement('div');
      emptyState.className = 'absolute text-center text-xs text-slate-400 italic bg-white/40 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700/60 p-4 w-72';
      emptyState.style.left = `${centerX2 - 144}px`;
      emptyState.style.top = `${centerY + 70}px`;
      emptyState.innerHTML = 'No hay Equipos Receptores configurados.<br>Haz clic en "Equipos Receptores" para agregar el primero.';
      el.isoDiagramNodes.appendChild(emptyState);
    } else {
      const N2 = receiverTeams.length;
      const R_dist = R_dist_receiver;

      // Coordination ring for Receiver Leaders (O nodes)
      if (N2 >= 2) {
        const coordCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        coordCircle.setAttribute('cx', centerX2);
        coordCircle.setAttribute('cy', centerY);
        coordCircle.setAttribute('r', R_dist.toString());
        coordCircle.setAttribute('stroke', '#f59e0b');
        coordCircle.setAttribute('stroke-width', '1.5');
        coordCircle.setAttribute('stroke-dasharray', '4,4');
        coordCircle.setAttribute('fill', 'none');
        coordCircle.setAttribute('class', 'dark:stroke-amber-900/50');
        el.isoDiagramSvg.appendChild(coordCircle);
      }

      receiverTeams.forEach((rt, i) => {
        const angle = (2 * Math.PI * i) / N2 - Math.PI / 2;
        const X_ri = centerX2 + R_dist * Math.cos(angle);
        const Y_ri = centerY + R_dist * Math.sin(angle);

        // Draw connection D <-> O
        drawOffsetLine(centerX2, centerY, X_ri, Y_ri, 28, 21, '#f59e0b');

        // Receiver Team Circle enclosing O and M
        const bubbleRt = document.createElement('div');
        bubbleRt.className = 'absolute rounded-full border border-amber-200/60 dark:border-amber-900/40 bg-amber-50/20 dark:bg-amber-950/10 shadow-inner z-10 pointer-events-none transition-all duration-300';
        bubbleRt.style.left = `${X_ri - 70}px`;
        bubbleRt.style.top = `${Y_ri - 70}px`;
        bubbleRt.style.width = '140px';
        bubbleRt.style.height = '140px';
        el.isoDiagramNodes.appendChild(bubbleRt);

        // Label "2" next to it (styled in amber)
        const badgeO = document.createElement('div');
        badgeO.className = 'absolute h-5 w-5 rounded-full bg-amber-500/80 text-white font-mono text-[9px] font-black flex items-center justify-center shadow-sm z-30 pointer-events-none';
        badgeO.style.left = `${X_ri - 66}px`;
        badgeO.style.top = `${Y_ri - 66}px`;
        badgeO.innerHTML = '2';
        el.isoDiagramNodes.appendChild(badgeO);

        // O: Líder node (radius 21)
        const isOSelected = selectedNode.type === 'O' && selectedNode.id === rt.id;
        const oClasses = isOSelected 
          ? 'ring-4 ring-amber-500 scale-105 border-amber-500 z-40' 
          : 'border-white dark:border-slate-800 z-30';

        const nodeO = document.createElement('div');
        nodeO.className = `absolute rounded-full bg-amber-600 hover:bg-amber-700 text-white font-black flex items-center justify-center cursor-pointer shadow-md hover:scale-110 transition-transform border-2 ${oClasses} select-none`;
        nodeO.style.left = `${X_ri - 21}px`;
        nodeO.style.top = `${Y_ri - 21}px`;
        nodeO.style.width = '42px';
        nodeO.style.height = '42px';
        nodeO.innerHTML = '<span class="text-sm">O</span>';

        setupTooltip(nodeO, () => {
          const leaderName = rt.leadEmail ? getUserMetadata(rt.leadEmail).name : 'Sin Líder';
          return `<div class="p-2 text-xs space-y-1"><strong>Líder de Recepción:</strong><br>${leaderName}<br><span class="text-[10px] text-amber-400 font-bold">${rt.name}</span></div>`;
        });

        nodeO.addEventListener('click', (e) => {
          e.stopPropagation();
          selectedNode = { type: 'O', id: rt.id };
          renderAllViews();
        });
        el.isoDiagramNodes.appendChild(nodeO);

        // Labels for O
        // 1. Team name above bubble
        const labelOTeam = document.createElement('div');
        labelOTeam.className = 'absolute text-center pointer-events-none select-none z-30';
        labelOTeam.style.left = `${X_ri}px`;
        labelOTeam.style.top = `${Y_ri - 84}px`;
        labelOTeam.style.transform = 'translateX(-50%)';
        labelOTeam.style.width = '120px';
        labelOTeam.innerHTML = `<span class="px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-900 shadow-sm text-[8px] font-black uppercase tracking-wider truncate block">${escapeHtml(rt.name)}</span>`;
        el.isoDiagramNodes.appendChild(labelOTeam);

        // 2. Leader name below node O
        const leaderName = rt.leadEmail ? getUserMetadata(rt.leadEmail).name : 'Sin Líder';
        const labelOLeader = document.createElement('div');
        labelOLeader.className = 'absolute text-center pointer-events-none select-none z-30';
        labelOLeader.style.left = `${X_ri}px`;
        labelOLeader.style.top = `${Y_ri + 23}px`;
        labelOLeader.style.transform = 'translateX(-50%)';
        labelOLeader.style.width = '100px';
        labelOLeader.innerHTML = `<div class="bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800/80 rounded px-1 py-0.5 text-slate-700 dark:text-slate-300 text-[9px] font-bold truncate">${escapeHtml(getShortName(leaderName))}</div>`;
        el.isoDiagramNodes.appendChild(labelOLeader);

        // M: Member nodes
        const members = rt.members || [];
        const nonLeaderEmails = members.filter(m => (m || '').toLowerCase().trim() !== (rt.leadEmail || '').toLowerCase().trim());
        const M = nonLeaderEmails.length;

        if (M > 0) {
          const r_dist = 45;
          nonLeaderEmails.forEach((mEmail, j) => {
            const subAngle = (2 * Math.PI * j) / M - Math.PI / 2;
            const X_mj = X_ri + r_dist * Math.cos(subAngle);
            const Y_mj = Y_ri + r_dist * Math.sin(subAngle);

            // Draw connection O <-> M
            drawOffsetLine(X_ri, Y_ri, X_mj, Y_mj, 21, 15, '#f59e0b');

            // M node
            const isMSelected = selectedNode.type === 'M' && selectedNode.id === mEmail && selectedNode.teamId === rt.id;
            const mClasses = isMSelected 
              ? 'ring-4 ring-amber-500 scale-105 border-amber-500 z-40' 
              : 'border-white dark:border-slate-800 z-30';

            const nodeM = document.createElement('div');
            nodeM.className = `absolute rounded-full bg-amber-500 hover:bg-amber-600 text-white font-black flex items-center justify-center cursor-pointer shadow-sm hover:scale-110 transition-transform border-2 ${mClasses} select-none`;
            nodeM.style.left = `${X_mj - 15}px`;
            nodeM.style.top = `${Y_mj - 15}px`;
            nodeM.style.width = '30px';
            nodeM.style.height = '30px';
            nodeM.innerHTML = '<span class="text-xs">M</span>';

            const mMeta = getUserMetadata(mEmail);
            setupTooltip(nodeM, () => {
              return `<div class="p-2 text-xs space-y-0.5"><strong>Miembro Receptor (M):</strong><br>${mMeta.name}<br><span class="text-[10px] text-slate-400">${mMeta.cargo}</span></div>`;
            });

            nodeM.addEventListener('click', (e) => {
              e.stopPropagation();
              selectedNode = { type: 'M', id: mEmail, teamId: rt.id };
              renderAllViews();
            });
            el.isoDiagramNodes.appendChild(nodeM);

            // Label for M member
            const labelMMember = document.createElement('div');
            labelMMember.className = 'absolute text-center pointer-events-none select-none z-30';
            labelMMember.style.left = `${X_mj}px`;
            labelMMember.style.top = `${Y_mj + 16}px`;
            labelMMember.style.transform = 'translateX(-50%)';
            labelMMember.style.width = '80px';
            labelMMember.innerHTML = `<div class="bg-white/80 dark:bg-slate-900/80 border border-slate-200/60 dark:border-slate-700/60 rounded px-0.5 text-slate-600 dark:text-slate-400 text-[8px] font-medium truncate">${escapeHtml(getShortName(mMeta.name))}</div>`;
            el.isoDiagramNodes.appendChild(labelMMember);
          });
        }
      });
    }
  }

  function renderCardViewStage() {
    if (!el.isoDiagramCardView || !activeProject) return;

    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];

    const projectAdmins = activeProject.iso19650?.projectAdmins || [];
    const adminNames = projectAdmins
      .map(email => getUserRegisteredName(email))
      .join(', ') || 'Sin Administrador Asignado';

    const deliveryLeaderEmail = (activeProject.iso19650?.liderEquipoEntrega || '').toLowerCase().trim();
    const effectiveDeliveryLeaderEmail = deliveryLeaderEmail || (deliveryTeams.length > 0 && deliveryTeams[0].leadEmail ? deliveryTeams[0].leadEmail : '');
    const deliveryLeaderName = effectiveDeliveryLeaderEmail ? getUserMetadata(effectiveDeliveryLeaderEmail).name : 'Sin Asignar';
    const dlCardEl = document.getElementById('delivery-leader-display');
    if (dlCardEl) {
      dlCardEl.textContent = effectiveDeliveryLeaderEmail ? `${deliveryLeaderName} (${effectiveDeliveryLeaderEmail})` : 'Sin asignar';
    }

    const directorEmail = (activeProject.iso19650?.directorDeObra || '').toLowerCase().trim();
    const directorName = directorEmail ? getUserMetadata(directorEmail).name : 'Sin Asignar';
    const rlCardEl = document.getElementById('receiver-leader-display');
    if (rlCardEl) {
      rlCardEl.textContent = directorEmail ? `${directorName} (${directorEmail})` : 'Sin asignar';
    }

    const allLeaderEmails = new Set();
    if (effectiveDeliveryLeaderEmail) allLeaderEmails.add(effectiveDeliveryLeaderEmail);
    deliveryTeams.forEach(t => { if (t && t.leadEmail) allLeaderEmails.add(String(t.leadEmail).toLowerCase().trim()); });

    const deliveryMatrixRows = deliveryTeams.map(dt => {
      const leadMeta = getUserMetadata(dt.leadEmail);
      const members = (dt.members || []).filter(m => !allLeaderEmails.has(String(m || '').toLowerCase().trim()));
      const taskTeamEmails = new Set();
      (dt.taskTeams || []).forEach(tt => {
        (tt.members || []).forEach(em => taskTeamEmails.add(String(em || '').toLowerCase().trim()));
      });
      const unassignedMembers = members.filter(email => !taskTeamEmails.has(String(email || '').toLowerCase().trim()));
      const membersHtml = unassignedMembers.map(email => {
        const meta = getUserMetadata(email);
        return `<div class="flex items-center gap-2 py-1.5 px-2.5 rounded-lg bg-white/70 dark:bg-slate-800 text-[11px]"><span class="h-5 w-5 rounded-md bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 flex items-center justify-center font-bold text-[9px] shrink-0">C</span><div class="min-w-0"><div class="font-bold text-slate-800 dark:text-slate-200 truncate">${escapeHtml(meta.name || email)}</div><div class="text-slate-400 font-mono text-[9px] truncate">${escapeHtml(email)}</div></div></div>`;
      }).join('');
      const tasksHtml = (dt.taskTeams || []).map(tt => {
        const ttMembers = Array.isArray(tt.members) ? tt.members : [];
        const ttMembersHtml = ttMembers.map(email => {
          const meta = getUserMetadata(email);
          return `<div class="flex items-center gap-2 py-1 px-2 rounded-lg bg-white/80 dark:bg-slate-800/80 text-[10px]"><span class="h-4 w-4 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold text-[8px] shrink-0">3</span><div class="min-w-0"><div class="font-bold text-slate-800 dark:text-slate-200 truncate">${escapeHtml(meta.name || email)}</div><div class="text-slate-400 font-mono text-[8px] truncate">${escapeHtml(email)}</div></div></div>`;
        }).join('') || '<div class="text-[9px] text-slate-400 italic">Sin miembros asignados</div>';
        return `
          <div class="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-2.5 space-y-1.5">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[13px] text-emerald-600 dark:text-emerald-400">account_tree</span>
                <span class="text-[10px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300">${escapeHtml(tt.name)}</span>
              </div>
              <span class="text-[9px] px-1.5 py-0.5 rounded-full bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 font-mono font-bold">${ttMembers.length}</span>
            </div>
            <div class="space-y-1">${ttMembersHtml}</div>
          </div>`;
      }).join('');
      return `
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 p-4 shadow-sm space-y-3">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
            <div class="flex items-center gap-2">
              <span class="h-6 w-6 rounded-lg bg-blue-600 text-white flex items-center justify-center font-black text-xs">B</span>
              <span class="font-black text-xs text-slate-900 dark:text-white uppercase tracking-wider">${escapeHtml(dt.name)}</span>
            </div>
            <span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono font-bold">${(dt.members || []).length} miembros</span>
          </div>
          <div class="rounded-xl bg-blue-50/60 dark:bg-blue-950/30 p-2.5 border border-blue-100 dark:border-blue-900/40 text-xs">
            <div class="text-[9px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400">Líder del Equipo</div>
            <div class="font-bold text-slate-800 dark:text-slate-200 mt-0.5">${escapeHtml(leadMeta.name || 'Sin líder')}</div>
            <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(leadMeta.email || '')}</div>
          </div>
          ${membersHtml ? `
          <div>
            <div class="text-[9px] font-black uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-1.5">Miembros (C) sin subdivisión</div>
            <div class="space-y-1 max-h-[140px] overflow-y-auto pr-1">${membersHtml}</div>
          </div>` : (!tasksHtml ? `
          <div>
            <div class="text-[9px] font-black uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-1.5">Miembros (C)</div>
            <div class="text-[10px] text-slate-400 italic py-1">Sin otros miembros asignados</div>
          </div>` : '')}
          ${tasksHtml ? `
            <div class="border-t border-slate-100 dark:border-slate-800/60 pt-2.5">
              <div class="text-[9px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1.5">Equipos de Tarea (3) — Subdivisiones</div>
              <div class="space-y-2">${tasksHtml}</div>
            </div>
          ` : ''}
        </div>`;
    }).join('');

    const receiverMatrixRows = receiverTeams.map(rt => {
      const leadMeta = getUserMetadata(rt.leadEmail);
      const members = (rt.members || []).filter(m => (m || '').toLowerCase().trim() !== (rt.leadEmail || '').toLowerCase().trim());
      const membersHtml = members.map(email => {
        const meta = getUserMetadata(email);
        return `<div class="flex items-center gap-2 py-1.5 px-2.5 rounded-lg bg-white/70 dark:bg-slate-800 text-[11px]"><span class="h-5 w-5 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center font-bold text-[9px] shrink-0">O</span><div class="min-w-0"><div class="font-bold text-slate-800 dark:text-slate-200 truncate">${escapeHtml(meta.name || email)}</div><div class="text-slate-400 font-mono text-[9px] truncate">${escapeHtml(email)}</div></div></div>`;
      }).join('') || '<div class="text-[10px] text-slate-400 italic py-1">Sin otros miembros asignados</div>';
      const tasksHtml = (rt.taskTeams || []).map(tt => `<span class="inline-flex items-center gap-1 py-1 px-2 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[10px] font-medium border border-amber-100 dark:border-amber-900/40"><span class="material-symbols-outlined text-[12px]">construction</span>${escapeHtml(tt.name)}</span>`).join('');
      return `
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 p-4 shadow-sm space-y-3">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
            <div class="flex items-center gap-2">
              <span class="h-6 w-6 rounded-lg bg-amber-600 text-white flex items-center justify-center font-black text-xs">O</span>
              <span class="font-black text-xs text-slate-900 dark:text-white uppercase tracking-wider">${escapeHtml(rt.name)}</span>
            </div>
            <span class="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono font-bold">${(rt.members || []).length} miembros</span>
          </div>
          <div class="rounded-xl bg-amber-50/60 dark:bg-amber-950/30 p-2.5 border border-amber-100 dark:border-amber-900/40 text-xs">
            <div class="text-[9px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400">Líder del Equipo de Obra</div>
            <div class="font-bold text-slate-800 dark:text-slate-200 mt-0.5">${escapeHtml(leadMeta.name || 'Sin líder')}</div>
            <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(leadMeta.email || '')}</div>
          </div>
          <div>
            <div class="text-[9px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-300 mb-1.5">Miembros de Obra</div>
            <div class="space-y-1 max-h-[140px] overflow-y-auto pr-1">${membersHtml}</div>
          </div>
          ${tasksHtml ? `
            <div class="border-t border-slate-100 dark:border-slate-800/60 pt-2.5">
              <div class="text-[9px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1.5">Tareas de Obra</div>
              <div class="flex flex-wrap gap-1.5">${tasksHtml}</div>
            </div>
          ` : ''}
        </div>`;
    }).join('');

    el.isoDiagramCardView.innerHTML = `
      <div class="max-w-6xl mx-auto space-y-6">
        <!-- Root Card: Administrador del Proyecto (A) -->
        <div class="flex flex-col items-center">
          <div class="rounded-2xl border-2 border-dashed border-sky-400 dark:border-sky-600 bg-sky-50/80 dark:bg-sky-950/30 p-5 w-full max-w-lg text-center shadow-md">
            <div class="flex items-center justify-center gap-2 mb-2">
              <span class="h-8 w-8 rounded-xl bg-sky-600 text-white flex items-center justify-center font-black text-sm shadow-sm">A</span>
              <span class="text-xs font-black uppercase tracking-wider text-sky-800 dark:text-sky-300">Administrador del Proyecto</span>
            </div>
            <div class="font-extrabold text-base text-slate-900 dark:text-white">${escapeHtml(adminNames)}</div>
            <div class="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">Designación Principal • Gobernanza ISO 19650</div>
          </div>

          <!-- Tree connector line splitting down to two branches -->
          <div class="w-0.5 h-6 bg-slate-300 dark:bg-slate-700"></div>
          <div class="w-2/3 border-t-2 border-slate-300 dark:border-slate-700 h-4"></div>
        </div>

        <!-- Two Main Branches: Entrega (Left) & Obra (Right) -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <!-- Left Branch: Líder de Entrega (B) and Delivery Teams -->
          <div class="space-y-4">
            <div class="rounded-2xl border-2 border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 p-4 shadow-sm">
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2.5">
                  <span class="h-8 w-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-sm shadow-sm">B</span>
                  <div>
                    <div class="text-[10px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-300">Líder de Entrega</div>
                    <div class="text-xs font-extrabold text-slate-800 dark:text-slate-100">${escapeHtml(deliveryLeaderName)}</div>
                  </div>
                </div>
                <span class="text-[10px] px-2.5 py-1 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 font-bold font-mono">1. Equipos de Entrega</span>
              </div>
            </div>
            <div class="space-y-4">
              ${deliveryMatrixRows || '<div class="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400 italic">No hay equipos de entrega configurados</div>'}
            </div>
          </div>

          <!-- Right Branch: Líder de Obra (D) and Receiver Teams -->
          <div class="space-y-4">
            <div class="rounded-2xl border-2 border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 shadow-sm">
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2.5">
                  <span class="h-8 w-8 rounded-xl bg-amber-600 text-white flex items-center justify-center font-black text-sm shadow-sm">D</span>
                  <div>
                    <div class="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-300">Líder de Obra</div>
                    <div class="text-xs font-extrabold text-slate-800 dark:text-slate-100">${escapeHtml(directorName)}</div>
                  </div>
                </div>
                <span class="text-[10px] px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-200 font-bold font-mono">1. Equipos de Obra</span>
              </div>
            </div>
            <div class="space-y-4">
              ${receiverMatrixRows || '<div class="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400 italic">No hay equipos de obra configurados</div>'}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderTreeView() {
    if (!el.diagramTreeViewContainer || !activeProject) return;

    const projectAdmins = activeProject.iso19650?.projectAdmins || [];
    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];

    // 1. Root Node (A: Adjudicadores)
    const isASelected = selectedNode && selectedNode.type === 'A';
    const aRing = isASelected ? 'ring-4 ring-indigo-500 border-indigo-500 scale-105 shadow-lg' : 'border-slate-200 dark:border-slate-800';
    
    let adminsListHtml = projectAdmins.map(email => {
      const meta = getUserMetadata(email);
      return `<div class="font-bold text-slate-800 dark:text-slate-200 text-[11px] truncate">${escapeHtml(meta.name)} <span class="font-normal text-slate-400 text-[9px]">(${escapeHtml(meta.company)})</span></div>`;
    }).join('') || '<div class="text-[10px] text-slate-400 italic">Sin administradores designados</div>';

    let treeHtml = `
      <div class="flex flex-col items-center w-full">
        <!-- Root node: A -->
        <div id="tree-node-A" class="glass-card rounded-2xl border ${aRing} p-4 shadow-sm w-72 text-center cursor-pointer transition-all hover:shadow-md hover:scale-[1.02]" onclick="selectTreeNode('A', null, event)">
          <div class="flex items-center justify-center gap-1.5 mb-2">
            <span class="h-5 w-5 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400 flex items-center justify-center font-black text-[10px] border border-sky-200 dark:border-sky-800">
              A
            </span>
            <span class="text-[10px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">Adjudicador (Cliente)</span>
          </div>
          <div class="font-black text-xs text-slate-900 dark:text-white uppercase mb-1">1. Administración de Proyecto</div>
          <div class="space-y-1 mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/60 max-h-[80px] overflow-y-auto">
            ${adminsListHtml}
          </div>
        </div>

        <!-- Connection line from Root to Level 2 -->
        ${deliveryTeams.length > 0 ? '<div class="h-6 w-0.5 bg-slate-300 dark:bg-slate-700"></div>' : ''}

        <!-- Delivery Teams Row -->
        <div class="tree-row w-full flex flex-wrap justify-center gap-6">
          ${deliveryTeams.map(dt => {
            const isBSelected = selectedNode && selectedNode.type === 'B' && selectedNode.id === dt.id;
            const bRing = isBSelected ? 'ring-4 ring-indigo-500 border-indigo-500 scale-105 shadow-lg' : 'border-slate-200 dark:border-slate-800';
            const leadMeta = getUserMetadata(dt.leadEmail);
            const members = dt.members || [];
            const nonLeaderEmails = members.filter(m => (m || '').toLowerCase().trim() !== (dt.leadEmail || '').toLowerCase().trim());
            const taskTeams = dt.taskTeams || [];

            // Selection states for children C
            const isAnyCSelected = selectedNode && selectedNode.type === 'C' && selectedNode.teamId === dt.id;
            const cRing = isAnyCSelected ? 'ring-4 ring-indigo-500 border-indigo-500 scale-105 shadow-lg' : 'border-slate-200 dark:border-slate-800';

            return `
              <div class="tree-col flex flex-col items-center">
                <!-- Delivery Team Card (B) -->
                <div id="tree-node-B-${dt.id}" class="glass-card rounded-2xl border ${bRing} p-4 shadow-sm w-64 text-left cursor-pointer transition-all hover:shadow-md hover:scale-[1.02] z-20" onclick="selectTreeNode('B', '${dt.id}', event)">
                  <div class="flex items-center justify-between mb-2">
                    <div class="flex items-center gap-1.5">
                      <span class="h-5 w-5 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center font-black text-[10px] border border-blue-200 dark:border-blue-800">
                        B
                      </span>
                      <span class="text-[9px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400">Líder de Entrega</span>
                    </div>
                    <span class="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono font-bold">2</span>
                  </div>
                  <h4 class="font-black text-xs text-slate-900 dark:text-white uppercase tracking-wider truncate mb-2">${escapeHtml(dt.name)}</h4>
                  <div class="p-2 rounded-xl bg-blue-50/70 dark:bg-blue-950/45 border border-blue-100 dark:border-blue-900/40 text-[10px]">
                    <div class="font-bold text-slate-800 dark:text-slate-200 truncate">${escapeHtml(leadMeta.name || 'Sin Líder Asignado')}</div>
                    <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(leadMeta.email || '-')}</div>
                    <div class="text-[9px] text-slate-400 truncate">${escapeHtml(leadMeta.company)}</div>
                  </div>
                </div>

                <!-- Vertical Line under B to C & Task Teams -->
                ${(nonLeaderEmails.length > 0 || taskTeams.length > 0) ? `
                  <div class="h-6 w-0.5 bg-slate-300 dark:bg-slate-700"></div>
                  
                  <!-- Sub-tree row for members (C) and Task Teams (3) -->
                  <div class="tree-row flex justify-center gap-4">
                    
                    <!-- Members (C) Column -->
                    ${nonLeaderEmails.length > 0 ? `
                      <div class="tree-col flex flex-col items-center">
                        <div id="tree-node-C-${dt.id}" class="glass-card rounded-2xl border ${cRing} p-3.5 shadow-sm w-48 text-left cursor-pointer transition-all hover:shadow-md hover:scale-[1.02]" onclick="selectTreeNode('C', '${nonLeaderEmails[0]}', event, '${dt.id}')">
                          <div class="flex items-center gap-1.5 mb-2">
                            <span class="h-4.5 w-4.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-600 dark:text-purple-400 flex items-center justify-center font-bold text-[9px] border border-purple-200 dark:border-purple-800 px-1">
                              C
                            </span>
                            <span class="text-[9px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">Adjudicatarios</span>
                          </div>
                          <div class="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Miembros del Equipo</div>
                          <div class="space-y-1 max-h-[100px] overflow-y-auto pr-1">
                            ${nonLeaderEmails.map(mEmail => {
                              const meta = getUserMetadata(mEmail);
                              const isThisCSelected = selectedNode && selectedNode.type === 'C' && selectedNode.id === mEmail && selectedNode.teamId === dt.id;
                              const highlightText = isThisCSelected ? 'text-indigo-600 dark:text-indigo-400 font-extrabold' : 'text-slate-700 dark:text-slate-300';
                              return `
                                <div class="text-[10px] hover:underline truncate py-0.5 ${highlightText}" onclick="selectTreeNode('C', '${mEmail}', event, '${dt.id}')">
                                  • ${escapeHtml(meta.name)}
                                </div>
                              `;
                            }).join('')}
                          </div>
                        </div>
                      </div>
                    ` : ''}

                    <!-- Task Teams (3) Columns -->
                    ${taskTeams.map(tt => {
                      const isTTSelected = selectedNode && selectedNode.type === 'taskTeam' && selectedNode.id === tt.id;
                      const ttRing = isTTSelected ? 'ring-4 ring-indigo-500 border-indigo-500 scale-105 shadow-lg' : 'border-slate-200 dark:border-slate-800';
                      return `
                        <div class="tree-col flex flex-col items-center">
                          <div id="tree-node-TT-${tt.id}" class="glass-card rounded-2xl border ${ttRing} p-3.5 shadow-sm w-48 text-left cursor-pointer transition-all hover:shadow-md hover:scale-[1.02]" onclick="selectTreeNode('taskTeam', '${tt.id}', event, '${dt.id}')">
                            <div class="flex items-center mb-2">
                              <div class="flex items-center gap-1.5">
                                <span class="h-4.5 w-4.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-[9px] border border-emerald-200 dark:border-emerald-800 px-1">
                                  3
                                </span>
                                <span class="text-[9px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Equipo Tarea</span>
                              </div>
                            </div>
                            <h5 class="font-bold text-[11px] text-slate-900 dark:text-white uppercase truncate mb-1">${escapeHtml(tt.name)}</h5>
                            <span class="text-[8px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono font-bold uppercase">${escapeHtml(tt.discipline || 'Disciplina')}</span>
                            <div class="mt-2 text-[9px] text-slate-400 italic">
                              ${tt.members?.length || 0} integrantes
                            </div>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    el.diagramTreeViewContainer.innerHTML = treeHtml;
  }

  // Global helper to handle selection from tree view clicking
  window.selectTreeNode = function (type, id, event, teamId) {
    if (event) event.stopPropagation();
    selectedNode = { type, id, teamId };
    renderAllViews();
  };

  function updateSelectionInspector() {
    if (!el.diagramInspectorPanel) return;

    if (!activeProject) {
      el.diagramInspectorPanel.innerHTML = `
        <div class="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-3">
          <span class="material-symbols-outlined text-slate-300 dark:text-slate-700 text-5xl">warning</span>
          <p class="text-xs text-slate-400 italic">Selecciona o carga un proyecto activo.</p>
        </div>
      `;
      return;
    }

    // Default view: Project Overview
    if (!selectedNode || selectedNode.type === 'project') {
      const admins = activeProject.iso19650?.projectAdmins || [];
      const teams = activeProject.iso19650?.deliveryTeams || [];
      let totalTasks = 0;
      let totalMembers = (activeProject.members || []).length;
      teams.forEach(t => {
        totalTasks += (t.taskTeams || []).length;
      });

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-5">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-4">
              <span class="text-[9px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Inspector nora</span>
              <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Gobernanza de Información</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Este panel muestra los metadatos detallados de la persona o equipo seleccionado en el organigrama.
              </p>
            </div>

            <div class="space-y-3">
              <h4 class="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">Resumen del Proyecto</h4>
              
              <div class="grid grid-cols-2 gap-2 text-xs">
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div class="text-[10px] text-slate-400">Total Miembros</div>
                  <div class="text-lg font-black mt-0.5 text-slate-900 dark:text-white">${totalMembers}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div class="text-[10px] text-slate-400">Adjudicadores (A)</div>
                  <div class="text-lg font-black mt-0.5 text-slate-900 dark:text-white">${admins.length}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div class="text-[10px] text-slate-400">Equipos Entrega (B)</div>
                  <div class="text-lg font-black mt-0.5 text-slate-900 dark:text-white">${teams.length}</div>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <div class="text-[10px] text-slate-400">Equipos Tarea (3)</div>
                  <div class="text-lg font-black mt-0.5 text-slate-900 dark:text-white">${totalTasks}</div>
                </div>
              </div>

              <div class="p-3.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100/50 dark:border-indigo-900/30 text-xs">
                <div class="flex items-center gap-1.5 font-bold text-indigo-700 dark:text-indigo-300">
                  <span class="material-symbols-outlined text-[16px]">info</span>
                  <span>Estándar ISO 19650-2</span>
                </div>
                <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Haz clic sobre cualquiera de los nodos circulares del gráfico o sobre las cajas del esquema jerárquico para inspeccionar integrantes en detalle.
                </p>
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="window.switchTab('directory')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-slate-950 hover:bg-black text-white dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">person_search</span>
              <span>Ir al Directorio General</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // A: Adjudicador
    if (selectedNode.type === 'A') {
      const admins = activeProject.iso19650?.projectAdmins || [];
      const listHtml = admins.map(email => {
        const meta = getUserMetadata(email);
        return `
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 flex items-start gap-3">
            <span class="material-symbols-outlined text-slate-400 text-[18px] mt-0.5 shrink-0">account_circle</span>
            <div class="min-w-0">
              <div class="font-bold text-xs text-slate-900 dark:text-white truncate">${escapeHtml(meta.name)}</div>
              <div class="text-[10px] text-slate-400 font-mono truncate">${escapeHtml(meta.email)}</div>
              <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(meta.company)} • ${escapeHtml(meta.cargo)}</div>
            </div>
          </div>
        `;
      }).join('') || `
        <div class="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400 italic">
          No hay administradores designados en este proyecto.
        </div>
      `;

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 text-[9px] font-black uppercase tracking-wider">Rol A</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Administrador de Proyecto</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Designado por el Administrador de Empresa para gobernar y liderar la estructura general del proyecto y sus equipos según ISO 19650.
            </p>

            <div class="space-y-2 mt-2">
              <h4 class="text-[10px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">Administradores Asignados (${admins.length})</h4>
              <div class="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                ${listHtml}
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="window.switchTab('admins')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">shield_person</span>
              <span>Gestionar Administradores</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // B_LEADER: Líder de Entrega (Nodo central izquierdo)
    if (selectedNode.type === 'B_LEADER') {
      const deliveryLeaderEmail = (activeProject.iso19650?.liderEquipoEntrega || '').toLowerCase().trim();
      const meta = deliveryLeaderEmail ? getUserMetadata(deliveryLeaderEmail) : null;
      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[9px] font-black uppercase tracking-wider">Rol B</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Líder de Entrega</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Adjudicatario principal y coordinador general de la producción y entrega de información del proyecto según ISO 19650.
            </p>

            ${meta ? `
              <div class="p-3.5 rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-100/50 dark:border-blue-900/30 space-y-1.5">
                <div class="font-black text-xs text-slate-800 dark:text-slate-200">${escapeHtml(meta.name)}</div>
                <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(meta.email)}</div>
                <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(meta.company)} • ${escapeHtml(meta.cargo)}</div>
              </div>
            ` : `
              <div class="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400 italic">
                Sin Líder de Entrega asignado.
              </div>
            `}
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="window.switchTab('delivery')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">hub</span>
              <span>Gestionar Equipos de Entrega</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // B: Delivery Team Leader
    if (selectedNode.type === 'B') {
      const teams = activeProject.iso19650?.deliveryTeams || [];
      const dt = teams.find(t => t.id === selectedNode.id);
      if (!dt) {
        clearInspectorSelection();
        return;
      }

      const leadMeta = getUserMetadata(dt.leadEmail);
      const members = dt.members || [];
      const taskTeams = dt.taskTeams || [];

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[9px] font-black uppercase tracking-wider">Rol B</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Líder de Entrega</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div>
              <div class="text-[9px] font-black uppercase tracking-widest text-slate-400">Equipo de Entrega</div>
              <div class="text-sm font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wide mt-0.5">${escapeHtml(dt.name)}</div>
              ${dt.description ? `<p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 italic leading-relaxed">"${escapeHtml(dt.description)}"</p>` : ''}
            </div>

            <!-- Leader info card -->
            <div class="p-3.5 rounded-2xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-100/50 dark:border-blue-900/30 space-y-1.5">
              <div class="text-[9px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1">
                <span class="material-symbols-outlined text-[12px]">stars</span> Adjudicatario Principal
              </div>
              <div>
                <div class="font-black text-xs text-slate-800 dark:text-slate-200">${escapeHtml(leadMeta.name || 'Sin Líder Asignado')}</div>
                <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(leadMeta.email || '-')}</div>
                <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(leadMeta.company)} • ${escapeHtml(leadMeta.cargo)}</div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2 text-xs">
              <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                <div class="text-[9px] text-slate-400 uppercase tracking-wider">Miembros C</div>
                <div class="font-bold text-sm text-slate-900 dark:text-white mt-0.5">${members.length}</div>
              </div>
              <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                <div class="text-[9px] text-slate-400 uppercase tracking-wider">Equipos Tarea</div>
                <div class="font-bold text-sm text-slate-900 dark:text-white mt-0.5">${taskTeams.length}</div>
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="scrollToTeamCard('${dt.id}')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">visibility</span>
              <span>Ver en Equipos de Entrega</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // C: Other Adjudicatarios (Miembros)
    if (selectedNode.type === 'C') {
      const teams = activeProject.iso19650?.deliveryTeams || [];
      const dt = teams.find(t => t.id === selectedNode.teamId);
      if (!dt) {
        clearInspectorSelection();
        return;
      }

      const mEmail = selectedNode.id;
      const meta = getUserMetadata(mEmail);

      // Find task teams this member belongs to
      const memberTaskTeams = (dt.taskTeams || []).filter(tt => (tt.members || []).some(email => email.toLowerCase().trim() === mEmail.toLowerCase().trim()));
      const taskTeamsListHtml = memberTaskTeams.map(tt => `
        <span class="inline-flex items-center gap-1 py-0.5 px-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold border border-emerald-100 dark:border-emerald-900/40">
          <span class="material-symbols-outlined text-[10px]">task_alt</span>
          <span>${escapeHtml(tt.name)}</span>
        </span>
      `).join(' ') || '<span class="text-[10px] text-slate-400 italic">Ningún Equipo de Tarea asignado</span>';

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-[9px] font-black uppercase tracking-wider">Rol C</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Adjudicatario (Miembro)</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <!-- Member profile details -->
            <div class="space-y-3">
              <div class="flex items-center gap-3">
                <div class="h-10 w-10 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 flex items-center justify-center font-black text-sm border border-purple-200/50 dark:border-purple-900/30">
                  C
                </div>
                <div class="min-w-0">
                  <div class="font-black text-xs text-slate-900 dark:text-white truncate">${escapeHtml(meta.name)}</div>
                  <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(meta.email)}</div>
                </div>
              </div>

              <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-2 text-[11px]">
                <div><strong class="text-slate-400 uppercase tracking-wider text-[9px]">Empresa:</strong> <span class="text-slate-800 dark:text-slate-200 font-semibold">${escapeHtml(meta.company || '-')}</span></div>
                <div><strong class="text-slate-400 uppercase tracking-wider text-[9px]">Cargo / Rol:</strong> <span class="text-slate-800 dark:text-slate-200">${escapeHtml(meta.cargo || '-')}</span></div>
                ${meta.especialidad ? `<div><strong class="text-slate-400 uppercase tracking-wider text-[9px]">Especialidad:</strong> <span class="text-slate-800 dark:text-slate-200">${escapeHtml(meta.especialidad)}</span></div>` : ''}
              </div>

              <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-1.5">
                <div class="text-[9px] font-black uppercase tracking-wider text-slate-400">Pertenece al Equipo de Entrega</div>
                <div class="text-[11px] font-extrabold text-indigo-600 dark:text-indigo-400 uppercase">${escapeHtml(dt.name)}</div>
              </div>

              <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-1.5">
                <div class="text-[9px] font-black uppercase tracking-wider text-slate-400">Equipos de Tarea (Especialidades)</div>
                <div class="flex flex-wrap gap-1">${taskTeamsListHtml}</div>
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="scrollToTeamCard('${dt.id}')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">visibility</span>
              <span>Ver en Equipos de Entrega</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // D: Líder de Obra
    if (selectedNode.type === 'D') {
      const directorEmail = activeProject.iso19650?.directorDeObra || '';
      const meta = getUserMetadata(directorEmail);
      const contentHtml = directorEmail ? `
        <div class="p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-100/50 dark:border-amber-900/30 space-y-1.5">
          <div class="text-[9px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <span class="material-symbols-outlined text-[12px]">stars</span> Líder de Obra
          </div>
          <div>
            <div class="font-black text-xs text-slate-800 dark:text-slate-200">${escapeHtml(meta.name)}</div>
            <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(meta.email)}</div>
            <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(meta.company)} • ${escapeHtml(meta.cargo)}</div>
          </div>
        </div>
      ` : `
        <div class="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400 italic">
          No hay Líder de Obra designado en este proyecto.
        </div>
      `;

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[9px] font-black uppercase tracking-wider">Rol D</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Líder de Obra</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Es la máxima autoridad técnica del receptor del proyecto y supervisión de obra, encargada de validar la conformidad de la información entregada.
            </p>

            <div class="space-y-2 mt-2">
              ${contentHtml}
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="window.switchTab('receiver')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">construction</span>
              <span>Gestionar Equipos de Obra</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // O: Receiver Team Leader
    if (selectedNode.type === 'O') {
      const receiverTeams = activeProject.iso19650?.receiverTeams || [];
      const rt = receiverTeams.find(t => t.id === selectedNode.id);
      if (!rt) {
        clearInspectorSelection();
        return;
      }

      const leadMeta = getUserMetadata(rt.leadEmail);
      const members = rt.members || [];

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[9px] font-black uppercase tracking-wider">Rol O</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Líder de Recepción</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div>
              <div class="text-[9px] font-black uppercase tracking-widest text-slate-400">Equipo de Recepción</div>
              <div class="text-sm font-black text-amber-600 dark:text-amber-400 uppercase tracking-wide mt-0.5">${escapeHtml(rt.name)}</div>
              ${rt.description ? `<p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 italic leading-relaxed">"${escapeHtml(rt.description)}"</p>` : ''}
            </div>

            <!-- Leader info card -->
            <div class="p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-100/50 dark:border-amber-900/30 space-y-1.5">
              <div class="text-[9px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <span class="material-symbols-outlined text-[12px]">stars</span> Receptor Principal
              </div>
              <div>
                <div class="font-black text-xs text-slate-800 dark:text-slate-200">${escapeHtml(leadMeta.name || 'Sin Líder Asignado')}</div>
                <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(leadMeta.email || '-')}</div>
                <div class="text-[10px] text-slate-500 mt-0.5">${escapeHtml(leadMeta.company)} • ${escapeHtml(leadMeta.cargo)}</div>
              </div>
            </div>

            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
              <div class="text-[9px] text-slate-400 uppercase tracking-wider">Miembros M</div>
              <div class="font-bold text-sm text-slate-900 dark:text-white mt-0.5">${members.length}</div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="scrollToReceiverTeamCard('${rt.id}')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">visibility</span>
              <span>Ver en Equipos Receptores</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // M: Receiver Member
    if (selectedNode.type === 'M') {
      const receiverTeams = activeProject.iso19650?.receiverTeams || [];
      const rt = receiverTeams.find(t => t.id === selectedNode.teamId);
      if (!rt) {
        clearInspectorSelection();
        return;
      }

      const mEmail = selectedNode.id;
      const meta = getUserMetadata(mEmail);

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[9px] font-black uppercase tracking-wider">Rol M</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Miembro Receptor</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <!-- Member profile details -->
            <div class="space-y-3">
              <div class="flex items-center gap-3">
                <div class="h-10 w-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black text-sm border border-amber-200/50 dark:border-amber-900/30">
                  M
                </div>
                <div class="min-w-0">
                  <div class="font-black text-xs text-slate-900 dark:text-white truncate">${escapeHtml(meta.name)}</div>
                  <div class="text-[9px] text-slate-400 font-mono truncate">${escapeHtml(meta.email)}</div>
                </div>
              </div>

              <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-2 text-[11px]">
                <div><strong class="text-slate-400 uppercase tracking-wider text-[9px]">Empresa:</strong> <span class="text-slate-800 dark:text-slate-200 font-semibold">${escapeHtml(meta.company || '-')}</span></div>
                <div><strong class="text-slate-400 uppercase tracking-wider text-[9px]">Cargo / Rol:</strong> <span class="text-slate-800 dark:text-slate-200">${escapeHtml(meta.cargo || '-')}</span></div>
                ${meta.especialidad ? `<div><strong class="text-slate-400 uppercase tracking-wider text-[9px]">Especialidad:</strong> <span class="text-slate-800 dark:text-slate-200">${escapeHtml(meta.especialidad)}</span></div>` : ''}
              </div>

              <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-1.5">
                <div class="text-[9px] font-black uppercase tracking-wider text-slate-400">Pertenece al Equipo Receptor</div>
                <div class="text-[11px] font-extrabold text-amber-600 dark:text-amber-400 uppercase">${escapeHtml(rt.name)}</div>
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="scrollToReceiverTeamCard('${rt.id}')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">visibility</span>
              <span>Ver en Equipos Receptores</span>
            </button>
          </div>
        </div>
      `;
      return;
    }

    // taskTeam
    if (selectedNode.type === 'taskTeam') {
      const teams = activeProject.iso19650?.deliveryTeams || [];
      const dt = teams.find(t => t.id === selectedNode.teamId);
      if (!dt) {
        clearInspectorSelection();
        return;
      }
      const tt = (dt.taskTeams || []).find(t => t.id === selectedNode.id);
      if (!tt) {
        clearInspectorSelection();
        return;
      }

      const teamMembersList = (tt.members || []).map(mEmail => {
        const meta = getUserMetadata(mEmail);
        return `
          <div class="py-1 px-2 rounded-lg bg-slate-50 dark:bg-slate-800/30 text-[10px] flex items-center justify-between">
            <span class="font-bold text-slate-700 dark:text-slate-300 truncate">${escapeHtml(meta.name)}</span>
            <span class="text-slate-400 font-mono text-[8px] truncate max-w-[120px]">${escapeHtml(meta.email)}</span>
          </div>
        `;
      }).join('') || '<div class="text-[10px] text-slate-400 italic py-1">Sin miembros asignados a esta especialidad</div>';

      el.diagramInspectorPanel.innerHTML = `
        <div class="flex flex-col h-full justify-between">
          <div class="space-y-4">
            <div class="border-b border-slate-100 dark:border-slate-800/60 pb-3 flex items-start justify-between">
              <div>
                <span class="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[9px] font-black uppercase tracking-wider">Nivel 3</span>
                <h3 class="text-base font-black text-slate-900 dark:text-white mt-1">Equipo de Tarea</h3>
              </div>
              <button onclick="clearInspectorSelection(event)" class="text-slate-400 hover:text-slate-600 dark:hover:text-white" title="Limpiar selección">
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div>
              <div class="text-[9px] font-black uppercase tracking-widest text-slate-400">Especialidad / Tarea</div>
              <div class="text-sm font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-wide mt-0.5">${escapeHtml(tt.name)}</div>
              <div class="mt-1.5 flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                <strong class="uppercase text-[8px] text-slate-400">Disciplina:</strong>
                <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-bold">${escapeHtml(tt.discipline || 'Ninguna')}</span>
              </div>
            </div>

            <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-1">
              <div class="text-[9px] font-black uppercase tracking-wider text-slate-400">Equipo de Entrega Principal (B)</div>
              <div class="text-[11px] font-bold text-slate-800 dark:text-slate-200 uppercase">${escapeHtml(dt.name)}</div>
            </div>

            <div class="border-t border-slate-100 dark:border-slate-800/60 pt-3 space-y-2">
              <div class="text-[9px] font-black uppercase tracking-wider text-slate-400">Integrantes de la Especialidad (${tt.members?.length || 0})</div>
              <div class="space-y-1.5 max-h-[180px] overflow-y-auto pr-1">
                ${teamMembersList}
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-slate-100 dark:border-slate-800/60 mt-4 flex flex-col gap-2">
            <button onclick="scrollToTeamCard('${dt.id}')" class="w-full inline-flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold uppercase tracking-wider transition-all shadow-sm">
              <span class="material-symbols-outlined text-[16px]">visibility</span>
              <span>Ver en Equipos de Entrega</span>
            </button>
          </div>
        </div>
      `;
      return;
    }
  }

  // Global helper functions to clear selection or scroll to cards
  window.clearInspectorSelection = function (event) {
    if (event) event.stopPropagation();
    selectedNode = { type: 'project', id: null };
    renderAllViews();
  };

  window.scrollToTeamCard = function (teamId) {
    window.switchTab('delivery');
    setTimeout(() => {
      const card = document.getElementById(`delivery-team-card-${teamId}`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('ring-4', 'ring-purple-500');
        setTimeout(() => card.classList.remove('ring-4', 'ring-purple-500'), 2500);
      }
    }, 120);
  };

  window.scrollToReceiverTeamCard = function (teamId) {
    window.switchTab('receiver');
    setTimeout(() => {
      const card = document.getElementById(`receiver-team-card-${teamId}`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('ring-4', 'ring-amber-500');
        setTimeout(() => card.classList.remove('ring-4', 'ring-amber-500'), 2500);
      }
    }, 120);
  };

  function updateDiagramTransform() {
    if (!el.isoDiagramViewportWrapper) return;
    el.isoDiagramViewportWrapper.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomScale})`;
    const zoomIndicator = document.getElementById('zoom-indicator');
    if (zoomIndicator) {
      zoomIndicator.textContent = `${Math.round(zoomScale * 100)}%`;
    }
  }

  function setupDiagramInteractions() {
    if (!el.isoDiagramCanvas) return;

    // Mouse drag (pan) events on canvas
    el.isoDiagramCanvas.addEventListener('mousedown', (e) => {
      // Only pan on left click
      if (e.button !== 0) return;
      isDragging = true;
      startX = e.clientX - panX;
      startY = e.clientY - panY;
      el.isoDiagramCanvas.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      panX = e.clientX - startX;
      panY = e.clientY - startY;
      updateDiagramTransform();
    });

    window.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        if (el.isoDiagramCanvas) {
          el.isoDiagramCanvas.style.cursor = 'grab';
        }
      }
    });

    // Zoom on wheel (scroll)
    el.isoDiagramCanvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const zoomFactor = 1.1;
      let newScale = zoomScale;
      if (e.deltaY < 0) {
        newScale = Math.min(MAX_ZOOM, zoomScale * zoomFactor);
      } else {
        newScale = Math.max(MIN_ZOOM, zoomScale / zoomFactor);
      }
      zoomScale = newScale;
      updateDiagramTransform();
    }, { passive: false });

    // Toolbar Zoom Button handlers
    const btnZoomIn = document.getElementById('btn-zoom-in');
    const btnZoomOut = document.getElementById('btn-zoom-out');
    const btnZoomReset = document.getElementById('btn-zoom-reset');

    if (btnZoomIn) {
      btnZoomIn.addEventListener('click', () => {
        zoomScale = Math.min(MAX_ZOOM, zoomScale + ZOOM_STEP);
        updateDiagramTransform();
      });
    }

    if (btnZoomOut) {
      btnZoomOut.addEventListener('click', () => {
        zoomScale = Math.max(MIN_ZOOM, zoomScale - ZOOM_STEP);
        updateDiagramTransform();
      });
    }

    if (btnZoomReset) {
      btnZoomReset.addEventListener('click', () => {
        zoomScale = 1.0;
        panX = 0;
        panY = 0;
        updateDiagramTransform();
      });
    }

    // View toggles
    const btnViewRadial = document.getElementById('btn-view-radial');
    const btnViewCards = document.getElementById('btn-view-cards');

    if (btnViewRadial) {
      btnViewRadial.addEventListener('click', () => {
        diagramViewMode = 'radial';
        renderDiagramStage();
      });
    }

    if (btnViewCards) {
      btnViewCards.addEventListener('click', () => {
        diagramViewMode = 'cards';
        renderDiagramStage();
      });
    }

    // Fullscreen Mode Toggle
    const btnFullscreen = document.getElementById('btn-fullscreen-toggle');
    if (btnFullscreen) {
      btnFullscreen.addEventListener('click', () => {
        toggleFullscreen();
      });
    }
  }

  function toggleFullscreen() {
    if (!el.isoDiagramCanvas) return;
    const isFs = el.isoDiagramCanvas.classList.contains('diagram-fullscreen');
    const fsIcon = document.querySelector('.id-fs-icon');

    if (isFs) {
      el.isoDiagramCanvas.classList.remove('diagram-fullscreen');
      if (fsIcon) fsIcon.textContent = 'fullscreen';
      // Reset view to avoid drawing issues
      zoomScale = 1.0;
      panX = 0;
      panY = 0;
      updateDiagramTransform();
    } else {
      el.isoDiagramCanvas.classList.add('diagram-fullscreen');
      if (fsIcon) fsIcon.textContent = 'fullscreen_exit';
      // Center and scale slightly up inside fullscreen view
      zoomScale = 1.15;
      panX = 0;
      panY = 0;
      updateDiagramTransform();
      window.showToast('Presiona ESC o haz clic en el botón para salir de pantalla completa.', 'info');
    }
  }

  // Escape key to exit fullscreen
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (el.isoDiagramCanvas && el.isoDiagramCanvas.classList.contains('diagram-fullscreen')) {
        toggleFullscreen();
      }
    }
  });

  // --- PESTAÑA: PERSONAL PROYECTO (PERSONAL AUTORIZADO) ---
  function renderAuthorizedMembersTab() {
    const countEl = document.getElementById('project-members-count');
    const tbody = document.getElementById('authorized-directory-table-body');
    if (!tbody || !activeProject) return;

    const assignedMembers = Array.isArray(activeProject.members) ? activeProject.members : [];
    if (countEl) {
      countEl.textContent = `${assignedMembers.length} ${assignedMembers.length === 1 ? 'Miembro Asignado' : 'Miembros Asignados'}`;
    }

    const searchInput = document.getElementById('authorized-directory-search');
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();

    const userMap = new Map();

    const upsertUser = (entry) => {
      if (!entry || !entry.email) return;
      const email = String(entry.email).toLowerCase().trim();
      if (!email) return;
      if (userMap.has(email)) {
        const existing = userMap.get(email);
        userMap.set(email, {
          ...existing,
          ...entry,
          email,
          nombre: (entry.nombre && entry.nombre !== email.split('@')[0]) ? entry.nombre : (existing.nombre || entry.nombre),
          empresa: entry.empresa || existing.empresa,
          rol: entry.rol || existing.rol,
          especialidad: entry.especialidad || existing.especialidad,
          cargo: entry.cargo || existing.cargo
        });
        return;
      }
      userMap.set(email, { ...entry, email });
    };

    // 1) Miembros de la empresa actual
    const companyMembers = Array.isArray(currentCompany?.members) ? currentCompany.members : [];
    companyMembers.forEach(m => {
      if (!m.email) return;
      const email = String(m.email).toLowerCase().trim();
      upsertUser({
        email,
        nombre: getUserRegisteredName(email),
        empresa: getUserRegisteredCompany(email),
        rol: m.role || 'INVITADO',
        especialidad: m.especialidad || '',
        cargo: m.cargo || ''
      });
    });

    // 2) Administradores de la empresa actual
    const companyAdmins = Array.isArray(currentCompany?.admins) ? currentCompany.admins : [];
    companyAdmins.forEach(adminEmail => {
      if (!adminEmail) return;
      const email = String(adminEmail).toLowerCase().trim();
      upsertUser({
        email,
        nombre: getUserRegisteredName(email),
        empresa: currentCompany?.name || 'Empresa',
        rol: 'ADMINISTRADOR_EMPRESA',
        especialidad: '',
        cargo: 'Administrador de Empresa'
      });
    });

    // 3) Enriquecer datos con Directorio Global de Nora (Google Sheets) SOLO para usuarios ya pertenecientes a esta empresa
    if (Array.isArray(allDirectoryUsers)) {
      allDirectoryUsers.forEach(du => {
        if (!du.email) return;
        const email = String(du.email).toLowerCase().trim();
        if (userMap.has(email)) {
          const existing = userMap.get(email);
          userMap.set(email, {
            ...existing,
            nombre: (existing.nombre && existing.nombre !== email.split('@')[0]) ? existing.nombre : (du.nombre || existing.nombre),
            especialidad: existing.especialidad || du.especialidad || '',
            cargo: existing.cargo || du.cargo || '',
            rol: existing.rol && existing.rol !== 'INVITADO' ? existing.rol : (du.rol || existing.rol)
          });
        }
      });
    }

    // 4) Miembros ya en activeProject.members (estrictamente filtrados a la empresa del proyecto)
    assignedMembers.forEach(pm => {
      const email = String(pm).toLowerCase().trim();
      const isFromCurrentCompany = (Array.isArray(currentCompany?.members) && currentCompany.members.some(m => String(m.email).toLowerCase().trim() === email)) ||
                                   (Array.isArray(currentCompany?.admins) && currentCompany.admins.some(a => String(a).toLowerCase().trim() === email));
      if (isFromCurrentCompany && !userMap.has(email)) {
        upsertUser({
          email,
          nombre: getUserRegisteredName(email),
          empresa: currentCompany?.name || 'Empresa',
          rol: 'MIEMBRO',
          especialidad: '',
          cargo: ''
        });
      }
    });

    const availableUsers = Array.from(userMap.values());

    // Filtrar por búsqueda
    const filtered = availableUsers.filter(u => {
      const matchName = (u.nombre || '').toLowerCase().includes(query);
      const matchEmail = (u.email || '').toLowerCase().includes(query);
      const matchEmpresa = (u.empresa || '').toLowerCase().includes(query);
      const matchCargo = (u.cargo || '').toLowerCase().includes(query);
      const matchEspecialidad = (u.especialidad || '').toLowerCase().includes(query);
      return matchName || matchEmail || matchEmpresa || matchCargo || matchEspecialidad;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No se encontraron usuarios que coincidan con la búsqueda.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered.map(u => {
      const email = String(u.email).toLowerCase().trim();
      const isAssigned = assignedMembers.some(m => String(m).toLowerCase().trim() === email);
      const branch = (activeProject.iso19650?.memberBranches?.[email]) || '';

      const rawRol = String(u.rol || '').toUpperCase().trim();
      const isSuper = ['SUPER_ADMINISTRADOR', 'SUPERADMIN', 'SUPER_ADMIN'].includes(rawRol) ||
                      (typeof portalConfig !== 'undefined' && Array.isArray(portalConfig?.superAdmins) && portalConfig.superAdmins.some(s => String(s || '').toLowerCase().trim() === email));
      const isCompAdmin = (Array.isArray(currentCompany?.admins) && currentCompany.admins.some(a => String(a || '').toLowerCase().trim() === email)) ||
                          (Array.isArray(currentCompany?.members) && currentCompany.members.some(m => m?.email?.toLowerCase().trim() === email && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR')));
      const isProjAdmin = Array.isArray(activeProject?.iso19650?.projectAdmins) &&
                          activeProject.iso19650.projectAdmins.some(a => (typeof a === 'string' ? a : a?.email || '').toLowerCase().trim() === email);
      const userEmpNorm = String(u.empresa || '').toLowerCase().trim();
      const curEmpNorm = String(currentCompany?.name || '').toLowerCase().trim();
      const isSameCompany = !userEmpNorm || !curEmpNorm || userEmpNorm === curEmpNorm;
      const isCompMember = isSameCompany && Array.isArray(currentCompany?.members) &&
                           currentCompany.members.some(m => m?.email?.toLowerCase().trim() === email && m.role !== 'INVITADO');
      const displayRol = isSuper ? 'SUPER_ADMINISTRADOR'
                       : isCompAdmin ? 'ADMINISTRADOR_EMPRESA'
                       : isProjAdmin ? 'ADMIN_PROYECTO'
                       : isCompMember ? 'MIEMBRO'
                       : 'INVITADO';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
          <td class="py-3 px-4">
            <div class="font-bold text-slate-900 dark:text-white">${escapeHtml(u.nombre || 'Sin Nombre')}</div>
            <div class="text-xs text-slate-500">${escapeHtml(u.empresa || currentCompany?.name || 'Empresa')}</div>
          </td>
          <td class="py-3 px-4 text-xs font-mono">
            <div class="text-slate-700 dark:text-slate-300">${escapeHtml(email)}</div>
            <span class="inline-block mt-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-sans font-semibold text-slate-600 dark:text-slate-300 text-[10px] uppercase tracking-wider">${escapeHtml(u.cargo || u.especialidad || 'Sin Cargo')}</span>
          </td>
          <td class="py-3 px-4">
            <select onchange="changeMemberBranch('${email}', this.value)" ${canManageProjectStructure ? '' : 'disabled'} class="w-full max-w-[195px] rounded-xl border text-xs py-1.5 px-2.5 font-bold focus:ring-2 focus:ring-indigo-500 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
              branch === 'delivery' 
                ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800' 
                : branch === 'receiver' 
                ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800' 
                : branch === 'bim'
                ? 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-800'
                : branch === 'direccion'
                ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
            }">
              <option value="" ${branch === '' ? 'selected' : ''}>-- Sin Selección --</option>
              <option value="delivery" ${branch === 'delivery' ? 'selected' : ''}>🟣 Equipo de Entrega</option>
              <option value="receiver" ${branch === 'receiver' ? 'selected' : ''}>🟠 Equipo Receptor</option>
              <option value="bim" ${branch === 'bim' ? 'selected' : ''}>🔷 Equipo BIM</option>
              <option value="direccion" ${branch === 'direccion' ? 'selected' : ''}>🔵 Dirección</option>
            </select>
          </td>
          <td class="py-3 px-4 text-xs text-slate-500 font-semibold uppercase tracking-wider">${escapeHtml(displayRol)}</td>
          <td class="py-3 px-4 text-center">
            ${isAssigned 
              ? `<button onclick="toggleAuthorizedMember('${email}', false)" ${canManageProjectStructure ? '' : 'disabled'} class="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950 hover:bg-rose-100 dark:hover:bg-rose-900 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 px-3 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                  <span class="material-symbols-outlined text-[16px]">person_remove</span>
                  <span>Remover</span>
                 </button>`
              : `<button onclick="toggleAuthorizedMember('${email}', true)" ${canManageProjectStructure ? '' : 'disabled'} class="inline-flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950 hover:bg-emerald-100 dark:hover:bg-emerald-900 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-200 px-3 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
                  <span class="material-symbols-outlined text-[16px]">person_add</span>
                  <span>Asignar</span>
                 </button>`
            }
          </td>
        </tr>
      `;
    }).join('');
  }

  // Asignar rama delimitadora ISO 19650 (Equipo de Entrega vs Equipo Receptor)
  window.changeMemberBranch = function (email, newBranch) {
    if (!canManageProjectStructure) {
      window.showToast('Solo administradores de proyecto o empresa pueden asignar la rama ISO 19650.', 'error');
      return;
    }
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail || !activeProject) return;

    if (!activeProject.iso19650) {
      activeProject.iso19650 = { projectAdmins: [], deliveryTeams: [], receiverTeams: [], directorDeObra: '', liderEquipoEntrega: '', memberBranches: {} };
    }
    if (!activeProject.iso19650.memberBranches) {
      activeProject.iso19650.memberBranches = {};
    }

    // Auto-agregar a activeProject.members si no está ya
    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    if (newBranch && !activeProject.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
      activeProject.members.push(cleanEmail);
    }

    activeProject.iso19650.memberBranches[cleanEmail] = newBranch;

    // Si cambia de rama, desvincular de la otra rama para mantener la segregación estricta
    if (newBranch === 'delivery') {
      (activeProject.iso19650.receiverTeams || []).forEach(rt => {
        if ((rt.leadEmail || '').toLowerCase().trim() === cleanEmail) rt.leadEmail = '';
        rt.members = (rt.members || []).filter(m => m.toLowerCase().trim() !== cleanEmail);
        (rt.taskTeams || []).forEach(tt => {
          tt.members = (tt.members || []).filter(m => m.toLowerCase().trim() !== cleanEmail);
        });
      });
    } else if (newBranch === 'receiver') {
      (activeProject.iso19650.deliveryTeams || []).forEach(dt => {
        if ((dt.leadEmail || '').toLowerCase().trim() === cleanEmail) dt.leadEmail = '';
        dt.members = (dt.members || []).filter(m => m.toLowerCase().trim() !== cleanEmail);
        (dt.taskTeams || []).forEach(tt => {
          tt.members = (tt.members || []).filter(m => m.toLowerCase().trim() !== cleanEmail);
        });
      });
    } else {
      removeUserFromOtherTeams(cleanEmail, {});
    }

    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
    const branchName = newBranch === 'delivery' ? 'Equipo de Entrega (Morado)' : newBranch === 'receiver' ? 'Equipo Receptor (Naranja)' : newBranch === 'bim' ? 'Equipo BIM (Cian)' : newBranch === 'direccion' ? 'Dirección (Azul)' : 'Sin Asignar';
    window.showToast(`${getUserRegisteredName(cleanEmail)} asignado a: ${branchName}`, 'success');
  };

  window.toggleAuthorizedMember = function (email, assign) {
    if (!activeProject) return;
    const cleanEmail = email.toLowerCase().trim();
    if (!Array.isArray(activeProject.members)) activeProject.members = [];

    if (assign) {
      if (!activeProject.members.some(m => m.toLowerCase().trim() === cleanEmail)) {
        activeProject.members.push(cleanEmail);
      }
    } else {
      activeProject.members = activeProject.members.filter(m => m.toLowerCase().trim() !== cleanEmail);

      // Si removemos del proyecto, también removemos de todos los equipos y ramas
      if (activeProject.iso19650?.memberBranches) {
        delete activeProject.iso19650.memberBranches[cleanEmail];
      }
      if (Array.isArray(activeProject.equiposDeTarea)) {
        activeProject.equiposDeTarea.forEach(team => {
          if (Array.isArray(team.members)) {
            team.members = team.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
          }
        });
      }
      if (activeProject.iso19650 && Array.isArray(activeProject.iso19650.deliveryTeams)) {
        activeProject.iso19650.deliveryTeams.forEach(dt => {
          if (Array.isArray(dt.members)) {
            dt.members = dt.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
          }
          if (Array.isArray(dt.taskTeams)) {
            dt.taskTeams.forEach(tt => {
              if (Array.isArray(tt.members)) {
                tt.members = tt.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
              }
            });
          }
        });
      }
      if (activeProject.iso19650 && Array.isArray(activeProject.iso19650.receiverTeams)) {
        activeProject.iso19650.receiverTeams.forEach(rt => {
          if (Array.isArray(rt.members)) {
            rt.members = rt.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
          }
          if (Array.isArray(rt.taskTeams)) {
            rt.taskTeams.forEach(tt => {
              if (Array.isArray(tt.members)) {
                tt.members = tt.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
              }
            });
          }
        });
      }
    }

    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
    window.showToast(assign ? 'Miembro asignado al proyecto con éxito.' : 'Miembro removido del proyecto.', assign ? 'success' : 'info');
  };

  const authSearchInput = document.getElementById('authorized-directory-search');
  if (authSearchInput) {
    authSearchInput.addEventListener('input', renderAuthorizedMembersTab);
  }

  // --- 3. PESTAÑA: 1. LIDERAZGO DEL PROYECTO (ADMINISTRADORES Y LÍDERES) ---
  function renderProjectAdminsTab() {
    if (!el.projectAdminsContainer || !activeProject) return;
    const projectAdmins = activeProject.iso19650?.projectAdmins || [];
    const deliveryLeaderEmail = (activeProject.iso19650?.liderEquipoEntrega || '').toLowerCase().trim();
    const directorEmail = (activeProject.iso19650?.directorDeObra || '').toLowerCase().trim();

    // 1. Cards de Administradores de Proyecto (Rol A)
    const adminCardsHtml = projectAdmins.map(email => {
      const meta = getUserMetadata(email);
      return `
        <div class="rounded-2xl p-5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm relative group hover:border-blue-400 transition-all flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex items-center justify-between">
              <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-mono text-[10px] font-bold uppercase">
                <span class="material-symbols-outlined text-[13px]">shield_person</span> ROL A • ADMIN PROYECTO
              </span>
              ${canManageProjectAdmins ? `
                <button onclick="removeProjectAdmin('${email}')" class="text-slate-400 hover:text-rose-600 transition-colors p-1" title="Remover Administrador de Proyecto">
                  <span class="material-symbols-outlined text-[18px]">person_remove</span>
                </button>
              ` : ''}
            </div>

            <div>
              <h4 class="font-bold text-sm text-slate-900 dark:text-white">${escapeHtml(meta.name)}</h4>
              <p class="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">${escapeHtml(meta.email)}</p>
            </div>

            <div class="pt-2 border-t border-slate-100 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div><strong class="text-slate-400 text-[10px] uppercase tracking-wider">Empresa:</strong> ${escapeHtml(meta.company)}</div>
              <div><strong class="text-slate-400 text-[10px] uppercase tracking-wider">Cargo:</strong> ${escapeHtml(meta.cargo)}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    const emptyAdminHtml = `
      <div class="rounded-2xl p-5 border border-dashed border-blue-200 dark:border-blue-900/50 bg-blue-50/20 dark:bg-blue-950/20 flex flex-col items-center justify-center text-center py-8">
        <span class="material-symbols-outlined text-blue-400 text-3xl mb-1">shield_person</span>
        <div class="text-xs font-bold text-slate-700 dark:text-slate-300">Sin Administrador de Proyecto designado</div>
        <p class="text-[11px] text-slate-400 mt-0.5">Designado por el Administrador de Empresa o Super Admin.</p>
        ${canManageProjectAdmins ? `
          <button onclick="openAddProjectAdminModal()" class="mt-3 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold uppercase tracking-wider transition-all cursor-pointer shadow-sm">
            Designar Admin. Proyecto
          </button>
        ` : ''}
      </div>
    `;

    // 2. Card de Líder de Equipo de Entrega (Rol B)
    let deliveryLeadCardHtml = '';
    if (deliveryLeaderEmail) {
      const meta = getUserMetadata(deliveryLeaderEmail);
      deliveryLeadCardHtml = `
        <div class="rounded-2xl p-5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm relative group hover:border-indigo-400 transition-all flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex items-center justify-between">
              <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono text-[10px] font-bold uppercase">
                <span class="material-symbols-outlined text-[13px]">hub</span> ROL B • LÍDER EQUIPO ENTREGA
              </span>
              ${canManageProjectStructure ? `
                <button onclick="removeDeliveryLeader('${deliveryLeaderEmail}')" class="text-slate-400 hover:text-rose-600 transition-colors p-1" title="Remover Líder de Entrega">
                  <span class="material-symbols-outlined text-[18px]">person_remove</span>
                </button>
              ` : ''}
            </div>

            <div>
              <h4 class="font-bold text-sm text-slate-900 dark:text-white">${escapeHtml(meta.name)}</h4>
              <p class="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">${escapeHtml(meta.email)}</p>
            </div>

            <div class="pt-2 border-t border-slate-100 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div><strong class="text-slate-400 text-[10px] uppercase tracking-wider">Empresa:</strong> ${escapeHtml(meta.company)}</div>
              <div><strong class="text-slate-400 text-[10px] uppercase tracking-wider">Cargo:</strong> ${escapeHtml(meta.cargo)}</div>
            </div>
          </div>
        </div>
      `;
    } else {
      deliveryLeadCardHtml = `
        <div class="rounded-2xl p-5 border border-dashed border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/20 dark:bg-indigo-950/20 flex flex-col items-center justify-center text-center py-8">
          <span class="material-symbols-outlined text-indigo-400 text-3xl mb-1">hub</span>
          <div class="text-xs font-bold text-slate-700 dark:text-slate-300">Sin Líder de Equipo de Entrega designado</div>
          <p class="text-[11px] text-slate-400 mt-0.5">Designado por el Admin. Proyecto, Admin. Empresa o Super Admin.</p>
          ${canManageProjectStructure ? `
            <button onclick="openAddDeliveryLeaderModal()" class="mt-3 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold uppercase tracking-wider transition-all cursor-pointer shadow-sm">
              Designar Líder de Entrega
            </button>
          ` : ''}
        </div>
      `;
    }

    // 3. Card de Líder de Equipo de Obra (Rol D)
    let obraDirectorCardHtml = '';
    if (directorEmail) {
      const meta = getUserMetadata(directorEmail);
      obraDirectorCardHtml = `
        <div class="rounded-2xl p-5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm relative group hover:border-amber-400 transition-all flex flex-col justify-between">
          <div class="space-y-3">
            <div class="flex items-center justify-between">
              <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-mono text-[10px] font-bold uppercase">
                <span class="material-symbols-outlined text-[13px]">engineering</span> ROL D • LÍDER EQUIPO DE OBRA
              </span>
              ${canManageProjectStructure ? `
                <button onclick="removeProjectDirector('${directorEmail}')" class="text-slate-400 hover:text-rose-600 transition-colors p-1" title="Remover Líder de Obra">
                  <span class="material-symbols-outlined text-[18px]">person_remove</span>
                </button>
              ` : ''}
            </div>

            <div>
              <h4 class="font-bold text-sm text-slate-900 dark:text-white">${escapeHtml(meta.name)}</h4>
              <p class="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">${escapeHtml(meta.email)}</p>
            </div>

            <div class="pt-2 border-t border-slate-100 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div><strong class="text-slate-400 text-[10px] uppercase tracking-wider">Empresa:</strong> ${escapeHtml(meta.company)}</div>
              <div><strong class="text-slate-400 text-[10px] uppercase tracking-wider">Cargo:</strong> ${escapeHtml(meta.cargo)}</div>
            </div>
          </div>
        </div>
      `;
    } else {
      obraDirectorCardHtml = `
        <div class="rounded-2xl p-5 border border-dashed border-amber-200 dark:border-amber-900/50 bg-amber-50/20 dark:bg-amber-950/20 flex flex-col items-center justify-center text-center py-8">
          <span class="material-symbols-outlined text-amber-400 text-3xl mb-1">engineering</span>
          <div class="text-xs font-bold text-slate-700 dark:text-slate-300">Sin Líder de Equipo de Obra designado</div>
          <p class="text-[11px] text-slate-400 mt-0.5">Designado por el Admin. Proyecto, Admin. Empresa o Super Admin.</p>
          ${canManageProjectStructure ? `
            <button onclick="openAddProjectDirectorModal()" class="mt-3 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold uppercase tracking-wider transition-all cursor-pointer shadow-sm">
              Designar Líder de Obra
            </button>
          ` : ''}
        </div>
      `;
    }

    el.projectAdminsContainer.innerHTML = `
      <div class="col-span-full space-y-8">
        <!-- SECCIÓN 1: ADMINISTRADORES DE PROYECTO (ROL A) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <div class="flex items-center gap-2">
              <span class="h-6 w-6 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center font-black text-xs">A</span>
              <h3 class="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">1. Administradores de Proyecto (Adjudicador)</h3>
            </div>
            <span class="text-[11px] text-slate-400">Designado por Admin. Empresa o Super Admin</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            ${adminCardsHtml || emptyAdminHtml}
          </div>
        </div>

        <!-- SECCIÓN 2: LÍDER DE EQUIPO DE ENTREGA (ROL B) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <div class="flex items-center gap-2">
              <span class="h-6 w-6 rounded-lg bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-black text-xs">B</span>
              <h3 class="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">2. Líder de Equipo de Entrega (Adjudicatario Principal)</h3>
            </div>
            <span class="text-[11px] text-slate-400">Facultad para crear y gestionar Equipos de Entrega y Tarea</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            ${deliveryLeadCardHtml}
          </div>
        </div>

        <!-- SECCIÓN 3: LÍDER DE EQUIPO DE OBRA (ROL D) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <div class="flex items-center gap-2">
              <span class="h-6 w-6 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center font-black text-xs">D</span>
              <h3 class="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">3. Líder de Equipo de Obra (Receptor)</h3>
            </div>
            <span class="text-[11px] text-slate-400">Facultad para crear y gestionar Equipos de Entrega y Tarea de Obra</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            ${obraDirectorCardHtml}
          </div>
        </div>
      </div>
    `;
  }

  // Helper: Usuarios autorizados para liderazgo del proyecto (miembros asignados al proyecto + administradores de empresa)
  function getEligibleProjectLeadershipUsers() {
    const seen = new Set();
    const result = [];

    const add = (em) => {
      if (!em || typeof em !== 'string') return;
      const clean = em.toLowerCase().trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      result.push(clean);
    };

    // 1. Miembros asignados a este proyecto
    (activeProject?.members || []).forEach(add);

    // 2. Administradores de la empresa actual
    (currentCompany?.admins || []).forEach(add);

    // 3. Administradores de proyecto existentes
    (activeProject?.iso19650?.projectAdmins || []).forEach(add);

    return result;
  }

  // --- DESIGNACIÓN DE ADMINISTRADOR DE PROYECTO (ROL A) ---
  window.openAddProjectAdminModal = function () {
    if (!canManageProjectAdmins) {
      window.showToast('Solo los Administradores de Empresa pueden nombrar Administradores de Proyecto.', 'error');
      return;
    }

    const select = document.getElementById('select-project-admin-user');
    if (!select) return;

    const existingAdmins = (activeProject.iso19650?.projectAdmins || []).map(a => a.toLowerCase().trim());
    const branches = activeProject.iso19650?.memberBranches || {};
    const eligible = getEligibleProjectLeadershipUsers().filter(em => !existingAdmins.includes(em) && branches[em] === 'direccion');

    if (eligible.length === 0) {
      select.innerHTML = '<option value="">No hay usuarios en el equipo de Dirección</option>';
    } else {
      select.innerHTML = eligible.map(em => {
        const name = getUserRegisteredName(em);
        return `<option value="${escapeHtml(em)}">${escapeHtml(name)} (${escapeHtml(em)})</option>`;
      }).join('');
    }

    window.openModal('modal-project-admin');
  };

  window.confirmAddProjectAdmin = function () {
    if (!canManageProjectAdmins) {
      window.showToast('Solo los Administradores de Empresa pueden nombrar Administradores de Proyecto.', 'error');
      return;
    }

    const select = document.getElementById('select-project-admin-user');
    const email = (select?.value || '').toLowerCase().trim();
    if (!email) {
      window.showToast('Por favor selecciona un usuario.', 'error');
      return;
    }

    if (!activeProject.iso19650) activeProject.iso19650 = { projectAdmins: [], deliveryTeams: [], receiverTeams: [], directorDeObra: '', liderEquipoEntrega: '' };
    if (!activeProject.iso19650.projectAdmins) activeProject.iso19650.projectAdmins = [];

    if (!activeProject.iso19650.projectAdmins.includes(email)) {
      activeProject.iso19650.projectAdmins.push(email);
    }

    // Ensure member is in project.members
    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    if (!activeProject.members.includes(email)) {
      activeProject.members.push(email);
    }

    window.closeModal('modal-project-admin');
    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Administrador de Proyecto designado con éxito.', 'success');
  };

  window.removeProjectAdmin = function (email) {
    if (!canManageProjectAdmins) {
      window.showToast('No tienes permisos para remover Administradores de Proyecto.', 'error');
      return;
    }
    const clean = (email || '').toLowerCase().trim();
    if (!confirm(`¿Estás seguro de remover el rol de Administrador de Proyecto para ${clean}?`)) return;

    if (activeProject?.iso19650?.projectAdmins) {
      activeProject.iso19650.projectAdmins = activeProject.iso19650.projectAdmins.filter(a => a.toLowerCase().trim() !== clean);
    }

    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Administrador de Proyecto removido.', 'info');
  };

  // --- DESIGNACIÓN DE LÍDER DE EQUIPO DE ENTREGA (ROL B) ---
  window.openAddDeliveryLeaderModal = function () {
    if (!canManageProjectStructure) {
      window.showToast('No tienes permisos para designar al Líder de Equipo de Entrega.', 'error');
      return;
    }

    const select = document.getElementById('select-delivery-leader-user');
    if (!select) return;

    const currentLeader = (activeProject?.iso19650?.liderEquipoEntrega || '').toLowerCase().trim();
    const eligible = getEligibleProjectLeadershipUsers().filter(em => {
      return activeProject.iso19650?.memberBranches?.[em] === 'delivery';
    });

    if (eligible.length === 0) {
      select.innerHTML = '<option value="">No hay miembros designados previamente como Equipo de Entrega</option>';
    } else {
      select.innerHTML = eligible.map(em => {
        const name = getUserRegisteredName(em);
        const isSel = em === currentLeader ? 'selected' : '';
        return `<option value="${escapeHtml(em)}" ${isSel}>${escapeHtml(name)} (${escapeHtml(em)})</option>`;
      });
    }

    window.openModal('modal-delivery-leader');
  };

  window.confirmAddDeliveryLeader = function () {
    if (!canManageProjectStructure) {
      window.showToast('No tienes permisos para designar al Líder de Equipo de Entrega.', 'error');
      return;
    }

    const select = document.getElementById('select-delivery-leader-user');
    const email = (select?.value || '').toLowerCase().trim();
    if (!email) {
      window.showToast('Por favor selecciona un usuario.', 'error');
      return;
    }

    if (activeProject.iso19650?.memberBranches?.[email] !== 'delivery') {
      window.showToast('Solo miembros designados previamente en "Equipo de Entrega" pueden ser líderes de entrega.', 'error');
      return;
    }

    if (!activeProject.iso19650) activeProject.iso19650 = { projectAdmins: [], deliveryTeams: [], receiverTeams: [], directorDeObra: '', liderEquipoEntrega: '' };
    activeProject.iso19650.liderEquipoEntrega = email;

    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    if (!activeProject.members.includes(email)) {
      activeProject.members.push(email);
    }

    window.closeModal('modal-delivery-leader');
    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Líder de Equipo de Entrega designado con éxito.', 'success');
  };

  window.removeDeliveryLeader = function (email) {
    if (!canManageProjectStructure) {
      window.showToast('No tienes permisos para remover al Líder de Equipo de Entrega.', 'error');
      return;
    }
    const clean = (email || '').toLowerCase().trim();
    if (!confirm(`¿Estás seguro de remover el rol de Líder de Equipo de Entrega para ${clean}?`)) return;

    if (activeProject?.iso19650) {
      activeProject.iso19650.liderEquipoEntrega = '';
    }

    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Líder de Equipo de Entrega removido.', 'info');
  };

  // --- DESIGNACIÓN DE LÍDER DE EQUIPO DE OBRA / DIRECTOR (ROL D) ---
  window.openAddProjectDirectorModal = function () {
    if (!canManageProjectStructure) {
      window.showToast('No tienes permisos para nombrar al Líder de Equipo de Obra.', 'error');
      return;
    }

    const select = document.getElementById('select-director-obra-user');
    if (!select) return;

    const existing = (activeProject.iso19650?.directorDeObra || '').toLowerCase().trim();
    const eligible = getEligibleProjectLeadershipUsers().filter(em => {
      return activeProject.iso19650?.memberBranches?.[em] === 'receiver';
    });

    if (eligible.length === 0) {
      select.innerHTML = '<option value="">No hay miembros designados previamente como Equipo Receptor</option>';
    } else {
      select.innerHTML = eligible.map(em => {
        const name = getUserRegisteredName(em);
        const isSel = em === existing ? 'selected' : '';
        return `<option value="${escapeHtml(em)}" ${isSel}>${escapeHtml(name)} (${escapeHtml(em)})</option>`;
      });
    }

    window.openModal('modal-director-obra');
  };

  window.confirmAddProjectDirector = function () {
    if (!canManageProjectStructure) {
      window.showToast('No tienes permisos para nombrar al Líder de Equipo de Obra.', 'error');
      return;
    }

    const select = document.getElementById('select-director-obra-user');
    const email = (select?.value || '').toLowerCase().trim();
    if (!email) {
      window.showToast('Por favor selecciona un usuario.', 'error');
      return;
    }

    if (activeProject.iso19650?.memberBranches?.[email] !== 'receiver') {
      window.showToast('Solo miembros designados previamente en "Equipo Receptor" pueden ser líderes de obra.', 'error');
      return;
    }

    if (!activeProject.iso19650) activeProject.iso19650 = { projectAdmins: [], deliveryTeams: [], receiverTeams: [], directorDeObra: '', liderEquipoEntrega: '' };
    activeProject.iso19650.directorDeObra = email;

    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    if (!activeProject.members.includes(email)) {
      activeProject.members.push(email);
    }

    window.closeModal('modal-director-obra');
    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Líder de Equipo de Obra designado con éxito.', 'success');
  };

  window.removeProjectDirector = function (email) {
    if (!canManageProjectStructure) {
      window.showToast('No tienes permisos para remover al Líder de Equipo de Obra.', 'error');
      return;
    }
    const clean = (email || '').toLowerCase().trim();
    if (!confirm(`¿Estás seguro de remover el rol de Líder de Equipo de Obra para ${clean}?`)) return;

    if (activeProject?.iso19650) {
      activeProject.iso19650.directorDeObra = '';
    }

    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Líder de Equipo de Obra removido.', 'info');
  };

  // --- 4. PESTAÑA: EQUIPO RECEPTOR ---
  function renderReceiverTeamsTab() {
    if (!el.receiverTeamsContainer || !activeProject) return;
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];

    if (receiverTeams.length === 0) {
      el.receiverTeamsContainer.innerHTML = `
        <div class="py-12 text-center text-xs text-slate-400 italic bg-white/40 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
          No hay Equipos Receptor / Obra configurados.
        </div>
      `;
      return;
    }

    el.receiverTeamsContainer.innerHTML = receiverTeams.map((rt) => {
      const leadMeta = getUserMetadata(rt.leadEmail);
      const members = rt.members || [];
      const taskTeams = rt.taskTeams || [];
      const nonLeaderMembers = members.filter(mEmail => mEmail.toLowerCase().trim() !== (rt.leadEmail || '').toLowerCase().trim());
      const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
      const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;

      const nonLeaderMembersListHtml = nonLeaderMembers.map(mEmail => {
        const mMeta = getUserMetadata(mEmail);
        return `
          <div class="flex items-center justify-between py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 text-xs">
            <div class="flex items-center gap-2.5">
              <span class="h-6 w-6 rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 flex items-center justify-center font-bold text-[10px]">
                O
              </span>
              <div>
                <div class="font-bold text-slate-900 dark:text-white">${escapeHtml(mMeta.name)}</div>
                <div class="text-[10px] text-slate-400 font-mono">${escapeHtml(mEmail)} • ${escapeHtml(mMeta.company)}</div>
              </div>
            </div>
            ${(canManageReceiverTeams || isCurrentLeader) ? `
              <div class="flex items-center gap-1">
                <button onclick="setReceiverTeamLead('${rt.id}', '${mEmail}')" class="px-2 py-1 rounded-lg text-[10px] font-bold text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950 transition-colors" title="Nombrar como Líder del Equipo Receptor">
                  Nombrar Líder
                </button>
                <button onclick="removeReceiverTeamMember('${rt.id}', '${mEmail}')" class="p-1 text-slate-400 hover:text-rose-600 transition-colors" title="Remover de este equipo">
                  <span class="material-symbols-outlined text-[16px]">close</span>
                </button>
              </div>
            ` : ''}
          </div>
        `;
      }).join('');

      return `
        <div id="receiver-team-card-${rt.id}" class="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 shadow-sm space-y-5 transition-all duration-300">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 pb-4">
            <div class="flex items-center gap-3">
              <span class="h-10 w-10 rounded-2xl bg-amber-50 dark:bg-amber-950/80 text-amber-600 dark:text-amber-300 flex items-center justify-center font-black text-sm border border-amber-200 dark:border-amber-800">
                O
              </span>
              <div>
                <h3 class="text-base font-black text-slate-900 dark:text-white">${escapeHtml(rt.name)}</h3>
                <p class="text-xs text-slate-400">${escapeHtml(rt.description || 'Equipo receptor para coordinación y entrega de obra.')}</p>
              </div>
            </div>

            ${(canCreateReceiverTeams || isCurrentLeader) ? `
              <div class="flex items-center gap-2">
                <button onclick="openEditReceiverTeamModal('${rt.id}')" class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer">
                  Editar
                </button>
                ${canCreateReceiverTeams ? `
                  <button onclick="deleteReceiverTeam('${rt.id}')" class="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors cursor-pointer">
                    Eliminar
                  </button>
                ` : ''}
              </div>
            ` : ''}
          </div>

          <div ondragover="event.preventDefault(); this.classList.add('ring-2','ring-amber-500');" ondragleave="this.classList.remove('ring-2','ring-amber-500');" ondrop="event.preventDefault(); this.classList.remove('ring-2','ring-amber-500'); const em=event.dataTransfer.getData('text/plain'); if(em && window.setReceiverTeamLead) window.setReceiverTeamLead('${rt.id}', em);" class="p-4 rounded-2xl bg-gradient-to-br from-amber-50/60 to-orange-50/30 dark:from-amber-950/40 dark:to-orange-950/20 border border-amber-100 dark:border-amber-900/50 space-y-2 transition-all">
            <div class="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              <span class="flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]">star</span> Líder del Equipo Receptor
              </span>
              ${(rt.leadEmail && (canCreateReceiverTeams || isCurrentLeader)) ? `
                <button type="button" onclick="window.setReceiverTeamLead && window.setReceiverTeamLead('${rt.id}', '')" class="p-1 rounded-lg text-amber-700/70 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer" title="Quitar líder de este equipo receptor">
                  <span class="material-symbols-outlined text-[15px]">close</span>
                </button>
              ` : ''}
            </div>
            <div class="font-bold text-sm text-slate-900 dark:text-white">${escapeHtml(leadMeta.name || 'Sin Líder Asignado')}</div>
            <div class="text-xs text-slate-500 dark:text-slate-400 font-mono">${escapeHtml(leadMeta.email || '-')}</div>
            <div class="text-[11px] text-slate-400">${escapeHtml(leadMeta.company)} • ${escapeHtml(leadMeta.cargo)}</div>
          </div>

          <!-- Equipos de Tarea de Obra Section (Indentado jerárquico) -->
          <div class="ml-3 sm:ml-6 pl-4 border-l-2 border-amber-200 dark:border-amber-800/70 space-y-3 pt-1">
            <div class="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span class="flex items-center gap-1.5 uppercase tracking-wider text-[11px] text-amber-700 dark:text-amber-300">
                <span class="material-symbols-outlined text-[16px]">construction</span> Equipos de Tarea de Obra (${taskTeams.length})
              </span>
              ${(canCreateReceiverTeams || isCurrentLeader) ? `
                <button onclick="openCreateReceiverTaskTeamModal('${rt.id}')" class="text-[10px] font-bold text-amber-600 hover:underline flex items-center gap-1 cursor-pointer">
                  <span class="material-symbols-outlined text-[14px]">add</span> Añadir Tarea de Obra
                </button>
              ` : ''}
            </div>

            ${taskTeams.length > 0 ? `
              <div class="space-y-1.5">
                <span class="block text-[10px] uppercase font-bold tracking-wider text-slate-400 dark:text-slate-500">Especialidades en Obra (${taskTeams.length}):</span>
                <div class="grid grid-cols-1 gap-2.5">
                  ${taskTeams.map(tt => {
                    const ttMembers = Array.isArray(tt.members) ? tt.members.filter(Boolean) : [];
                    return `
                    <div ondragover="event.preventDefault(); this.classList.add('ring-2','ring-amber-500');" ondragleave="this.classList.remove('ring-2','ring-amber-500');" ondrop="event.preventDefault(); this.classList.remove('ring-2','ring-amber-500'); const em=event.dataTransfer.getData('text/plain'); if(em && window.changeUserReceiverTaskTeam) window.changeUserReceiverTaskTeam(em, '${rt.id}:::${tt.id}');" class="rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 overflow-hidden transition-all">
                      <div onclick="if(!event.target.closest('button')){const b=this.nextElementSibling; if(b) b.classList.toggle('hidden');}" class="flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer select-none" title="Clic para expandir o recoger">
                        <div class="flex items-center gap-2 min-w-0">
                          <span class="material-symbols-outlined text-[16px] text-amber-600 dark:text-amber-400 shrink-0">check_box</span>
                          <div class="min-w-0">
                            <div class="text-xs font-bold text-amber-900 dark:text-amber-100 truncate">${escapeHtml(tt.name)}</div>
                            <div class="text-[10px] text-amber-700/80 dark:text-amber-300/80 truncate">${escapeHtml(tt.discipline || 'Obra')} • ${ttMembers.length} integrante(s)</div>
                          </div>
                        </div>
                        ${(canCreateReceiverTeams || isCurrentLeader) ? `
                          <button onclick="deleteReceiverTaskTeam('${rt.id}', '${tt.id}')" class="p-1 rounded-lg text-amber-600 dark:text-amber-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors flex items-center shrink-0 cursor-pointer" title="Eliminar tarea de obra">
                            <span class="material-symbols-outlined text-[14px] font-bold">close</span>
                          </button>
                        ` : ''}
                      </div>
                      ${ttMembers.length > 0 ? `
                        <div class="border-t border-amber-200/70 dark:border-amber-800/50 bg-white/80 dark:bg-slate-900/60 divide-y divide-amber-100/70 dark:divide-amber-900/40">
                          ${ttMembers.map(m => {
                            const mEmail = String(m && m.email ? m.email : m).toLowerCase().trim();
                            const mMeta = getUserMetadata(mEmail);
                            return `
                              <div draggable="true" ondragstart="event.dataTransfer.setData('text/plain', '${mEmail}');" class="px-3.5 py-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing hover:bg-amber-50/60 dark:hover:bg-slate-800/60">
                                <div class="min-w-0">
                                  <div class="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">${escapeHtml(mMeta.name || mEmail)}</div>
                                  <div class="text-[10px] text-slate-500 truncate">${escapeHtml(mEmail)}${mMeta.company ? ' • ' + escapeHtml(mMeta.company) : ''}</div>
                                </div>
                                <button type="button" onclick="window.changeUserReceiverTaskTeam && window.changeUserReceiverTaskTeam('${mEmail}', '')" class="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors shrink-0 cursor-pointer" title="Desasignar de esta tarea de obra">
                                  <span class="material-symbols-outlined text-[14px]">close</span>
                                </button>
                              </div>
                            `;
                          }).join('')}
                        </div>
                      ` : `<div class="border-t border-amber-200/60 dark:border-amber-800/40 px-3.5 py-2 text-[10px] text-amber-700/70 dark:text-amber-300/70 italic">Sin miembros asignados.</div>`}
                    </div>
                  `; }).join('')}
                </div>
              </div>
            ` : `
              <div class="text-[11px] text-slate-400 italic">No hay equipos de tarea de obra configurados.</div>
            `}
          </div>

          <!-- Miembros del Equipo Receptor -->
          <div class="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-700/60">
            <div class="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span class="flex items-center gap-1.5 uppercase tracking-wider text-[11px] text-amber-700 dark:text-amber-300">
                <span class="material-symbols-outlined text-[16px]">groups</span> Miembros del equipo receptor (${nonLeaderMembers.length})
              </span>
              ${(canCreateReceiverTeams || isCurrentLeader) ? `
                <button onclick="openAddMemberToReceiverTeamModal('${rt.id}')" class="text-[10px] font-bold text-amber-600 hover:underline flex items-center gap-1 cursor-pointer">
                  <span class="material-symbols-outlined text-[14px]">person_add</span> Miembro
                </button>
              ` : ''}
            </div>

            <div class="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              ${nonLeaderMembersListHtml || '<div class="text-xs text-slate-400 italic py-2">Sin miembros asignados en este equipo receptor.</div>'}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  window.openCreateReceiverTeamModal = function () {
    if (!canCreateReceiverTeams) {
      window.showToast('No tienes permisos para crear equipos receptores. Solo administradores de proyecto o el Líder Principal de Obra pueden crearlos.', 'error');
      return;
    }
    document.getElementById('modal-receiver-title').textContent = 'Crear Equipo Receptor / Entrega de Obra';
    document.getElementById('receiver-team-edit-id').value = '';
    document.getElementById('receiver-team-name').value = '';
    document.getElementById('receiver-team-desc').value = '';

    const allReceiverTeams = activeProject.iso19650?.receiverTeams || [];
    const membersInAnyReceiverTeam = new Set();
    allReceiverTeams.forEach(r => {
      if (r.leadEmail) membersInAnyReceiverTeam.add(r.leadEmail.toLowerCase().trim());
      (r.members || []).forEach(m => membersInAnyReceiverTeam.add(m.toLowerCase().trim()));
    });

    const leadSelect = document.getElementById('receiver-team-lead-select');
    if (!leadSelect) return;
    const eligibleReceiverUsers = getEligibleProjectLeadershipUsers().filter(m => {
      return activeProject.iso19650?.memberBranches?.[m] === 'receiver' && !membersInAnyReceiverTeam.has(m);
    });
    if (eligibleReceiverUsers.length === 0) {
      leadSelect.innerHTML = '<option value="">-- No hay miembros disponibles para liderar este equipo --</option>';
    } else {
      const memberOptions = eligibleReceiverUsers.map(m => {
        const name = getUserRegisteredName(m);
        return `<option value="${escapeHtml(m)}">${escapeHtml(name)} (${escapeHtml(m)})</option>`;
      });
      leadSelect.innerHTML = '<option value="">-- Seleccionar Líder del Equipo Receptor --</option>' + memberOptions.join('');
    }

    const membersContainer = document.getElementById('receiver-team-members-container');
    if (membersContainer) {
      const higherRoleSet = getExcludedHigherRoleSet();
      const allMembers = Array.from(new Set(activeProject.members || [])).map(m => m.toLowerCase().trim());
      const eligibleMembers = allMembers.filter(m => {
        return activeProject.iso19650?.memberBranches?.[m] === 'receiver' && !higherRoleSet.has(m) && !membersInAnyReceiverTeam.has(m);
      });

      if (eligibleMembers.length === 0) {
        membersContainer.innerHTML = '<div class="text-[11px] text-slate-400 italic py-2">No hay miembros disponibles con rama "Equipo Receptor". Asígnalos en "Personal Proyecto".</div>';
      } else {
        membersContainer.innerHTML = eligibleMembers.map(m => {
          const name = getUserRegisteredName(m);
          return `
            <label class="flex items-center gap-2.5 py-1 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/60 cursor-pointer text-xs">
              <input type="checkbox" name="receiver-team-member-checkbox" value="${escapeHtml(m)}" class="rounded border-slate-300 text-amber-600 focus:ring-amber-500 h-4 w-4">
              <div class="min-w-0">
                <span class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(name)}</span>
                <span class="text-slate-400 text-[10px] font-mono ml-1">(${escapeHtml(m)})</span>
              </div>
            </label>
          `;
        }).join('');
      }
    }

    window.openModal('modal-receiver-team');
  };

  window.openEditReceiverTeamModal = function (receiverId) {
    const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === receiverId);
    if (!rt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para editar este equipo receptor.', 'error');
      return;
    }

    document.getElementById('modal-receiver-title').textContent = 'Editar Equipo Receptor / Entrega de Obra';
    document.getElementById('receiver-team-edit-id').value = rt.id;
    document.getElementById('receiver-team-name').value = rt.name || '';
    document.getElementById('receiver-team-desc').value = rt.description || '';

    // Miembros en otros equipos receptores (excluir del equipo actual)
    const otherReceiverTeams = (activeProject.iso19650?.receiverTeams || []).filter(r => r.id !== receiverId);
    const membersInOtherReceiverTeams = new Set();
    otherReceiverTeams.forEach(r => {
      if (r.leadEmail) membersInOtherReceiverTeams.add(r.leadEmail.toLowerCase().trim());
      (r.members || []).forEach(m => membersInOtherReceiverTeams.add(m.toLowerCase().trim()));
    });

    const leadSelect = document.getElementById('receiver-team-lead-select');
    if (!leadSelect) return;
    const currentLead = (rt.leadEmail || '').toLowerCase().trim();
    const eligibleReceiverUsers = getEligibleProjectLeadershipUsers().filter(m => {
      if (membersInOtherReceiverTeams.has(m)) return false;
      return activeProject.iso19650?.memberBranches?.[m] === 'receiver' || (currentLead && m === currentLead);
    });
    if (eligibleReceiverUsers.length === 0) {
      leadSelect.innerHTML = '<option value="">-- No hay miembros disponibles para liderar este equipo --</option>';
    } else {
      const memberOptions = eligibleReceiverUsers.map(m => {
        const name = getUserRegisteredName(m);
        const isSel = (m.toLowerCase().trim() === currentLead) ? 'selected' : '';
        return `<option value="${escapeHtml(m)}" ${isSel}>${escapeHtml(name)} (${escapeHtml(m)})</option>`;
      });
      leadSelect.innerHTML = '<option value="">-- Seleccionar Líder del Equipo Receptor --</option>' + memberOptions.join('');
    }

    const membersContainer = document.getElementById('receiver-team-members-container');
    if (membersContainer) {
      const higherRoleSet = getExcludedHigherRoleSet();
      const existingMembers = Array.isArray(rt.members) ? rt.members.map(m => m.toLowerCase().trim()) : [];
      const allMembers = Array.from(new Set([...(activeProject.members || []), ...existingMembers])).map(m => m.toLowerCase().trim());
      const eligibleMembers = allMembers.filter(m => {
        if (membersInOtherReceiverTeams.has(m)) return false;
        return (activeProject.iso19650?.memberBranches?.[m] === 'receiver' || existingMembers.includes(m)) && (!higherRoleSet.has(m) || existingMembers.includes(m));
      });

      if (eligibleMembers.length === 0) {
        membersContainer.innerHTML = '<div class="text-[11px] text-slate-400 italic py-2">No hay miembros disponibles con rama "Equipo Receptor". Asígnalos en "Personal Proyecto".</div>';
      } else {
        membersContainer.innerHTML = eligibleMembers.map(m => {
          const name = getUserRegisteredName(m);
          const isChecked = existingMembers.includes(m);
          return `
            <label class="flex items-center gap-2.5 py-1 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/60 cursor-pointer text-xs">
              <input type="checkbox" name="receiver-team-member-checkbox" value="${escapeHtml(m)}" ${isChecked ? 'checked' : ''} class="rounded border-slate-300 text-amber-600 focus:ring-amber-500 h-4 w-4">
              <div class="min-w-0">
                <span class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(name)}</span>
                <span class="text-slate-400 text-[10px] font-mono ml-1">(${escapeHtml(m)})</span>
              </div>
            </label>
          `;
        }).join('');
      }
    }

    window.openModal('modal-receiver-team');
  };

  window.confirmSaveReceiverTeam = function () {
    const editId = document.getElementById('receiver-team-edit-id').value;
    const name = document.getElementById('receiver-team-name').value.trim();
    const leadEmail = document.getElementById('receiver-team-lead-select').value.toLowerCase().trim();
    const desc = document.getElementById('receiver-team-desc').value.trim();

    if (leadEmail && activeProject.iso19650?.memberBranches?.[leadEmail] !== 'receiver') {
      window.showToast('Solo miembros designados previamente en "Equipo Receptor" pueden ser líderes del equipo receptor.', 'error');
      return;
    }

    if (!name) {
      window.showToast('Por favor escribe un nombre para el equipo receptor.', 'error');
      return;
    }
    if (!leadEmail) {
      window.showToast('Debe asignarse un líder para el equipo receptor.', 'error');
      return;
    }

    if (!activeProject.iso19650) activeProject.iso19650 = { projectAdmins: [], deliveryTeams: [], receiverTeams: [], directorDeObra: '', liderEquipoEntrega: '' };
    if (!activeProject.iso19650.receiverTeams) activeProject.iso19650.receiverTeams = [];

    const checkedMembers = Array.from(document.querySelectorAll('input[name="receiver-team-member-checkbox"]:checked')).map(cb => cb.value.toLowerCase().trim());
    const finalMembers = Array.from(new Set([leadEmail, ...checkedMembers])).filter(Boolean);

    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    finalMembers.forEach(m => {
      if (!activeProject.members.map(pm => pm.toLowerCase().trim()).includes(m)) {
        activeProject.members.push(m);
      }
    });

    let targetReceiverId = editId;
    if (editId) {
      const rt = activeProject.iso19650.receiverTeams.find(d => d.id === editId);
      if (rt) {
        rt.name = name;
        rt.leadEmail = leadEmail;
        rt.description = desc;
        rt.members = finalMembers;
        // Limpiar miembros retirados de sus sub-equipos de tarea
        const finalSet = new Set(finalMembers.map(m => m.toLowerCase().trim()));
        (rt.taskTeams || []).forEach(tt => {
          if (Array.isArray(tt.members)) {
            tt.members = tt.members.filter(m => finalSet.has(String(m || '').toLowerCase().trim()));
          }
        });
      }
    } else {
      targetReceiverId = 'recv-' + Date.now();
      activeProject.iso19650.receiverTeams.push({
        id: targetReceiverId,
        name,
        leadEmail,
        description: desc,
        members: finalMembers,
        taskTeams: []
      });
    }

    // Garantizar que ningún miembro permanezca en otro equipo anterior
    finalMembers.forEach(m => {
      removeUserFromOtherTeams(m, { receiverTeamId: targetReceiverId });
    });

    syncBackToEquiposDeTarea();
    window.closeModal('modal-receiver-team');
    renderAllViews();
    syncTeams();
    window.showToast('Equipo Receptor guardado exitosamente.', 'success');
  };

  window.deleteReceiverTeam = function (receiverId) {
    if (!canCreateReceiverTeams) {
      window.showToast('No tienes permisos para eliminar equipos receptores.', 'error');
      return;
    }
    if (!confirm('¿Estás seguro de eliminar este Equipo Receptor y sus configuraciones?')) return;
    activeProject.iso19650.receiverTeams = (activeProject.iso19650.receiverTeams || []).filter(d => d.id !== receiverId);
    renderAllViews();
    syncTeams();
    window.showToast('Equipo Receptor eliminado.', 'info');
  };

  // --- EQUIPOS DE TAREA DE OBRA (RECEPTOR) ---
  window.openCreateReceiverTaskTeamModal = function (preselectedReceiverId = '') {
    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const receiverTeams = (activeProject.iso19650?.receiverTeams || []).filter(r => {
      return canCreateReceiverTeams || (r.leadEmail || '').toLowerCase().trim() === userEmail;
    });

    if (receiverTeams.length === 0) {
      window.showToast('No tienes equipos receptores disponibles para crear tareas de obra.', 'error');
      return;
    }

    const nameInput = document.getElementById('receiver-task-name');
    const discInput = document.getElementById('receiver-task-discipline');
    const parentSelect = document.getElementById('receiver-task-parent-select');

    if (nameInput) nameInput.value = '';
    if (discInput) discInput.value = '';

    if (parentSelect) {
      parentSelect.innerHTML = receiverTeams.map(rt => {
        const isSel = (rt.id === preselectedReceiverId) ? 'selected' : '';
        return `<option value="${escapeHtml(rt.id)}" ${isSel}>${escapeHtml(rt.name)}</option>`;
      }).join('');
    }

    window.openModal('modal-receiver-task-team');
  };

  window.confirmSaveReceiverTaskTeam = function () {
    const nameInput = document.getElementById('receiver-task-name');
    const discInput = document.getElementById('receiver-task-discipline');
    const parentSelect = document.getElementById('receiver-task-parent-select');

    const name = (nameInput ? nameInput.value : '').trim();
    const receiverId = parentSelect ? parentSelect.value : '';
    const discipline = (discInput ? discInput.value : '').trim();

    if (!name) {
      window.showToast('Por favor ingresa un nombre para el equipo de tarea de obra.', 'error');
      return;
    }

    const rt = (activeProject.iso19650?.receiverTeams || []).find(r => r.id === receiverId);
    if (!rt) {
      window.showToast('Equipo de Entrega de Obra no válido.', 'error');
      return;
    }

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('Solo puedes crear tareas para tu propio equipo receptor.', 'error');
      return;
    }

    if (!Array.isArray(rt.taskTeams)) rt.taskTeams = [];
    rt.taskTeams.push({
      id: 'rtask-' + Date.now(),
      name: name,
      discipline: discipline || 'Obra',
      members: []
    });

    window.closeModal('modal-receiver-task-team');
    renderAllViews();
    syncTeams();
    window.showToast('Equipo de Tarea de Obra creado con éxito.', 'success');
  };

  window.deleteReceiverTaskTeam = function (receiverId, taskId) {
    const rt = (activeProject.iso19650?.receiverTeams || []).find(r => r.id === receiverId);
    if (!rt || !Array.isArray(rt.taskTeams)) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para eliminar tareas de este equipo.', 'error');
      return;
    }

    if (!confirm('¿Deseas eliminar este equipo de tarea de obra?')) return;

    rt.taskTeams = rt.taskTeams.filter(t => t.id !== taskId);

    renderAllViews();
    syncTeams();
    window.showToast('Equipo de Tarea de Obra eliminado.', 'info');
  };

  window.setReceiverTeamLead = function (receiverId, email) {
    const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === receiverId);
    if (!rt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para cambiar el líder de este equipo receptor.', 'error');
      return;
    }

    const cleanLead = (email || '').toLowerCase().trim();
    if (cleanLead && activeProject.iso19650?.memberBranches?.[cleanLead] !== 'receiver') {
      window.showToast('Solo miembros designados previamente en "Equipo Receptor" pueden ser líderes del equipo receptor.', 'error');
      return;
    }
    if (cleanLead) {
      removeUserFromOtherTeams(cleanLead, { receiverTeamId: receiverId });
    }
    rt.leadEmail = cleanLead;
    if (!Array.isArray(rt.members)) rt.members = [];
    if (cleanLead && !rt.members.map(m => String(m || '').toLowerCase().trim()).includes(cleanLead)) {
      rt.members.push(cleanLead);
    }
    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
    window.showToast(`Nuevo líder asignado: ${getUserRegisteredName(email)}`, 'success');
  };

  window.removeReceiverTeamMember = function (receiverId, email) {
    const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === receiverId);
    if (!rt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para remover miembros de este equipo receptor.', 'error');
      return;
    }

    const clean = email.toLowerCase().trim();
    if (rt.leadEmail && rt.leadEmail.toLowerCase().trim() === clean) {
      window.showToast('No es posible remover al líder. Primero asigna un nuevo líder.', 'error');
      return;
    }

    rt.members = (rt.members || []).filter(m => m.toLowerCase().trim() !== clean);
    (rt.taskTeams || []).forEach(tt => {
      if (Array.isArray(tt.members)) {
        tt.members = tt.members.filter(m => m.toLowerCase().trim() !== clean);
      }
    });
    renderAllViews();
    syncTeams();
    window.showToast('Miembro removido del equipo receptor.', 'info');
  };

  
  // --- SELECTOR DE MIEMBROS PARA EQUIPOS (MODAL PICKER SIN PROMPT) ---
  let currentPickerTarget = null;

  window.openTeamMemberPicker = function (options) {
    currentPickerTarget = options;
    const titleEl = document.getElementById('modal-member-picker-title');
    const subEl = document.getElementById('modal-member-picker-subtitle');
    const searchEl = document.getElementById('modal-member-picker-search');

    if (titleEl) titleEl.textContent = options.title || 'Integrar Miembro al Equipo';
    if (subEl) subEl.textContent = options.subtitle || (options.teamName ? `Equipo: ${options.teamName}` : 'Selecciona un participante del proyecto');
    if (searchEl) searchEl.value = '';

    window.renderMemberPickerList();
    window.openModal('modal-team-member-picker');
  };

  window.renderMemberPickerList = function () {
    const listEl = document.getElementById('modal-member-picker-list');
    if (!listEl || !activeProject) return;

    const query = (document.getElementById('modal-member-picker-search')?.value || '').toLowerCase().trim();

    let existingMembers = [];
    if (currentPickerTarget) {
      if (currentPickerTarget.type === 'delivery') {
        const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === currentPickerTarget.parentId);
        existingMembers = (dt?.members || []).map(m => m.toLowerCase().trim());
      } else if (currentPickerTarget.type === 'receiver') {
        const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === currentPickerTarget.parentId);
        existingMembers = (rt?.members || []).map(m => m.toLowerCase().trim());
      } else if (currentPickerTarget.type === 'deliveryTask') {
        const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === currentPickerTarget.parentId);
        const tt = (dt?.taskTeams || []).find(t => t.id === currentPickerTarget.taskId);
        existingMembers = (tt?.members || []).map(m => m.toLowerCase().trim());
      } else if (currentPickerTarget.type === 'receiverTask') {
        const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === currentPickerTarget.parentId);
        const tt = (rt?.taskTeams || []).find(t => t.id === currentPickerTarget.taskId);
        existingMembers = (tt?.members || []).map(m => m.toLowerCase().trim());
      }
    }

    const higherRoleSet = getExcludedHigherRoleSet();
    const allMembers = Array.from(new Set([
      ...(activeProject.members || []),
      ...(activeProject.iso19650?.deliveryTeams || []).flatMap(dt => dt.members || []),
      ...(activeProject.iso19650?.receiverTeams || []).flatMap(rt => rt.members || [])
    ])).filter(Boolean).map(m => m.toLowerCase().trim());

    const available = allMembers.filter(email => {
      if (existingMembers.includes(email)) return false;
      // Restar personas que ya tienen roles superiores asignados
      if (higherRoleSet.has(email)) return false;

      // Delimitar estrictamente según la rama configurada en Personal Proyecto
      const branch = activeProject.iso19650?.memberBranches?.[email];
      if (currentPickerTarget?.type === 'delivery' || currentPickerTarget?.type === 'deliveryTask') {
        if (branch !== 'delivery') return false;
        if (currentPickerTarget?.type === 'delivery') {
          // Si no es administrador / líder principal, no permitir tomar miembros de otro equipo de entrega
          if (!canCreateDeliveryTeams) {
            const otherDeliveryTeams = (activeProject.iso19650?.deliveryTeams || []).filter(d => d.id !== currentPickerTarget.parentId);
            const inOtherDeliveryTeam = otherDeliveryTeams.some(d => {
              const isLead = (d.leadEmail || '').toLowerCase().trim() === email;
              const isMem = (d.members || []).some(m => m.toLowerCase().trim() === email);
              return isLead || isMem;
            });
            if (inOtherDeliveryTeam) return false;
          }
        } else if (currentPickerTarget?.type === 'deliveryTask') {
          // Para líderes de equipo: solo miembros de su propio equipo de entrega; admins pueden mover desde otro equipo
          if (!canCreateDeliveryTeams) {
            const parentDt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === currentPickerTarget.parentId);
            const isParentMember = (parentDt?.members || []).map(m => m.toLowerCase().trim()).includes(email);
            if (!isParentMember) return false;
          }
        }
      }
      if (currentPickerTarget?.type === 'receiver' || currentPickerTarget?.type === 'receiverTask') {
        if (branch !== 'receiver') return false;
        if (currentPickerTarget?.type === 'receiver') {
          if (!canCreateReceiverTeams) {
            const otherReceiverTeams = (activeProject.iso19650?.receiverTeams || []).filter(r => r.id !== currentPickerTarget.parentId);
            const inOtherReceiverTeam = otherReceiverTeams.some(r => {
              const isLead = (r.leadEmail || '').toLowerCase().trim() === email;
              const isMem = (r.members || []).some(m => m.toLowerCase().trim() === email);
              return isLead || isMem;
            });
            if (inOtherReceiverTeam) return false;
          }
        } else if (currentPickerTarget?.type === 'receiverTask') {
          if (!canCreateReceiverTeams) {
            const parentRt = (activeProject.iso19650?.receiverTeams || []).find(r => r.id === currentPickerTarget.parentId);
            const isParentMember = (parentRt?.members || []).map(m => m.toLowerCase().trim()).includes(email);
            if (!isParentMember) return false;
          }
        }
      }
      return true;
    });

    const getMemberCurrentTeamLabel = (email) => {
      for (const dt of (activeProject.iso19650?.deliveryTeams || [])) {
        const matchTask = (dt.taskTeams || []).find(tt => (tt.members || []).some(m => m.toLowerCase().trim() === email));
        if (matchTask) return `${dt.name} · ${matchTask.name}`;
        if ((dt.leadEmail || '').toLowerCase().trim() === email || (dt.members || []).some(m => m.toLowerCase().trim() === email)) {
          return dt.name;
        }
      }
      for (const rt of (activeProject.iso19650?.receiverTeams || [])) {
        const matchTask = (rt.taskTeams || []).find(tt => (tt.members || []).some(m => m.toLowerCase().trim() === email));
        if (matchTask) return `${rt.name} · ${matchTask.name}`;
        if ((rt.leadEmail || '').toLowerCase().trim() === email || (rt.members || []).some(m => m.toLowerCase().trim() === email)) {
          return rt.name;
        }
      }
      return '';
    };

    const listData = available.map(email => {
      const meta = getUserMetadata(email);
      return {
        email,
        name: meta.name || email.split('@')[0],
        company: meta.company || 'Sin Empresa',
        cargo: meta.cargo || 'Colaborador',
        currentTeamLabel: getMemberCurrentTeamLabel(email)
      };
    });

    const filtered = listData.filter(m => {
      return (m.name || '').toLowerCase().includes(query) ||
             (m.email || '').toLowerCase().includes(query) ||
             (m.company || '').toLowerCase().includes(query) ||
             (m.cargo || '').toLowerCase().includes(query);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="py-8 text-center text-xs text-slate-400 italic bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 px-4">
          ${query ? 'No se encontraron participantes que coincidan con la búsqueda.' : 'No hay participantes disponibles para integrar a este equipo. Asegúrate de que estén asignados a la rama correspondiente en "Personal Proyecto" y no posean roles superiores.'}
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map(m => {
      const initials = (m.name || m.email).slice(0, 2).toUpperCase();
      const willMove = Boolean(m.currentTeamLabel);
      return `
        <div class="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 hover:border-indigo-300 dark:hover:border-indigo-700 transition-all">
          <div class="flex items-center gap-3 min-w-0 pr-2">
            <span class="h-9 w-9 rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 flex items-center justify-center font-black text-xs shrink-0">
              ${escapeHtml(initials)}
            </span>
            <div class="min-w-0">
              <div class="font-bold text-xs text-slate-900 dark:text-white truncate">${escapeHtml(m.name)}</div>
              <div class="text-[10px] text-slate-400 font-mono truncate">${escapeHtml(m.email)}</div>
              <div class="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">${escapeHtml(m.company)} • ${escapeHtml(m.cargo)}</div>
              ${willMove ? `<div class="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5 truncate">Actualmente en: ${escapeHtml(m.currentTeamLabel)} (saldrá de allí)</div>` : ''}
            </div>
          </div>
          <button onclick="confirmAddPickedMember('${m.email}')" class="shrink-0 px-3 py-1.5 rounded-xl ${willMove ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'} text-white text-[11px] font-bold uppercase tracking-wider shadow-sm transition-all cursor-pointer flex items-center gap-1">
            <span class="material-symbols-outlined text-[14px]">${willMove ? 'swap_horiz' : 'add'}</span>
            <span>${willMove ? 'Mover aquí' : 'Integrar'}</span>
          </button>
        </div>
      `;
    }).join('');
  };

  window.confirmAddPickedMember = function (email) {
    if (!currentPickerTarget || !activeProject) return;
    const clean = email.toLowerCase().trim();

    const branch = activeProject.iso19650?.memberBranches?.[clean];
    if (currentPickerTarget.type === 'delivery' || currentPickerTarget.type === 'deliveryTask') {
      if (branch !== 'delivery') {
        window.showToast('Este usuario no está asignado a la rama de Equipo de Entrega en Personal Proyecto.', 'error');
        return;
      }
    } else if (currentPickerTarget.type === 'receiver' || currentPickerTarget.type === 'receiverTask') {
      if (branch !== 'receiver') {
        window.showToast('Este usuario no está asignado a la rama de Equipo Receptor en Personal Proyecto.', 'error');
        return;
      }
    }

    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    if (!activeProject.members.map(m => m.toLowerCase().trim()).includes(clean)) {
      activeProject.members.push(clean);
    }

    let removedFrom = [];
    if (currentPickerTarget.type === 'delivery') {
      removedFrom = removeUserFromOtherTeams(clean, { deliveryTeamId: currentPickerTarget.parentId });
      const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === currentPickerTarget.parentId);
      if (dt) {
        if (!Array.isArray(dt.members)) dt.members = [];
        if (!dt.members.map(m => m.toLowerCase().trim()).includes(clean)) {
          dt.members.push(clean);
        }
      }
    } else if (currentPickerTarget.type === 'receiver') {
      removedFrom = removeUserFromOtherTeams(clean, { receiverTeamId: currentPickerTarget.parentId });
      const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === currentPickerTarget.parentId);
      if (rt) {
        if (!Array.isArray(rt.members)) rt.members = [];
        if (!rt.members.map(m => m.toLowerCase().trim()).includes(clean)) {
          rt.members.push(clean);
        }
      }
    } else if (currentPickerTarget.type === 'deliveryTask') {
      removedFrom = removeUserFromOtherTeams(clean, { deliveryTeamId: currentPickerTarget.parentId, deliveryTaskId: currentPickerTarget.taskId });
      const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === currentPickerTarget.parentId);
      if (dt) {
        if (!Array.isArray(dt.members)) dt.members = [];
        if (!dt.members.map(m => m.toLowerCase().trim()).includes(clean)) {
          dt.members.push(clean);
        }
        const tt = (dt.taskTeams || []).find(t => t.id === currentPickerTarget.taskId);
        if (tt) {
          if (!Array.isArray(tt.members)) tt.members = [];
          if (!tt.members.map(m => m.toLowerCase().trim()).includes(clean)) {
            tt.members.push(clean);
          }
        }
      }
    } else if (currentPickerTarget.type === 'receiverTask') {
      removedFrom = removeUserFromOtherTeams(clean, { receiverTeamId: currentPickerTarget.parentId, receiverTaskId: currentPickerTarget.taskId });
      const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === currentPickerTarget.parentId);
      if (rt) {
        if (!Array.isArray(rt.members)) rt.members = [];
        if (!rt.members.map(m => m.toLowerCase().trim()).includes(clean)) {
          rt.members.push(clean);
        }
        const tt = (rt.taskTeams || []).find(t => t.id === currentPickerTarget.taskId);
        if (tt) {
          if (!Array.isArray(tt.members)) tt.members = [];
          if (!tt.members.map(m => m.toLowerCase().trim()).includes(clean)) {
            tt.members.push(clean);
          }
        }
      }
    }

    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
    const moveNote = removedFrom.length > 0 ? ` (retirado de ${removedFrom.join(', ')})` : '';
    window.showToast(`${getUserRegisteredName(clean)} integrado con éxito${moveNote}.`, 'success');
    window.renderMemberPickerList();
  };

  window.openAddMemberToTaskTeamModal = function (deliveryId, taskId) {
    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) return;
    const tt = (dt.taskTeams || []).find(t => t.id === taskId);
    if (!tt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para añadir miembros a esta disciplina.', 'error');
      return;
    }

    openTeamMemberPicker({
      type: 'deliveryTask',
      parentId: deliveryId,
      taskId: taskId,
      teamName: tt.name,
      title: `Integrar a ${tt.name}`,
      subtitle: `Equipo de Tarea de ${dt.name} (${tt.discipline || 'General'})`
    });
  };

  window.openAddMemberToReceiverTaskTeamModal = function (receiverId, taskId) {
    const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === receiverId);
    if (!rt) return;
    const tt = (rt.taskTeams || []).find(t => t.id === taskId);
    if (!tt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para añadir miembros a esta tarea de obra.', 'error');
      return;
    }

    openTeamMemberPicker({
      type: 'receiverTask',
      parentId: receiverId,
      taskId: taskId,
      teamName: tt.name,
      title: `Integrar a ${tt.name}`,
      subtitle: `Tarea de Obra de ${rt.name} (${tt.discipline || 'Obra'})`
    });
  };

window.openAddMemberToReceiverTeamModal = function (receiverId) {
    const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === receiverId);
    if (!rt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateReceiverTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para añadir miembros a este equipo receptor.', 'error');
      return;
    }

    openTeamMemberPicker({
      type: 'receiver',
      parentId: receiverId,
      teamName: rt.name,
      title: `Integrar a ${rt.name}`,
      subtitle: 'Equipo Receptor / Obra'
    });
  };

  // --- 5. PESTAÑA: DIRECTORIO DE PARTICIPANTES ---
  function renderDeliveryTeamsTab() {
    if (!el.deliveryTeamsContainer || !activeProject) return;
    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];

    if (deliveryTeams.length === 0) {
      el.deliveryTeamsContainer.innerHTML = `
        <div class="py-12 text-center text-xs text-slate-400 italic bg-white/40 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
          No hay Equipos de Entrega configurados.
        </div>
      `;
      return;
    }

    el.deliveryTeamsContainer.innerHTML = deliveryTeams.map((dt, dtIndex) => {
      const leadMeta = getUserMetadata(dt.leadEmail);
      const members = dt.members || [];
      const taskTeams = dt.taskTeams || [];

      // Render members rows
      const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
      const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
      const nonLeaderMembers = members.filter(mEmail => mEmail.toLowerCase().trim() !== (dt.leadEmail || '').toLowerCase().trim());
      const nonLeaderMembersListHtml = nonLeaderMembers.map(mEmail => {
        const mMeta = getUserMetadata(mEmail);
        return `
          <div class="flex items-center justify-between py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 text-xs">
            <div class="flex items-center gap-2.5">
              <span class="h-6 w-6 rounded-lg bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300 flex items-center justify-center font-bold text-[10px]">
                C
              </span>
              <div>
                <div class="font-bold text-slate-900 dark:text-white">${escapeHtml(mMeta.name)}</div>
                <div class="text-[10px] text-slate-400 font-mono">${escapeHtml(mEmail)} • ${escapeHtml(mMeta.company)}</div>
              </div>
            </div>
            ${(canCreateDeliveryTeams || isCurrentLeader) ? `
              <div class="flex items-center gap-1">
                <button onclick="setDeliveryTeamLead('${dt.id}', '${mEmail}')" class="px-2 py-1 rounded-lg text-[10px] font-bold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950 transition-colors" title="Nombrar como Líder de Entrega (B)">
                  Nombrar Líder
                </button>
                <button onclick="removeDeliveryTeamMember('${dt.id}', '${mEmail}')" class="p-1 text-slate-400 hover:text-rose-600 transition-colors" title="Remover de este equipo">
                  <span class="material-symbols-outlined text-[16px]">close</span>
                </button>
              </div>
            ` : ''}
          </div>
        `;
      }).join('');

      return `
        <div class="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 shadow-sm space-y-5">
          
          <!-- Header -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 pb-4">
            <div class="flex items-center gap-3">
              <span class="h-10 w-10 rounded-2xl bg-purple-50 dark:bg-purple-950/80 text-purple-600 dark:text-purple-300 flex items-center justify-center font-black text-sm border border-purple-200 dark:border-purple-800">
                2
              </span>
              <div>
                <h3 class="text-base font-black text-slate-900 dark:text-white">${escapeHtml(dt.name)}</h3>
                <p class="text-xs text-slate-400">${escapeHtml(dt.description || 'Equipo de entrega asignado a la producción de información.')}</p>
              </div>
            </div>

            ${(canCreateDeliveryTeams || isCurrentLeader) ? `
              <div class="flex items-center gap-2">
                <button onclick="openEditDeliveryTeamModal('${dt.id}')" class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                  Editar
                </button>
                ${canCreateDeliveryTeams ? `
                  <button onclick="deleteDeliveryTeam('${dt.id}')" class="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors">
                    Eliminar
                  </button>
                ` : ''}
              </div>
            ` : ''}
          </div>

          <!-- Lead Card (Full Width) -->
          <div ondragover="event.preventDefault(); this.classList.add('ring-2','ring-blue-500');" ondragleave="this.classList.remove('ring-2','ring-blue-500');" ondrop="event.preventDefault(); this.classList.remove('ring-2','ring-blue-500'); const em=event.dataTransfer.getData('text/plain'); if(em && window.setDeliveryTeamLead) window.setDeliveryTeamLead('${dt.id}', em);" class="p-4 rounded-2xl bg-gradient-to-br from-blue-50/60 to-indigo-50/30 dark:from-blue-950/40 dark:to-indigo-950/20 border border-blue-100 dark:border-blue-900/50 space-y-2 transition-all">
            <div class="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
              <span class="flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]">stars</span> Adjudicatario Principal (Líder B)
              </span>
              ${(dt.leadEmail && (canCreateDeliveryTeams || isCurrentLeader)) ? `
                <button type="button" onclick="window.setDeliveryTeamLead && window.setDeliveryTeamLead('${dt.id}', '')" class="p-1 rounded-lg text-blue-600/70 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer" title="Quitar líder de este equipo">
                  <span class="material-symbols-outlined text-[15px]">close</span>
                </button>
              ` : ''}
            </div>
            <div class="font-bold text-sm text-slate-900 dark:text-white">${escapeHtml(leadMeta.name || 'Sin Líder Asignado')}</div>
            <div class="text-xs text-slate-500 dark:text-slate-400 font-mono">${escapeHtml(leadMeta.email || '-')}</div>
            <div class="text-[11px] text-slate-400">${escapeHtml(leadMeta.company)} • ${escapeHtml(leadMeta.cargo)}</div>
          </div>

          <!-- 3. Equipo de Tarea Section (Indentado jerárquico) -->
          <div class="ml-3 sm:ml-6 pl-4 border-l-2 border-purple-200 dark:border-purple-800/70 space-y-3 pt-1">
            <div class="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span class="flex items-center gap-1.5 uppercase tracking-wider text-[11px] text-emerald-700 dark:text-emerald-300">
                <span class="material-symbols-outlined text-[16px]">task_alt</span> 3. Equipo de Tarea (Miembros C) (${nonLeaderMembers.length})
              </span>
              <div class="flex items-center gap-2">
                ${(canCreateDeliveryTeams || isCurrentLeader) ? `
                  <button onclick="openCreateTaskTeamModal('${dt.id}')" class="text-[10px] font-bold text-emerald-600 hover:underline flex items-center gap-1 cursor-pointer">
                    <span class="material-symbols-outlined text-[14px]">add</span> Añadir Disciplina
                  </button>
                  <span class="text-slate-300 dark:text-slate-600">|</span>
                ` : ''}
                ${(canCreateDeliveryTeams || isCurrentLeader) ? `
                  <button onclick="openAddMemberToDeliveryTeamModal('${dt.id}')" class="text-[10px] font-bold text-purple-600 hover:underline flex items-center gap-1 cursor-pointer">
                    <span class="material-symbols-outlined text-[14px]">person_add</span> Miembro
                  </button>
                ` : ''}
              </div>
            </div>

            <!-- Disciplines / Sub-teams List (Separados visualmente) -->
            ${taskTeams.length > 0 ? `
              <div class="space-y-2">
                <span class="block text-[10px] uppercase font-bold tracking-wider text-slate-400 dark:text-slate-500">Equipos de Tarea / Disciplinas (${taskTeams.length}):</span>
                <div class="grid grid-cols-1 gap-2.5">
                  ${taskTeams.map(tt => {
                    const ttMembers = Array.isArray(tt.members) ? tt.members.filter(Boolean) : [];
                    return `
                    <div ondragover="event.preventDefault(); this.classList.add('ring-2','ring-emerald-500');" ondragleave="this.classList.remove('ring-2','ring-emerald-500');" ondrop="event.preventDefault(); this.classList.remove('ring-2','ring-emerald-500'); const em=event.dataTransfer.getData('text/plain'); if(em && window.changeUserDeliveryTaskTeam) window.changeUserDeliveryTaskTeam(em, '${dt.id}:::${tt.id}');" class="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 overflow-hidden transition-all">
                      <div onclick="if(!event.target.closest('button')){const b=this.nextElementSibling; if(b) b.classList.toggle('hidden');}" class="flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer select-none" title="Clic para expandir o recoger">
                        <div class="flex items-center gap-2 min-w-0">
                          <span class="material-symbols-outlined text-[16px] text-emerald-600 dark:text-emerald-400 shrink-0">check_box</span>
                          <div class="min-w-0">
                            <div class="text-xs font-bold text-emerald-900 dark:text-emerald-100 truncate">${escapeHtml(tt.name)}</div>
                            <div class="text-[10px] text-emerald-700/80 dark:text-emerald-300/80 truncate">${escapeHtml(tt.discipline || 'General')} • ${ttMembers.length} integrante(s)</div>
                          </div>
                        </div>
                        ${(canCreateDeliveryTeams || isCurrentLeader) ? `
                          <button onclick="deleteTaskTeam('${dt.id}', '${tt.id}')" class="p-1 rounded-lg text-emerald-600 dark:text-emerald-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors flex items-center shrink-0 cursor-pointer" title="Eliminar disciplina">
                            <span class="material-symbols-outlined text-[14px] font-bold">close</span>
                          </button>
                        ` : ''}
                      </div>
                      ${ttMembers.length > 0 ? `
                        <div class="border-t border-emerald-200/70 dark:border-emerald-800/50 bg-white/80 dark:bg-slate-900/60 divide-y divide-emerald-100/70 dark:divide-emerald-900/40">
                          ${ttMembers.map(m => {
                            const mEmail = String(m && m.email ? m.email : m).toLowerCase().trim();
                            const mMeta = getUserMetadata(mEmail);
                            return `
                              <div draggable="true" ondragstart="event.dataTransfer.setData('text/plain', '${mEmail}');" class="px-3.5 py-2 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing hover:bg-emerald-50/60 dark:hover:bg-slate-800/60">
                                <div class="min-w-0">
                                  <div class="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">${escapeHtml(mMeta.name || mEmail)}</div>
                                  <div class="text-[10px] text-slate-500 truncate">${escapeHtml(mEmail)}${mMeta.company ? ' • ' + escapeHtml(mMeta.company) : ''}</div>
                                </div>
                                <button type="button" onclick="window.changeUserDeliveryTaskTeam && window.changeUserDeliveryTaskTeam('${mEmail}', '')" class="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors shrink-0 cursor-pointer" title="Desasignar de este equipo de tarea">
                                  <span class="material-symbols-outlined text-[14px]">close</span>
                                </button>
                              </div>
                            `;
                          }).join('')}
                        </div>
                      ` : `<div class="border-t border-emerald-200/60 dark:border-emerald-800/40 px-3.5 py-2 text-[10px] text-emerald-700/70 dark:text-emerald-300/70 italic">Sin miembros asignados.</div>`}
                    </div>
                  `; }).join('')}
                </div>
              </div>
            ` : ''}

            <!-- Duplicate non-leader list removed (members are shown inside each task team above) -->
          </div>

        </div>
      `;
    }).join('');
  }

  window.openCreateDeliveryTeamModal = function () {
    if (!canCreateDeliveryTeams) {
      window.showToast('No tienes permisos para crear equipos de entrega. Solo administradores de proyecto o el Líder Principal de Entrega pueden crearlos.', 'error');
      return;
    }
    document.getElementById('modal-delivery-title').textContent = 'Crear Equipo de Entrega';
    document.getElementById('delivery-team-edit-id').value = '';
    document.getElementById('delivery-team-name').value = '';
    document.getElementById('delivery-team-desc').value = '';

    const allDeliveryTeams = activeProject.iso19650?.deliveryTeams || [];
    const membersInAnyDeliveryTeam = new Set();
    allDeliveryTeams.forEach(d => {
      if (d.leadEmail) membersInAnyDeliveryTeam.add(d.leadEmail.toLowerCase().trim());
      (d.members || []).forEach(m => membersInAnyDeliveryTeam.add(m.toLowerCase().trim()));
    });

    const leadSelect = document.getElementById('delivery-team-lead-select');
    const eligibleDeliveryUsers = getEligibleProjectLeadershipUsers().filter(m => {
      return activeProject.iso19650?.memberBranches?.[m] === 'delivery' && !membersInAnyDeliveryTeam.has(m);
    });
    if (eligibleDeliveryUsers.length === 0) {
      leadSelect.innerHTML = '<option value="">-- No hay miembros disponibles para liderar este equipo --</option>';
    } else {
      const memberOptions = eligibleDeliveryUsers.map(m => {
        const name = getUserRegisteredName(m);
        return `<option value="${escapeHtml(m)}">${escapeHtml(name)} (${escapeHtml(m)})</option>`;
      });
      leadSelect.innerHTML = '<option value="">-- Seleccionar Líder de Entrega (B) --</option>' + memberOptions.join('');
    }

    const membersContainer = document.getElementById('delivery-team-members-container');
    if (membersContainer) {
      const higherRoleSet = getExcludedHigherRoleSet();
      const allMembers = Array.from(new Set(activeProject.members || [])).map(m => m.toLowerCase().trim());
      const eligibleMembers = allMembers.filter(m => {
        return activeProject.iso19650?.memberBranches?.[m] === 'delivery' && !higherRoleSet.has(m) && !membersInAnyDeliveryTeam.has(m);
      });

      if (eligibleMembers.length === 0) {
        membersContainer.innerHTML = '<div class="text-[11px] text-slate-400 italic py-2">No hay miembros disponibles con rama "Equipo de Entrega". Asígnalos en "Personal Proyecto".</div>';
      } else {
        membersContainer.innerHTML = eligibleMembers.map(m => {
          const name = getUserRegisteredName(m);
          return `
            <label class="flex items-center gap-2.5 py-1 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/60 cursor-pointer text-xs">
              <input type="checkbox" name="delivery-team-member-checkbox" value="${escapeHtml(m)}" class="rounded border-slate-300 text-purple-600 focus:ring-purple-500 h-4 w-4">
              <div class="min-w-0">
                <span class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(name)}</span>
                <span class="text-slate-400 text-[10px] font-mono ml-1">(${escapeHtml(m)})</span>
              </div>
            </label>
          `;
        }).join('');
      }
    }

    window.openModal('modal-delivery-team');
  };

  window.openEditDeliveryTeamModal = function (deliveryId) {
    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para editar este equipo.', 'error');
      return;
    }

    document.getElementById('modal-delivery-title').textContent = 'Editar Equipo de Entrega';
    document.getElementById('delivery-team-edit-id').value = dt.id;
    document.getElementById('delivery-team-name').value = dt.name || '';
    document.getElementById('delivery-team-desc').value = dt.description || '';

    // Miembros en otros equipos de entrega (excluir del equipo actual)
    const otherDeliveryTeams = (activeProject.iso19650?.deliveryTeams || []).filter(d => d.id !== deliveryId);
    const membersInOtherDeliveryTeams = new Set();
    otherDeliveryTeams.forEach(d => {
      if (d.leadEmail) membersInOtherDeliveryTeams.add(d.leadEmail.toLowerCase().trim());
      (d.members || []).forEach(m => membersInOtherDeliveryTeams.add(m.toLowerCase().trim()));
    });

    const leadSelect = document.getElementById('delivery-team-lead-select');
    const currentLead = (dt.leadEmail || '').toLowerCase().trim();
    const eligibleDeliveryUsers = getEligibleProjectLeadershipUsers().filter(m => {
      if (membersInOtherDeliveryTeams.has(m)) return false;
      return activeProject.iso19650?.memberBranches?.[m] === 'delivery' || (currentLead && m === currentLead);
    });
    if (eligibleDeliveryUsers.length === 0) {
      leadSelect.innerHTML = '<option value="">-- No hay miembros disponibles para liderar este equipo --</option>';
    } else {
      const memberOptions = eligibleDeliveryUsers.map(m => {
        const name = getUserRegisteredName(m);
        const isSel = (m.toLowerCase().trim() === currentLead) ? 'selected' : '';
        return `<option value="${escapeHtml(m)}" ${isSel}>${escapeHtml(name)} (${escapeHtml(m)})</option>`;
      });
      leadSelect.innerHTML = '<option value="">-- Seleccionar Líder de Entrega (B) --</option>' + memberOptions.join('');
    }

    const membersContainer = document.getElementById('delivery-team-members-container');
    if (membersContainer) {
      const higherRoleSet = getExcludedHigherRoleSet();
      const existingMembers = Array.isArray(dt.members) ? dt.members.map(m => m.toLowerCase().trim()) : [];
      const allMembers = Array.from(new Set([...(activeProject.members || []), ...existingMembers])).map(m => m.toLowerCase().trim());
      const eligibleMembers = allMembers.filter(m => {
        if (membersInOtherDeliveryTeams.has(m)) return false;
        return (activeProject.iso19650?.memberBranches?.[m] === 'delivery' || existingMembers.includes(m)) && (!higherRoleSet.has(m) || existingMembers.includes(m));
      });

      if (eligibleMembers.length === 0) {
        membersContainer.innerHTML = '<div class="text-[11px] text-slate-400 italic py-2">No hay miembros disponibles con rama "Equipo de Entrega". Asígnalos en "Personal Proyecto".</div>';
      } else {
        membersContainer.innerHTML = eligibleMembers.map(m => {
          const name = getUserRegisteredName(m);
          const isChecked = existingMembers.includes(m);
          return `
            <label class="flex items-center gap-2.5 py-1 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/60 cursor-pointer text-xs">
              <input type="checkbox" name="delivery-team-member-checkbox" value="${escapeHtml(m)}" ${isChecked ? 'checked' : ''} class="rounded border-slate-300 text-purple-600 focus:ring-purple-500 h-4 w-4">
              <div class="min-w-0">
                <span class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(name)}</span>
                <span class="text-slate-400 text-[10px] font-mono ml-1">(${escapeHtml(m)})</span>
              </div>
            </label>
          `;
        }).join('');
      }
    }

    window.openModal('modal-delivery-team');
  };

  window.confirmSaveDeliveryTeam = function () {
    const editId = document.getElementById('delivery-team-edit-id').value;
    const name = document.getElementById('delivery-team-name').value.trim();
    const leadEmail = document.getElementById('delivery-team-lead-select').value.toLowerCase().trim();
    const desc = document.getElementById('delivery-team-desc').value.trim();

    if (leadEmail && activeProject.iso19650?.memberBranches?.[leadEmail] !== 'delivery') {
      window.showToast('Solo miembros designados previamente en "Equipo de Entrega" pueden ser líderes de entrega.', 'error');
      return;
    }

    if (editId) {
      const dt = activeProject.iso19650.deliveryTeams.find(d => d.id === editId);
      if (!dt) return;
      const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
      const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
      if (!canCreateDeliveryTeams && !isCurrentLeader) {
        window.showToast('No tienes permisos para guardar cambios en este equipo.', 'error');
        return;
      }
    } else {
      if (!canCreateDeliveryTeams) {
        window.showToast('No tienes permisos para crear equipos de entrega. Solo administradores de proyecto o el Líder Principal de Entrega pueden crearlos.', 'error');
        return;
      }
    }

    if (!name) {
      window.showToast('Por favor escribe un nombre para el equipo de entrega.', 'error');
      return;
    }
    if (!leadEmail) {
      window.showToast('Debe asignarse un Líder de Entrega (B).', 'error');
      return;
    }

    if (!activeProject.iso19650) activeProject.iso19650 = { projectAdmins: [], deliveryTeams: [] };
    if (!activeProject.iso19650.deliveryTeams) activeProject.iso19650.deliveryTeams = [];

    const checkedMembers = Array.from(document.querySelectorAll('input[name="delivery-team-member-checkbox"]:checked')).map(cb => cb.value.toLowerCase().trim());
    const finalMembers = Array.from(new Set([leadEmail, ...checkedMembers])).filter(Boolean);

    if (!Array.isArray(activeProject.members)) activeProject.members = [];
    finalMembers.forEach(m => {
      if (!activeProject.members.map(pm => pm.toLowerCase().trim()).includes(m)) {
        activeProject.members.push(m);
      }
    });

    let targetDeliveryId = editId;
    if (editId) {
      const dt = activeProject.iso19650.deliveryTeams.find(d => d.id === editId);
      if (dt) {
        dt.name = name;
        dt.leadEmail = leadEmail;
        dt.description = desc;
        dt.members = finalMembers;
        // Limpiar miembros retirados de sus sub-equipos de tarea
        const finalSet = new Set(finalMembers.map(m => m.toLowerCase().trim()));
        (dt.taskTeams || []).forEach(tt => {
          if (Array.isArray(tt.members)) {
            tt.members = tt.members.filter(m => finalSet.has(String(m || '').toLowerCase().trim()));
          }
        });
      }
    } else {
      targetDeliveryId = 'deliv-' + Date.now();
      const newDt = {
        id: targetDeliveryId,
        name: name,
        leadEmail: leadEmail,
        description: desc,
        members: finalMembers,
        taskTeams: []
      };
      activeProject.iso19650.deliveryTeams.push(newDt);
    }

    // Garantizar que ningún miembro permanezca en otro equipo anterior
    finalMembers.forEach(m => {
      removeUserFromOtherTeams(m, { deliveryTeamId: targetDeliveryId });
    });

    syncBackToEquiposDeTarea();
    window.closeModal('modal-delivery-team');
    renderAllViews();
    syncTeams();
    window.showToast('Equipo de Entrega guardado exitosamente.', 'success');
  };

  window.deleteDeliveryTeam = function (deliveryId) {
    if (!canCreateDeliveryTeams) {
      window.showToast('No tienes permisos para eliminar equipos de entrega. Solo administradores o el Líder Principal de Entrega pueden eliminarlos.', 'error');
      return;
    }
    if (!confirm('¿Estás seguro de eliminar este Equipo de Entrega y sus configuraciones?')) return;

    if (activeProject?.iso19650?.deliveryTeams) {
      const dt = activeProject.iso19650.deliveryTeams.find(d => d.id === deliveryId);
      const dtName = dt ? (dt.name || '').trim() : '';
      activeProject.iso19650.deliveryTeams = activeProject.iso19650.deliveryTeams.filter(d => d.id !== deliveryId);

      if (dtName && Array.isArray(activeProject.equiposDeTarea)) {
        const normalizeName = str => (str || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
        const norm = normalizeName(dtName);
        activeProject.equiposDeTarea = activeProject.equiposDeTarea.filter(e => normalizeName(e.name) !== norm);
      }
    }

    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
    window.showToast('Equipo de Entrega eliminado.', 'info');
  };

  window.setDeliveryTeamLead = function (deliveryId, email) {
    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para cambiar el líder de este equipo.', 'error');
      return;
    }

    if (!email) {
      dt.leadEmail = '';
      evaluatePermissions();
      renderAllViews();
      syncTeams();
      window.showToast('Líder removido de este equipo.', 'info');
      return;
    }

    const cleanLead = email.toLowerCase().trim();
    if (activeProject.iso19650?.memberBranches?.[cleanLead] !== 'delivery') {
      window.showToast('Solo miembros designados previamente en "Equipo de Entrega" pueden ser líderes de entrega.', 'error');
      return;
    }

    removeUserFromOtherTeams(cleanLead, { deliveryTeamId: deliveryId });
    dt.leadEmail = cleanLead;
    if (!Array.isArray(dt.members)) dt.members = [];
    if (!dt.members.map(m => String(m || '').toLowerCase().trim()).includes(cleanLead)) {
      dt.members.push(cleanLead);
    }

    syncBackToEquiposDeTarea();
    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast(`Nuevo Líder de Entrega asignado: ${getUserRegisteredName(email)}`, 'success');
  };

  window.removeDeliveryTeamMember = function (deliveryId, email) {
    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para remover miembros de este equipo.', 'error');
      return;
    }

    const clean = email.toLowerCase().trim();
    if (dt.leadEmail && dt.leadEmail.toLowerCase().trim() === clean) {
      window.showToast('No es posible remover al líder de entrega. Primero asigna un nuevo líder.', 'error');
      return;
    }

    dt.members = dt.members.filter(m => m.toLowerCase().trim() !== clean);

    // Also remove from task teams inside this delivery team
    (dt.taskTeams || []).forEach(tt => {
      if (Array.isArray(tt.members)) {
        tt.members = tt.members.filter(m => m.toLowerCase().trim() !== clean);
      }
    });

    renderAllViews();
    syncTeams();
    window.showToast('Miembro removido del equipo de entrega.', 'info');
  };

  window.openAddMemberToDeliveryTeamModal = function (deliveryId) {
    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;

    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para añadir miembros a este equipo de entrega.', 'error');
      return;
    }

    openTeamMemberPicker({
      type: 'delivery',
      parentId: deliveryId,
      teamName: dt.name,
      title: `Integrar a ${dt.name}`,
      subtitle: 'Adjudicatario Principal / Equipo de Entrega'
    });
  };

  // --- 5. PESTAÑA: 3. EQUIPOS DE TAREA ---


  window.openCreateTaskTeamModal = function (preselectedDeliveryId = '') {
    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const deliveryTeams = (activeProject.iso19650?.deliveryTeams || []).filter(d => {
      return canCreateDeliveryTeams || (d.leadEmail || '').toLowerCase().trim() === userEmail;
    });

    if (deliveryTeams.length === 0) {
      window.showToast('No tienes equipos de entrega asignados como líder para subdividir en tareas.', 'error');
      return;
    }

    document.getElementById('modal-task-title').textContent = 'Crear Equipo de Tarea';
    document.getElementById('task-team-edit-id').value = '';
    document.getElementById('task-team-name').value = '';
    document.getElementById('task-team-discipline').value = '';

    const delivSelect = document.getElementById('task-team-delivery-select');
    delivSelect.innerHTML = deliveryTeams.map(d => {
      const isSel = (d.id === preselectedDeliveryId) ? 'selected' : '';
      return `<option value="${escapeHtml(d.id)}" ${isSel}>${escapeHtml(d.name)}</option>`;
    }).join('');

    window.openModal('modal-task-team');
  };

  window.confirmSaveTaskTeam = function () {
    const name = document.getElementById('task-team-name').value.trim();
    const deliveryId = document.getElementById('task-team-delivery-select').value;
    const discipline = document.getElementById('task-team-discipline').value.trim();

    if (!name) {
      window.showToast('Por favor ingresa un nombre para el equipo de tarea.', 'error');
      return;
    }

    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) {
      window.showToast('Equipo de Entrega no válido.', 'error');
      return;
    }

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('Solo puedes crear tareas para tu propio equipo de entrega.', 'error');
      return;
    }

    if (!Array.isArray(dt.taskTeams)) dt.taskTeams = [];
    dt.taskTeams.push({
      id: 'task-' + Date.now(),
      name: name,
      discipline: discipline || 'General',
      members: []
    });

    window.closeModal('modal-task-team');
    renderAllViews();
    syncTeams();
    window.showToast('Equipo de Tarea creado con éxito.', 'success');
  };

  window.deleteTaskTeam = function (deliveryId, taskId) {
    const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
    if (!dt) return;

    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
    if (!canCreateDeliveryTeams && !isCurrentLeader) {
      window.showToast('No tienes permisos para eliminar tareas de este equipo.', 'error');
      return;
    }

    if (!confirm('¿Deseas eliminar este equipo de tarea?')) return;

    dt.taskTeams = dt.taskTeams.filter(t => t.id !== taskId);

    renderAllViews();
    syncTeams();
    window.showToast('Equipo de Tarea eliminado.', 'info');
  };

  // --- 5. PESTAÑA: 3. EQUIPOS DE TAREA (SUBDIVISIONES DE EQUIPOS DE ENTREGA) ---
  let currentTeamsGroupBy = 'none';

  window.setTeamsGroupBy = function (groupType) {
    currentTeamsGroupBy = groupType;
    const btns = {
      none: document.getElementById('btn-tgroup-none'),
      team: document.getElementById('btn-tgroup-team'),
      role: document.getElementById('btn-tgroup-role'),
      company: document.getElementById('btn-tgroup-company')
    };

    Object.keys(btns).forEach(key => {
      const btn = btns[key];
      if (!btn) return;
      if (key === groupType) {
        btn.className = 'px-2.5 py-1 rounded-lg bg-white dark:bg-slate-700 shadow-sm text-slate-900 dark:text-white transition-all font-bold';
      } else {
        btn.className = 'px-2.5 py-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-all';
      }
    });

    renderTeamsTab();
  };

  // Reasignación directa de personal a Equipo de Tarea de Entrega
  window.changeUserDeliveryTaskTeam = function (email, value) {
    if (!activeProject) return;
    const cleanEmail = email.toLowerCase().trim();
    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];

    // Validar permisos del usuario que realiza la acción
    if (!canCreateDeliveryTeams) {
      // Si el usuario objetivo ya estaba en un equipo que no le pertenece a este líder, bloquear
      for (const dt of deliveryTeams) {
        const isMyTeam = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
        for (const tt of (dt.taskTeams || [])) {
          if (Array.isArray(tt.members) && tt.members.some(m => m.toLowerCase().trim() === cleanEmail)) {
            if (!isMyTeam) {
              window.showToast('No puedes reasignar miembros de otro equipo de entrega.', 'error');
              renderTeamsTab();
              return;
            }
          }
        }
      }

      // Si se está asignando a un equipo, verificar que sea el propio
      if (value && value.includes(':::')) {
        const [targetDelivId] = value.split(':::');
        const targetDt = deliveryTeams.find(d => d.id === targetDelivId);
        if (!targetDt || (targetDt.leadEmail || '').toLowerCase().trim() !== userEmail) {
          window.showToast('Solo puedes asignar miembros a equipos de tarea de tu propio equipo de entrega.', 'error');
          renderTeamsTab();
          return;
        }
      }
    }

    if (value && value.includes(':::')) {
      const branch = activeProject.iso19650?.memberBranches?.[cleanEmail];
      if (branch !== 'delivery') {
        window.showToast('Solo personal con rama "Equipo de Entrega" puede ser asignado a esta tarea.', 'error');
        renderTeamsTab();
        return;
      }
      if (!Array.isArray(activeProject.members)) activeProject.members = [];
      if (!activeProject.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
        activeProject.members.push(cleanEmail);
      }

      const [delivId, taskId] = value.split(':::');
      const targetDt = deliveryTeams.find(d => d.id === delivId);
      if (targetDt) {
        // Garantizar exclusividad: salir de cualquier otro equipo de entrega, receptor o tarea anterior
        const removedFrom = removeUserFromOtherTeams(cleanEmail, { deliveryTeamId: delivId, deliveryTaskId: taskId });

        if (!Array.isArray(targetDt.members)) targetDt.members = [];
        if (!targetDt.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
          targetDt.members.push(cleanEmail);
        }

        const targetTt = (targetDt.taskTeams || []).find(t => t.id === taskId);
        if (targetTt) {
          if (!Array.isArray(targetTt.members)) targetTt.members = [];
          if (!targetTt.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
            targetTt.members.push(cleanEmail);
          }
          const moveNote = removedFrom.length > 0 ? ` (retirado de ${removedFrom.join(', ')})` : '';
          window.showToast(`${getUserRegisteredName(cleanEmail)} asignado a "${targetTt.name}" (${targetDt.name})${moveNote}.`, 'success');
        }
      }
    } else {
      // Remover al usuario de todos los equipos de tarea de entrega
      deliveryTeams.forEach(dt => {
        (dt.taskTeams || []).forEach(tt => {
          if (Array.isArray(tt.members)) {
            tt.members = tt.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
          }
        });
      });
      window.showToast(`${getUserRegisteredName(cleanEmail)} desvinculado de equipos de tarea de entrega.`, 'info');
    }

    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
  };

  // Compatibilidad con invocaciones legacy
  window.changeUserTeam = function (email, value) {
    window.changeUserDeliveryTaskTeam(email, value);
  };

  window.addTeam = function () {
    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const myDeliveryTeams = (activeProject.iso19650?.deliveryTeams || []).filter(d => {
      return canCreateDeliveryTeams || (d.leadEmail || '').toLowerCase().trim() === userEmail;
    });
    if (myDeliveryTeams.length === 0) {
      window.showToast('No tienes permisos para crear equipos de tarea en entrega.', 'error');
      return;
    }
    const input = document.getElementById('new-team-name');
    const name = (input?.value || '').trim();
    if (!name) {
      window.showToast('Por favor escribe un nombre para el equipo de tarea.', 'error');
      return;
    }
    window.openCreateTaskTeamModal(myDeliveryTeams[0].id);
    setTimeout(() => {
      const taskNameInput = document.getElementById('task-team-name');
      if (taskNameInput) taskNameInput.value = name;
    }, 100);
  };

  function renderTeamsTab() {
    if (!activeProject) return;
    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];

    // 1. Renderizar tarjetas de Equipos de Tarea organizados por Equipo de Entrega
    const container = document.getElementById('teams-list-container');
    if (container) {
      if (deliveryTeams.length === 0) {
        container.innerHTML = `
          <div class="w-full py-8 text-center text-xs text-slate-400 italic bg-white/40 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
            No hay Equipos de Entrega creados aún. Los Equipos de Tarea se subdividen a partir de los Equipos de Entrega.
            ${canManageDeliveryTeams ? `
            <div class="mt-2">
              <button onclick="window.switchTab('delivery')" class="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-[11px] uppercase tracking-wider cursor-pointer">
                Crear Equipo de Entrega
              </button>
            </div>
            ` : ''}
          </div>
        `;
      } else {
        container.innerHTML = deliveryTeams.map(dt => {
          const taskTeams = dt.taskTeams || [];
          const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
          const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
          const canManageThisTeam = canCreateDeliveryTeams || isCurrentLeader;
          return `
            <div class="w-full rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 bg-slate-50/60 dark:bg-slate-900/40 space-y-3">
              <div class="flex items-center justify-between border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                <div class="flex items-center gap-2">
                  <span class="flex h-6 w-6 items-center justify-center rounded-lg bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-[11px] font-black">
                    B
                  </span>
                  <div>
                    <span class="text-xs font-black uppercase text-slate-900 dark:text-white">${escapeHtml(dt.name)}</span>
                    <span class="text-[10px] text-slate-400 ml-2">(${taskTeams.length} ${taskTeams.length === 1 ? 'subdivisión' : 'subdivisiones'})</span>
                  </div>
                </div>
                ${canManageThisTeam ? `
                  <button onclick="openCreateTaskTeamModal('${dt.id}')" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer shadow-sm">
                    <span class="material-symbols-outlined text-[14px]">add</span>
                    <span>Subdividir en Tarea</span>
                  </button>
                ` : ''}
              </div>

              ${taskTeams.length === 0 ? `
                <div class="text-[11px] text-slate-400 italic py-1">Sin subdivisiones / equipos de tarea en este equipo de entrega.</div>
              ` : `
                <div class="flex flex-wrap gap-2.5 pt-1">
                  ${taskTeams.map(tt => {
                    const memberCount = (tt.members || []).length;
                    return `
                      <div class="inline-flex items-center gap-2 bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-800/60 px-3 py-1.5 rounded-xl shadow-xs">
                        <span class="material-symbols-outlined text-emerald-600 dark:text-emerald-400 text-[16px]">task_alt</span>
                        <div class="text-left">
                          <div class="text-xs font-bold text-slate-900 dark:text-white uppercase">${escapeHtml(tt.name)}</div>
                          <div class="text-[9px] text-slate-400 font-medium">${escapeHtml(tt.discipline || 'General')} • ${memberCount} ${memberCount === 1 ? 'integrante' : 'integrantes'}</div>
                        </div>
                        <div class="flex items-center gap-1 ml-1.5 pl-1.5 border-l border-slate-200 dark:border-slate-700">
                          ${canManageThisTeam ? `
                            <button onclick="openAddMemberToTaskTeamModal('${dt.id}', '${tt.id}')" class="p-1 rounded text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-colors cursor-pointer" title="Integrar participante">
                              <span class="material-symbols-outlined text-[14px]">person_add</span>
                            </button>
                            <button onclick="deleteTaskTeam('${dt.id}', '${tt.id}')" class="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors cursor-pointer" title="Eliminar equipo de tarea">
                              <span class="material-symbols-outlined text-[14px]">close</span>
                            </button>
                          ` : ''}
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </div>
          `;
        }).join('');
      }
    }

    // 2. Renderizar tabla de asignación de personal del proyecto
    const tbody = document.getElementById('teams-members-table-body');
    if (!tbody) return;

    const higherRoleSet = getExcludedHigherRoleSet();
    const allMembersSet = new Set();
    (activeProject.members || []).forEach(m => m && allMembersSet.add(m.toLowerCase().trim()));
    deliveryTeams.forEach(dt => {
      (dt.members || []).forEach(m => m && allMembersSet.add(m.toLowerCase().trim()));
    });

    const memberEmails = Array.from(allMembersSet).filter(email => {
      const isDeliveryBranch = activeProject.iso19650?.memberBranches?.[email] === 'delivery';
      return isDeliveryBranch;
    });

    if (memberEmails.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No hay personal disponible para Equipos de Tarea de Entrega.<br>
            <span class="text-[11px] text-slate-500 mt-1 inline-block">
              Para asignar personal a tareas de entrega, ve a <strong>Personal Proyecto</strong> y selecciónalos en la columna <strong>Rama / Ámbito ISO 19650</strong> como <em>Equipo de Entrega</em>. Se excluyen automáticamente los roles de liderazgo (Super Admin, Admin Empresa, Admin Proyecto, Líderes de Entrega/Receptor y Líderes de Equipo).
            </span>
          </td>
        </tr>
      `;
      return;
    }

    const searchInput = document.getElementById('teams-members-search');
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();

    const memberList = memberEmails.map(email => {
      const meta = getUserMetadata(email);
      let assignedVal = '';
      let assignedDisplay = '';

      for (const dt of deliveryTeams) {
        for (const tt of (dt.taskTeams || [])) {
          if (Array.isArray(tt.members) && tt.members.some(m => m.toLowerCase().trim() === email)) {
            assignedVal = `${dt.id}:::${tt.id}`;
            assignedDisplay = `${tt.name} (${dt.name})`;
            break;
          }
        }
        if (assignedVal) break;
      }

      return {
        email: email,
        name: meta.name || email.split('@')[0],
        role: meta.cargo || 'Colaborador',
        company: meta.company || 'Sin Empresa',
        assignedVal: assignedVal,
        teamName: assignedDisplay
      };
    });

    const filtered = memberList.filter(m => {
      const matchName = (m.name || '').toLowerCase().includes(query);
      const matchEmail = (m.email || '').toLowerCase().includes(query);
      const matchRole = (m.role || '').toLowerCase().includes(query);
      const matchCompany = (m.company || '').toLowerCase().includes(query);
      const matchTeam = (m.teamName || '').toLowerCase().includes(query);
      return matchName || matchEmail || matchRole || matchCompany || matchTeam;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No se encontraron miembros que coincidan con la búsqueda.
          </td>
        </tr>
      `;
      return;
    }

    const renderRow = (m) => {
      const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
      let optgroupsHtml = '';
      let canEditThisMember = canCreateDeliveryTeams;

      deliveryTeams.forEach(dt => {
        const isCurrentLeader = (dt.leadEmail || '').toLowerCase().trim() === userEmail;
        const tasks = dt.taskTeams || [];
        if (tasks.length > 0) {
          if (canCreateDeliveryTeams || isCurrentLeader) {
            optgroupsHtml += `<optgroup label="EQUIPO DE ENTREGA: ${escapeHtml(dt.name)}">`;
            tasks.forEach(tt => {
              const val = `${dt.id}:::${tt.id}`;
              const isSel = (val === m.assignedVal) ? 'selected' : '';
              optgroupsHtml += `<option value="${val}" ${isSel}>${escapeHtml(tt.name)} (${escapeHtml(tt.discipline || 'General')})</option>`;
            });
            optgroupsHtml += `</optgroup>`;
          }
        }
      });

      if (!canCreateDeliveryTeams) {
        if (!m.assignedVal) {
          canEditThisMember = true;
        } else {
          const [assignedDtId] = m.assignedVal.split(':::');
          const assignedDt = deliveryTeams.find(d => d.id === assignedDtId);
          if (assignedDt && (assignedDt.leadEmail || '').toLowerCase().trim() === userEmail) {
            canEditThisMember = true;
          } else {
            canEditThisMember = false;
          }
        }
      }

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
          <td class="py-3 px-4 text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">${escapeHtml(m.role)}</td>
          <td class="py-3 px-4 text-xs font-semibold text-slate-600 dark:text-slate-400">${escapeHtml(m.company)}</td>
          <td class="py-3 px-4 font-bold text-slate-900 dark:text-white">${escapeHtml(m.name)}</td>
          <td class="py-3 px-4 text-xs font-mono text-slate-500 dark:text-slate-400">${escapeHtml(m.email)}</td>
          <td class="py-3 px-4">
            <select onchange="changeUserDeliveryTaskTeam('${m.email}', this.value)" ${canEditThisMember ? '' : 'disabled'} class="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs py-1.5 px-2 font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed">
              <option value="">-- SIN EQUIPO DE TAREA --</option>
              ${optgroupsHtml}
            </select>
          </td>
        </tr>
      `;
    };

    if (currentTeamsGroupBy === 'none') {
      tbody.innerHTML = filtered.map(renderRow).join('');
    } else {
      const groups = {};
      filtered.forEach(m => {
        let g = 'Otros';
        if (currentTeamsGroupBy === 'team') {
          g = m.teamName ? m.teamName : 'SIN EQUIPO DE TAREA';
        } else if (currentTeamsGroupBy === 'role') {
          g = m.role ? m.role.toUpperCase() : 'SIN CARGO / ROL';
        } else if (currentTeamsGroupBy === 'company') {
          g = m.company ? m.company.toUpperCase() : 'SIN EMPRESA';
        }
        if (!groups[g]) groups[g] = [];
        groups[g].push(m);
      });

      const sortedKeys = Object.keys(groups).sort((a, b) => {
        if (a.startsWith('SIN ')) return 1;
        if (b.startsWith('SIN ')) return -1;
        return a.localeCompare(b);
      });

      let html = '';
      sortedKeys.forEach(g => {
        const count = groups[g].length;
        html += `
          <tr class="bg-slate-100/90 dark:bg-slate-800/90 border-y border-slate-200 dark:border-slate-700">
            <td colspan="5" class="py-2 px-4">
              <div class="flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <span>${escapeHtml(g)}</span>
                <span class="text-[10px] px-2 py-0.5 rounded-full bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-semibold shadow-sm">${count} ${count === 1 ? 'persona' : 'personas'}</span>
              </div>
            </td>
          </tr>
        `;
        html += groups[g].map(renderRow).join('');
      });

      tbody.innerHTML = html;
    }
  }

  // --- 6. PESTAÑA: 5. EQUIPOS DE TAREA RECEPTOR / OBRA ---
  let currentReceiverTasksGroupBy = 'none';

  window.setReceiverTasksGroupBy = function (groupType) {
    currentReceiverTasksGroupBy = groupType;
    const btns = {
      none: document.getElementById('btn-rtgroup-none'),
      team: document.getElementById('btn-rtgroup-team'),
      role: document.getElementById('btn-rtgroup-role'),
      company: document.getElementById('btn-rtgroup-company')
    };

    Object.keys(btns).forEach(key => {
      const btn = btns[key];
      if (!btn) return;
      if (key === groupType) {
        btn.className = 'px-2.5 py-1 rounded-lg bg-white dark:bg-slate-700 shadow-sm text-slate-900 dark:text-white transition-all font-bold';
      } else {
        btn.className = 'px-2.5 py-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-all';
      }
    });

    renderReceiverTasksTab();
  };

  // Reasignación directa de personal a Equipo de Tarea Receptor
  window.changeUserReceiverTaskTeam = function (email, value) {
    if (!activeProject) return;
    const cleanEmail = email.toLowerCase().trim();
    const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];

    // Validar permisos del usuario que realiza la acción
    if (!canCreateReceiverTeams) {
      // Si el usuario objetivo ya estaba en un equipo que no le pertenece a este líder, bloquear
      for (const rt of receiverTeams) {
        const isMyTeam = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
        for (const tt of (rt.taskTeams || [])) {
          if (Array.isArray(tt.members) && tt.members.some(m => m.toLowerCase().trim() === cleanEmail)) {
            if (!isMyTeam) {
              window.showToast('No puedes reasignar miembros de otro equipo receptor.', 'error');
              renderReceiverTasksTab();
              return;
            }
          }
        }
      }

      // Si se está asignando a un equipo, verificar que sea el propio
      if (value && value.includes(':::')) {
        const [targetRecvId] = value.split(':::');
        const targetRt = receiverTeams.find(r => r.id === targetRecvId);
        if (!targetRt || (targetRt.leadEmail || '').toLowerCase().trim() !== userEmail) {
          window.showToast('Solo puedes asignar miembros a tareas de obra de tu propio equipo receptor.', 'error');
          renderReceiverTasksTab();
          return;
        }
      }
    }

    if (value && value.includes(':::')) {
      const branch = activeProject.iso19650?.memberBranches?.[cleanEmail];
      if (branch !== 'receiver') {
        window.showToast('Solo personal con rama "Equipo Receptor" puede ser asignado a esta tarea de obra.', 'error');
        renderReceiverTasksTab();
        return;
      }
      if (!Array.isArray(activeProject.members)) activeProject.members = [];
      if (!activeProject.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
        activeProject.members.push(cleanEmail);
      }

      const [recvId, taskId] = value.split(':::');
      const targetRt = receiverTeams.find(r => r.id === recvId);
      if (targetRt) {
        // Garantizar exclusividad: salir de cualquier otro equipo receptor, de entrega o tarea anterior
        const removedFrom = removeUserFromOtherTeams(cleanEmail, { receiverTeamId: recvId, receiverTaskId: taskId });

        if (!Array.isArray(targetRt.members)) targetRt.members = [];
        if (!targetRt.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
          targetRt.members.push(cleanEmail);
        }

        const targetTt = (targetRt.taskTeams || []).find(t => t.id === taskId);
        if (targetTt) {
          if (!Array.isArray(targetTt.members)) targetTt.members = [];
          if (!targetTt.members.map(m => m.toLowerCase().trim()).includes(cleanEmail)) {
            targetTt.members.push(cleanEmail);
          }
          const moveNote = removedFrom.length > 0 ? ` (retirado de ${removedFrom.join(', ')})` : '';
          window.showToast(`${getUserRegisteredName(cleanEmail)} asignado a "${targetTt.name}" (${targetRt.name})${moveNote}.`, 'success');
        }
      }
    } else {
      // Remover al usuario de todos los equipos de tarea de receptor
      receiverTeams.forEach(rt => {
        (rt.taskTeams || []).forEach(tt => {
          if (Array.isArray(tt.members)) {
            tt.members = tt.members.filter(m => m.toLowerCase().trim() !== cleanEmail);
          }
        });
      });
      window.showToast(`${getUserRegisteredName(cleanEmail)} desvinculado de tareas de obra / receptor.`, 'info');
    }

    syncBackToEquiposDeTarea();
    renderAllViews();
    syncTeams();
  };

  function renderReceiverTasksTab() {
    if (!activeProject) return;
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];

    // 1. Renderizar tarjetas de tareas de obra por equipo receptor
    const container = document.getElementById('receiver-tasks-list-container');
    if (container) {
      if (receiverTeams.length === 0) {
        container.innerHTML = `
          <div class="w-full py-8 text-center text-xs text-slate-400 italic bg-white/40 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
            No hay Equipos Receptores creados aún. Las tareas de obra se subdividen a partir del Equipo Receptor.
            ${canCreateReceiverTeams ? `
            <div class="mt-2">
              <button onclick="window.switchTab('receiver')" class="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] uppercase tracking-wider cursor-pointer">
                Crear Equipo Receptor
              </button>
            </div>
            ` : ''}
          </div>
        `;
      } else {
        container.innerHTML = receiverTeams.map(rt => {
          const taskTeams = rt.taskTeams || [];
          const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
          const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
          const canManageThisTeam = canCreateReceiverTeams || isCurrentLeader;
          return `
            <div class="w-full rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 bg-slate-50/60 dark:bg-slate-900/40 space-y-3">
              <div class="flex items-center justify-between border-b border-slate-200/60 dark:border-slate-800 pb-2.5">
                <div class="flex items-center gap-2">
                  <span class="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[11px] font-black">
                    OBRA
                  </span>
                  <div>
                    <span class="text-xs font-black uppercase text-slate-900 dark:text-white">${escapeHtml(rt.name)}</span>
                    <span class="text-[10px] text-slate-400 ml-2">(${taskTeams.length} ${taskTeams.length === 1 ? 'tarea' : 'tareas'})</span>
                  </div>
                </div>
                ${canManageThisTeam ? `
                  <button onclick="openCreateReceiverTaskTeamModal('${rt.id}')" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer shadow-sm">
                    <span class="material-symbols-outlined text-[14px]">add</span>
                    <span>Subdividir en Tarea de Obra</span>
                  </button>
                ` : ''}
              </div>

              ${taskTeams.length === 0 ? `
                <div class="text-[11px] text-slate-400 italic py-1">Sin tareas de obra configuradas para este equipo receptor.</div>
              ` : `
                <div class="flex flex-wrap gap-2.5 pt-1">
                  ${taskTeams.map(tt => {
                    const memberCount = (tt.members || []).length;
                    return `
                      <div class="inline-flex items-center gap-2 bg-white dark:bg-slate-800 border border-amber-200 dark:border-amber-800/60 px-3 py-1.5 rounded-xl shadow-xs">
                        <span class="material-symbols-outlined text-amber-600 dark:text-amber-400 text-[16px]">construction</span>
                        <div class="text-left">
                          <div class="text-xs font-bold text-slate-900 dark:text-white uppercase">${escapeHtml(tt.name)}</div>
                          <div class="text-[9px] text-slate-400 font-medium">${escapeHtml(tt.discipline || 'Obra')} • ${memberCount} ${memberCount === 1 ? 'integrante' : 'integrantes'}</div>
                        </div>
                        <div class="flex items-center gap-1 ml-1.5 pl-1.5 border-l border-slate-200 dark:border-slate-700">
                          ${canManageThisTeam ? `
                            <button onclick="openAddMemberToReceiverTaskTeamModal('${rt.id}', '${tt.id}')" class="p-1 rounded text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950 transition-colors cursor-pointer" title="Integrar participante">
                              <span class="material-symbols-outlined text-[14px]">person_add</span>
                            </button>
                            <button onclick="deleteReceiverTaskTeam('${rt.id}', '${tt.id}')" class="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950 transition-colors cursor-pointer" title="Eliminar tarea de obra">
                              <span class="material-symbols-outlined text-[14px]">close</span>
                            </button>
                          ` : ''}
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </div>
          `;
        }).join('');
      }
    }

    // 2. Renderizar tabla de asignación de personal para receptor
    const tbody = document.getElementById('receiver-tasks-members-table-body');
    if (!tbody) return;

    const higherRoleSet = getExcludedHigherRoleSet();
    const allMembersSet = new Set();
    (activeProject.members || []).forEach(m => m && allMembersSet.add(m.toLowerCase().trim()));
    receiverTeams.forEach(rt => {
      (rt.members || []).forEach(m => m && allMembersSet.add(m.toLowerCase().trim()));
    });

    const memberEmails = Array.from(allMembersSet).filter(email => {
      const isReceiverBranch = activeProject.iso19650?.memberBranches?.[email] === 'receiver';
      return isReceiverBranch;
    });

    if (memberEmails.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No hay personal disponible para Equipos de Tarea Receptor.<br>
            <span class="text-[11px] text-slate-500 mt-1 inline-block">
              Para asignar personal a tareas de obra, ve a <strong>Personal Proyecto</strong> y selecciónalos en la columna <strong>Rama / Ámbito ISO 19650</strong> como <em>Equipo Receptor</em>. Se excluyen automáticamente los roles de liderazgo (Super Admin, Admin Empresa, Admin Proyecto, Líderes de Entrega/Receptor y Líderes de Equipo).
            </span>
          </td>
        </tr>
      `;
      return;
    }

    const searchInput = document.getElementById('receiver-tasks-members-search');
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();

    const memberList = memberEmails.map(email => {
      const meta = getUserMetadata(email);
      let assignedVal = '';
      let assignedDisplay = '';

      for (const rt of receiverTeams) {
        for (const tt of (rt.taskTeams || [])) {
          if (Array.isArray(tt.members) && tt.members.some(m => m.toLowerCase().trim() === email)) {
            assignedVal = `${rt.id}:::${tt.id}`;
            assignedDisplay = `${tt.name} (${rt.name})`;
            break;
          }
        }
        if (assignedVal) break;
      }

      return {
        email: email,
        name: meta.name || email.split('@')[0],
        role: meta.cargo || 'Colaborador',
        company: meta.company || 'Sin Empresa',
        assignedVal: assignedVal,
        teamName: assignedDisplay
      };
    });

    const filtered = memberList.filter(m => {
      const matchName = (m.name || '').toLowerCase().includes(query);
      const matchEmail = (m.email || '').toLowerCase().includes(query);
      const matchRole = (m.role || '').toLowerCase().includes(query);
      const matchCompany = (m.company || '').toLowerCase().includes(query);
      const matchTeam = (m.teamName || '').toLowerCase().includes(query);
      return matchName || matchEmail || matchRole || matchCompany || matchTeam;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No se encontraron miembros que coincidan con la búsqueda.
          </td>
        </tr>
      `;
      return;
    }

    const renderRow = (m) => {
      const userEmail = (currentUser?.username || currentUser?.email || currentUser?.userAccount || '').toLowerCase().trim();
      let optgroupsHtml = '';
      let canEditThisMember = canCreateReceiverTeams;

      receiverTeams.forEach(rt => {
        const isCurrentLeader = (rt.leadEmail || '').toLowerCase().trim() === userEmail;
        const tasks = rt.taskTeams || [];
        if (tasks.length > 0) {
          if (canCreateReceiverTeams || isCurrentLeader) {
            optgroupsHtml += `<optgroup label="EQUIPO RECEPTOR: ${escapeHtml(rt.name)}">`;
            tasks.forEach(tt => {
              const val = `${rt.id}:::${tt.id}`;
              const isSel = (val === m.assignedVal) ? 'selected' : '';
              optgroupsHtml += `<option value="${val}" ${isSel}>${escapeHtml(tt.name)} (${escapeHtml(tt.discipline || 'Obra')})</option>`;
            });
            optgroupsHtml += `</optgroup>`;
          }
        }
      });

      if (!canCreateReceiverTeams) {
        if (!m.assignedVal) {
          canEditThisMember = true;
        } else {
          const [assignedRtId] = m.assignedVal.split(':::');
          const assignedRt = receiverTeams.find(r => r.id === assignedRtId);
          if (assignedRt && (assignedRt.leadEmail || '').toLowerCase().trim() === userEmail) {
            canEditThisMember = true;
          } else {
            canEditThisMember = false;
          }
        }
      }

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
          <td class="py-3 px-4 text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">${escapeHtml(m.role)}</td>
          <td class="py-3 px-4 text-xs font-semibold text-slate-600 dark:text-slate-400">${escapeHtml(m.company)}</td>
          <td class="py-3 px-4 font-bold text-slate-900 dark:text-white">${escapeHtml(m.name)}</td>
          <td class="py-3 px-4 text-xs font-mono text-slate-500 dark:text-slate-400">${escapeHtml(m.email)}</td>
          <td class="py-3 px-4">
            <select onchange="changeUserReceiverTaskTeam('${m.email}', this.value)" ${canEditThisMember ? '' : 'disabled'} class="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs py-1.5 px-2 font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-amber-500 disabled:opacity-60 disabled:cursor-not-allowed">
              <option value="">-- SIN TAREA DE OBRA / RECEPTOR --</option>
              ${optgroupsHtml}
            </select>
          </td>
        </tr>
      `;
    };

    if (currentReceiverTasksGroupBy === 'none') {
      tbody.innerHTML = filtered.map(renderRow).join('');
    } else {
      const groups = {};
      filtered.forEach(m => {
        let g = 'Otros';
        if (currentReceiverTasksGroupBy === 'team') {
          g = m.teamName ? m.teamName : 'SIN TAREA DE OBRA / RECEPTOR';
        } else if (currentReceiverTasksGroupBy === 'role') {
          g = m.role ? m.role.toUpperCase() : 'SIN CARGO / ROL';
        } else if (currentReceiverTasksGroupBy === 'company') {
          g = m.company ? m.company.toUpperCase() : 'SIN EMPRESA';
        }
        if (!groups[g]) groups[g] = [];
        groups[g].push(m);
      });

      const sortedKeys = Object.keys(groups).sort((a, b) => {
        if (a.startsWith('SIN ')) return 1;
        if (b.startsWith('SIN ')) return -1;
        return a.localeCompare(b);
      });

      let html = '';
      sortedKeys.forEach(g => {
        const count = groups[g].length;
        html += `
          <tr class="bg-slate-100/90 dark:bg-slate-800/90 border-y border-slate-200 dark:border-slate-700">
            <td colspan="5" class="py-2 px-4">
              <div class="flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                <span>${escapeHtml(g)}</span>
                <span class="text-[10px] px-2 py-0.5 rounded-full bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-semibold shadow-sm">${count} ${count === 1 ? 'persona' : 'personas'}</span>
              </div>
            </td>
          </tr>
        `;
        html += groups[g].map(renderRow).join('');
      });

      tbody.innerHTML = html;
    }
  }

  // Bind input listeners for teams and receiver tasks
  const searchTeamsInput = document.getElementById('teams-members-search');
  if (searchTeamsInput) {
    searchTeamsInput.addEventListener('input', renderTeamsTab);
  }
  const searchReceiverTasksInput = document.getElementById('receiver-tasks-members-search');
  if (searchReceiverTasksInput) {
    searchReceiverTasksInput.addEventListener('input', renderReceiverTasksTab);
  }
  const pickerSearchInput = document.getElementById('modal-member-picker-search');
  if (pickerSearchInput) {
    pickerSearchInput.addEventListener('input', () => window.renderMemberPickerList());
  }

  // --- 6. PESTAÑA: DIRECTORIO DE PARTICIPANTES ---
  function renderDirectoryTab() {
    if (!el.directoryTableBody || !activeProject) return;
    const query = (el.directorySearchInput ? el.directorySearchInput.value : '').toLowerCase().trim();
    const filterRole = el.directoryRoleFilter ? el.directoryRoleFilter.value : 'ALL';

    const projectAdmins = activeProject.iso19650?.projectAdmins || [];
    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];
    const directorDeObra = (activeProject.iso19650?.directorDeObra || '').toLowerCase().trim();
    const members = activeProject.members || [];

    if (members.length === 0) {
      el.directoryTableBody.innerHTML = `
        <tr>
          <td colspan="7" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No hay participantes asignados al proyecto. Haz clic en "Integrar Miembro" para añadir el primero.
          </td>
        </tr>
      `;
      return;
    }

    // Build directory rows
    const rowsData = members.map(email => {
      const meta = getUserMetadata(email);
      const clean = email.toLowerCase().trim();

      // Check ISO role
      const isAdmin = projectAdmins.some(a => a.toLowerCase().trim() === clean);
      const isDirector = directorDeObra === clean;
      const leadInTeams = deliveryTeams.filter(dt => (dt.leadEmail || '').toLowerCase().trim() === clean);
      const memberInTeams = deliveryTeams.filter(dt => (dt.members || []).some(m => m.toLowerCase().trim() === clean));
      const receiverLeadInTeams = receiverTeams.filter(rt => (rt.leadEmail || '').toLowerCase().trim() === clean);
      const memberInReceiverTeams = receiverTeams.filter(rt => (rt.members || []).some(m => m.toLowerCase().trim() === clean));

      let isoRoleCode = 'MEMBER';
      let isoRoleLabel = 'Otro Adjudicatario (C)';
      let isoRoleBadgeClass = 'bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 border-purple-200 dark:border-purple-800';

      if (isDirector) {
        isoRoleCode = 'DIRECTOR_OBRA';
        isoRoleLabel = 'Director de Obra';
        isoRoleBadgeClass = 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800';
      } else if (isAdmin) {
        isoRoleCode = 'ADMIN';
        isoRoleLabel = 'Adjudicador (A)';
        isoRoleBadgeClass = 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800';
      } else if (leadInTeams.length > 0) {
        isoRoleCode = 'LEAD';
        isoRoleLabel = 'Adjudicatario Principal (B)';
        isoRoleBadgeClass = 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800';
      } else if (memberInTeams.length === 0 && memberInReceiverTeams.length === 0) {
        isoRoleCode = 'UNASSIGNED';
        isoRoleLabel = 'Sin Equipo';
        isoRoleBadgeClass = 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700';
      }

      const assignedDeliveryNames = memberInTeams.map(d => d.name).join(', ') || 'Sin Asignar';
      const assignedReceiverNames = memberInReceiverTeams.map(d => d.name).join(', ') || (receiverLeadInTeams.length ? receiverLeadInTeams.map(d => d.name).join(', ') : 'Sin Asignar');
      
      // Find Task teams
      const taskNames = [];
      deliveryTeams.forEach(dt => {
        (dt.taskTeams || []).forEach(tt => {
          if ((tt.members || []).some(m => m.toLowerCase().trim() === clean)) {
            taskNames.push(tt.name);
          }
        });
      });
      const assignedTaskNames = taskNames.join(', ') || '-';

      return {
        email: clean,
        name: meta.name,
        company: meta.company,
        cargo: meta.cargo,
        especialidad: meta.especialidad,
        isoRoleCode,
        isoRoleLabel,
        isoRoleBadgeClass,
        assignedDeliveryNames,
        assignedTaskNames,
        assignedReceiverNames
      };
    });

    // Apply Filter & Search
    const filtered = rowsData.filter(r => {
      if (filterRole !== 'ALL' && r.isoRoleCode !== filterRole) return false;
      const matchSearch = r.name.toLowerCase().includes(query) ||
                          r.email.toLowerCase().includes(query) ||
                          r.company.toLowerCase().includes(query) ||
                          r.cargo.toLowerCase().includes(query) ||
                          r.assignedDeliveryNames.toLowerCase().includes(query);
      return matchSearch;
    });

    if (filtered.length === 0) {
      el.directoryTableBody.innerHTML = `
        <tr>
          <td colspan="7" class="py-8 px-4 text-center text-xs text-slate-400 italic">
            No se encontraron participantes que coincidan con la búsqueda.
          </td>
        </tr>
      `;
      return;
    }

    el.directoryTableBody.innerHTML = filtered.map(r => {
      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
          <td class="py-3.5 px-4">
            <div class="font-bold text-slate-900 dark:text-white">${escapeHtml(r.name)}</div>
            <div class="text-[11px] font-mono text-slate-400">${escapeHtml(r.email)}</div>
          </td>
          <td class="py-3.5 px-4 text-slate-600 dark:text-slate-300">
            <div class="font-semibold text-xs">${escapeHtml(r.company)}</div>
            <div class="text-[10px] text-slate-400">${escapeHtml(r.cargo)}</div>
          </td>
          <td class="py-3.5 px-4">
            <span class="inline-flex items-center px-2 py-0.5 rounded-lg border text-[10px] font-bold uppercase tracking-wider ${r.isoRoleBadgeClass}">
              ${escapeHtml(r.isoRoleLabel)}
            </span>
          </td>
          <td class="py-3.5 px-4 text-xs font-medium text-slate-600 dark:text-slate-300">
            ${escapeHtml(r.assignedDeliveryNames)}
          </td>
          <td class="py-3.5 px-4 text-xs font-mono text-slate-500">
            ${escapeHtml(r.assignedTaskNames)}
          </td>
          <td class="py-3.5 px-4 text-xs font-medium text-slate-600 dark:text-slate-300">
            ${escapeHtml(r.assignedReceiverNames)}
          </td>
          <td class="py-3.5 px-4 text-right">
            ${canManageProjectStructure ? `
              <button onclick="removeProjectMember('${r.email}')" class="p-1 text-slate-400 hover:text-rose-600 transition-colors" title="Remover del Proyecto">
                <span class="material-symbols-outlined text-[18px]">person_remove</span>
              </button>
            ` : '-'}
          </td>
        </tr>
      `;
    }).join('');
  }

  if (el.directorySearchInput) el.directorySearchInput.addEventListener('input', renderDirectoryTab);
  if (el.directoryRoleFilter) el.directoryRoleFilter.addEventListener('change', renderDirectoryTab);

  window.openAddProjectMemberModal = function () {
    if (!canManageProjectStructure) return;
    const select = document.getElementById('select-available-user');
    const delivSelect = document.getElementById('select-member-delivery-team');
    if (!select || !delivSelect) return;

    const companyMembers = Array.isArray(currentCompany?.members) ? currentCompany.members : [];
    const receiverTeams = activeProject.iso19650?.receiverTeams || [];
    const currentMembers = (activeProject.members || []).map(m => m.toLowerCase().trim());

    // Users not yet in project
    const availableUsers = companyMembers.filter(m => m.email && !currentMembers.includes(m.email.toLowerCase().trim()));

    if (availableUsers.length === 0) {
      select.innerHTML = '<option value="">Todos los usuarios de la empresa ya están asignados</option>';
    } else {
      select.innerHTML = availableUsers.map(u => {
        const name = getUserRegisteredName(u.email);
        return `<option value="${escapeHtml(u.email)}">${escapeHtml(name)} (${escapeHtml(u.email)})</option>`;
      }).join('');
    }

    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];
    const receiverSelect = document.getElementById('select-member-receiver-team');
    delivSelect.innerHTML = '<option value="">-- Sin Asignar a Equipo de Entrega --</option>' +
      deliveryTeams.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`).join('');

    if (receiverSelect) {
      receiverSelect.innerHTML = '<option value="">-- Sin Asignar a Equipo Receptor --</option>' +
        receiverTeams.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`).join('');
    }

    window.openModal('modal-add-member');
  };

  window.confirmAddProjectMember = function () {
    const email = (document.getElementById('select-available-user')?.value || '').toLowerCase().trim();
    const deliveryId = document.getElementById('select-member-delivery-team')?.value;
    const receiverId = document.getElementById('select-member-receiver-team')?.value;

    if (!email) {
      window.showToast('Por favor selecciona un usuario para integrar.', 'error');
      return;
    }

    if (!activeProject.members.includes(email)) {
      activeProject.members.push(email);
    }

    if (deliveryId) {
      const dt = (activeProject.iso19650?.deliveryTeams || []).find(d => d.id === deliveryId);
      if (dt && !dt.members.includes(email)) {
        dt.members.push(email);
      }
    }

    if (receiverId) {
      const rt = (activeProject.iso19650?.receiverTeams || []).find(d => d.id === receiverId);
      if (rt && !rt.members.includes(email)) {
        rt.members.push(email);
      }
    }

    window.closeModal('modal-add-member');
    renderAllViews();
    syncTeams();
    window.showToast('Participante integrado exitosamente al proyecto.', 'success');
  };

  window.removeProjectMember = function (email) {
    if (!canManageProjectStructure) return;
    const clean = email.toLowerCase().trim();

    // Prevent removing a leader of any delivery team
    const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];
    const leadInTeams = deliveryTeams.filter(dt => (dt.leadEmail || '').toLowerCase().trim() === clean);
    if (leadInTeams.length > 0) {
      const teamNames = leadInTeams.map(t => `"${t.name}"`).join(', ');
      window.showToast(`No es posible remover a este participante porque es el líder de los siguientes equipos: ${teamNames}. Primero asigna otro líder a esos equipos.`, 'error');
      return;
    }

    if (!confirm(`¿Remover a ${clean} del proyecto y de todos sus equipos asignados?`)) return;

    activeProject.members = (activeProject.members || []).filter(m => m.toLowerCase().trim() !== clean);
    
    // Remove from project admins
    if (activeProject.iso19650?.projectAdmins) {
      activeProject.iso19650.projectAdmins = activeProject.iso19650.projectAdmins.filter(a => a.toLowerCase().trim() !== clean);
    }

    // Remove from delivery teams
    (activeProject.iso19650?.deliveryTeams || []).forEach(dt => {
      dt.members = (dt.members || []).filter(m => m.toLowerCase().trim() !== clean);
      if (dt.leadEmail && dt.leadEmail.toLowerCase().trim() === clean) {
        dt.leadEmail = '';
      }
      (dt.taskTeams || []).forEach(tt => {
        tt.members = (tt.members || []).filter(m => m.toLowerCase().trim() !== clean);
      });
    });

    // Remove from receiver teams
    (activeProject.iso19650?.receiverTeams || []).forEach(rt => {
      rt.members = (rt.members || []).filter(m => m.toLowerCase().trim() !== clean);
      if (rt.leadEmail && rt.leadEmail.toLowerCase().trim() === clean) {
        rt.leadEmail = '';
      }
    });

    if (activeProject.iso19650?.liderEquipoEntrega && activeProject.iso19650.liderEquipoEntrega.toLowerCase().trim() === clean) {
      activeProject.iso19650.liderEquipoEntrega = '';
    }

    if (activeProject.iso19650?.directorDeObra && activeProject.iso19650.directorDeObra.toLowerCase().trim() === clean) {
      activeProject.iso19650.directorDeObra = '';
    }

    if (activeProject.iso19650?.memberBranches && activeProject.iso19650.memberBranches[clean]) {
      delete activeProject.iso19650.memberBranches[clean];
    }
    if (activeProject.iso19650?.memberCompanies && activeProject.iso19650.memberCompanies[clean]) {
      delete activeProject.iso19650.memberCompanies[clean];
    }

    evaluatePermissions();
    renderAllViews();
    syncTeams();
    window.showToast('Participante removido del proyecto.', 'info');
  };

  // --- 7. EXPORTACIÓN EXCEL ---
  if (el.exportExcelBtn) {
    el.exportExcelBtn.addEventListener('click', () => {
      if (!activeProject) return;
      const members = activeProject.members || [];
      const projectAdmins = activeProject.iso19650?.projectAdmins || [];
      const deliveryTeams = activeProject.iso19650?.deliveryTeams || [];

      const exportData = members.map(email => {
        const meta = getUserMetadata(email);
        const clean = email.toLowerCase().trim();

        const isAdmin = projectAdmins.some(a => a.toLowerCase().trim() === clean);
        const leadInTeams = deliveryTeams.filter(dt => (dt.leadEmail || '').toLowerCase().trim() === clean);
        const memberInTeams = deliveryTeams.filter(dt => (dt.members || []).some(m => m.toLowerCase().trim() === clean));

        let roleIso = 'Otro Adjudicatario (Miembro C)';
        if (isAdmin) roleIso = 'Adjudicador (Administrador de Proyecto A)';
        else if (leadInTeams.length > 0) roleIso = 'Adjudicatario Principal (Líder Entrega B)';

        return {
          'Nombre': meta.name,
          'Correo': meta.email,
          'Empresa': meta.company,
          'Cargo': meta.cargo,
          'Rol ISO 19650': roleIso,
          'Equipos de Entrega': memberInTeams.map(d => d.name).join('; ') || 'Sin Asignar'
        };
      });

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(exportData);
      XLSX.utils.book_append_sheet(wb, ws, "Equipos ISO 19650");
      XLSX.writeFile(wb, `Equipos_ISO19650_${activeProject.slug || 'Proyecto'}.xlsx`);
      window.showToast('Directorio exportado a Excel exitosamente.', 'success');
    });
  }

  // --- 8. SINCRONIZACIÓN Y GUARDADO ---
  async function syncTeams() {
    if (!activeProject) return;
    
    // Sincronizar de vuelta a la estructura simplificada equiposDeTarea
    syncBackToEquiposDeTarea();
    
    try {
      const payload = {
        action: 'saveTeams',
        empresa: (currentCompany && currentCompany.name) || companyId || 'general',
        proyecto: activeProject.name || projectSlug || activeProject.slug || 'general',
        teams: activeProject.equiposDeTarea || []
      };
      await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      console.warn('Sync Google Sheets warning:', e);
    }
  }

  // Guardado principal en Google Drive (Inmediato, sin esperas ni bloqueos de GitHub)
  async function saveProjectToDrive(silent = false) {
    if (!activeProject) return;

    // Sincronizar estructura interna
    syncBackToEquiposDeTarea();

    try {
      localStorage.setItem('activeProject', JSON.stringify(activeProject));
      sessionStorage.setItem('activeProject', JSON.stringify(activeProject));
      localStorage.setItem('cached_project_iso_data', JSON.stringify(activeProject));
    } catch (e) {}

    const companyName = (currentCompany && currentCompany.name) ? currentCompany.name : (companyId || 'General');
    const projectName = activeProject.name || activeProject.title || (projectSlug ? projectSlug.replace(/[-_]/g, ' ') : 'Proyecto');

    const payload = {
      action: 'saveProjectConfig',
      companyName: companyName,
      companyId: companyId || '',
      projectName: projectName,
      projectSlug: activeProject.slug || projectSlug || '',
      projectData: activeProject
    };

    if (!silent) {
      window.showToast('Guardando proyecto...', 'info');
      if (el.saveBtn) {
        el.saveBtn.disabled = true;
        el.saveBtn.innerHTML = '<span class="material-symbols-outlined text-[16px] animate-spin">sync</span> <span class="hidden sm:inline">Guardando...</span>';
      }
    }

    try {
      const res = await fetch(GOOGLE_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });

      const resData = await res.json().catch(() => null);

      if (window.NoraDriveStore) window.NoraDriveStore.invalidateCache();
      if (resData && resData.status === 'success') {
        if (!silent) {
          window.showToast('¡Proyecto guardado exitosamente!', 'success');
        }
      } else {
        if (!silent) {
          window.showToast('Proyecto sincronizado en la nube.', 'success');
        }
      }
    } catch (e) {
      console.warn('Error guardando en Google Drive:', e);
      if (!silent) {
        window.showToast('Error al conectar con Google Drive: ' + e.message, 'error');
      }
    } finally {
      if (!silent && el.saveBtn) {
        el.saveBtn.disabled = false;
        el.saveBtn.innerHTML = '<span class="material-symbols-outlined text-[16px]">cloud_done</span> <span class="hidden sm:inline">Guardar</span>';
      }
    }

    // Sincronizar también con la pestaña Equipos de Google Sheets
    syncTeams();

    // Si el usuario tiene token de GitHub configurado, sincronizar silenciosamente de fondo
    syncToGitHubSilently();
  }

  // Sincronización secundaria opcional en segundo plano con GitHub (no bloquea al usuario)
  async function syncToGitHubSilently() {
    return; // Almacenamiento JSON migrado 100% a Google Drive (sin límite ni demora de GitHub)
    const token = localStorage.getItem('github_pat');
    if (!token || !activeProject) return;

    try {
      const repo = 'camilomartg-svg/bim';
      const branch = 'main';
      const fileTarget = configUrl || 'portal-config.json';
      const files = [fileTarget, `docs/${fileTarget}`];
      const content = JSON.stringify(fullConfig, null, 2);

      for (const path of files) {
        let sha = null;
        try {
          const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${branch}`, {
            headers: {
              'Authorization': `token ${token}`,
              'Accept': 'application/vnd.github.v3+json'
            }
          });
          if (getRes.ok) {
            const data = await getRes.json();
            sha = data.sha;
          }
        } catch (e) {}

        const body = {
          message: `Update ISO 19650 Project Teams for ${activeProject.name} (Drive Sync)`,
          content: btoa(unescape(encodeURIComponent(content))),
          branch: branch
        };
        if (sha) body.sha = sha;

        await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
          method: 'PUT',
          headers: {
            'Authorization': `token ${token}`,
            'Accept': 'application/vnd.github.v3+json',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        });
      }
    } catch (e) {
      console.warn('Sincronización silenciosa con GitHub omitida:', e);
    }
  }

  // Modal GitHub Token
  window.saveGithubToken = function () {
    const val = el.githubPatInput ? el.githubPatInput.value.trim() : '';
    if (val) {
      localStorage.setItem('github_pat', val);
      window.showToast('Token de GitHub guardado exitosamente (opcional).', 'success');
    } else {
      localStorage.removeItem('github_pat');
      window.showToast('Token de GitHub eliminado.', 'info');
    }
    window.closeModal('modal-token');
  };

  if (el.githubTokenBtn) {
    el.githubTokenBtn.addEventListener('click', () => {
      if (el.githubPatInput) el.githubPatInput.value = localStorage.getItem('github_pat') || '';
      window.openModal('modal-token');
    });
  }

  // Botón Guardar -> Guarda directamente en Google Drive
  if (el.saveBtn) {
    el.saveBtn.addEventListener('click', async () => {
      await saveProjectToDrive(false);
    });
  }

  // --- INICIALIZAR ---
  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  
  // Navegación jerárquica ISO 19650: Únicamente el botón de volver explícito
  if (el.backBtn) {
    el.backBtn.addEventListener('click', () => {
      const empParam = companyId ? ('&empresa=' + encodeURIComponent(companyId)) : '';
      window.location.href = 'project-landing.html?project=' + encodeURIComponent(projectSlug || '') + empParam;
    });
  }

  init();
})();
