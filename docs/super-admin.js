document.addEventListener('DOMContentLoaded', async () => {
  let userRole = 'INVITADO';
  let userEmail = '';
  try {
    const ua = JSON.parse(localStorage.getItem('userAccount') || sessionStorage.getItem('userAccount') || 'null');
    if (ua) {
        userRole = ua.role;
        userEmail = (ua.username || '').toLowerCase().trim();
    }
  } catch(e) {}

  const superAdminEmails = ['imagina3ddesign@gmail.com', 'mcmartinezg@unal.edu.co'];
  if (superAdminEmails.includes(userEmail)) {
      userRole = 'SUPER_ADMINISTRADOR';
  }

  // Ajustar la interfaz de forma síncrona e inmediata según el rol del usuario
  if (userRole === 'SUPER_ADMINISTRADOR') {
      const globalTabs = document.getElementById('global-tabs-container');
      if (globalTabs) {
          globalTabs.classList.remove('hidden');
          globalTabs.classList.add('md:flex');
      }
      const addEmpBtn = document.getElementById('add-empresa-btn');
      if (addEmpBtn) addEmpBtn.classList.remove('hidden');
      
      const deleteEmpBtn = document.getElementById('delete-empresa-btn');
      if (deleteEmpBtn) deleteEmpBtn.classList.remove('hidden');
      
      const configTabBtn = document.getElementById('tab-btn-configuracion');
      if (configTabBtn) configTabBtn.classList.remove('hidden');

      const wompiBtn = document.getElementById('global-wompi-config-btn');
      if (wompiBtn) wompiBtn.classList.remove('hidden');
      const syncDriveBtn = document.getElementById('sync-seed-drive-btn');
      if (syncDriveBtn) syncDriveBtn.classList.remove('hidden');
  } else {
      const title = document.getElementById('page-title');
      const subtitle = document.getElementById('page-subtitle');
      if (title) title.textContent = 'Gestión de Mi Empresa';
      if (subtitle) subtitle.textContent = 'Administración';
      
      const globalTabs = document.getElementById('global-tabs-container');
      if (globalTabs) {
          globalTabs.classList.add('hidden');
          globalTabs.classList.remove('md:flex');
      }
      const addEmpBtn = document.getElementById('add-empresa-btn');
      if (addEmpBtn) addEmpBtn.classList.add('hidden');
      
      const deleteEmpBtn = document.getElementById('delete-empresa-btn');
      if (deleteEmpBtn) deleteEmpBtn.classList.add('hidden');
      
      const configTabBtn = document.getElementById('tab-btn-configuracion');
      if (configTabBtn) configTabBtn.classList.add('hidden');

      const wompiBtn = document.getElementById('global-wompi-config-btn');
      if (wompiBtn) wompiBtn.classList.add('hidden');
      const syncDriveBtn = document.getElementById('sync-seed-drive-btn');
      if (syncDriveBtn) syncDriveBtn.classList.add('hidden');
  }

  let empresas = [];
  let superAdmins = [];
  let companyConfigs = {}; // Store configs by emp.id
  let selectedIndex = -1;
  let searchTerm = '';
  
  // Expose to global scope for our new modules using getters to stay in sync
  Object.defineProperty(window, 'empresas', { get: () => empresas, configurable: true });
  Object.defineProperty(window, 'selectedIndex', { get: () => selectedIndex, configurable: true });
  Object.defineProperty(window, 'userRole', { get: () => userRole, configurable: true });
  Object.defineProperty(window, 'companyConfigs', { get: () => companyConfigs, configurable: true });

  const listEl = document.getElementById('empresas-list');
  const editorEl = document.getElementById('empresa-editor');
  const banner = document.getElementById('status-banner');
  const searchInput = document.getElementById('search-empresa');

  // Tab elements
  const tabs = {
    btns: [document.getElementById('tab-btn-ficha'), document.getElementById('tab-btn-usuarios'), document.getElementById('tab-btn-proyectos'), document.getElementById('tab-btn-configuracion')],
    contents: [document.getElementById('tab-content-ficha'), document.getElementById('tab-content-usuarios'), document.getElementById('tab-content-proyectos'), document.getElementById('tab-content-configuracion')]
  };

  const usersListEl = document.getElementById('usuarios-list');
  const projectsListEl = document.getElementById('proyectos-list-tab');
  const configListEl = document.getElementById('configuracion-list-tab');

  // References to all inputs
  const el = {
    // Basicos
    id: document.getElementById('emp-id'),
    name: document.getElementById('emp-name'),
    location: document.getElementById('emp-location'),
    code: document.getElementById('emp-code'),
    image: document.getElementById('emp-image'),
    // Fase 1
    razonSocial: document.getElementById('emp-razonSocial'),
    nit: document.getElementById('emp-nit'),
    repLegal: document.getElementById('emp-repLegal'),
    direccion: document.getElementById('emp-direccion'),
    ciudad: document.getElementById('emp-ciudad'),
    departamento: document.getElementById('emp-departamento'),
    correoFacturacion: document.getElementById('emp-correoFacturacion'),
    // Fase 2
    sitioWeb: document.getElementById('emp-sitioWeb'),
    correoGeneral: document.getElementById('emp-correoGeneral'),
    telefonoCorporativo: document.getElementById('emp-telefonoCorporativo'),
    contactoOperativo: document.getElementById('emp-contactoOperativo'),
    cargoContacto: document.getElementById('emp-cargoContacto'),
    celularContacto: document.getElementById('emp-celularContacto'),
    // Fase 3
    proveedorNube: document.getElementById('emp-proveedorNube'),
    zonaHoraria: document.getElementById('emp-zonaHoraria'),
    tipoActor: document.getElementById('emp-tipoActor'),
    tamanoEmpresa: document.getElementById('emp-tamanoEmpresa'),
    volumenProyectos: document.getElementById('emp-volumenProyectos'),
    // Legal
    terminosAceptados: document.getElementById('emp-terminosAceptados'),
    tratamientoDatos: document.getElementById('emp-tratamientoDatos'),
    // Portal Generalidades
    portalName: document.getElementById('portal-name'),
    portalShortName: document.getElementById('portal-short-name'),
    portalLogoLight: document.getElementById('portal-logo-light'),
    portalLogoDark: document.getElementById('portal-logo-dark'),
    portalLogoFooterLight: document.getElementById('portal-logo-footer-light'),
    portalLogoFooterDark: document.getElementById('portal-logo-footer-dark'),
    portalLogoFooterSecondaryLight: document.getElementById('portal-logo-footer-secondary-light'),
    portalLogoFooterSecondaryDark: document.getElementById('portal-logo-footer-secondary-dark'),
    portalFooterText: document.getElementById('portal-footer-text'),
    portalHeroImages: document.getElementById('portal-hero-images')
  };

  function showBanner(msg, type = 'info') {
    banner.textContent = msg;
    banner.className = 'mt-4 rounded-2xl border px-4 py-3 text-sm font-medium block ' + (type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-700' : type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-blue-200 bg-blue-50 text-blue-700');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => { banner.classList.add('hidden'); }, 5000);
  }
  window.showBanner = showBanner;

  async function loadData() {
    if (window.NoraDriveStore) {
      await window.NoraDriveStore.ensureSeeded();
      window.NoraDriveStore.invalidateCache();
    }
    try {
      const ts = Date.now();
      const res = await fetch(`empresas.json?t=${ts}`);
      if (res.ok) empresas = await res.json();
      
      try {
        const urlGoogle = 'https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec';
        const gRes = await fetch(urlGoogle + '?action=getCompanies');
        if (gRes.ok) {
           const gCompanies = await gRes.json();
            
            let addedNew = false;
            gCompanies.forEach(gc => {
               if (gc.id && !empresas.find(e => e.id === gc.id || (e.name && gc.name && e.name.toLowerCase() === gc.name.toLowerCase()))) {
                   empresas.push({
                       id: gc.id,
                       name: gc.name || gc.legalName,
                       code: (gc.name ? gc.name.substring(0,3).toUpperCase() : 'NVA'),
                       admins: [],
                       zonaHoraria: 'America/Bogota',
                       members: [],
                       razonSocial: gc.legalName || gc.name,
                       terminosAceptados: true,
                       tratamientoDatos: true,
                       image: gc.logoBase64 || 'https://i.postimg.cc/02mTnnQv/21bd5ee9d2351270615280386caad1f3.jpg',
                       location: gc.city ? (gc.city + ', ' + gc.country) : 'Bogotá, Colombia',
                       configUrl: 'config-' + gc.id + '.json'
                   });
                   addedNew = true;
               }
            });
            if(addedNew) showBanner('Se descubrieron nuevas empresas registradas. Haz clic en Guardar para integrarlas permanentemente.', 'success');

            // Reconciliar administradores principales de la hoja "Empresas" (solo para empresas nuevas sin miembros)
            empresas.forEach(emp => {
                const gc = gCompanies.find(c => c.id === emp.id || (emp.name && c.name && emp.name.toLowerCase().trim() === c.name.toLowerCase().trim()));
                if (gc && gc.email && gc.email.trim() !== '') {
                    const adminEmail = gc.email.toLowerCase().trim();
                    if (!emp.admins) emp.admins = [];
                    if (!emp.members) emp.members = [];
                    const mIdx = emp.members.findIndex(m => m.email && m.email.toLowerCase().trim() === adminEmail);
                    // SÓLO si el miembro no existe en absoluto, se agrega como admin inicial de registro.
                    // Si ya existe en emp.members, NUNCA sobreescribir su rol (respetar la configuración guardada).
                    if (mIdx === -1) {
                        if (!emp.admins.some(a => a.toLowerCase().trim() === adminEmail)) {
                            emp.admins.push(adminEmail);
                        }
                        const memberData = {
                            name: adminEmail.split('@')[0],
                            email: adminEmail,
                            role: 'ADMINISTRADOR_EMPRESA',
                            empresaUsuario: emp.name,
                            especialidad: '',
                            cargo: 'Administrador de Empresa'
                        };
                        emp.members.push(memberData);
                    }
                }
            });
         }

         // Sincronizar miembros y administradores desde la lista de usuarios en Google Sheets
         try {
            const uRes = await fetch(urlGoogle + '?t=' + Date.now());
            if (uRes.ok) {
                const gUsers = await uRes.json();
                
                const cleanText = (str) => {
                    if (!str) return '';
                    return str.toLowerCase()
                              .normalize("NFD")
                              .replace(/[\u0300-\u036f]/g, "")
                              .replace(/[^a-z0-9]/g, "")
                              .trim();
                };
                
                // Map Google Sheet users by lowercased email for quick lookup
                const gUsersMap = new Map();
                gUsers.forEach(gu => {
                    if (gu.email) {
                        const emailClean = gu.email.toLowerCase().trim();
                        gUsersMap.set(emailClean, gu);
                    }
                });

                // Encontrar la única mejor empresa para cada usuario de Google Sheets para evitar duplicación
                const userBestCompanyMap = new Map(); // emailClean -> emp.id
                
                gUsers.forEach(gu => {
                    if (!gu.email || !gu.empresa) return;
                    const emailClean = gu.email.toLowerCase().trim();
                    const guEmp = cleanText(gu.empresa);
                    
                    // 1. Coincidencia exacta primero
                    let bestMatch = empresas.find(emp => {
                        const empName = cleanText(emp.name);
                        const empRazon = cleanText(emp.razonSocial);
                        return guEmp === empName || guEmp === empRazon;
                    });
                    
                    // 2. Coincidencia por inclusión si no hay exacta
                    if (!bestMatch) {
                        bestMatch = empresas.find(emp => {
                            const empName = cleanText(emp.name);
                            const empRazon = cleanText(emp.razonSocial);
                            return (empName && (empName.includes(guEmp) || guEmp.includes(empName))) ||
                                   (empRazon && (empRazon.includes(guEmp) || guEmp.includes(empRazon)));
                        });
                    }
                    
                    if (bestMatch) {
                        userBestCompanyMap.set(emailClean, bestMatch.id);
                    }
                });

                empresas.forEach(emp => {
                    if (!emp.members) emp.members = [];
                    if (!emp.admins) emp.admins = [];
                    gUsers.forEach(gu => {
                         const email = gu.email ? gu.email.toLowerCase().trim() : '';
                         const isGuApproved = String(gu.estado || '').toUpperCase().trim() === 'APROBADO' || gu.rol === 'SUPER_ADMINISTRADOR' || gu.rol === 'ADMINISTRADOR_EMPRESA';
                         if (email && isGuApproved && userBestCompanyMap.get(email) === emp.id) {
                             const mIdx = emp.members.findIndex(m => m.email && m.email.toLowerCase().trim() === email);
                             if (mIdx === -1) {
                                 // Sólo agregar si no existe en la empresa
                                 const memberData = {
                                     name: gu.nombre || email.split('@')[0],
                                     email: email,
                                     role: gu.rol || 'INVITADO',
                                     empresaUsuario: gu.empresa,
                                     especialidad: gu.especialidad || '',
                                     cargo: gu.cargo || ''
                                 };
                                 emp.members.push(memberData);
                                 if (gu.rol === 'ADMINISTRADOR_EMPRESA') {
                                     if (!emp.admins.some(a => a.toLowerCase().trim() === email)) {
                                         emp.admins.push(email);
                                     }
                                 }
                             } else {
                                 // Si ya existe en emp.members, NO sobreescribir su rol ni empresaUsuario
                                 if (!emp.members[mIdx].name && gu.nombre) emp.members[mIdx].name = gu.nombre;
                                 if (!emp.members[mIdx].especialidad && gu.especialidad) emp.members[mIdx].especialidad = gu.especialidad;
                             }
                         }
                    });

                    // Reconciliación estricta para esta empresa:
                    // 1. Eliminar miembros que pertenecen a otra empresa en Google Sheets, o que fueron eliminados de Google Sheets
                    emp.members = emp.members.filter(m => {
                        if (!m.email || m.email.trim() === '') return true; // Mantener usuarios locales sin email (por ejemplo, manuales)
                        const emailClean = m.email.toLowerCase().trim();
                        
                        // Si es el administrador principal configurado en "Empresas", se conserva
                        const gc = (typeof gCompanies !== 'undefined' && Array.isArray(gCompanies)) ? gCompanies.find(c => c.id === emp.id || (emp.name && c.name && emp.name.toLowerCase().trim() === c.name.toLowerCase().trim())) : null;
                        if (gc && gc.email && gc.email.toLowerCase().trim() === emailClean) {
                            return true;
                        }

                        // Verificar si existe en la hoja "Usuarios"
                        const gu = gUsersMap.get(emailClean);
                        if (gu) {
                            // Si existe, debe coincidir con la mejor empresa asignada (si tiene una asignada)
                            const matchedEmpId = userBestCompanyMap.get(emailClean);
                            if (matchedEmpId && matchedEmpId !== emp.id) {
                                return true; // Conservar miembros e invitados multi-empresa almacenados en Drive
                            }
                        } else {
                            return true; // Conservar miembros existentes en empresas.json de Drive
                        }
                        return true;
                    });

                    // 2. Eliminar del arreglo de administradores de la empresa si ya no tienen el rol de administrador en Google Sheets
                    emp.admins = emp.admins.filter(adminEmail => Boolean(adminEmail && String(adminEmail).trim()));
                    const _unusedAdminCheck = (emp.admins || []).filter(adminEmail => {
                        if (!adminEmail) return false;
                        const emailClean = adminEmail.toLowerCase().trim();
                        
                        // Si es el administrador principal configurado en "Empresas", se conserva
                        const gc = (typeof gCompanies !== 'undefined' && Array.isArray(gCompanies)) ? gCompanies.find(c => c.id === emp.id || (emp.name && c.name && emp.name.toLowerCase().trim() === c.name.toLowerCase().trim())) : null;
                        if (gc && gc.email && gc.email.toLowerCase().trim() === emailClean) {
                            return true;
                        }

                        const gu = gUsersMap.get(emailClean);
                        if (gu) {
                            return gu.rol === 'ADMINISTRADOR_EMPRESA' && userBestCompanyMap.get(emailClean) === emp.id;
                        }
                        return false;
                    });
                });
            }
         } catch(ue) {
            console.warn('No se pudo sincronizar los miembros desde Google Sheets', ue);
        }
      } catch(e) {
        console.warn('No se pudo sincronizar con Google Sheets', e);
      }
      
      const configRes = await fetch(`portal-config.json?t=${ts}`);
      if (configRes.ok) {
        const config = await configRes.json();
        superAdmins = config.superAdmins || ['imagina3ddesign@gmail.com', 'mcmartinezg@unal.edu.co'];
      }
      
      

      // Pre-cargar de forma paralela los config-*.json de todas las empresas no eliminadas
      const activeCompanies = empresas.filter(e => !e.deleted);
      await Promise.all(activeCompanies.map(emp => loadCompanyConfig(emp)));

      if (selectedIndex >= empresas.length || (selectedIndex > -1 && (!empresas[selectedIndex] || empresas[selectedIndex].deleted))) {
        selectedIndex = -1;
      }
      renderList();
      if (selectedIndex === -1 && empresas.length > 0) {
        const urlParams = new URLSearchParams(window.location.search);
        const paramEmpId = urlParams.get('empresa');

        let targetIdx = -1;
        if (paramEmpId) {
          targetIdx = empresas.findIndex(e => !e.deleted && (e.id === paramEmpId || e.slug === paramEmpId || (e.name && e.name.toLowerCase() === paramEmpId.toLowerCase())));
        }

        if (targetIdx === -1) {
          if (userRole === 'SUPER_ADMINISTRADOR') {
            targetIdx = empresas.findIndex(e => !e.deleted);
          } else {
            targetIdx = empresas.findIndex(e => !e.deleted && (
              (Array.isArray(e.admins) && e.admins.some(a => String(a || '').toLowerCase().trim() === userEmail)) ||
              (Array.isArray(e.members) && e.members.some(m => String(m.email || '').toLowerCase().trim() === userEmail && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR')))
            ));
          }
        }

        if (targetIdx > -1) {
          selectEmpresa(targetIdx);
        } else if (userRole === 'SUPER_ADMINISTRADOR') {
          const firstActiveIdx = empresas.findIndex(e => !e.deleted);
          if (firstActiveIdx > -1) selectEmpresa(firstActiveIdx);
        }
      }
    } catch (e) { showBanner('Error cargando datos', 'error'); }
  }

  function renderList() {
    const rawSearch = searchInput ? searchInput.value.trim() : '';
    // Si el valor fue autofilled por el navegador (ej: "empresa-1786..."), limpiarlo y no filtrar
    const isAutofillId = rawSearch.startsWith('empresa-');
    if (isAutofillId && searchInput) {
      searchInput.value = '';
      searchTerm = '';
    }
    const searchVal = isAutofillId ? '' : rawSearch.toLowerCase();

    listEl.innerHTML = empresas.map((emp, i) => {
      if (emp.deleted) return '';
      
      const matchesSearch = searchVal === '' || 
        (emp.name && emp.name.toLowerCase().includes(searchVal)) || 
        (emp.razonSocial && emp.razonSocial.toLowerCase().includes(searchVal)) || 
        (emp.id && emp.id.toLowerCase().includes(searchVal));
      
      let hasAccess = true;
      if (userRole !== 'SUPER_ADMINISTRADOR') {
          const globalTabs = document.getElementById('global-tabs-container');
          if(globalTabs) globalTabs.classList.add('hidden');
          if(globalTabs) globalTabs.classList.remove('md:flex');

          const inAdmins = Array.isArray(emp.admins) && emp.admins.some(a => String(a || '').toLowerCase().trim() === userEmail);
          const inMembers = Array.isArray(emp.members) && emp.members.some(m => String(m.email || '').toLowerCase().trim() === userEmail && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR'));
          hasAccess = inAdmins || inMembers;
      }

      if (!matchesSearch || !hasAccess) return '';

      return `
      <button class="w-full text-left p-4 rounded-xl border transition shadow-sm ${i === selectedIndex ? 'border-primary bg-slate-100 ring-2 ring-primary/20' : 'border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300'}" onclick="selectEmpresa(${i})">
        <div class="flex items-center justify-between mb-1">
            <span class="text-xs font-bold bg-slate-200 text-slate-700 px-2 py-0.5 rounded uppercase tracking-widest">${emp.code || 'SIN CÓDIGO'}</span>
        </div>
        <div class="font-bold text-sm text-slate-900 truncate">${emp.razonSocial || emp.name || 'Sin Nombre'}</div>
        <div class="text-xs text-slate-500 mt-1 truncate">ID: ${emp.id || '---'}</div>
      </button>
      `;
    }).join('');
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchTerm = e.target.value.toLowerCase().trim();
      renderList();
    });
  }

  async function loadCompanyConfig(emp) {
    if (companyConfigs[emp.id]) return companyConfigs[emp.id];
    try {
      const url = emp.configUrl || `config-${emp.id}.json`;
      const res = await fetch(`${url}?t=${Date.now()}`);
      if (res.ok) {
        companyConfigs[emp.id] = await res.json();
        if (!companyConfigs[emp.id].projects) companyConfigs[emp.id].projects = [];
        return companyConfigs[emp.id];
      }
    } catch(e) {}
    // If not found, initialize
    companyConfigs[emp.id] = { projects: [] };
    return companyConfigs[emp.id];
  }

  window.selectEmpresa = async (index) => {
    const emp = empresas[index];
    if (!emp) return;

    // Security context validation
    let hasAccess = userRole === 'SUPER_ADMINISTRADOR';
    if (!hasAccess) {
      const inAdmins = Array.isArray(emp.admins) && emp.admins.some(a => String(a || '').toLowerCase().trim() === userEmail);
      const inMembers = Array.isArray(emp.members) && emp.members.some(m => String(m.email || '').toLowerCase().trim() === userEmail && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR'));
      hasAccess = inAdmins || inMembers;
    }
    if (!hasAccess) {
      alert('Acceso denegado. No tienes permisos para gestionar esta empresa.');
      return;
    }

    selectedIndex = index;
    window.selectedIndex = index;
    
    // Load projects for this company
    await loadCompanyConfig(emp);

    // Basicos
    el.id.value = emp.id || '';
    el.name.value = emp.name || '';
    el.location.value = emp.location || '';
    el.code.value = emp.code || '';
    el.image.value = emp.image || '';
    const logoPrev = document.getElementById('emp-logo-preview');
    const logoPh = document.getElementById('emp-logo-placeholder');
    const logoSrc = emp.logoUrl || emp.image || '';
    if (logoPrev && logoPh) {
      if (logoSrc) {
        logoPrev.src = logoSrc;
        logoPrev.classList.remove('hidden');
        logoPh.classList.add('hidden');
      } else {
        logoPrev.src = '';
        logoPrev.classList.add('hidden');
        logoPh.classList.remove('hidden');
      }
    }
    
    // Fase 1
    el.razonSocial.value = emp.razonSocial || '';
    el.nit.value = emp.nit || '';
    el.repLegal.value = emp.repLegal || '';
    el.direccion.value = emp.direccion || '';
    el.ciudad.value = emp.ciudad || '';
    el.departamento.value = emp.departamento || '';
    el.correoFacturacion.value = emp.correoFacturacion || '';
    
    // Fase 2
    el.sitioWeb.value = emp.sitioWeb || '';
    el.correoGeneral.value = emp.correoGeneral || '';
    el.telefonoCorporativo.value = emp.telefonoCorporativo || '';
    el.contactoOperativo.value = emp.contactoOperativo || '';
    el.cargoContacto.value = emp.cargoContacto || '';
    el.celularContacto.value = emp.celularContacto || '';
    
    // Fase 3
    el.proveedorNube.value = emp.proveedorNube || '';
    el.zonaHoraria.value = emp.zonaHoraria || 'America/Bogota';
    el.tipoActor.value = emp.tipoActor || '';
    el.tamanoEmpresa.value = emp.tamanoEmpresa || '';
    el.volumenProyectos.value = emp.volumenProyectos || '';
    
    // Legal
    el.terminosAceptados.checked = emp.terminosAceptados || false;
    el.tratamientoDatos.checked = emp.tratamientoDatos || false;

    // Portal Generalidades (from company config)
    const portalData = companyConfigs[emp.id]?.portal || {};
    if (el.portalName) el.portalName.value = portalData.name || '';
    if (el.portalShortName) el.portalShortName.value = portalData.shortName || '';
    if (el.portalLogoLight) el.portalLogoLight.value = portalData.logoLight || '';
    if (el.portalLogoDark) el.portalLogoDark.value = portalData.logoDark || '';
    if (el.portalLogoFooterLight) el.portalLogoFooterLight.value = portalData.footerLogoLight || '';
    if (el.portalLogoFooterDark) el.portalLogoFooterDark.value = portalData.footerLogoDark || '';
    if (el.portalLogoFooterSecondaryLight) el.portalLogoFooterSecondaryLight.value = portalData.footerLogoSecondaryLight || '';
    if (el.portalLogoFooterSecondaryDark) el.portalLogoFooterSecondaryDark.value = portalData.footerLogoSecondaryDark || '';
    if (el.portalFooterText) el.portalFooterText.value = portalData.footerText || '';
    if (el.portalHeroImages) el.portalHeroImages.value = (portalData.heroImages || []).join('\n');

    renderUsers();
    renderProjects();

    editorEl.classList.remove('hidden');
    renderList();
  };

  // Tabs logic
  tabs.btns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      tabs.btns.forEach(b => {
        b.classList.remove('text-primary', 'border-b-2', 'border-primary');
        b.classList.add('text-slate-500');
      });
      tabs.contents.forEach(c => c.classList.add('hidden'));
      
      btn.classList.add('text-primary', 'border-b-2', 'border-primary');
      btn.classList.remove('text-slate-500');
      tabs.contents[idx].classList.remove('hidden');
      tabs.contents[idx].classList.add('block');
    });
  });

  // Users CRUD
  window.currentGroupBy = 'empresa';
  
  window.setGroupBy = (groupingType) => {
    window.currentGroupBy = groupingType;
    const btnEmpresa = document.getElementById('btn-group-empresa');
    const btnEspecialidad = document.getElementById('btn-group-especialidad');
    if(groupingType === 'empresa') {
      btnEmpresa.className = 'px-3 py-1.5 rounded-md bg-white shadow-sm text-slate-800 transition-colors';
      btnEspecialidad.className = 'px-3 py-1.5 rounded-md text-slate-500 hover:text-slate-800 transition-colors';
    } else {
      btnEspecialidad.className = 'px-3 py-1.5 rounded-md bg-white shadow-sm text-slate-800 transition-colors';
      btnEmpresa.className = 'px-3 py-1.5 rounded-md text-slate-500 hover:text-slate-800 transition-colors';
    }
    renderUsers();
  };

  window.toggleGroup = (id) => {
    const el = document.getElementById(id);
    const icon = document.getElementById('icon-' + id);
    if (el.classList.contains('hidden')) {
      el.classList.remove('hidden');
      icon.innerText = 'expand_less';
      icon.classList.remove('rotate-180');
    } else {
      el.classList.add('hidden');
      icon.innerText = 'expand_more';
      icon.classList.add('rotate-180');
    }
  };

  window.allGroupsCollapsed = false;
  window.toggleAllGroups = () => {
    window.allGroupsCollapsed = !window.allGroupsCollapsed;
    const iconAll = document.getElementById('icon-toggle-all');
    if(iconAll) {
      iconAll.innerText = window.allGroupsCollapsed ? 'unfold_more' : 'unfold_less';
    }
    
    const listEl = document.getElementById('usuarios-list');
    if(!listEl) return;
    const groupContainers = listEl.querySelectorAll('div[id^="group-"]');
    
    groupContainers.forEach(el => {
      const id = el.id;
      const icon = document.getElementById('icon-' + id);
      if(window.allGroupsCollapsed) {
        el.classList.add('hidden');
        if(icon) {
          icon.innerText = 'expand_more';
          icon.classList.add('rotate-180');
        }
      } else {
        el.classList.remove('hidden');
        if(icon) {
          icon.innerText = 'expand_less';
          icon.classList.remove('rotate-180');
        }
      }
    });
  };

  function resolveMemberCompany(m, emp) {
    if (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'MIEMBRO' || (!m.role)) {
      return emp.name || 'Mi Empresa';
    }

    // Role is INVITADO:
    const emailClean = (m.email || '').toLowerCase().trim();

    // 1. Check if m.empresaUsuario is defined and different from current company
    if (m.empresaUsuario && m.empresaUsuario.trim() !== '' && m.empresaUsuario.trim().toLowerCase() !== (emp.name || '').trim().toLowerCase()) {
      return m.empresaUsuario.trim();
    }

    // 2. Check window.globalUsersMap (Google Sheet database)
    if (emailClean && window.globalUsersMap) {
      const gu = window.globalUsersMap.get(emailClean);
      if (gu && gu.companyName && gu.companyName.trim() !== '' && 
          gu.companyName.trim().toLowerCase() !== (emp.name || '').trim().toLowerCase() && 
          gu.companyName.trim().toLowerCase() !== 'sin empresa asignada' &&
          gu.companyName.trim().toLowerCase() !== 'invitados / externos') {
        return gu.companyName.trim();
      }
    }

    // 3. Search other companies in `empresas` where this user is MIEMBRO or ADMINISTRADOR_EMPRESA
    if (emailClean && Array.isArray(empresas)) {
      const homeEmp = empresas.find(e => e.id !== emp.id && (e.members || []).some(otherM => 
        otherM.email && otherM.email.toLowerCase().trim() === emailClean && 
        (otherM.role === 'MIEMBRO' || otherM.role === 'ADMINISTRADOR_EMPRESA')
      ));
      if (homeEmp && homeEmp.name) {
        return homeEmp.name.trim();
      }
    }

    return 'Invitados / Externos';
  }

  function renderUserCard(m, i, isUnsaved = false) {
    const emp = empresas[selectedIndex];
    const isInternal = m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'MIEMBRO' || m.role === 'ADMINISTRADOR' || (!m.role);

    const cleanCardEmail = String(m.email || '').toLowerCase().trim();
    const belongsToOtherCompany = Boolean(cleanCardEmail && Array.isArray(empresas) && empresas.some(oe =>
      oe && !oe.deleted && oe.id !== emp.id && (
        (Array.isArray(oe.admins) && oe.admins.some(a => String(a || '').toLowerCase().trim() === cleanCardEmail)) ||
        (Array.isArray(oe.members) && oe.members.some(om => om && om.email && om.email.toLowerCase().trim() === cleanCardEmail && om.role !== 'INVITADO'))
      )
    ));
    const effectiveIsInternal = isInternal && !belongsToOtherCompany;
    if (belongsToOtherCompany && m.role !== 'INVITADO') {
      m.role = 'INVITADO';
    }
    const cargoHtml = effectiveIsInternal ? `
      <label class="block">
        <span class="mb-1 block text-xs font-semibold ${isUnsaved ? 'text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}">Cargo (empleado interno)</span>
        <select class="w-full text-xs rounded ${isUnsaved ? 'border-amber-300 bg-white focus:border-amber-500 focus:ring-amber-500' : 'border-slate-200'}" onchange="updateUser(${i}, 'cargo', this.value)">
          <option value="">Seleccione cargo...</option>
          <optgroup label="Dirección y Alta Gerencia">
            <option value="Gerente General / CEO" ${m.cargo==='Gerente General / CEO'?'selected':''}>Gerente General / CEO</option>
            <option value="Gerente de Operaciones / COO" ${m.cargo==='Gerente de Operaciones / COO'?'selected':''}>Gerente de Operaciones / COO</option>
            <option value="Director de Proyectos / Gerente de Proyectos" ${m.cargo==='Director de Proyectos / Gerente de Proyectos'?'selected':''}>Director de Proyectos / Gerente de Proyectos</option>
            <option value="Director de Obra / Director de Construcción" ${m.cargo==='Director de Obra / Director de Construcción'?'selected':''}>Director de Obra / Director de Construcción</option>
            <option value="Director de Diseño / Gerencia de Diseño" ${m.cargo==='Director de Diseño / Gerencia de Diseño'?'selected':''}>Director de Diseño / Gerencia de Diseño</option>
            <option value="Gerente de Contrataciones y Compras" ${m.cargo==='Gerente de Contrataciones y Compras'?'selected':''}>Gerente de Contrataciones y Compras</option>
          </optgroup>
          <optgroup label="Arquitectura">
            <option value="Director de Arquitectura" ${m.cargo==='Director de Arquitectura'?'selected':''}>Director de Arquitectura</option>
            <option value="Coordinador de Arquitectura" ${m.cargo==='Coordinador de Arquitectura'?'selected':''}>Coordinador de Arquitectura</option>
            <option value="Arquitecto Senior" ${m.cargo==='Arquitecto Senior'?'selected':''}>Arquitecto Senior</option>
            <option value="Arquitecto Junior" ${m.cargo==='Arquitecto Junior'?'selected':''}>Arquitecto Junior</option>
            <option value="Modelador de Arquitectura" ${m.cargo==='Modelador de Arquitectura'?'selected':''}>Modelador de Arquitectura</option>
          </optgroup>
          <optgroup label="Estrategia y Desarrollo BIM / VDC">
            <option value="BIM Manager" ${m.cargo==='BIM Manager'?'selected':''}>BIM Manager</option>
            <option value="Coordinador BIM" ${m.cargo==='Coordinador BIM'?'selected':''}>Coordinador BIM</option>
            <option value="Líder de Modelado / Diseñador Líder" ${m.cargo==='Líder de Modelado / Diseñador Líder'?'selected':''}>Líder de Modelado / Diseñador Líder</option>
            <option value="BIM Developer / Desarrollador BIM" ${m.cargo==='BIM Developer / Desarrollador BIM'?'selected':''}>BIM Developer / Desarrollador BIM</option>
            <option value="Residente BIM" ${m.cargo==='Residente BIM'?'selected':''}>Residente BIM</option>
            <option value="Modelador BIM" ${m.cargo==='Modelador BIM'?'selected':''}>Modelador BIM</option>
          </optgroup>
          <optgroup label="Gestión y Supervisión de Campo (Obra)">
            <option value="Director de Obra" ${m.cargo==='Director de Obra'?'selected':''}>Director de Obra</option>
            <option value="Residente de Obra" ${m.cargo==='Residente de Obra'?'selected':''}>Residente de Obra</option>
            <option value="Residente de Redes / Instalaciones" ${m.cargo==='Residente de Redes / Instalaciones'?'selected':''}>Residente de Redes / Instalaciones</option>
            <option value="Residente de Acabados" ${m.cargo==='Residente de Acabados'?'selected':''}>Residente de Acabados</option>
            <option value="Residente Estructural" ${m.cargo==='Residente Estructural'?'selected':''}>Residente Estructural</option>
            <option value="Residente Técnico" ${m.cargo==='Residente Técnico'?'selected':''}>Residente Técnico</option>
          </optgroup>
          <optgroup label="Ingenierías">
            <option value="Diseñador Eléctrico" ${m.cargo==='Diseñador Eléctrico'?'selected':''}>Diseñador Eléctrico</option>
            <option value="Diseñador Estructural" ${m.cargo==='Diseñador Estructural'?'selected':''}>Diseñador Estructural</option>
            <option value="Diseñador Hidrosánitario" ${m.cargo==='Diseñador Hidrosánitario'?'selected':''}>Diseñador Hidrosánitario</option>
            <option value="Diseñador Gas" ${m.cargo==='Diseñador Gas'?'selected':''}>Diseñador Gas</option>
            <option value="Diseñador HVAC" ${m.cargo==='Diseñador HVAC'?'selected':''}>Diseñador HVAC</option>
          </optgroup>
          <optgroup label="Supervisión y Control">
            <option value="Interventor / Supervisor Técnico" ${m.cargo==='Interventor / Supervisor Técnico'?'selected':''}>Interventor / Supervisor Técnico</option>
            <option value="Inspector de Calidad / Aseguramiento de Calidad (QA/QC)" ${m.cargo==='Inspector de Calidad / Aseguramiento de Calidad (QA/QC)'?'selected':''}>Inspector de Calidad (QA/QC)</option>
          </optgroup>
          <optgroup label="Ingeniería, Arquitectura y Diseño">
            <option value="Ingeniero Calculista / Estructural" ${m.cargo==='Ingeniero Calculista / Estructural'?'selected':''}>Ingeniero Calculista / Estructural</option>
            <option value="Ingeniero de Redes (MEP)" ${m.cargo==='Ingeniero de Redes (MEP)'?'selected':''}>Ingeniero de Redes (MEP)</option>
            <option value="Arquitecto Diseñador" ${m.cargo==='Arquitecto Diseñador'?'selected':''}>Arquitecto Diseñador</option>
            <option value="Modelador BIM / Dibujante" ${m.cargo==='Modelador BIM / Dibujante'?'selected':''}>Modelador BIM / Dibujante</option>
          </optgroup>
          <optgroup label="Control de Costos, Tiempos y Suministros">
            <option value="Ingeniero de Presupuestos / Costos" ${m.cargo==='Ingeniero de Presupuestos / Costos'?'selected':''}>Ingeniero de Presupuestos / Costos</option>
            <option value="Analista de Programación y Control de Obra" ${m.cargo==='Analista de Programación y Control de Obra'?'selected':''}>Analista de Programación y Control de Obra</option>
            <option value="Analista de Compras / Suministros" ${m.cargo==='Analista de Compras / Suministros'?'selected':''}>Analista de Compras / Suministros</option>
          </optgroup>
          <optgroup label="Topografía y Geomática">
            <option value="Topógrafo" ${m.cargo==='Topógrafo'?'selected':''}>Topógrafo</option>
            <option value="Cadenero / Auxiliar de Topografía" ${m.cargo==='Cadenero / Auxiliar de Topografía'?'selected':''}>Cadenero / Auxiliar de Topografía</option>
          </optgroup>
          <optgroup label="Seguridad, Medio Ambiente y Apoyo Operativo">
            <option value="Residente de Seguridad y Salud en el Trabajo (SST)" ${m.cargo==='Residente de Seguridad y Salud en el Trabajo (SST)'?'selected':''}>Residente SST</option>
            <option value="Residente Ambiental" ${m.cargo==='Residente Ambiental'?'selected':''}>Residente Ambiental</option>
            <option value="Almacenista de Obra" ${m.cargo==='Almacenista de Obra'?'selected':''}>Almacenista de Obra</option>
            <option value="Administrador de Obra" ${m.cargo==='Administrador de Obra'?'selected':''}>Administrador de Obra</option>
            <option value="Administrador de TI / Sistemas" ${m.cargo==='Administrador de TI / Sistemas'?'selected':''}>Administrador de TI / Sistemas</option>
            <option value="Asesor Jurídico / Gestor de Contratos" ${m.cargo==='Asesor Jurídico / Gestor de Contratos'?'selected':''}>Asesor Jurídico / Gestor de Contratos</option>
          </optgroup>
        </select>
      </label>` : '';

    let registeredNameStr = '';
    if (m.email && m.email.trim()) {
        const rawEmail = m.email.trim().toLowerCase();
        const compositeKey = rawEmail + '_' + (emp.name || '').trim().toLowerCase();
        const gu = (window.globalUsersMap && window.globalUsersMap.get(compositeKey)) 
                || (window.globalUsersMap && window.globalUsersMap.get(rawEmail))
                || (window.globalUsersMap && Array.from(window.globalUsersMap.values()).find(u => u.email === rawEmail));
        if (gu && gu.name && gu.name.trim() !== '' && gu.name.trim().toLowerCase() !== 'nuevo usuario') {
            registeredNameStr = gu.name.trim();
            m.name = gu.name.trim();
        } else if (m.name && m.name.trim() !== '' && m.name.trim().toLowerCase() !== 'nuevo usuario') {
            registeredNameStr = m.name.trim();
        }
    } else if (m.name && m.name.trim() !== '' && m.name.trim().toLowerCase() !== 'nuevo usuario') {
        registeredNameStr = m.name.trim();
    }
    
    const nombreHtml = `
      <label class="block">
        <span class="mb-1 block text-xs font-semibold ${isUnsaved ? 'text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}">Nombre registrado</span>
        <input id="member-reg-name-${i}" type="text" class="w-full text-xs rounded ${isUnsaved ? 'border-amber-200 bg-amber-50/60 text-amber-900 font-semibold' : 'border-slate-200 bg-slate-100 text-slate-500 font-medium'} cursor-not-allowed" value="${registeredNameStr}" placeholder="Se completa automáticamente" disabled readonly>
      </label>`;

    const cardClasses = isUnsaved
      ? 'border-2 border-dashed border-amber-400 bg-white dark:bg-slate-900 rounded-xl p-4 relative group shadow-sm transition-all hover:border-amber-500'
      : 'border rounded-xl p-4 bg-slate-50 dark:bg-slate-800/40 relative group';

    const headerBadge = isUnsaved ? `
      <div class="flex items-center justify-between mb-3 pb-2 border-b border-amber-200/80 dark:border-amber-800/50">
        <div class="flex items-center gap-1.5">
          <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700">
            <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
            🟡 Usuario Nuevo (Sin Guardar)
          </span>
          <span class="text-[11px] text-amber-700 dark:text-amber-300 hidden sm:inline">Pendiente de confirmar</span>
        </div>
        <button onclick="deleteUser(${i})" class="flex items-center gap-1 text-xs text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2.5 py-1 rounded-md transition-colors" title="Descartar este nuevo usuario">
          <span class="material-symbols-outlined text-sm">delete</span>
          <span class="text-[11px] font-semibold">Descartar</span>
        </button>
      </div>` : '';

    const normalDeleteBtn = !isUnsaved
      ? `<button onclick="deleteUser(${i})" class="absolute top-4 right-4 text-rose-500 hover:text-rose-700 p-1 opacity-0 group-hover:opacity-100 transition-opacity" title="Eliminar usuario"><span class="material-symbols-outlined text-sm">delete</span></button>`
      : '';

    return `
      <div class="${cardClasses}">
        ${normalDeleteBtn}
        ${headerBadge}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label class="block">
            <span class="mb-1 block text-xs font-semibold ${isUnsaved ? 'text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}">Correo Electrónico</span>
            <input type="email" list="global-users-datalist" class="w-full text-xs rounded ${isUnsaved ? 'border-amber-300 bg-white focus:border-amber-500 focus:ring-amber-500 font-medium' : 'border-slate-200'}" value="${m.email || ''}" oninput="updateUserDraft(${i}, this.value)" onchange="updateUser(${i}, 'email', this.value)" placeholder="Selecciona o escribe usuario@empresa.com">
          </label>

          ${nombreHtml}

          <div class="block">
            <span class="mb-1 block text-xs font-semibold ${isUnsaved ? 'text-amber-800 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}">Rol del Sistema</span>
            <div class="w-full px-2.5 py-1.5 text-xs font-bold rounded border border-slate-200 bg-slate-100 text-slate-700">
              ${m.role === 'ADMINISTRADOR_EMPRESA' && !belongsToOtherCompany ? 'ADMINISTRADOR_EMPRESA' : (effectiveIsInternal ? 'MIEMBRO' : 'INVITADO')}
            </div>
          </div>

          ${cargoHtml}
        </div>
      </div>
    `;
  }

  function renderUsers() {
    window.renderUsersRef = renderUsers;
    window.renderUsers = renderUsers;
    // Reset global collapse state
    window.allGroupsCollapsed = false;
    const iconAll = document.getElementById('icon-toggle-all');
    if(iconAll) iconAll.innerText = 'unfold_less';
    
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    if (!emp.members) emp.members = [];
    
    // Separate unsaved (new drafts) from saved members
    const unsavedMembers = [];
    const savedMembers = [];

    emp.members.forEach((m, i) => {
      if (m._unsaved) {
        unsavedMembers.push({ ...m, originalIndex: i });
      } else {
        savedMembers.push({ ...m, originalIndex: i });
      }
    });

    const grouped = {};
    savedMembers.forEach((m) => {
      let g = '';
      if(window.currentGroupBy === 'empresa') {
        const cleanM = String(m.email || '').toLowerCase().trim();
        const otherOwner = cleanM ? empresas.find(oe =>
          oe && !oe.deleted && oe.id !== emp.id && (
            (Array.isArray(oe.admins) && oe.admins.some(a => String(a || '').toLowerCase().trim() === cleanM)) ||
            (Array.isArray(oe.members) && oe.members.some(om => om && om.email && om.email.toLowerCase().trim() === cleanM && om.role !== 'INVITADO'))
          )
        ) : null;
        if (otherOwner) {
          m.role = 'INVITADO';
          m.empresaUsuario = otherOwner.name;
          g = otherOwner.name;
        } else {
          g = resolveMemberCompany(m, emp);
        }
        // Synchronize m.empresaUsuario in memory
        if (m.role === 'INVITADO') {
          if (g !== 'Invitados / Externos') {
            m.empresaUsuario = g;
          } else if (m.empresaUsuario && m.empresaUsuario.trim().toLowerCase() === (emp.name || '').trim().toLowerCase()) {
            m.empresaUsuario = '';
          }
        } else {
          m.empresaUsuario = emp.name;
        }
      } else {
        g = m.especialidad && m.especialidad.trim() !== '' ? m.especialidad.trim() : 'Sin Especialidad Asignada';
      }
      if (!grouped[g]) grouped[g] = [];
      grouped[g].push(m);
    });

    const sortedGroups = Object.keys(grouped).sort((a, b) => {
      if (a === emp.name) return -1;
      if (b === emp.name) return 1;
      if (a.startsWith('Sin ') || a.startsWith('Invitados')) return 1;
      if (b.startsWith('Sin ') || b.startsWith('Invitados')) return -1;
      return a.localeCompare(b);
    });

    let html = '';

    // If there are unsaved members, render them in a highlighted top section
    if (unsavedMembers.length > 0) {
      html += `
        <div id="unsaved-users-section" class="mb-6 rounded-2xl border-2 border-amber-300 bg-amber-50/50 p-4 shadow-sm dark:bg-amber-950/20 dark:border-amber-700/60 transition-all">
          <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-amber-200 dark:border-amber-800/60">
            <div class="flex items-center gap-2">
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500 text-white shadow-sm">
                <span class="w-2 h-2 rounded-full bg-white animate-pulse"></span>
                Nuevos Usuarios por Guardar (${unsavedMembers.length})
              </span>
              <span class="text-xs text-amber-800 dark:text-amber-200 font-medium hidden sm:inline">
                Completa los datos y haz clic en <strong>"Guardar Cambios"</strong> para agregarlos al listado oficial.
              </span>
            </div>
            <button onclick="document.getElementById('publish-github-btn').click()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-all cursor-pointer">
              <span class="material-symbols-outlined text-sm">cloud_upload</span>
              Guardar Cambios
            </button>
          </div>
          <div class="flex flex-col gap-4 mt-4">
            ${unsavedMembers.map(item => renderUserCard(item, item.originalIndex, true)).join('')}
          </div>
        </div>
      `;
    }

    // Render grouped saved members
    sortedGroups.forEach(g => {
      const safeGroupId = 'group-' + btoa(unescape(encodeURIComponent(g))).replace(/[^a-zA-Z0-9]/g, '');
      html += `
        <div class="mt-4 mb-2 cursor-pointer group-header flex justify-between items-center bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-lg transition-colors select-none" onclick="toggleGroup('${safeGroupId}')">
          <h4 class="text-xs font-bold text-slate-600 uppercase tracking-wider">${g} (${grouped[g].length})</h4>
          <span class="material-symbols-outlined text-slate-400 text-lg transition-transform" id="icon-${safeGroupId}">expand_less</span>
        </div>
        <div id="${safeGroupId}" class="flex flex-col gap-4">
          ${grouped[g].map(item => renderUserCard(item, item.originalIndex, false)).join('')}
        </div>
      `;
    });

    if (unsavedMembers.length === 0 && sortedGroups.length === 0) {
      html += `
        <div class="text-center py-8 text-slate-400 text-sm">
          No hay usuarios registrados en esta empresa. Haz clic en <strong>+ Agregar Usuario</strong> para crear uno.
        </div>
      `;
    }
    
    usersListEl.innerHTML = html;
  }

  window.updateUserDraft = (idx, val) => {
    if (selectedIndex === -1 || !empresas[selectedIndex] || !empresas[selectedIndex].members) return;
    const emp = empresas[selectedIndex];
    const m = emp.members[idx];
    if (!m) return;
    const emailClean = (val || '').toLowerCase().trim();
    m.email = emailClean;
    if (emailClean && window.globalUsersMap) {
      const gu = window.globalUsersMap.get(emailClean);
      if (gu && gu.name && gu.name.trim() !== '' && gu.name.trim().toLowerCase() !== 'nuevo usuario') {
        m.name = gu.name.trim();
        const regInput = document.getElementById('member-reg-name-' + idx);
        if (regInput) regInput.value = m.name;
      }
    }
  };

  window.updateUser = (idx, field, val) => {
    if (selectedIndex === -1 || !empresas[selectedIndex] || !empresas[selectedIndex].members) return;
    const emp = empresas[selectedIndex];
    const m = emp.members[idx];
    if (!m) return;
    m[field] = val;
    if (field === 'role') {
      const emailClean = (m.email || '').toLowerCase().trim();
      if (!Array.isArray(emp.admins)) emp.admins = [];
      if (val === 'ADMINISTRADOR_EMPRESA') {
        m.empresaUsuario = emp.name;
        if (emailClean && !emp.admins.some(a => String(a).toLowerCase().trim() === emailClean)) {
          emp.admins.push(emailClean);
        }
      } else {
        if (emailClean) {
          emp.admins = emp.admins.filter(a => String(a).toLowerCase().trim() !== emailClean);
        }
        if (val === 'MIEMBRO') {
          m.empresaUsuario = emp.name;
        } else if (val === 'INVITADO') {
          m.cargo = '';
          const extEmp = resolveMemberCompany(m, emp);
          m.empresaUsuario = extEmp !== 'Invitados / Externos' ? extEmp : '';
        }
      }
      renderUsers();
    } else if (field === 'email') {
      const emailClean = (val || '').toLowerCase().trim();
      if (emailClean && window.globalUsersMap) {
        const gu = window.globalUsersMap.get(emailClean);
        if (gu && gu.name && gu.name.trim() !== '' && gu.name.trim().toLowerCase() !== 'nuevo usuario') {
          m.name = gu.name.trim();
        }
      }
      if (m.role === 'INVITADO') {
        const extEmp = resolveMemberCompany(m, emp);
        m.empresaUsuario = extEmp !== 'Invitados / Externos' ? extEmp : '';
      }
      renderUsers();
    }
  };
  
  window.deleteUser = (idx) => {
    if (selectedIndex === -1 || !empresas[selectedIndex] || !empresas[selectedIndex].members) return;
    const m = empresas[selectedIndex].members[idx];
    const confirmMsg = m && m._unsaved ? '¿Descartar este nuevo usuario sin guardar?' : '¿Eliminar usuario de la empresa?';
    if(confirm(confirmMsg)) {
      const removedEmail = (m?.email || '').toLowerCase().trim();
      empresas[selectedIndex].members.splice(idx, 1);
      
      // Limpiar también de admins de la empresa y de todos los proyectos de la empresa
      if (removedEmail) {
        const emp = empresas[selectedIndex];
        if (Array.isArray(emp.admins)) {
          emp.admins = emp.admins.filter(a => String(a || '').toLowerCase().trim() !== removedEmail);
        }
        const compId = emp.id;
        const config = (window.companyConfigs && window.companyConfigs[compId]) || emp;
        if (config && Array.isArray(config.projects)) {
          config.projects.forEach(p => {
            if (Array.isArray(p.members)) {
              p.members = p.members.filter(pm => (typeof pm === 'string' ? pm : pm.email || '').toLowerCase().trim() !== removedEmail);
            }
            if (p.iso19650) {
              if (Array.isArray(p.iso19650.projectAdmins)) {
                p.iso19650.projectAdmins = p.iso19650.projectAdmins.filter(a => (typeof a === 'string' ? a : a.email || '').toLowerCase().trim() !== removedEmail);
              }
              if (Array.isArray(p.iso19650.deliveryTeams)) {
                p.iso19650.deliveryTeams.forEach(dt => {
                  if (Array.isArray(dt.members)) dt.members = dt.members.filter(dm => (typeof dm === 'string' ? dm : dm.email || '').toLowerCase().trim() !== removedEmail);
                });
              }
              if (Array.isArray(p.iso19650.receiverTeams)) {
                p.iso19650.receiverTeams.forEach(rt => {
                  if (Array.isArray(rt.members)) rt.members = rt.members.filter(rm => (typeof rm === 'string' ? rm : rm.email || '').toLowerCase().trim() !== removedEmail);
                });
              }
            }
          });
        }

        // Sincronizar con Google Sheets para limpiar empresa y rol del usuario eliminado
        const existingGlobal = window.globalUsersMap && window.globalUsersMap.get(removedEmail);
        const currentRole = (existingGlobal?.role || m?.role || '').toUpperCase();
        const nextRole = (currentRole === 'SUPERADMIN' || currentRole === 'SUPER_ADMIN') ? currentRole : 'INVITADO';
        const userName = existingGlobal?.name || m?.name || removedEmail.split('@')[0];
        const userSpecialty = existingGlobal?.specialty || '';
        const userEstado = existingGlobal?.estado || 'APROBADO';

        if (window.globalUsersMap && existingGlobal) {
          window.globalUsersMap.set(removedEmail, {
            ...existingGlobal,
            role: nextRole,
            companyName: 'Sin Empresa Asignada'
          });
        }

        if (typeof ROLES_SCRIPT_URL !== 'undefined') {
          const payload = {
            action: 'saveUser',
            email: removedEmail,
            nombre: userName,
            rol: nextRole,
            empresa: '',
            especialidad: userSpecialty,
            estado: userEstado
          };
          const queryParams = new URLSearchParams(payload).toString();
          fetch(`${ROLES_SCRIPT_URL}?${queryParams}`, {
            method: 'POST',
            mode: 'no-cors',
            body: JSON.stringify(payload)
          }).catch(err => console.warn('No se pudo limpiar empresa en Google Sheets:', err));
        }
      }
      renderUsers();
    }
  };

  document.getElementById('emp-logo-file')?.addEventListener('change', (ev) => {
    if (selectedIndex === -1 || !empresas[selectedIndex]) return;
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 512;
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
          else { w = Math.round(w * maxDim / h); h = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/png');
        empresas[selectedIndex].logoBase64Pending = dataUrl;
        empresas[selectedIndex].image = dataUrl;
        if (el.image) el.image.value = dataUrl;
        const logoPrev = document.getElementById('emp-logo-preview');
        const logoPh = document.getElementById('emp-logo-placeholder');
        if (logoPrev && logoPh) {
          logoPrev.src = dataUrl;
          logoPrev.classList.remove('hidden');
          logoPh.classList.add('hidden');
        }
        showBanner('Logo cargado. Haz clic en "Guardar Cambios" para subirlo a Google Drive.', 'info');
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('add-usuario-btn').addEventListener('click', () => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    if (!emp.members) emp.members = [];
    emp.members.push({ 
      name: 'Nuevo Usuario', 
      email: '', 
      role: 'MIEMBRO', 
      empresaUsuario: emp.name,
      cargo: '',
      _unsaved: true
    });
    renderUsers();
    setTimeout(() => {
      const unsavedSec = document.getElementById('unsaved-users-section');
      if (unsavedSec) {
        unsavedSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  });

  // Projects CRUD
  
  window.openProjectAccordions = window.openProjectAccordions || {};
  window.openConfigAccordions = window.openConfigAccordions || {};
  window.toggleProjectAccordion = (slug) => {
    window.openProjectAccordions[slug] = !window.openProjectAccordions[slug];
    renderProjects();
  };

  window.toggleConfigAccordion = (slug) => {
    window.openConfigAccordions[slug] = !window.openConfigAccordions[slug];
    renderProjects();
  };

  window.renderProjects = renderProjects;
    function renderProjects() {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    
    projectsListEl.innerHTML = config.projects.map((p, i) => {
      const isOpen = !!window.openProjectAccordions[p.slug];
      const isSuperAdmin = userRole === 'SUPER_ADMINISTRADOR';
      
      // Lógica de bloqueo
      const isLocked = p.lockDataSources === true;
      const canEditDataSources = isSuperAdmin || !isLocked;
      const disableAttr = canEditDataSources ? '' : 'disabled="disabled"';
      const disableClass = canEditDataSources ? '' : 'opacity-50 cursor-not-allowed';
let contentBase = '';
        if (isOpen) {
          
          const citiesByCountry = {
            "Colombia": ["Arauca", "Armenia", "Barranquilla", "Bogotá", "Bucaramanga", "Cali", "Cartagena", "Cúcuta", "Florencia", "Ibagué", "Inírida", "Leticia", "Manizales", "Medellín", "Mitú", "Mocoa", "Montería", "Neiva", "Pasto", "Pereira", "Popayán", "Puerto Carreño", "Quibdó", "Riohacha", "San Andrés", "San José del Guaviare", "Santa Marta", "Sincelejo", "Tunja", "Valledupar", "Villavicencio", "Yopal", "Otro"],
            "México": ["Ciudad de México", "Guadalajara", "Monterrey", "Puebla", "Tijuana", "Otro"],
            "Perú": ["Lima", "Arequipa", "Trujillo", "Chiclayo", "Piura", "Otro"],
            "Chile": ["Santiago", "Valparaíso", "Concepción", "La Serena", "Antofagasta", "Otro"],
            "Argentina": ["Buenos Aires", "Córdoba", "Rosario", "Mendoza", "Tucumán", "Otro"],
            "Ecuador": ["Quito", "Guayaquil", "Cuenca", "Santo Domingo", "Machala", "Otro"],
            "Panamá": ["Ciudad de Panamá", "San Miguelito", "Tocumen", "David", "Colón", "Otro"],
            "España": ["Madrid", "Barcelona", "Valencia", "Sevilla", "Zaragoza", "Otro"],
            "Estados Unidos": ["New York", "Los Angeles", "Chicago", "Houston", "Miami", "Otro"]
          };
          let cityInputHTML = '';
          if (p.country && p.country !== 'Otro' && citiesByCountry[p.country]) {
            const cities = citiesByCountry[p.country];
            const isCustomCity = p.city && !cities.includes(p.city) && p.city !== '';
            const selectValue = isCustomCity ? 'Otro' : (p.city || '');
            
            cityInputHTML = `
              <select class="w-full text-xs rounded-xl border-slate-200 ${isCustomCity ? 'mb-2' : ''}" onchange="if(this.value === 'Otro') { this.nextElementSibling.classList.remove('hidden'); this.classList.add('mb-2'); this.nextElementSibling.focus(); } else { this.nextElementSibling.classList.add('hidden'); this.classList.remove('mb-2'); updateProject('${p.slug}', 'city', this.value); }">
                <option value="">Seleccionar...</option>
                ${cities.map(c => `<option value="${c}" ${selectValue === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
              <input class="w-full text-xs rounded-xl border-slate-200 ${isCustomCity ? '' : 'hidden'}" type="text" placeholder="¿Cuál?" value="${isCustomCity ? p.city : ''}" onchange="updateProject('${p.slug}', 'city', this.value)" />
            `;
          } else if (p.country === 'Otro') {
            cityInputHTML = `<input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="¿Cuál?" value="${p.city || ''}" onchange="updateProject('${p.slug}', 'city', this.value)" />`;
          } else {
            cityInputHTML = `<select class="w-full text-xs rounded-xl border-slate-200" disabled><option value="">Selecciona un país primero</option></select>`;
          }

          const statesByCountry = {
            "Colombia": [
              "Amazonas", "Antioquia", "Arauca", "Atlántico", "Bolívar", "Boyacá", "Caldas", "Caquetá", "Casanare", "Cauca", 
              "Cesar", "Chocó", "Córdoba", "Cundinamarca", "Guainía", "Guaviare", "Huila", "La Guajira", "Magdalena", "Meta", 
              "Nariño", "Norte de Santander", "Putumayo", "Quindío", "Risaralda", "San Andrés y Providencia", "Santander", 
              "Sucre", "Tolima", "Valle del Cauca", "Vaupés", "Vichada", "Otro"
            ]
          };

          let stateInputHTML = '';
          const currentState = p.state || p.departamento || '';
          if (p.country && p.country !== 'Otro' && statesByCountry[p.country]) {
            const states = statesByCountry[p.country];
            const isCustomState = currentState && !states.includes(currentState) && currentState !== '';
            const selectValue = isCustomState ? 'Otro' : currentState;

            stateInputHTML = `
              <select class="w-full text-xs rounded-xl border-slate-200 ${isCustomState ? 'mb-2' : ''}" onchange="if(this.value === 'Otro') { this.nextElementSibling.classList.remove('hidden'); this.classList.add('mb-2'); this.nextElementSibling.focus(); } else { this.nextElementSibling.classList.add('hidden'); this.classList.remove('mb-2'); updateProject('${p.slug}', 'state', this.value); }">
                <option value="">Seleccionar...</option>
                ${states.map(s => `<option value="${s}" ${selectValue === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
              <input class="w-full text-xs rounded-xl border-slate-200 ${isCustomState ? '' : 'hidden'}" type="text" placeholder="¿Cuál?" value="${isCustomState ? currentState : ''}" onchange="updateProject('${p.slug}', 'state', this.value)" />
            `;
          } else if (p.country === 'Otro') {
            stateInputHTML = `<input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="Ej. Cundinamarca" value="${currentState}" onchange="updateProject('${p.slug}', 'state', this.value)" />`;
          } else {
            stateInputHTML = `<select class="w-full text-xs rounded-xl border-slate-200" disabled><option value="">Selecciona un país primero</option></select>`;
          }

          const contacts = p.clientContacts || [];
          let contactsHTML = contacts.map((c, idx) => `
            <div class="grid grid-cols-12 gap-2 items-center bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
               <div class="col-span-12 md:col-span-3">
                 <input type="text" class="w-full text-xs rounded border-slate-200" placeholder="Nombre completo" value="${c.name || ''}" onchange="updateClientContact('${p.slug}', ${idx}, 'name', this.value)" />
               </div>
               <div class="col-span-12 md:col-span-3">
                 <input type="text" class="w-full text-xs rounded border-slate-200" placeholder="Cargo" value="${c.role || ''}" onchange="updateClientContact('${p.slug}', ${idx}, 'role', this.value)" />
               </div>
               <div class="col-span-12 md:col-span-3">
                 <input type="email" class="w-full text-xs rounded border-slate-200" placeholder="Correo electrónico" value="${c.email || ''}" onchange="updateClientContact('${p.slug}', ${idx}, 'email', this.value)" />
               </div>
               <div class="col-span-10 md:col-span-2">
                 <input type="tel" class="w-full text-xs rounded border-slate-200" placeholder="Teléfono" value="${c.phone || ''}" onchange="updateClientContact('${p.slug}', ${idx}, 'phone', this.value)" />
               </div>
               <div class="col-span-2 md:col-span-1 text-right">
                 <button type="button" class="text-rose-400 hover:text-rose-600 bg-rose-50 hover:bg-rose-100 p-1.5 rounded transition-colors" onclick="removeClientContact('${p.slug}', ${idx})" title="Eliminar contacto">
                    <span class="material-symbols-outlined text-[16px] block">delete</span>
                 </button>
               </div>
            </div>
          `).join('');

          if (contacts.length === 0) {
            contactsHTML = `<div class="text-xs text-slate-400 italic bg-white p-4 rounded-xl border border-slate-200 text-center">No hay contactos registrados. Haz clic en "Agregar contacto" para empezar.</div>`;
          }

          const projMembers = p.members || [];
          let projectMembersHTML = projMembers.map((memberEmail, idx) => {
            const options = emp.members.filter(m => m.email).map(m => {
                let resolvedName = m.email;
                const rawEmail = m.email.trim();
                const compositeKey = rawEmail.toLowerCase() + '_' + (emp.name || '').trim().toLowerCase();
                const gu = (window.globalUsersMap && window.globalUsersMap.get(compositeKey)) || (window.globalUsersMap && window.globalUsersMap.get(rawEmail)) 
                            || (window.globalUsersMap && window.globalUsersMap.get(rawEmail.toLowerCase()));
                if (gu && gu.name) {
                    resolvedName = gu.name;
                } else if (m.name && m.name !== 'Nuevo Usuario') {
                    resolvedName = m.name;
                }
                return `<option value="${m.email}" ${(m.email || '').toLowerCase().trim() === (memberEmail || '').toLowerCase().trim() ? 'selected' : ''}>${resolvedName} (${m.role || 'Sin rol'})</option>`;
            }).join('');
            return `
            <div class="grid grid-cols-12 gap-2 items-center bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
               <div class="col-span-10 md:col-span-5">
                 <select class="w-full text-xs rounded border-slate-200" onchange="updateProjectMember('${p.slug}', ${idx}, this.value)">
                    <option value="">Seleccione un usuario...</option>
                    ${options}
                 </select>
               </div>
               <div class="col-span-2 md:col-span-7 text-right">
                 <button type="button" class="text-rose-400 hover:text-rose-600 bg-rose-50 hover:bg-rose-100 p-1.5 rounded transition-colors" onclick="removeProjectMember('${p.slug}', ${idx})" title="Remover miembro">
                    <span class="material-symbols-outlined text-[16px] block">delete</span>
                 </button>
               </div>
            </div>
            `;
          }).join('');
          
          if (projMembers.length === 0) {
            projectMembersHTML = `<div class="text-xs text-slate-400 italic bg-white p-4 rounded-xl border border-slate-200 text-center">No hay miembros asignados a este proyecto. Haz clic en "Asignar miembro".</div>`;
          }

          contentBase = `
          <div class="p-5 border-t border-slate-200 bg-white">
            <div class="grid gap-6">

            <section>
              <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Información base</h3>
              <div class="mt-4 grid gap-4 md:grid-cols-3">
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Nombre del proyecto <span class="text-rose-500">*</span></span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.name || ''}" oninput="updateProject('${p.slug}', 'name', this.value)" onchange="updateProject('${p.slug}', 'name', this.value)" required /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Código o identificador</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.code || ''}" placeholder="Ej. ARB-001" onchange="updateProject('${p.slug}', 'code', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Estado</span>
                  <select class="w-full text-xs rounded-xl border-slate-200" onchange="updateProject('${p.slug}', 'status', this.value)">
                    <option value="Planeacion" ${p.status==='Planeacion'?'selected':''}>Planeación</option>
                    <option value="Activo" ${p.status==='Activo'?'selected':''}>Activo</option>
                    <option value="Cerrado" ${p.status==='Cerrado'?'selected':''}>Cerrado</option>
                  </select>
                </label>
                  <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">País <span class="text-rose-500">*</span></span>
                    <select class="w-full text-xs rounded-xl border-slate-200" onchange="updateProject('${p.slug}', 'country', this.value)" required>
                      <option value="">Seleccionar...</option>
                      <option value="Colombia" ${p.country==='Colombia'?'selected':''}>Colombia</option>
                      <option value="México" ${p.country==='México'?'selected':''}>México</option>
                      <option value="Perú" ${p.country==='Perú'?'selected':''}>Perú</option>
                      <option value="Chile" ${p.country==='Chile'?'selected':''}>Chile</option>
                      <option value="Argentina" ${p.country==='Argentina'?'selected':''}>Argentina</option>
                      <option value="Ecuador" ${p.country==='Ecuador'?'selected':''}>Ecuador</option>
                      <option value="Panamá" ${p.country==='Panamá'?'selected':''}>Panamá</option>
                      <option value="España" ${p.country==='España'?'selected':''}>España</option>
                      <option value="Estados Unidos" ${p.country==='Estados Unidos'?'selected':''}>Estados Unidos</option>
                      <option value="Otro" ${p.country==='Otro'?'selected':''}>Otro</option>
                    </select>
                  </label>
                  <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Departamento / Estado</span>
                    ${stateInputHTML}
                  </label>
                  <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Ciudad <span class="text-rose-500">*</span></span>
                    ${cityInputHTML}
                  </label>
                  <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Dirección</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.address || ''}" placeholder="Ej. Av. Siempre Viva 123" onchange="updateProject('${p.slug}', 'address', this.value)" /></label>
                  
                  <label class="block xl:col-span-1 md:col-span-2 col-span-full"><span class="mb-2 block text-sm font-semibold text-slate-700">Tipo de proyecto <span class="text-rose-500">*</span></span>
                    <select multiple class="w-full text-xs rounded-xl border-slate-200 h-[104px]" onchange="const vals = Array.from(this.selectedOptions).map(o => o.value); updateProject('${p.slug}', 'type', vals)" required>
                      ${["Vivienda multifamiliar", "Vivienda unifamiliar", "Vivienda VIS", "Vivienda VIP", "Uso mixto", "Comercial", "Oficinas", "Industrial", "Institucional", "Educativo", "Hospitalario", "Infraestructura", "Urbanismo", "Otro"].map(t => `<option value="${t}" ${(Array.isArray(p.type) ? p.type : (p.type ? [p.type] : [])).includes(t) ? 'selected' : ''}>${t}</option>`).join('')}
                    </select>
                    <span class="text-[10px] text-slate-400 mt-1 block leading-tight">Mantén presionado Ctrl o Cmd para seleccionar varios.</span>
                  </label>
                  
                  <label class="block xl:col-span-2 md:col-span-2 col-span-full"><span class="mb-2 block text-sm font-semibold text-slate-700">Descripción del proyecto <span class="text-rose-500">*</span></span>
                    <textarea class="w-full text-xs rounded-xl border-slate-200 h-[104px] resize-none" placeholder="Descripción general del alcance, características y propósito del proyecto." onchange="updateProject('${p.slug}', 'description', this.value)" required>${p.description || ''}</textarea>
                  </label>
                  
                  <label class="block xl:col-span-2 md:col-span-2"><span class="mb-2 block text-sm font-semibold text-slate-700">Cliente (opcional)</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="Ej. Constructora Amarillo" value="${p.client || p.empresaId || ''}" onchange="updateProject('${p.slug}', 'client', this.value)" /></label>
                  <label class="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700"><input class="rounded border-slate-300" type="checkbox" ${p.enabled!==false?'checked':''} onchange="updateProject('${p.slug}', 'enabled', this.checked)" />Proyecto activo en el portal</label>

                  <!-- Mapa -->
                  <div class="col-span-full border-t border-slate-100 pt-4 mt-2 mb-2">
                    <h4 class="text-xs font-bold uppercase tracking-[0.1em] text-slate-400 mb-4">Ubicación en el Mapa</h4>
                    <div class="grid gap-4 md:grid-cols-3">
                        <label class="block"><span class="mb-2 block text-xs font-semibold text-slate-600">Latitud</span><input id="lat-${p.slug}" class="w-full text-xs rounded-xl border-slate-200" type="number" step="any" placeholder="Ej. 4.6097" value="${p.landing?.map?.lat !== undefined ? p.landing.map.lat : ''}" onchange="updateProjectDeepMap('${p.slug}', 'lat', this.value)" /></label>
                        <label class="block"><span class="mb-2 block text-xs font-semibold text-slate-600">Longitud</span><input id="lng-${p.slug}" class="w-full text-xs rounded-xl border-slate-200" type="number" step="any" placeholder="Ej. -74.0817" value="${p.landing?.map?.lng !== undefined ? p.landing.map.lng : ''}" onchange="updateProjectDeepMap('${p.slug}', 'lng', this.value)" /></label>
                        <label class="block"><span class="mb-2 block text-xs font-semibold text-slate-600">Zoom</span><input id="zoom-${p.slug}" class="w-full text-xs rounded-xl border-slate-200" type="number" min="1" max="22" placeholder="15" value="${p.landing?.map?.zoom !== undefined ? p.landing.map.zoom : '15'}" onchange="updateProjectDeepMap('${p.slug}', 'zoom', this.value)" /></label>
                    </div>
                    <div id="map-preview-${p.slug}" style="height: 250px; z-index: 1;" class="w-full rounded-xl border border-slate-200 mt-4 overflow-hidden relative"></div>
                  </div>
              </div>
            </section>

            <section class="mt-8">
              <div class="flex justify-between items-center mb-4">
                <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Información del cliente o contratante</h3>
                <label class="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-200 transition-colors select-none">
                  <input type="checkbox" class="rounded border-slate-300 text-primary" ${p.isOwnProject ? 'checked' : ''} onchange="updateProject('${p.slug}', 'isOwnProject', this.checked); setTimeout(renderProjects, 10);">
                  Proyecto propio (Interno)
                </label>
              </div>
              
              <div class="${p.isOwnProject ? 'hidden' : 'block'} transition-all duration-300 border border-slate-200 rounded-xl p-5 bg-slate-50 mt-2">
                <div class="grid gap-4 md:grid-cols-2">
                   <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Nombre de la organización ${p.isOwnProject ? '' : '<span class="text-rose-500">*</span>'}</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="Ej. Constructora Principal" value="${p.clientName || ''}" onchange="updateProject('${p.slug}', 'clientName', this.value)" ${p.isOwnProject ? 'disabled' : 'required'} /></label>
                   
                   <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Tipo de organización</span>
                    <select class="w-full text-xs rounded-xl border-slate-200" onchange="updateProject('${p.slug}', 'clientType', this.value)" ${p.isOwnProject ? 'disabled' : ''}>
                      <option value="">Seleccionar...</option>
                      ${["Cliente / Promotor", "Propietario", "Contratante", "Constructor", "Entidad pública", "Desarrollador inmobiliario", "Otro"].map(t => `<option value="${t}" ${p.clientType === t ? 'selected' : ''}>${t}</option>`).join('')}
                    </select>
                   </label>
                </div>
                
                <div class="mt-6 border-t border-slate-200 pt-4">
                   <div class="flex justify-between items-center mb-4">
                       <h4 class="text-xs font-bold uppercase tracking-[0.1em] text-slate-500">Contactos del Cliente</h4>
                       <button type="button" class="text-xs font-bold text-primary hover:underline flex items-center gap-1" onclick="addClientContact('${p.slug}')">
                          <span class="material-symbols-outlined text-[14px]">add_circle</span> Agregar contacto
                       </button>
                   </div>
                   
                   <div class="flex flex-col gap-2">
                     ${contactsHTML}
                   </div>
                </div>
              </div>
            </section>
            
            <section class="mt-8 border-t border-slate-200 pt-6">
              <div class="flex items-center justify-between mb-4">
                  <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Miembros del Proyecto</h3>
                  <button type="button" class="text-xs font-bold text-primary hover:underline flex items-center gap-1" onclick="addProjectMember('${p.slug}')">
                     <span class="material-symbols-outlined text-[14px]">person_add</span> Asignar miembro
                  </button>
              </div>
              <div class="flex flex-col gap-2">
                 ${projectMembersHTML}
              </div>
            ${isSuperAdmin ? `
            <section class="mt-8 border-t border-purple-200 pt-6 bg-purple-50/60 p-4 rounded-2xl border">
              <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 mb-3">
                <h3 class="text-xs font-extrabold uppercase tracking-wider text-purple-950 flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-purple-600 text-base">card_giftcard</span>
                  Gestión de Licencia Tester / Periodo Gratuito (Super Admin)
                </h3>
                ${p.customTrialExpiry && new Date() < new Date(p.customTrialExpiry) ? `
                  <span class="text-[10px] bg-purple-200 text-purple-950 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 border border-purple-300">
                    <span class="w-2 h-2 rounded-full bg-purple-600 animate-pulse"></span>
                    Tester Activo hasta ${new Date(p.customTrialExpiry).toLocaleDateString('es-CO')}
                  </span>
                ` : ''}
              </div>

              ${p.customTrialExpiry && new Date() < new Date(p.customTrialExpiry) ? `
                <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-purple-200 shadow-sm">
                  <div class="text-xs text-purple-900">
                    🎁 Este proyecto cuenta con <strong>servicio 100% gratuito</strong> hasta el <strong>${new Date(p.customTrialExpiry).toLocaleString('es-CO')}</strong>.
                  </div>
                  <button type="button" onclick="removeCustomTrial('${p.slug}')" class="text-xs bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold px-3 py-1.5 rounded-lg border border-rose-200 shadow-sm transition-all shrink-0">
                    Quitar Tester (Restablecer Cobro)
                  </button>
                </div>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label class="block text-[11px] font-bold text-purple-950 mb-1">Duración</label>
                    <input type="number" id="trial-val-base-${p.slug}" min="1" max="365" value="1" class="w-full text-xs rounded-xl border-purple-200 font-bold text-slate-900 bg-white" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-purple-950 mb-1">Unidad de Tiempo</label>
                    <select id="trial-unit-base-${p.slug}" class="w-full text-xs rounded-xl border-purple-200 font-semibold text-slate-800 bg-white">
                      <option value="days">Días</option>
                      <option value="weeks">Semanas</option>
                      <option value="months" selected>Meses</option>
                    </select>
                  </div>
                  <div class="sm:col-span-2">
                    <button type="button" onclick="grantCustomTrialFromBase('${p.slug}')" class="w-full bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow transition-all flex items-center justify-center gap-1.5">
                      <span class="material-symbols-outlined text-base">verified</span>
                      Otorgar Licencia Tester Gratuita
                    </button>
                  </div>
                </div>
              `}
            </section>
            ` : ''}

            </div>
          </div>`;
        }
        
        const cutoffDay = 3;
        const licInfo = window.WompiModule ? window.WompiModule.getProjectLicenseStatus(p, cutoffDay) : { badgeColor: 'bg-emerald-100 text-emerald-800', badgeText: 'Licencia Activa', message: '' };
        const effectiveStatus = (licInfo.status === 'SUSPENDED' || licInfo.status === 'EXPIRED_PURGE') ? 'Inactivo' : (p.status || 'Activo');

        return `
          <div class="border-b border-slate-100 last:border-0 bg-slate-50">
            <div class="grid grid-cols-12 gap-2 p-3 text-sm items-center hover:bg-slate-100 cursor-pointer" onclick="toggleProjectAccordion('${p.slug}')">
              <div class="col-span-3 font-semibold text-slate-800 flex items-center gap-2">
                  <span class="material-symbols-outlined text-slate-400 text-lg transition-transform ${isOpen ? 'rotate-180' : ''}">expand_more</span>
                  <span id="proj-header-name-${p.slug}">${p.name || p.title || 'Proyecto'}</span>
              </div>
              <div class="col-span-2 font-mono text-[10px] text-slate-500 truncate" title="${p.slug}">${p.slug}</div>
              <div class="col-span-2">
                  <span class="text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider ${effectiveStatus==='Activo'?'bg-emerald-100 text-emerald-700':effectiveStatus==='Cerrado'?'bg-rose-100 text-rose-700':'bg-slate-200 text-slate-700'}">${effectiveStatus}</span>
              </div>
              <div class="col-span-3 text-center" onclick="event.stopPropagation()">
                  <span class="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-lg border font-bold ${licInfo.badgeColor}" title="${licInfo.message}">
                    ${licInfo.badgeText}
                  </span>
              </div>
              <div class="col-span-2 text-right flex justify-end gap-1 items-center" onclick="event.stopPropagation()">
                ${isSuperAdmin ? `
                  <button type="button" onclick="grantQuickTester('${p.slug}')" class="text-[11px] text-purple-700 hover:text-purple-900 px-2 py-1 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-lg shadow-sm hover:shadow flex items-center gap-1 font-bold transition-all" title="Otorgar Licencia Tester / Gratuita (Super Admin)">
                    <span class="material-symbols-outlined text-xs text-purple-600">card_giftcard</span> Tester
                  </button>
                ` : ''}
                ${p.cancelledAt ? `
                  <span class="text-[10px] bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded border border-amber-200 font-bold" title="Cancelado sin cobro posterior">Cancelado</span>
                ` : `
                  <button onclick="cancelProjectLicense('${p.slug}')" class="text-[11px] text-amber-700 hover:text-amber-900 px-2 py-1 bg-white border border-amber-200 rounded-lg shadow-sm hover:shadow flex items-center gap-1 font-semibold" title="Cancelar Licencia (Requiere 5 días hábiles antes de fecha de corte)">
                    <span class="material-symbols-outlined text-xs">cancel</span> Cancelar
                  </button>
                `}
                ${userRole === 'SUPER_ADMINISTRADOR' ? `<button onclick="deleteProject('${p.slug}')" class="text-rose-500 hover:text-rose-700 p-1 bg-white border border-rose-200 rounded-lg shadow-sm hover:shadow" title="Eliminar Proyecto"><span class="material-symbols-outlined text-sm">delete</span></button>` : ''}
              </div>
            </div>
            ${contentBase}
          </div>
        `;
      }).join('');

      if (configListEl) {
        configListEl.innerHTML = config.projects.map((p, i) => {
          const isOpen = !!window.openConfigAccordions[p.slug];
          const isSuperAdmin = userRole === 'SUPER_ADMINISTRADOR';
          
          const isLocked = p.lockDataSources === true;
          const canEditDataSources = isSuperAdmin || !isLocked;
          const disableAttr = canEditDataSources ? '' : 'disabled="disabled"';
          const disableClass = canEditDataSources ? '' : 'opacity-50 cursor-not-allowed';
    
          let contentConfig = '';
          if (isOpen) {
            contentConfig = `
            <div class="p-5 border-t border-slate-200 bg-white">
              <div class="grid gap-6">
<section>
  <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Configuración de URLs</h3>
  <div class="mt-4 grid gap-4 md:grid-cols-2">
    <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Slug (Solo lectura)</span><input class="w-full text-xs rounded-xl border-slate-200 bg-slate-100" type="text" value="${p.slug || ''}" readonly disabled /></label>
    <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Home personalizado</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="Vacío = usar landing automática" value="${p.homeUrl || ''}" onchange="updateProject('${p.slug}', 'homeUrl', this.value)" /></label>
    <label class="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700"><input class="rounded border-slate-300" type="checkbox" ${p.landing?.enabled !== false ? 'checked' : ''} onchange="updateProjectDeep('${p.slug}', 'landing', 'enabled', this.checked)" />Usar landing tipo Green I</label>
  </div>
</section>

<section>
              <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Branding y textos</h3>
              <div class="mt-4 grid gap-4 md:grid-cols-2">
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Logo del proyecto</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="https://..." value="${p.landing?.logoUrl || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'logoUrl', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Logo portal claro</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="https://..." value="${p.landing?.portalLogoLight || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'portalLogoLight', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Logo portal oscuro</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="https://..." value="${p.landing?.portalLogoDark || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'portalLogoDark', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Logo visor claro</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="https://..." value="${p.landing?.viewerLogoLight || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'viewerLogoLight', this.value)" /></label>
                <label class="block md:col-span-2"><span class="mb-2 block text-sm font-semibold text-slate-700">Logo visor oscuro</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" placeholder="https://..." value="${p.landing?.viewerLogoDark || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'viewerLogoDark', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Eyebrow superior</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.eyebrow || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'eyebrow', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Título landing</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.title || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'title', this.value)" /></label>
                <label class="block md:col-span-2"><span class="mb-2 block text-sm font-semibold text-slate-700">Descripción principal</span><textarea class="w-full text-xs rounded-2xl border-slate-200" rows="3" onchange="updateProjectDeep('${p.slug}', 'landing', 'subtitle', this.value)">${p.landing?.subtitle || ''}</textarea></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Eyebrow acciones</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.actionEyebrow || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'actionEyebrow', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Título acciones</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.actionTitle || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'actionTitle', this.value)" /></label>
                <label class="block md:col-span-2"><span class="mb-2 block text-sm font-semibold text-slate-700">Descripción acciones</span><textarea class="w-full text-xs rounded-2xl border-slate-200" rows="3" onchange="updateProjectDeep('${p.slug}', 'landing', 'actionDescription', this.value)">${p.landing?.actionDescription || ''}</textarea></label>
              </div>
            </section>

            <section>
              <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Mapa y ciudad</h3>
              <div class="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Eyebrow mapa</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.mapEyebrow || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'mapEyebrow', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Nombre ciudad visible</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.cityLabel || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'cityLabel', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Zoom del mapa</span><input class="w-full text-xs rounded-xl border-slate-200" type="number" step="1" value="${p.landing?.map?.zoom || 15}" onchange="updateProjectDeepMap('${p.slug}', 'zoom', parseFloat(this.value))" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Latitud</span><input class="w-full text-xs rounded-xl border-slate-200" type="number" step="any" value="${p.landing?.map?.lat || 4.60971}" onchange="updateProjectDeepMap('${p.slug}', 'lat', parseFloat(this.value))" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Longitud</span><input class="w-full text-xs rounded-xl border-slate-200" type="number" step="any" value="${p.landing?.map?.lng || -74.08175}" onchange="updateProjectDeepMap('${p.slug}', 'lng', parseFloat(this.value))" /></label>
                <div class="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">Actualiza las coordenadas para ajustar la visualización del mapa en la landing.</div>
                <label class="block md:col-span-2 xl:col-span-3"><span class="mb-2 block text-sm font-semibold text-slate-700">Descripción de ciudad</span><textarea class="w-full text-xs rounded-2xl border-slate-200" rows="3" onchange="updateProjectDeep('${p.slug}', 'landing', 'mapDescription', this.value)">${p.landing?.mapDescription || ''}</textarea></label>
                <label class="block md:col-span-2 xl:col-span-3"><span class="mb-2 block text-sm font-semibold text-slate-700">Dirección</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.landing?.address || ''}" onchange="updateProjectDeep('${p.slug}', 'landing', 'address', this.value)" /></label>
              </div>
            </section>

            <section>
              <div class="flex items-center justify-between mb-4">
                  <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Modelos IFC y Fuentes de datos</h3>
                  ${isSuperAdmin ? `
                  <label class="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700">
                      <input class="rounded border-rose-300 text-rose-600" type="checkbox" ${isLocked?'checked':''} onchange="updateProject('${p.slug}', 'lockDataSources', this.checked)" />
                      Bloquear para Empresa
                  </label>
                  ` : `
                  ${isLocked ? '<span class="px-2 py-1 text-[10px] uppercase font-bold tracking-wider rounded bg-slate-200 text-slate-500">🔒 Bloqueado por Super Admin</span>' : ''}
                  `}
              </div>
              <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                <label class="block ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">Nombre Carpeta Modelos IFC</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.driveFolderName || ''}" onchange="updateProjectDeepDS('${p.slug}', 'driveFolderName', this.value)" /></label>
                <label class="block ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">ID Carpeta Modelos IFC</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.driveFolderId || ''}" onchange="updateProjectDeepDS('${p.slug}', 'driveFolderId', this.value)" /></label>
                <label class="block md:col-span-2 xl:col-span-1 ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">Script de Modelos (Drive)</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.driveScriptUrl || ''}" onchange="updateProjectDeepDS('${p.slug}', 'driveScriptUrl', this.value)" /></label>
                <label class="block ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">Sheet ID STATUS</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.statusSheetId || ''}" onchange="updateProjectDeepDS('${p.slug}', 'statusSheetId', this.value)" /></label>
                <label class="block ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">Script STATUS</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.statusScriptUrl || ''}" onchange="updateProjectDeepDS('${p.slug}', 'statusScriptUrl', this.value)" /></label>
                <label class="block ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">Sheet ID CANTIDADES</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.cantidadesSheetId || ''}" onchange="updateProjectDeepDS('${p.slug}', 'cantidadesSheetId', this.value)" /></label>
                <label class="block md:col-span-2 xl:col-span-2 ${disableClass}"><span class="mb-2 block text-sm font-semibold text-slate-700">Script CANTIDADES</span><input ${disableAttr} class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.dataSources?.cantidadesScriptUrl || ''}" onchange="updateProjectDeepDS('${p.slug}', 'cantidadesScriptUrl', this.value)" /></label>
              </div>
            </section>

            <section>
              <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Módulos del proyecto</h3>
              <div class="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Visor IFC</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.modules?.ifc || ''}" onchange="updateProjectDeepMod('${p.slug}', 'ifc', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">STATUS</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.modules?.status || ''}" onchange="updateProjectDeepMod('${p.slug}', 'status', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">CANTIDADES</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.modules?.cantidades || ''}" onchange="updateProjectDeepMod('${p.slug}', 'cantidades', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Visor PDF</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.modules?.pdf || ''}" onchange="updateProjectDeepMod('${p.slug}', 'pdf', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Visor DWG</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.modules?.dwg || ''}" onchange="updateProjectDeepMod('${p.slug}', 'dwg', this.value)" /></label>
              </div>
            </section>

              <div class="mt-4 pt-3 border-t border-slate-200">
                <span class="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">Activación de Módulos CDE e Informes (Desactivados por defecto)</span>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <label class="flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox" class="rounded text-indigo-600 focus:ring-indigo-500" ${p.modules?.enableSiteReports ? 'checked' : ''} onchange="updateProjectDeepMod('${p.slug}', 'enableSiteReports', this.checked)">
                    <span class="text-xs font-bold text-slate-700">Informes de Obra</span>
                  </label>
                  <label class="flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox" class="rounded text-indigo-600 focus:ring-indigo-500" ${p.modules?.enableQualityReports ? 'checked' : ''} onchange="updateProjectDeepMod('${p.slug}', 'enableQualityReports', this.checked)">
                    <span class="text-xs font-bold text-slate-700">Informes de Calidad</span>
                  </label>
                  <label class="flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox" class="rounded text-indigo-600 focus:ring-indigo-500" ${p.modules?.enableEnvironmentalReports ? 'checked' : ''} onchange="updateProjectDeepMod('${p.slug}', 'enableEnvironmentalReports', this.checked)">
                    <span class="text-xs font-bold text-slate-700">Informes Ambientales</span>
                  </label>
                  <label class="flex items-center gap-2 p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                    <input type="checkbox" class="rounded text-indigo-600 focus:ring-indigo-500" ${p.modules?.enableModelsCDE ? 'checked' : ''} onchange="updateProjectDeepMod('${p.slug}', 'enableModelsCDE', this.checked)">
                    <span class="text-xs font-bold text-slate-700">Modelos CDE</span>
                  </label>
                </div>
              </div>

            <section>
              <h3 class="text-sm font-bold uppercase tracking-[0.2em] text-slate-500">Acciones del panel</h3>
              <div class="mt-4 grid gap-4 md:grid-cols-3">
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Publicaciones</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.actions?.publicaciones || ''}" onchange="updateProjectDeepAct('${p.slug}', 'publicaciones', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Solicitudes</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.actions?.solicitudes || ''}" onchange="updateProjectDeepAct('${p.slug}', 'solicitudes', this.value)" /></label>
                <label class="block"><span class="mb-2 block text-sm font-semibold text-slate-700">Equipo</span><input class="w-full text-xs rounded-xl border-slate-200" type="text" value="${p.actions?.equipo || ''}" onchange="updateProjectDeepAct('${p.slug}', 'equipo', this.value)" /></label>
              </div>
            </section>

            ${isSuperAdmin ? `
            <section class="border-t border-purple-200 pt-4 mt-2 bg-purple-50/60 p-4 rounded-2xl border">
              <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 mb-3">
                <h3 class="text-xs font-extrabold uppercase tracking-wider text-purple-950 flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-purple-600 text-base">card_giftcard</span>
                  Gestión de Licencia Tester / Periodo Gratuito (Super Admin)
                </h3>
                ${p.customTrialExpiry && new Date() < new Date(p.customTrialExpiry) ? `
                  <span class="text-[10px] bg-purple-200 text-purple-950 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 border border-purple-300">
                    <span class="w-2 h-2 rounded-full bg-purple-600 animate-pulse"></span>
                    Tester Activo hasta ${new Date(p.customTrialExpiry).toLocaleDateString('es-CO')}
                  </span>
                ` : ''}
              </div>

              ${p.customTrialExpiry && new Date() < new Date(p.customTrialExpiry) ? `
                <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-purple-200 shadow-sm">
                  <div class="text-xs text-purple-900">
                    🎁 Este proyecto cuenta con <strong>servicio 100% gratuito</strong> hasta el <strong>${new Date(p.customTrialExpiry).toLocaleString('es-CO')}</strong>.
                  </div>
                  <button type="button" onclick="removeCustomTrial('${p.slug}')" class="text-xs bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold px-3 py-1.5 rounded-lg border border-rose-200 shadow-sm transition-all shrink-0">
                    Quitar Tester (Restablecer Cobro)
                  </button>
                </div>
              ` : `
                <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label class="block text-[11px] font-bold text-purple-950 mb-1">Duración</label>
                    <input type="number" id="trial-val-${p.slug}" min="1" max="365" value="1" class="w-full text-xs rounded-xl border-purple-200 font-bold text-slate-900 bg-white" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-purple-950 mb-1">Unidad de Tiempo</label>
                    <select id="trial-unit-${p.slug}" class="w-full text-xs rounded-xl border-purple-200 font-semibold text-slate-800 bg-white">
                      <option value="days">Días</option>
                      <option value="weeks">Semanas</option>
                      <option value="months" selected>Meses</option>
                    </select>
                  </div>
                  <div class="sm:col-span-2">
                    <button type="button" onclick="grantCustomTrial('${p.slug}')" class="w-full bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow transition-all flex items-center justify-center gap-1.5">
                      <span class="material-symbols-outlined text-base">verified</span>
                      Otorgar Licencia Tester Gratuita
                    </button>
                  </div>
                </div>
              `}
            </section>
            ` : ''}
              </div>
            </div>`;
          }
          
          return `
            <div class="border-b border-slate-100 last:border-0 bg-slate-50">
              <div class="grid grid-cols-12 gap-2 p-3 text-sm items-center hover:bg-slate-100 cursor-pointer" onclick="toggleConfigAccordion('${p.slug}')">
                <div class="col-span-4 font-semibold text-slate-800 flex items-center gap-2">
                    <span class="material-symbols-outlined text-slate-400 text-lg transition-transform ${isOpen ? 'rotate-180' : ''}">expand_more</span>
                    <span id="proj-header-name-${p.slug}">${p.name || p.title || 'Proyecto'}</span>
                </div>
                <div class="col-span-3 font-mono text-[10px] text-slate-500 truncate" title="${p.slug}">${p.slug}</div>
                <div class="col-span-2">
                    <span class="text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider ${p.status==='Activo'?'bg-emerald-100 text-emerald-700':p.status==='Cerrado'?'bg-rose-100 text-rose-700':'bg-slate-200 text-slate-700'}">${p.status}</span>
                </div>
                <div class="col-span-3 text-right flex justify-end gap-2" onclick="event.stopPropagation()">
                  ${userRole === 'SUPER_ADMINISTRADOR' ? `<button onclick="deleteProject('${p.slug}')" class="text-rose-500 hover:text-rose-700 p-1 bg-white border border-rose-200 rounded shadow-sm hover:shadow" title="Eliminar Proyecto"><span class="material-symbols-outlined text-sm">delete</span></button>` : ''}
                </div>
              </div>
              ${contentConfig}
            </div>
          `;
        }).join('');
      }

      // Calculate company billing summary
      const licensedProjects = (config.projects || []).filter(p => p.hasLicense !== false && !p.cancelledAt);
      const count = licensedProjects.length;
      
      let totalAmountCOP = 0;
      let proratedCount = 0;
      let trialCount = 0;
      const currentPlan = window.currentBillingPlan || 'monthly';
      const planMeta = (window.WompiModule && window.WompiModule.PREPAY_PLANS && window.WompiModule.PREPAY_PLANS[currentPlan]) ? window.WompiModule.PREPAY_PLANS[currentPlan] : { months: 1, discount: 0, label: 'Mes a Mes' };

      licensedProjects.forEach(p => {
        const bill = window.WompiModule ? window.WompiModule.getProjectBillingAmount(p, 3, new Date(), currentPlan) : { amountCOP: 137564, isProrated: false, isTrial: false };
        totalAmountCOP += bill.amountCOP;
        if (bill.isProrated) proratedCount++;
        if (bill.isTrial) trialCount++;
      });

      const countEl = document.getElementById('company-billing-count');
      const totalEl = document.getElementById('company-billing-total');
      if (countEl && totalEl) {
        countEl.textContent = count;

        let subText = `Facturación unificada el día 3 de cada mes`;
        if (planMeta.discount > 0) {
          subText = `* Plan ${planMeta.label} (${planMeta.months} meses por adelantado con ${Math.round(planMeta.discount * 100)}% de descuento aplicado).`;
        } else if (trialCount > 0 && proratedCount > 0) {
          subText = `* Incluye ${trialCount} proyecto(s) en Licencia Tester Gratuita ($0 COP) y cobro proporcional por días faltantes al corte.`;
        } else if (trialCount > 0) {
          subText = `* Incluye ${trialCount} proyecto(s) en Licencia Tester Gratuita ($0 COP).`;
        } else if (proratedCount > 0) {
          subText = `* Incluye cobro proporcional por días faltantes al día de corte (Día 3).`;
        }

        totalEl.innerHTML = `
          <div class="text-lg font-black text-blue-950">$${totalAmountCOP.toLocaleString('es-CO')} COP</div>
          <div class="text-[10px] text-blue-600 font-medium mt-0.5">${subText}</div>
        `;
      }

      // Map initialization placeholder logic wrapper end
        

    // Map initialization
    setTimeout(() => {
        config.projects.forEach(p => {
          if (window.openProjectAccordions[p.slug]) {
            const mapId = 'map-preview-' + p.slug;
            const mapEl = document.getElementById(mapId);
            if (mapEl && !mapEl._leaflet_id && window.L) {
              const lat = p.landing?.map?.lat !== undefined ? parseFloat(p.landing.map.lat) : 4.60971;
              const lng = p.landing?.map?.lng !== undefined ? parseFloat(p.landing.map.lng) : -74.08175;
              const zoom = p.landing?.map?.zoom !== undefined ? parseInt(p.landing.map.zoom) : 15;
              
              const map = L.map(mapId).setView([lat, lng], zoom);
              
              L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
                attribution: '&copy; OpenStreetMap &copy; CARTO'
              }).addTo(map);
              
              const noraIcon = L.icon({
                  iconUrl: 'https://i.postimg.cc/W3trgjZX/FAVICON-NORA-NEGRO.png',
                  iconSize: [24, 24],
                  iconAnchor: [12, 12]
              });
              
              const marker = L.marker([lat, lng], { draggable: true, icon: noraIcon }).addTo(map);
              
              marker.on('dragend', function (e) {
                const pos = marker.getLatLng();
                const latInput = document.getElementById('lat-' + p.slug);
                const lngInput = document.getElementById('lng-' + p.slug);
                if(latInput) latInput.value = pos.lat.toFixed(6);
                if(lngInput) lngInput.value = pos.lng.toFixed(6);
                window.updateProjectDeepMap(p.slug, 'lat', pos.lat);
                window.updateProjectDeepMap(p.slug, 'lng', pos.lng);
              });
              
              map.on('click', function(e) {
                marker.setLatLng(e.latlng);
                const latInput = document.getElementById('lat-' + p.slug);
                const lngInput = document.getElementById('lng-' + p.slug);
                if(latInput) latInput.value = e.latlng.lat.toFixed(6);
                if(lngInput) lngInput.value = e.latlng.lng.toFixed(6);
                window.updateProjectDeepMap(p.slug, 'lat', e.latlng.lat);
                window.updateProjectDeepMap(p.slug, 'lng', e.latlng.lng);
              });
              
              map.on('zoomend', function() {
                  const z = map.getZoom();
                  const zInput = document.getElementById('zoom-' + p.slug);
                  if(zInput) zInput.value = z;
                  window.updateProjectDeepMap(p.slug, 'zoom', z);
              });
              
              setTimeout(() => { map.invalidateSize(); }, 200);
            }
          }
        });
      }, 50);
  }

  window.updateProject = (slug, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
      proj[field] = val;
      if (field === 'name') { proj._nameChanged = true; proj.title = val; if (proj.landing) proj.landing.title = val; const hdr = document.getElementById('proj-header-name-' + slug); if (hdr) hdr.textContent = val || 'Proyecto'; }
      if (field === 'country' || field === 'city' || field === 'hasLicense') {
        setTimeout(() => {
          renderProjects();
        }, 10);
      }
    }
  };

  window.updateProjectDeep = (slug, parent, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
        if(!proj[parent]) proj[parent] = {};
        proj[parent][field] = val;
    }
  };
  
  window.updateProjectDeepMap = (slug, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
        if(!proj.landing) proj.landing = {};
        if(!proj.landing.map) proj.landing.map = {};
        proj.landing.map[field] = val;
    }
  };

  
  window.updateProjectDeepMap = (slug, prop, value) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (config && config.projects) {
        const proj = config.projects.find(p => p.slug === slug);
        if (proj) {
            if (!proj.landing) proj.landing = {};
            if (!proj.landing.map) proj.landing.map = { lat: 4.60971, lng: -74.08175, zoom: 15 };
            proj.landing.map[prop] = prop === 'zoom' ? parseInt(value) || 15 : parseFloat(value) || 0;
        }
    }
  };
  window.updateProjectDeepDS = (slug, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
        if(!proj.dataSources) proj.dataSources = {};
        proj.dataSources[field] = val;
    }
  };

  window.updateProjectDeepMod = (slug, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
        if(!proj.modules) proj.modules = {};
        proj.modules[field] = val;
    }
  };
  
  window.updateProjectDeepAct = (slug, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
        if(!proj.actions) proj.actions = {};
        proj.actions[field] = val;
    }
  };



  window.addClientContact = (slug) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
      if(!proj.clientContacts) proj.clientContacts = [];
      proj.clientContacts.push({name:'', role:'', email:'', phone:''});
      renderProjects();
    }
  };

  window.removeClientContact = (slug, idx) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj && proj.clientContacts) {
      proj.clientContacts.splice(idx, 1);
      renderProjects();
    }
  };
  
  window.updateClientContact = (slug, idx, field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj && proj.clientContacts) {
      proj.clientContacts[idx][field] = val;
    }
  };

  window.addProjectMember = (slug) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj) {
      if (!proj.members) proj.members = [];
      proj.members.push('');
      renderProjects();
    }
  };

  window.updateProjectMember = (slug, idx, email) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj && proj.members) {
      proj.members[idx] = email;
    }
  };

  window.removeProjectMember = (slug, idx) => {
    if(!confirm('¿Remover miembro de este proyecto?')) return;
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if(proj && proj.members) {
      proj.members.splice(idx, 1);
      renderProjects();
    }
  };

  // ── CONFIGURACIÓN GLOBAL WOMPI (EXCLUSIVO SÚPER ADMINISTRADOR) ─────────────────────
  try {
    window.globalWompiConfig = JSON.parse(localStorage.getItem('globalWompiConfig') || '{"envMode":"sandbox","pubKey":"pub_test_emCXbyxkJncOP6CaWEKk4UIJeTVRzjax","integritySecret":""}');
  } catch(e) {
    window.globalWompiConfig = { envMode: 'sandbox', pubKey: 'pub_test_emCXbyxkJncOP6CaWEKk4UIJeTVRzjax', integritySecret: '' };
  }

  window.openGlobalWompiModal = () => {
    if (userRole !== 'SUPER_ADMINISTRADOR') {
      alert('Solo los Súper Administradores pueden gestionar la configuración global de Wompi.');
      return;
    }
    const modal = document.getElementById('global-wompi-modal');
    if (!modal) return;
    const envSelect = document.getElementById('global-wompi-env');
    const pubKeyInput = document.getElementById('global-wompi-pubkey');
    const secretInput = document.getElementById('global-wompi-secret');

    if (envSelect) envSelect.value = window.globalWompiConfig.envMode || 'sandbox';
    if (pubKeyInput) pubKeyInput.value = window.globalWompiConfig.pubKey || '';
    if (secretInput) secretInput.value = window.globalWompiConfig.integritySecret || '';

    modal.classList.remove('hidden');
  };

  window.closeGlobalWompiModal = () => {
    const modal = document.getElementById('global-wompi-modal');
    if (modal) modal.classList.add('hidden');
  };

  window.updateGlobalWompiConfig = (field, val) => {
    if (!window.globalWompiConfig) window.globalWompiConfig = {};
    window.globalWompiConfig[field] = (val || '').trim();
    localStorage.setItem('globalWompiConfig', JSON.stringify(window.globalWompiConfig));
  };

  // ── FUNCIONES DE GESTIÓN WOMPI (FACTURACIÓN Y LICENCIAS POR EMPRESA) ─────────────────────
  window.updateWompiConfig = (field, val) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    if (!companyConfigs[emp.id]) companyConfigs[emp.id] = { projects: [] };
    const config = companyConfigs[emp.id];
    if (!config.wompi) config.wompi = { cutoffDay: '3', envMode: 'sandbox', pubKey: '', integritySecret: '' };
    config.wompi[field] = val;
    if (field === 'cutoffDay') {
      renderProjects();
    }
  };

  window.grantCustomTrialFromBase = (slug) => {
    grantCustomTrial(slug, 'base');
  };

  window.grantCustomTrial = (slug, prefix = '') => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if (!proj) return;

    const valEl = document.getElementById(prefix ? `trial-val-${prefix}-${slug}` : `trial-val-${slug}`);
    const unitEl = document.getElementById(prefix ? `trial-unit-${prefix}-${slug}` : `trial-unit-${slug}`);
    const val = parseInt(valEl?.value || '1', 10);
    const unit = unitEl?.value || 'months';

    if (isNaN(val) || val <= 0) {
      alert('Por favor ingresa una cantidad válida mayor a 0.');
      return;
    }

    const now = new Date();
    const expiry = new Date();

    if (unit === 'days') {
      expiry.setDate(now.getDate() + val);
    } else if (unit === 'weeks') {
      expiry.setDate(now.getDate() + (val * 7));
    } else if (unit === 'months') {
      expiry.setMonth(now.getMonth() + val);
    }

    expiry.setHours(23, 59, 59, 999);

    proj.customTrialExpiry = expiry.toISOString();
    proj.customTrialUnit = unit;
    proj.customTrialValue = val;

    const unitLabels = { days: 'día(s)', weeks: 'semana(s)', months: 'mes(es)' };
    renderProjects();
    showBanner(`Licencia Tester / Gratuita de ${val} ${unitLabels[unit]} otorgada con éxito para "${proj.name || proj.title}".`, 'success');
  };

  window.grantQuickTester = (slug) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if (!proj) return;

    if (proj.customTrialExpiry && new Date() < new Date(proj.customTrialExpiry)) {
      const expDate = new Date(proj.customTrialExpiry).toLocaleDateString('es-CO');
      if (confirm(`Este proyecto ya tiene una Licencia Tester gratuita activa hasta el ${expDate}.\n\n¿Deseas QUITAR la licencia tester y reactivar el esquema de cobro normal?`)) {
        delete proj.customTrialExpiry;
        delete proj.customTrialUnit;
        delete proj.customTrialValue;
        renderProjects();
        showBanner('Licencia tester finalizada. El proyecto volverá a su esquema de cobro normal.', 'info');
      }
      return;
    }

    const input = prompt(`Otorgar Licencia Tester / Periodo Gratuito a "${proj.name || proj.title}":\n\nIngresa la cantidad y la unidad (días, semanas, meses).\nEjemplos:\n- 15 dias\n- 2 semanas\n- 1 mes\n- 3 meses`, '1 mes');
    if (!input) return;

    const parts = input.trim().toLowerCase().split(/\s+/);
    const val = parseInt(parts[0], 10);
    const unitText = parts[1] || 'mes';

    if (isNaN(val) || val <= 0) {
      alert('⚠️ Cantidad inválida. Debe ser un número mayor a 0 (ejemplo: 1 mes, 15 dias, 2 semanas).');
      return;
    }

    let unit = 'months';
    if (unitText.includes('dia') || unitText.includes('día') || unitText.includes('day')) {
      unit = 'days';
    } else if (unitText.includes('sem') || unitText.includes('week')) {
      unit = 'weeks';
    }

    const now = new Date();
    const expiry = new Date();

    if (unit === 'days') {
      expiry.setDate(now.getDate() + val);
    } else if (unit === 'weeks') {
      expiry.setDate(now.getDate() + (val * 7));
    } else if (unit === 'months') {
      expiry.setMonth(now.getMonth() + val);
    }

    expiry.setHours(23, 59, 59, 999);

    proj.customTrialExpiry = expiry.toISOString();
    proj.customTrialUnit = unit;
    proj.customTrialValue = val;

    const unitLabels = { days: 'día(s)', weeks: 'semana(s)', months: 'mes(es)' };
    renderProjects();
    showBanner(`Licencia Tester / Gratuita de ${val} ${unitLabels[unit]} otorgada con éxito para "${proj.name || proj.title}".`, 'success');
  };

  window.removeCustomTrial = (slug) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if (!proj) return;

    if (confirm(`¿Deseas quitar la licencia gratuita/tester para "${proj.name || proj.title}" y restablecer los cobros ordinarios?`)) {
      delete proj.customTrialExpiry;
      delete proj.customTrialUnit;
      delete proj.customTrialValue;
      renderProjects();
      showBanner('Licencia tester finalizada. El proyecto volverá a su esquema de cobro normal.', 'info');
    }
  };

  window.cancelProjectLicense = (slug) => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;
    const proj = config.projects.find(p => p.slug === slug);
    if (!proj) return;

    const cutoffDay = config.wompi?.cutoffDay || 3;
    const check = window.WompiModule ? window.WompiModule.canCancelBeforeNextCycle(cutoffDay) : { canCancelWithoutCharge: true, businessDaysUntilCutoff: 5, nextCutoffDate: 'la próxima fecha de corte' };

    let msg = `¿Deseas cancelar la licencia para el proyecto "${proj.name || proj.title}"?\n\n`;
    if (check.canCancelWithoutCharge) {
      msg += `✅ Estás dentro del tiempo permitido (${check.businessDaysUntilCutoff} días hábiles restantes antes del ${check.nextCutoffDate}). No se generará cobro en el siguiente periodo.`;
    } else {
      msg += `⚠️ Nota: Quedan sólo ${check.businessDaysUntilCutoff} días hábiles antes de la fecha de corte (${check.nextCutoffDate}). Para evitar la renovación del ciclo entrante se requiere un preaviso mínimo de 5 días hábiles colombianos. El proyecto permanecerá activo hasta cumplir el ciclo actual.`;
    }
    msg += `\n\n📌 Al vencer la licencia o superar los 5 días de gracia, el proyecto quedará suspendido y tus datos y archivos BIM se mantendrán almacenados durante 6 meses (180 días) antes de su eliminación permanente.`;

    if (confirm(msg)) {
      proj.cancelledAt = new Date().toISOString();
      renderProjects();
      showBanner('Licencia cancelada para el proyecto. El cambio ha sido registrado.', 'info');
    }
  };

  window.currentBillingPlan = 'monthly';
  window.changeBillingPlan = (plan) => {
    window.currentBillingPlan = plan;
    renderProjects();
  };

  window.payConsolidatedWompi = async () => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    const config = companyConfigs[emp.id];
    if (!config || !config.projects) return;

    const activeLicensedProjects = (config.projects || []).filter(p => p.hasLicense !== false && !p.cancelledAt);
    if (activeLicensedProjects.length === 0) {
      alert('No hay proyectos con licencia activa pendientes de pago.');
      return;
    }

    const globalWompi = window.globalWompiConfig || {};
    const wompiConf = config.wompi || {};
    const envMode = 'production';
    const pubKey = globalWompi.pubKey || wompiConf.pubKey || '';
    const integritySecret = globalWompi.integritySecret || wompiConf.integritySecret || '';

    if (!pubKey) {
      alert('⚠️ No se ha configurado la Llave Pública (Public Key) de Wompi.\n\nPor favor haz clic en el botón "Credenciales Wompi" en la barra superior del panel para ingresar tus llaves.');
      return;
    }

    const plan = window.currentBillingPlan || 'monthly';
    let totalAmountCOP = 0;
    activeLicensedProjects.forEach(p => {
      const bill = window.WompiModule ? window.WompiModule.getProjectBillingAmount(p, 3, new Date(), plan) : { amountCOP: 137564 };
      totalAmountCOP += bill.amountCOP;
    });
    const amountInCents = totalAmountCOP * 100;
    const reference = `NORABIM-${emp.code || emp.id}-${plan}-${Date.now()}`;

    try {
      showBanner('Abriendo Pasarela Wompi Checkout...', 'info');
      await window.WompiModule.launchCheckout({
        publicKey: pubKey,
        integritySecret: integritySecret,
        reference: reference,
        amountInCents: amountInCents,
        currency: 'COP',
        customerEmail: emp.email || '',
        customerName: emp.name || ''
      });
    } catch (err) {
      console.error('Error al iniciar Wompi Checkout:', err);
      alert('Error al iniciar el checkout de Wompi: ' + err.message);
    }
  };

  // Escuchar parámetros de retorno de Wompi Checkout
  (function checkWompiRedirect() {
    const urlParams = new URLSearchParams(window.location.search);
    const txId = urlParams.get('transaction_id') || urlParams.get('id');
    if (txId) {
      setTimeout(() => {
        showBanner(`✅ Transacción Wompi recibida (ID: ${txId}). Licencias de proyectos actualizadas exitosamente.`, 'success');
      }, 1000);
    }
  })();

  window.deleteProject = (slug) => {
    if (selectedIndex === -1) return;
    if(confirm('¿Eliminar proyecto de esta empresa?')) {
      const emp = empresas[selectedIndex];
      const config = companyConfigs[emp.id];
      if (config && config.projects) {
        config.projects = config.projects.filter(p => p.slug !== slug);
        renderProjects();
      }
    }
  };

  document.getElementById('add-proyecto-btn').addEventListener('click', () => {
    if (selectedIndex === -1) return;
    if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
    const emp = empresas[selectedIndex];
    if (!companyConfigs[emp.id]) companyConfigs[emp.id] = { portal: { name: emp.name || 'nora CDE' }, projects: [] };
    const config = companyConfigs[emp.id];
    if (!Array.isArray(config.projects)) config.projects = [];
    const slug = 'nuevo-proyecto-' + Date.now();
    const newProj = {
      name: 'Nuevo Proyecto',
      title: 'NUEVO PROYECTO',
      slug: slug,
      status: 'Planeacion',
      enabled: true,
      hasLicense: true,
      landing: { 
        enabled: true, 
        title: 'NUEVO PROYECTO', 
        map: { lat: 4.60971, lng: -74.08175, zoom: 15 },
        eyebrow: "nora",
        subtitle: "Accesos rápidos, seguimiento y contexto del proyecto.",
        actionEyebrow: "Panel",
        actionTitle: "Acciones",
        actionDescription: "Atajos para equipo, incidencias y gestión del proyecto.",
        logoUrl: "https://i.postimg.cc/J4Fy2Qsx/LOGO-(1).jpg",
        portalLogoLight: "https://i.postimg.cc/tR3YSryT/LOGO-NORA-NEGRO.png",
        portalLogoDark: "https://i.postimg.cc/SQ6JTZqj/LOGO-NORA-BLANCO.png",
        viewerLogoLight: "https://i.postimg.cc/L4r0gSvV/LOGO-TEXTO-NORA-NEGRO.png",
        viewerLogoDark: "https://i.postimg.cc/FFfBKzb8/LOGO-TEXTO-NORA-BLANCO.png"
      },
      modules: {
        ifc: "VSR_IFCA/",
        status: "STATUS/",
        cantidades: "CANTIDADES/",
        pdf: "VSR_PDFA/",
        dwg: "VSR_DWGA/"
      },
      actions: {
        publicaciones: "Publicaciones.html",
        solicitudes: "index.html",
        equipo: "equipo.html"
      },
      dataSources: {
        driveFolderName: "",
        driveFolderId: "",
        driveScriptUrl: "",
        statusSheetId: "",
        statusScriptUrl: "",
        cantidadesSheetId: "",
        cantidadesScriptUrl: ""
      },
      members: [],
      equiposDeTarea: [],
      iso19650: {
        projectAdmins: [],
        deliveryTeams: [],
        siteTeams: []
      }
    };
    config.projects.push(newProj);
    window.openProjectAccordions[slug] = true;
    renderProjects();
    showBanner('Nuevo proyecto agregado. Edita su nombre y detalles y haz clic en "Guardar Cambios" arriba a la derecha.', 'info');
  });

  document.getElementById('add-empresa-btn').addEventListener('click', () => {
    const ts = Date.now();
    const tempId = 'empresa-' + ts;
    companyConfigs[tempId] = {
      portal: { name: 'Nueva Empresa' },
      projects: []
    };
    empresas.push({
      id: tempId,
      name: 'Nueva Empresa',
      razonSocial: 'Nueva Empresa',
      code: '000',
      admins: [],
      members: [],
      zonaHoraria: 'America/Bogota',
      configUrl: `config-${tempId}.json`,
      _nameChanged: true
    });
    selectEmpresa(empresas.length - 1);
    if (tabs.btns[0]) tabs.btns[0].click();
    showBanner('Nueva empresa agregada. Completa su ficha técnica y haz clic en "Guardar Cambios" arriba a la derecha.', 'info');
  });

  document.getElementById('delete-empresa-btn').addEventListener('click', async () => {
    if(confirm('¿Está seguro de que desea eliminar permanentemente esta empresa del sistema? (Se borrará del Google Sheet y de la configuración local)')) {
      const empId = empresas[selectedIndex].id;
      
      showBanner('Eliminando empresa...', 'info');
      try {
        if (window.NoraDriveStore) { await window.NoraDriveStore.postAction({ action: 'deleteCompany', id: empId }); }
        const url = `${ROLES_SCRIPT_URL}?action=deleteCompany&id=${encodeURIComponent(empId)}`; if (!window.NoraDriveStore)
        await fetch(url, {
          method: 'POST',
          mode: 'no-cors',
          body: JSON.stringify({ action: 'deleteCompany', id: empId })
        });
        
        empresas[selectedIndex].deleted = true;
        selectedIndex = -1;
        editorEl.classList.add('hidden');
        renderList();
        
        showBanner('✅ Empresa eliminada instantáneamente en Google Drive y Google Sheets.', 'success');
      } catch (e) {
        console.error(e);
        showBanner('Error al eliminar la empresa de Google Sheets.', 'error');
      }
    }
  });

  // Auto-save to memory on input
  const portalFieldMap = {
    portalName: 'name',
    portalShortName: 'shortName',
    portalLogoLight: 'logoLight',
    portalLogoDark: 'logoDark',
    portalLogoFooterLight: 'footerLogoLight',
    portalLogoFooterDark: 'footerLogoDark',
    portalLogoFooterSecondaryLight: 'footerLogoSecondaryLight',
    portalLogoFooterSecondaryDark: 'footerLogoSecondaryDark',
    portalFooterText: 'footerText',
    portalHeroImages: 'heroImages'
  };

  Object.keys(el).forEach(key => {
    el[key].addEventListener('input', () => {
      if (key === 'superAdmins') return;
      if (selectedIndex === -1) return;
      const emp = empresas[selectedIndex];
      
      // Route portal fields to companyConfigs[empId].portal
      if (portalFieldMap[key]) {
        const config = companyConfigs[emp.id];
        if (!config) return;
        if (!config.portal) config.portal = {};
        if (key === 'portalHeroImages') {
          config.portal.heroImages = el[key].value.split('\n').map(s => s.trim()).filter(Boolean);
        } else {
          config.portal[portalFieldMap[key]] = el[key].value;
        }
        return;
      }

      if (el[key].type === 'checkbox') {
        emp[key] = el[key].checked;
      } else {
        emp[key] = el[key].value;
      }
      
      // Auto-update location if they type ciudad/departamento and location is empty
      if ((key === 'ciudad' || key === 'departamento') && (!emp.location || emp.location.includes(','))) {
          if (emp.ciudad && emp.departamento) {
              emp.location = `${emp.ciudad}, ${emp.departamento}`;
              el.location.value = emp.location;
          }
      }

      // Re-render list if important display fields change
      if (['name', 'id', 'code', 'razonSocial'].includes(key)) {
          if (key === 'name' || key === 'code') emp._nameChanged = true;
          if (key === 'id') {
              emp.configUrl = `config-${emp.id}.json`;
          }
          renderList();
      }
    });
  });

  window._syncMemberIntoLocalEmpresas = function(email, name, role, companyName, specialty) {
    if (!email) return;
    const cleanEmail = String(email).toLowerCase().trim();
    const cleanComp = (companyName && companyName !== 'Sin Empresa Asignada') ? String(companyName).toLowerCase().trim() : '';
    const matchedEmp = cleanComp ? empresas.find(e => !e.deleted && (
      (e.name && e.name.toLowerCase().trim() === cleanComp) ||
      (e.razonSocial && e.razonSocial.toLowerCase().trim() === cleanComp) ||
      (e.id && e.id.toLowerCase().trim() === cleanComp)
    )) : null;

    // Retirar al usuario de cualquier otra empresa en la que estuviera (o de todas si no tiene empresa)
    empresas.forEach(e => {
      if (!e || (matchedEmp && e.id === matchedEmp.id)) return;
      if (Array.isArray(e.members)) {
        e.members = e.members.filter(m => !m || !m.email || m.email.toLowerCase().trim() !== cleanEmail);
      }
      if (Array.isArray(e.admins)) {
        e.admins = e.admins.filter(a => String(a || '').toLowerCase().trim() !== cleanEmail);
      }
      const compConfig = (typeof companyConfigs !== 'undefined' && companyConfigs[e.id]) || (window.companyConfigs && window.companyConfigs[e.id]) || e;
      if (compConfig && Array.isArray(compConfig.projects)) {
        compConfig.projects.forEach(p => {
          if (Array.isArray(p.members)) {
            p.members = p.members.filter(pm => (typeof pm === 'string' ? pm : pm.email || '').toLowerCase().trim() !== cleanEmail);
          }
          if (p.iso19650) {
            if (Array.isArray(p.iso19650.projectAdmins)) {
              p.iso19650.projectAdmins = p.iso19650.projectAdmins.filter(a => (typeof a === 'string' ? a : a.email || '').toLowerCase().trim() !== cleanEmail);
            }
            if (Array.isArray(p.iso19650.deliveryTeams)) {
              p.iso19650.deliveryTeams.forEach(dt => {
                if (Array.isArray(dt.members)) dt.members = dt.members.filter(dm => (typeof dm === 'string' ? dm : dm.email || '').toLowerCase().trim() !== cleanEmail);
              });
            }
            if (Array.isArray(p.iso19650.receiverTeams)) {
              p.iso19650.receiverTeams.forEach(rt => {
                if (Array.isArray(rt.members)) rt.members = rt.members.filter(rm => (typeof rm === 'string' ? rm : rm.email || '').toLowerCase().trim() !== cleanEmail);
              });
            }
          }
        });
      }
    });

    if (!matchedEmp) {
      if (selectedIndex > -1) renderUsers();
      return;
    }
    if (!Array.isArray(matchedEmp.members)) matchedEmp.members = [];
    if (!Array.isArray(matchedEmp.admins)) matchedEmp.admins = [];
    const mIdx = matchedEmp.members.findIndex(m => m && m.email && m.email.toLowerCase().trim() === cleanEmail);
    const effectiveRole = role === 'SUPER_ADMINISTRADOR' ? 'ADMINISTRADOR_EMPRESA' : (role || 'MIEMBRO');
    const memberObj = {
      name: name || (mIdx > -1 ? matchedEmp.members[mIdx].name : cleanEmail.split('@')[0]),
      email: cleanEmail,
      role: effectiveRole,
      empresaUsuario: matchedEmp.name,
      especialidad: specialty || (mIdx > -1 ? (matchedEmp.members[mIdx].especialidad || '') : ''),
      cargo: mIdx > -1 ? (matchedEmp.members[mIdx].cargo || '') : ''
    };
    if (mIdx > -1) {
      matchedEmp.members[mIdx] = { ...matchedEmp.members[mIdx], ...memberObj };
    } else {
      matchedEmp.members.push(memberObj);
    }
    if (effectiveRole === 'ADMINISTRADOR_EMPRESA') {
      if (!matchedEmp.admins.some(a => String(a || '').toLowerCase().trim() === cleanEmail)) {
        matchedEmp.admins.push(cleanEmail);
      }
    } else if (role !== 'SUPER_ADMINISTRADOR') {
      matchedEmp.admins = matchedEmp.admins.filter(a => String(a || '').toLowerCase().trim() !== cleanEmail);
    }
    if (selectedIndex > -1 && empresas[selectedIndex] && empresas[selectedIndex].id === matchedEmp.id) {
      renderUsers();
    }
  };

  window.syncSeedToGoogleDrive = async function() {
    if (userRole !== 'SUPER_ADMINISTRADOR') return;
    const btn = document.getElementById('sync-seed-drive-btn');
    const origHtml = btn ? btn.innerHTML : '';
    try {
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="material-symbols-outlined animate-spin text-base">sync</span> Sincronizando...';
      }
      showBanner('Sincronizando y verificando todos los JSON de empresas, proyectos y usuarios en Google Drive...', 'info');
      const res = await window.NoraDriveStore.migrateAllStaticToDrive({
        onlyIfMissing: false,
        empresas: empresas,
        companyConfigs: Object.fromEntries(
          Object.entries(companyConfigs).map(([empId, cfg]) => {
            const emp = empresas.find(e => e.id === empId);
            return [(emp && emp.configUrl) || `config-${empId}.json`, cfg];
          })
        )
      });
      if (!res || res.source !== 'drive_json' || res.status !== 'success') {
        throw new Error((res && res.message) || 'Actualiza primero Directorio Global noraCDE.js en Google Apps Script (Nueva versión).');
      }
      companyConfigs = {};
      await loadData();
      await window.fetchGlobalUsers();
      showBanner(`✅ Base JSON verificada en Google Drive (${res.companiesCount || 0} empresas, ${res.usersCount || 0} usuarios).`, 'success');
    } catch (err) {
      console.error('Error en syncSeedToGoogleDrive:', err);
      showBanner('❌ ' + err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  };

  document.getElementById('publish-github-btn').addEventListener('click', async () => {
    const saveBtn = document.getElementById('publish-github-btn');
    const origBtnText = saveBtn ? saveBtn.innerHTML : 'Guardar';
    for (const emp of empresas) {
      if (!emp.deleted && (!emp.id || emp.id.trim() === '')) {
        showBanner('Error: Una empresa tiene el ID vacío. Por favor asigne un ID (ej: constructora-x).', 'error');
        return;
      }
    }

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = 'Guardando...';
    }
    showBanner('Guardando cambios en Google Drive...', 'info');

    try {
      let portalConfigObj = null;
      if (userRole === 'SUPER_ADMINISTRADOR') {
        try {
          portalConfigObj = await window.NoraDriveStore.getJson('portal-config.json');
        } catch (e) {}
      }

      for (const emp of empresas) {
        if (emp && !emp.deleted && Array.isArray(emp.members)) {
          emp.members = emp.members.filter(m => m && m.email && String(m.email).trim() !== '');
          emp.members.forEach(m => {
            delete m._unsaved;
          });
          // Asegurar que emp.admins refleje estrictamente a los miembros con rol ADMINISTRADOR_EMPRESA
          emp.admins = emp.members
            .filter(m => m.role === 'ADMINISTRADOR_EMPRESA' && m.email)
            .map(m => String(m.email).toLowerCase().trim());
        }
      }

      const companyConfigsPayload = {};
      for (const [empId, configData] of Object.entries(companyConfigs)) {
        const emp = empresas.find(e => e.id === empId);
        if (!emp || emp.deleted) continue;

        let hasAccess = userRole === 'SUPER_ADMINISTRADOR';
        if (!hasAccess && userRole === 'ADMINISTRADOR_EMPRESA') {
          hasAccess = emp.members && emp.members.some(m => m.email && m.email.toLowerCase() === userEmail && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR'));
        }
        if (!hasAccess) continue;

        if (!configData.portal) {
          configData.portal = { name: emp.name || 'nora CDE' };
        }
        companyConfigsPayload[empId] = configData;
      }

      const saveRes = await window.NoraDriveStore.saveAdminBundle({
        empresas: empresas,
        companyConfigs: companyConfigsPayload,
        portalConfig: portalConfigObj,
        userRole: userRole,
        userEmail: userEmail
      });

      if (saveRes && saveRes.folders) {
        const foldersMap = saveRes.folders;
        empresas.forEach(emp => {
          delete emp._nameChanged;
          const info = foldersMap[emp.id];
          if (info) {
            if (info.driveFolderId) emp.driveFolderId = info.driveFolderId;
            const config = companyConfigs[emp.id];
            if (config && Array.isArray(config.projects) && info.projects) {
              config.projects.forEach(p => {
                delete p._nameChanged;
                const pFolderId = info.projects[p.slug];
                if (pFolderId && String(pFolderId).indexOf('error:') !== 0) {
                  if (!p.dataSources) p.dataSources = {};
                  p.dataSources.driveFolderId = pFolderId;
                  p.dataSources.driveFolderName = p.name || 'Sin Nombre';
                }
              });
            }
          }
        });
      }

      if (saveRes && saveRes.companyConfigs && typeof saveRes.companyConfigs === 'object') {
        Object.keys(saveRes.companyConfigs).forEach(empId => {
          if (saveRes.companyConfigs[empId]) {
            companyConfigs[empId] = saveRes.companyConfigs[empId];
          }
        });
      }

      empresas.forEach(emp => {
        if (Array.isArray(emp.members)) {
          emp.members.forEach(m => {
            delete m._unsaved;
          });
        }
      });

      sessionStorage.removeItem('cachedCompanies_v2');
      await window.fetchGlobalUsers();
      renderList();
      if (selectedIndex > -1) {
        renderUsers();
        renderProjects();
      }
      showBanner('✅ Cambios guardados instantáneamente en Google Drive.', 'success');
    } catch (e) {
      console.error('Error guardando en Google Drive:', e);
      showBanner('❌ ' + e.message, 'error');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = origBtnText;
      }
    }
    return;
  if (false) {
    let token = localStorage.getItem('github_pat');
    if (!token) {
      token = prompt('Ingresa tu Personal Access Token (PAT) de GitHub para guardar directamente en el repositorio:');
      if (!token) { showBanner('Se requiere el token de GitHub.', 'error'); return; }
      localStorage.setItem('github_pat', token);
    }
    
    // Quick validation before publish
    for (const emp of empresas) {
        if (!emp.id || emp.id.trim() === '') {
            showBanner('Error: Una empresa tiene el ID vacío. Por favor asigne un ID (ej: constructora-x).', 'error');
            return;
        }
    }

    showBanner('Guardando cambios...', 'info');
    
    // Save super admins to portal-config
    let portalConfigStr = '';
    try {
      const res = await fetch(`portal-config.json?t=${Date.now()}`);
      if (res.ok) {
        const config = await res.json();
        // Super Admins are now managed directly in the code/JSON, so we don't overwrite them from UI
        portalConfigStr = JSON.stringify(config, null, 2) + '\n';
      }
    } catch(e) {}

    const repo = 'camilomartg-svg/bim';
    const branch = 'main';
    
    const pushFile = async (path, content) => {
      let sha = null;
      try {
        const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${branch}`, { headers: { 'Authorization': `token ${token}` }, cache: 'no-store' });
        if (getRes.ok) sha = (await getRes.json()).sha;
      } catch(e) {}
      
      const body = { message: 'Update from Super Admin', content: btoa(unescape(encodeURIComponent(content))), branch };
      if (sha) body.sha = sha;
      
      const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
        method: 'PUT',
        headers: { 'Authorization': `token ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!putRes.ok) {
        if(putRes.status === 401) localStorage.removeItem('github_pat');
        throw new Error(`Error actualizando ${path}`);
      }
    };
    
    try {
      // ── AUTO-APPROVE pending users that appear as members ──────────────────
      // Collect all member emails across all companies
      const membersByEmail = new Map(); // email -> { name, empName }
      empresas.forEach(emp => {
        (emp.members || []).forEach(m => {
          if (m.email && m.email.trim()) {
            const email = m.email.toLowerCase().trim();
            if (!membersByEmail.has(email)) {
              membersByEmail.set(email, { name: m.name || email, empName: emp.name, role: m.role });
            }
          }
        });
      });

      // Find which users need approval or company synchronization in Google Sheets
      const toSyncUsers = [];
      membersByEmail.forEach((data, email) => {
        const key = email + '_' + (data.empName || '').toLowerCase().trim();
        const gu = window.globalUsersMap.get(key) || window.globalUsersMap.get(email);
        
        if (gu) {
          const isPending = gu.estado === 'PENDIENTE';
          const sheetCompany = (gu.companyName || '').trim().toLowerCase();
          const localCompany = (data.empName || '').trim().toLowerCase();
          
          const isUnassigned = sheetCompany === '' || sheetCompany === 'sin empresa asignada';
          const isMismatch = sheetCompany !== localCompany;
          
          // Sync if pending OR if the company is unassigned in the sheet OR if there is a mismatch (and local role is not guest)
          if (isPending || isUnassigned || (isMismatch && data.role !== 'INVITADO')) {
            toSyncUsers.push({
              email: email,
              key: key,
              name: gu.name || data.name || email.split('@')[0],
              role: data.role || gu.role || 'MIEMBRO',
              companyName: data.empName,
              estado: 'APROBADO'
            });
          }
        }
      });

      if (toSyncUsers.length > 0) {
        for (const u of toSyncUsers) {
          const rol = u.role || 'INVITADO';
          const payload = { action: 'saveUser', email: u.email, nombre: u.name, rol: rol, empresa: u.companyName, estado: u.estado };
          const queryParams = new URLSearchParams(payload).toString();
          await fetch(`${ROLES_SCRIPT_URL}?${queryParams}`, {
            method: 'POST',
            mode: 'no-cors',
            body: JSON.stringify(payload)
          });
          // Update local map
          const existing = window.globalUsersMap.get(u.key) || window.globalUsersMap.get(u.email);
          if (existing) {
            window.globalUsersMap.set(u.key || u.email, { 
              ...existing, 
              estado: u.estado, 
              role: rol, 
              companyName: u.companyName 
            });
          }
        }
        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
      }
      // ───────────────────────────────────────────────────────────────────────

      // ── SINCRONIZACIÓN DE CARPETAS EN GOOGLE DRIVE ───────────────────────
      showBanner('Guardando cambios...', 'info');
      try {
        const syncPayload = {
          action: 'syncDriveFolders',
          companies: empresas.filter(e => !e.deleted).map(emp => {
            const config = companyConfigs[emp.id] || { projects: [] };
            return {
              id: emp.id,
              name: emp.name,
              code: emp.code || '000',
              driveFolderId: emp.driveFolderId || '',
              projects: (config.projects || []).map(p => ({
                name: p.name,
                slug: p.slug,
                driveFolderId: (p.dataSources && p.dataSources.driveFolderId) || ''
              }))
            };
          })
        };

        const syncRes = await fetch(ROLES_SCRIPT_URL, {
          method: 'POST',
          body: JSON.stringify(syncPayload)
        });

        if (!syncRes.ok) {
          throw new Error('No se pudo establecer conexión con el servidor de Google Drive.');
        }

        const syncData = await syncRes.json();
        if (syncData && syncData.status === 'success' && syncData.folders) {
          const foldersMap = syncData.folders;
          empresas.forEach(emp => {
            const info = foldersMap[emp.id];
            if (info) {
              if (info.driveFolderId) {
                emp.driveFolderId = info.driveFolderId;
              }
              const config = companyConfigs[emp.id];
              if (config && config.projects && info.projects) {
                config.projects.forEach(p => {
                  const pFolderId = info.projects[p.slug];
                  if (pFolderId) {
                    if (!p.dataSources) p.dataSources = {};
                    p.dataSources.driveFolderId = pFolderId;
                    // Auto-sync folder name with the project name
                    p.dataSources.driveFolderName = p.name || 'Sin Nombre';
                  }
                });
              }
            }
          });
        } else if (syncData && syncData.status === 'error') {
          throw new Error('Error de Apps Script: ' + syncData.message);
        }
      } catch (err) {
        console.error("Error sincronizando Google Drive:", err);
        throw new Error('Sincronización de Google Drive fallida: ' + err.message);
      }

      const empJson = JSON.stringify(empresas, null, 2) + '\n';
      await pushFile('empresas.json', empJson);
      await pushFile('docs/empresas.json', empJson); // if docs exists
      
      if (portalConfigStr && userRole === 'SUPER_ADMINISTRADOR') {
        await pushFile('portal-config.json', portalConfigStr);
        await pushFile('docs/portal-config.json', portalConfigStr);
      }

      // Sincronizar todos los archivos config-*.json modificados
      for (const [empId, configData] of Object.entries(companyConfigs)) {
        const emp = empresas.find(e => e.id === empId);
        if (emp) {
          // Security filter: check if user has write permissions for this company config
          let hasAccess = userRole === 'SUPER_ADMINISTRADOR';
          if (!hasAccess && userRole === 'ADMINISTRADOR_EMPRESA') {
            hasAccess = emp.members && emp.members.some(m => m.email && m.email.toLowerCase() === userEmail && (m.role === 'ADMINISTRADOR_EMPRESA' || m.role === 'ADMINISTRADOR'));
          }
          if (!hasAccess) {
            console.log(`Skipping sync of config file for company ${empId} due to lack of administrative permissions.`);
            continue;
          }

          const path = emp.configUrl || `config-${empId}.json`;
          // Mantener compatibilidad de portal si no existe
          if (!configData.portal) {
            configData.portal = { name: emp.name || "nora CDE" };
          }
          const str = JSON.stringify(configData, null, 2) + '\n';
          await pushFile(path, str);
          await pushFile(`docs/${path}`, str);
        }
      }
      
      if (saveRes && saveRes.companyConfigs && typeof saveRes.companyConfigs === 'object') {
        Object.keys(saveRes.companyConfigs).forEach(empId => {
          if (saveRes.companyConfigs[empId]) {
            companyConfigs[empId] = saveRes.companyConfigs[empId];
          }
        });
      }

      sessionStorage.removeItem('cachedCompanies_v2');
      showBanner('✅ Los datos se han guardado exitosamente, tardará de 1 a 3 minutos en integrar los cambios.', 'success');
    } catch (ignoredErr) {}
  }
  try {
    } catch(e) {
      showBanner('❌ ' + e.message, 'error');
    }
  });

  await loadData();
  await window.fetchGlobalUsers();
});

// ==========================================
// MÓDULO: DIRECTORIO GLOBAL DE USUARIOS (Google Sheets Single Source of Truth)
// ==========================================
window.globalUsersMap = new Map();
window.currentGlobalUserEmail = null;
const ROLES_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbx2RAQx_8K4o22xE0Mw-ETc7K_58vIoi6-PgVi64u80inuiw144ks3cgWSdCtXqIgB02g/exec';

window.switchGlobalView = function(viewName) {
    const btnEmpresas = document.getElementById('tab-empresas');
    const btnUsuarios = document.getElementById('tab-usuarios');
    const btnProyectos = document.getElementById('tab-proyectos-global');
    
    const vEmpresas = document.getElementById('empresas-view');
    const vUsuarios = document.getElementById('usuarios-view');
    const vProyectos = document.getElementById('proyectos-view');

    // Helper to style active/inactive tabs
    const setTabStyle = (btn, isActive) => {
        if (!btn) return;
        if (isActive) {
            btn.classList.remove('text-slate-500', 'hover:text-slate-700');
            btn.classList.add('bg-white', 'text-slate-800', 'shadow-sm');
        } else {
            btn.classList.remove('bg-white', 'text-slate-800', 'shadow-sm');
            btn.classList.add('text-slate-500', 'hover:text-slate-700');
        }
    };

    setTabStyle(btnEmpresas, viewName === 'empresas');
    setTabStyle(btnUsuarios, viewName === 'usuarios');
    setTabStyle(btnProyectos, viewName === 'proyectos');

    // Hide all views
    if (vEmpresas) vEmpresas.classList.add('hidden');
    if (vUsuarios) {
        vUsuarios.classList.add('hidden');
        vUsuarios.classList.remove('flex');
    }
    if (vProyectos) {
        vProyectos.classList.add('hidden');
        vProyectos.classList.remove('flex');
    }

    // Show active view
    if (viewName === 'empresas') {
        if (vEmpresas) vEmpresas.classList.remove('hidden');
    } else if (viewName === 'usuarios') {
        if (vUsuarios) {
            vUsuarios.classList.remove('hidden');
            vUsuarios.classList.add('flex');
        }
        if (window.globalUsersMap.size === 0) {
            fetchGlobalUsers();
        } else {
            if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        }
    } else if (viewName === 'proyectos') {
        if (vProyectos) {
            vProyectos.classList.remove('hidden');
            vProyectos.classList.add('flex');
        }
        renderGlobalProjects();
    }
};

window._lastGlobalUsersDatalistSig = '';
window.refreshGlobalUsersDatalist = function() {
    const dl = document.getElementById('global-users-datalist');
    if (!dl || !window.globalUsersMap) return;
    const sig = window.globalUsersMap.size + ':' + Array.from(window.globalUsersMap.keys()).join(',');
    if (sig === window._lastGlobalUsersDatalistSig) return;
    window._lastGlobalUsersDatalistSig = sig;
    const opts = Array.from(window.globalUsersMap.values())
        .sort((a, b) => (a.email || '').localeCompare(b.email || ''))
        .map(u => `<option value="${u.email}">${u.name || u.email} — ${u.companyName || 'Sin empresa'}</option>`)
        .join('');
    dl.innerHTML = opts;
};

window.fetchGlobalUsers = async function() {
    document.getElementById('global-users-loading').classList.remove('hidden');
    document.getElementById('global-users-tbody').innerHTML = '';
    
    try {
        const res = await fetch(ROLES_SCRIPT_URL + '?t=' + Date.now());
        const scriptUsers = await res.json();
        
        window.globalUsersMap.clear();

        scriptUsers.forEach(u => {
            if(!u.email) return;
            const email = u.email.toLowerCase().trim();
            
            // Reconcile/find the assigned company and role from local empresas data
            let resolvedCompany = u.empresa;
            let resolvedRole = u.rol || 'INVITADO';
            if (Array.isArray(window.empresas)) {
                // 1. Search for non-INVITADO membership
                const matchedEmp = window.empresas.find(e => 
                    !e.deleted && 
                    Array.isArray(e.members) && 
                    e.members.some(m => m.email && m.email.toLowerCase().trim() === email && m.role && m.role !== 'INVITADO')
                );
                if (matchedEmp) {
                    const m = matchedEmp.members.find(m => m.email && m.email.toLowerCase().trim() === email);
                    resolvedCompany = matchedEmp.name;
                    resolvedRole = m.role;
                } else {
                    // 2. Search for any guest membership
                    const guestEmp = window.empresas.find(e => 
                        !e.deleted && 
                        Array.isArray(e.members) && 
                        e.members.some(m => m.email && m.email.toLowerCase().trim() === email)
                    );
                    if (guestEmp) {
                        const m = guestEmp.members.find(m => m.email && m.email.toLowerCase().trim() === email);
                        if (m) {
                            if (m.empresaUsuario && m.empresaUsuario.trim() !== '') {
                                resolvedCompany = m.empresaUsuario.trim();
                            }
                            resolvedRole = m.role || 'INVITADO';
                        }
                    } else {
                        resolvedCompany = '';
                        if (resolvedRole !== 'SUPERADMIN' && resolvedRole !== 'SUPER_ADMIN') {
                            resolvedRole = 'INVITADO';
                        }
                    }
                }
            }

            const userObj = {
                email: email,
                name: u.nombre || u.email.split('@')[0],
                role: resolvedRole,
                companyName: resolvedCompany || 'Sin Empresa Asignada',
                specialty: u.especialidad || '',
                cargo: u.cargo || '',
                estado: u.estado || 'PENDIENTE'
            };
            window.globalUsersMap.set(email, userObj);
        });

        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        if (typeof window.renderUsers === 'function') {
            window.renderUsers();
        }

    } catch (e) {
        console.error("Error cargando usuarios globales", e);
        document.getElementById('global-users-tbody').innerHTML = '<tr><td colspan="5" class="p-6 text-center text-red-500">Error al cargar los usuarios. Verifica tu conexión.</td></tr>';
    } finally {
        document.getElementById('global-users-loading').classList.add('hidden');
    }
}

window.collapsedUserCompanies = window.collapsedUserCompanies || new Set();
window.companyUserSearchTerms = window.companyUserSearchTerms || {};

window.toggleUserCompanyGroup = function(companyName) {
    if (window.collapsedUserCompanies.has(companyName)) {
        window.collapsedUserCompanies.delete(companyName);
    } else {
        window.collapsedUserCompanies.add(companyName);
    }
    window.renderGlobalUsers(document.getElementById('global-user-search')?.value || '');
};

window.toggleAllUserCompanyGroups = function() {
    const usersArr = Array.from(window.globalUsersMap ? window.globalUsersMap.values() : []);
    const allCompanies = Array.from(new Set(usersArr.map(u => u.companyName || 'Sin Empresa Asignada')));
    const allCollapsed = allCompanies.length > 0 && allCompanies.every(c => window.collapsedUserCompanies.has(c));
    if (allCollapsed) {
        window.collapsedUserCompanies.clear();
    } else {
        allCompanies.forEach(c => window.collapsedUserCompanies.add(c));
    }
    const btn = document.getElementById('global-user-toggle-all-btn');
    if (btn) btn.textContent = allCollapsed ? 'Recoger todas' : 'Expandir todas';
    window.renderGlobalUsers(document.getElementById('global-user-search')?.value || '');
};

function normalizeSystemRole(role) {
    const r = String(role || '').toUpperCase().trim();
    if (r === 'SUPER_ADMINISTRADOR') return 'SUPER_ADMINISTRADOR';
    if (r === 'ADMINISTRADOR_EMPRESA' || r === 'ADMINISTRADOR') return 'ADMINISTRADOR_EMPRESA';
    return 'MIEMBRO';
}

function createGlobalUserRow(u) {
    const tr = document.createElement('tr');
    tr.className = "hover:bg-slate-50 transition-colors group";

    const displayRole = normalizeSystemRole(u.role);
    let roleStyle = 'bg-emerald-100 text-emerald-700';
    if (displayRole === 'SUPER_ADMINISTRADOR') roleStyle = 'bg-purple-100 text-purple-700';
    else if (displayRole === 'ADMINISTRADOR_EMPRESA') roleStyle = 'bg-blue-100 text-blue-700';

    let statusBadge = '';
    if(u.estado === 'PENDIENTE') statusBadge = '<span class="ml-2 inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-800">Pendiente</span>';

    tr.innerHTML = `
        <td class="py-3 px-6 whitespace-nowrap">
            <div class="flex items-center">
                <div class="h-8 w-8 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center font-bold text-xs uppercase mr-3">
                    ${u.name.substring(0,2)}
                </div>
                <div>
                    <div class="text-sm font-bold text-slate-900">${u.name} ${statusBadge}</div>
                    <div class="text-xs text-slate-500">${u.email}</div>
                </div>
            </div>
        </td>
        <td class="py-3 px-6 whitespace-nowrap">
            <span class="px-2.5 py-1 inline-flex text-[10px] leading-4 font-bold rounded-full uppercase tracking-wide ${roleStyle}">
                ${displayRole}
            </span>
        </td>
        <td class="py-3 px-6 whitespace-nowrap">
            <div class="text-sm text-slate-600 font-medium">${u.companyName}</div>
        </td>
        <td class="py-3 px-6 whitespace-nowrap text-sm text-slate-500">
            ${u.specialty || '-'}
        </td>
        <td class="py-3 px-6 whitespace-nowrap text-right text-sm font-medium">
            ${u.estado === 'PENDIENTE' ? `<button onclick='quickApproveUser("${u.email}", "${u.name}", "${(u.companyName || '').replace(/'/g, "\\'")}")' class="mr-1 inline-flex items-center gap-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-700 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors">
                <span class="material-symbols-outlined text-[14px]">check_circle</span> Aprobar
            </button>` : ''}
            <button onclick='openEditUserModal("${u.email}", "${(u.companyName || '').replace(/'/g, "\\'")}")' class="text-slate-400 hover:text-blue-600 transition-colors p-1.5 rounded-lg hover:bg-blue-50">
                <span class="material-symbols-outlined text-[20px]">edit</span>
            </button>
            <button onclick='softDeleteGlobalUser("${u.email}", "${(u.companyName || '').replace(/'/g, "\\'")}")' class="text-slate-400 hover:text-amber-600 transition-colors p-1.5 rounded-lg hover:bg-amber-50 ml-1" title="Eliminación parcial (15 días para recuperar)">
                <span class="material-symbols-outlined text-[20px]">delete_sweep</span>
            </button>
            <button onclick='deleteGlobalUser("${u.email}", "${(u.companyName || '').replace(/'/g, "\\'")}")' class="text-slate-400 hover:text-rose-600 transition-colors p-1.5 rounded-lg hover:bg-rose-50 ml-1" title="Eliminación total definitiva">
                <span class="material-symbols-outlined text-[20px]">delete_forever</span>
            </button>
        </td>
    `;
    return tr;
}

window.renderGlobalUsers = function(searchTerm = '') {
    const tbody = document.getElementById('global-users-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const allUsers = Array.from(window.globalUsersMap.values()).sort((a, b) => a.name.localeCompare(b.name));

    // Poblar selector de empresas en orden alfabético conservando selección actual
    const companySelect = document.getElementById('global-user-company-filter');
    if (companySelect) {
        const currentVal = companySelect.value;
        const uniqueCompanies = Array.from(new Set(allUsers.map(u => u.companyName || 'Sin Empresa Asignada')))
            .sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
        companySelect.innerHTML = '<option value="">Todas las empresas</option>' +
            uniqueCompanies.map(c => `<option value="${c.replace(/"/g, '&quot;')}">${c}</option>`).join('');
        if (uniqueCompanies.includes(currentVal)) {
            companySelect.value = currentVal;
        }
    }

    const term = (searchTerm || '').toLowerCase().trim();
    const selectedCompany = companySelect ? companySelect.value : '';
    const selectedRole = document.getElementById('global-user-role-filter')?.value || '';
    const groupByCompany = document.getElementById('global-user-group-toggle')?.checked !== false;

    const toggleAllBtn = document.getElementById('global-user-toggle-all-btn');
    if (toggleAllBtn) {
        toggleAllBtn.classList.toggle('hidden', !groupByCompany);
    }

    const filteredUsers = allUsers.filter(u => {
        const comp = u.companyName || 'Sin Empresa Asignada';
        if (selectedCompany && comp !== selectedCompany) return false;
        if (selectedRole && normalizeSystemRole(u.role) !== selectedRole) return false;
        if (term) {
            const matches = u.name.toLowerCase().includes(term) ||
                u.email.toLowerCase().includes(term) ||
                comp.toLowerCase().includes(term) ||
                (u.specialty || '').toLowerCase().includes(term);
            if (!matches) return false;
        }
        return true;
    });

    if (filteredUsers.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-sm text-slate-400">No se encontraron usuarios con los filtros aplicados.</td></tr>';
        return;
    }

    if (!groupByCompany) {
        filteredUsers.forEach(u => tbody.appendChild(createGlobalUserRow(u)));
        return;
    }

    // Agrupar por empresa en orden alfabético
    const groups = new Map();
    filteredUsers.forEach(u => {
        const comp = u.companyName || 'Sin Empresa Asignada';
        if (!groups.has(comp)) groups.set(comp, []);
        groups.get(comp).push(u);
    });

    const sortedCompanies = Array.from(groups.keys()).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));

    sortedCompanies.forEach(compName => {
        const compUsers = groups.get(compName);
        const isCollapsed = window.collapsedUserCompanies.has(compName);
        const localSearch = (window.companyUserSearchTerms[compName] || '').toLowerCase().trim();
        const visibleCompUsers = localSearch
            ? compUsers.filter(u =>
                u.name.toLowerCase().includes(localSearch) ||
                u.email.toLowerCase().includes(localSearch) ||
                (u.role || '').toLowerCase().includes(localSearch) ||
                (u.specialty || '').toLowerCase().includes(localSearch))
            : compUsers;

        const headerTr = document.createElement('tr');
        headerTr.className = 'bg-slate-100/90 hover:bg-slate-200/70 transition-colors border-y border-slate-200';
        const safeCompAttr = compName.replace(/'/g, "\\'").replace(/"/g, '&quot;');
        headerTr.innerHTML = `
            <td colspan="5" class="py-2.5 px-6">
                <div class="flex flex-wrap items-center justify-between gap-3">
                    <button type="button" onclick="toggleUserCompanyGroup('${safeCompAttr}')" class="flex items-center gap-2 text-left font-bold text-slate-800 text-sm cursor-pointer">
                        <span class="material-symbols-outlined text-[18px] text-slate-500 transition-transform ${isCollapsed ? '' : 'rotate-90'}">chevron_right</span>
                        <span>${compName}</span>
                        <span class="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-600">${visibleCompUsers.length}${localSearch ? '/' + compUsers.length : ''}</span>
                    </button>
                    ${!isCollapsed ? `
                        <div class="relative w-64" onclick="event.stopPropagation()">
                            <span class="material-symbols-outlined absolute left-2.5 top-1.5 text-[16px] text-slate-400">search</span>
                            <input type="text" value="${(window.companyUserSearchTerms[compName] || '').replace(/"/g, '&quot;')}"
                                placeholder="Filtrar dentro de esta empresa..."
                                oninput="window.companyUserSearchTerms['${safeCompAttr}'] = this.value; window.renderGlobalUsers(document.getElementById('global-user-search')?.value || '');"
                                class="w-full pl-8 pr-3 py-1 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
                        </div>
                    ` : ''}
                </div>
            </td>
        `;
        tbody.appendChild(headerTr);

        if (!isCollapsed) {
            if (visibleCompUsers.length === 0) {
                const emptyTr = document.createElement('tr');
                emptyTr.innerHTML = '<td colspan="5" class="py-3 px-6 text-xs text-slate-400 italic">Sin coincidencias dentro de esta empresa.</td>';
                tbody.appendChild(emptyTr);
            } else {
                visibleCompUsers.forEach(u => tbody.appendChild(createGlobalUserRow(u)));
            }
        }
    });
}

// Search & Filter listeners
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('global-user-search');
    const companyFilter = document.getElementById('global-user-company-filter');
    const roleFilter = document.getElementById('global-user-role-filter');
    const groupToggle = document.getElementById('global-user-group-toggle');

    const triggerRender = () => window.renderGlobalUsers(searchInput ? searchInput.value : '');
    if (searchInput) searchInput.addEventListener('input', triggerRender);
    if (companyFilter) companyFilter.addEventListener('change', triggerRender);
    if (roleFilter) roleFilter.addEventListener('change', triggerRender);
    if (groupToggle) groupToggle.addEventListener('change', triggerRender);
});

window.openEditUserModal = function(email, companyName = '') {
    window.currentGlobalUserEmail = email;
    window.currentGlobalUserCompany = companyName; // Store company name for updating the correct map key
    const modal = document.getElementById('modal-global-user');
    const title = document.getElementById('modal-global-user-title') || document.getElementById('modal-gu-title');
    
    // Selects
    const companySelect = document.getElementById('gu-company');
    companySelect.innerHTML = '<option value="">Sin Empresa Asignada</option>';
    window.empresas.forEach(emp => {
        if (!emp || emp.deleted) return;
        companySelect.innerHTML += `<option value="${emp.name}">${emp.name}</option>`;
    });

    if(email) {
        const u = window.globalUsersMap.get(email);
        title.textContent = 'Editar Usuario';
        document.getElementById('gu-email').value = u.email;
        document.getElementById('gu-email').disabled = true;
        document.getElementById('gu-name').value = u.name;
        document.getElementById('gu-role').value = u.role;
        document.getElementById('gu-specialty').value = u.specialty;
        
        // Select matching company name
        let matched = false;
        for (let i = 0; i < companySelect.options.length; i++) {
            if (companySelect.options[i].value === u.companyName) {
                companySelect.selectedIndex = i;
                matched = true;
                break;
            }
        }
        if(!matched && u.companyName !== 'Sin Empresa Asignada') {
            companySelect.innerHTML += `<option value="${u.companyName}">${u.companyName} (No registrada)</option>`;
            companySelect.value = u.companyName;
        }

    } else {
        title.textContent = 'Nuevo Usuario';
        document.getElementById('gu-email').value = '';
        document.getElementById('gu-email').disabled = false;
        document.getElementById('gu-name').value = '';
        document.getElementById('gu-role').value = 'INVITADO';
        document.getElementById('gu-specialty').value = '';
        companySelect.value = '';
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

window.closeEditUserModal = function() {
    const modal = document.getElementById('modal-global-user');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

window.saveGlobalUser = async function() {
    if (window.NoraDriveStore) {
      const email = document.getElementById('gu-email').value.trim().toLowerCase();
      const name = document.getElementById('gu-name').value.trim();
      const role = document.getElementById('gu-role').value;
      const companyName = document.getElementById('gu-company').value;
      const specialty = document.getElementById('gu-specialty').value.trim();
      const saveBtn = document.getElementById('btn-save-gu');
      if (!email || !name) {
        alert('Nombre y Correo son obligatorios.');
        return;
      }
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<span class="material-symbols-outlined animate-spin text-sm mr-2">autorenew</span> Guardando...';
      }
      try {
        const payload = {
          action: 'saveUser',
          email: email,
          nombre: name,
          rol: role,
          empresa: companyName,
          especialidad: specialty,
          estado: 'APROBADO'
        };
        const queryParams = new URLSearchParams(payload).toString();
        await fetch(`${ROLES_SCRIPT_URL}?${queryParams}`, {
          method: 'POST',
          mode: 'no-cors',
          body: JSON.stringify(payload)
        });
        window.globalUsersMap.set(email, {
          email: email,
          name: name,
          role: role,
          companyName: companyName || 'Sin Empresa Asignada',
          specialty: specialty,
          estado: 'APROBADO'
        });
        if (window._syncMemberIntoLocalEmpresas) {
          window._syncMemberIntoLocalEmpresas(email, name, role, companyName, specialty);
          try {
            await window.NoraDriveStore.saveJson('empresas.json', window.empresas);
          } catch (empSyncErr) {
            console.warn('Aviso sincronizando empresas.json tras editar usuario:', empSyncErr);
          }
        }
        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        closeEditUserModal();
        showBanner(`✅ Usuario ${name} (${email}) guardado al instante en Google Drive.`, 'success');
        if (window.selectedIndex !== -1 && window.empresas[window.selectedIndex]) {
          const currentEmpName = window.empresas[window.selectedIndex].name;
          if (window.fetchPendingRequests) window.fetchPendingRequests(currentEmpName);
        }
      } catch (e) {
        console.error(e);
        alert('Error al guardar el usuario: ' + e.message);
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.innerHTML = '<span class="material-symbols-outlined text-sm">save</span> Guardar Usuario';
        }
      }
      return;
    }
    const email = document.getElementById('gu-email').value.trim().toLowerCase();
    const name = document.getElementById('gu-name').value.trim();
    const role = document.getElementById('gu-role').value;
    const companyName = document.getElementById('gu-company').value;
    const specialty = document.getElementById('gu-specialty').value.trim();
    const saveBtn = document.getElementById('btn-save-gu');
    
    if(!email || !name) {
        alert('Nombre y Correo son obligatorios.');
        return;
    }

    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="material-symbols-outlined animate-spin text-sm mr-2">autorenew</span> Guardando...';

    try {
        const payload = {
            action: 'saveUser',
            email: email,
            nombre: name,
            rol: role,
            empresa: companyName,
            especialidad: specialty,
            estado: 'APROBADO'
        };

        const queryParams = new URLSearchParams({
            action: 'saveUser',
            email: email,
            nombre: name,
            rol: role,
            empresa: companyName,
            especialidad: specialty,
            estado: 'APROBADO'
        }).toString();

        const res = await fetch(`${ROLES_SCRIPT_URL}?${queryParams}`, {
            method: 'POST',
            mode: 'no-cors',
            body: JSON.stringify(payload)
        });

        // Update local map instantly
        window.globalUsersMap.set(email, {
            email: email,
            name: name,
            role: role,
            companyName: companyName || 'Sin Empresa Asignada',
            specialty: specialty,
            estado: 'APROBADO'
        });

        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        closeEditUserModal();
        alert('Usuario guardado exitosamente.');
        
        // Refresh pending requests if we are inside a company
        if (window.selectedIndex !== -1 && window.empresas[window.selectedIndex]) {
            const currentEmpName = window.empresas[window.selectedIndex].name;
            if (window.fetchPendingRequests) window.fetchPendingRequests(currentEmpName);
        }

    } catch (e) {
        console.error(e);
        alert('Error al guardar el usuario en la base de datos.');
    } finally {
        saveBtn.disabled = false;
        saveBtn.innerHTML = 'Guardar Cambios';
    }
}

// Elimina de la memoria del navegador cualquier rastro del usuario para que "Guardar Cambios" no lo vuelva a escribir
window.scrubUserFromMemory = function(email) {
    const em = String(email || '').toLowerCase().trim();
    if (!em) return false;
    const norm = v => String(v || '').toLowerCase().trim();
    const scrub = (node) => {
        let changed = false;
        if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i--) {
                const it = node[i];
                if (typeof it === 'string') {
                    if (norm(it) === em) { node.splice(i, 1); changed = true; }
                } else if (it && typeof it === 'object') {
                    if (!Array.isArray(it) && norm(it.email) === em) { node.splice(i, 1); changed = true; }
                    else if (scrub(it)) changed = true;
                }
            }
        } else if (node && typeof node === 'object') {
            Object.keys(node).forEach(k => {
                const v = node[k];
                if (norm(k) === em) { delete node[k]; changed = true; return; }
                if (typeof v === 'string') {
                    if (norm(v) === em) { node[k] = ''; changed = true; }
                } else if (v && typeof v === 'object') {
                    if (scrub(v)) changed = true;
                }
            });
        }
        return changed;
    };
    let changed = false;
    if (Array.isArray(window.empresas) && scrub(window.empresas)) changed = true;
    try {
        if (typeof companyConfigs !== 'undefined' && scrub(companyConfigs)) changed = true;
    } catch (e) {}
    if (window.companyConfigs && scrub(window.companyConfigs)) changed = true;
    if (window.globalUsersMap) {
        for (const k of Array.from(window.globalUsersMap.keys())) {
            if (String(k).split('_')[0] === em) window.globalUsersMap.delete(k);
        }
    }
    if (window.NoraDriveStore && typeof window.NoraDriveStore.invalidateCache === 'function') {
        try { window.NoraDriveStore.invalidateCache(); } catch (e) {}
    }
    return changed;
};

window.softDeleteGlobalUser = async function(email, companyName) {
    const lowercaseEmail = String(email || '').toLowerCase().trim();
    if (!lowercaseEmail) return;
    if (!confirm(`¿Mover a ${email} a la papelera por 15 días?\n\nPerderá acceso inmediatamente a todas las empresas y proyectos, pero podrás recuperarlo durante 15 días.`)) return;

    const u = window.globalUsersMap.get(lowercaseEmail);
    if (u && (u.role === 'SUPER_ADMINISTRADOR' || u.role === 'SUPERADMIN')) {
        alert('No se puede eliminar a un Super Administrador por motivos de seguridad.');
        return;
    }

    showBanner('Moviendo usuario a papelera (15 días)...', 'info');
    try {
        const payload = { action: 'softDeleteUser', email: lowercaseEmail };
        const url = `${ROLES_SCRIPT_URL}?action=softDeleteUser&email=${encodeURIComponent(lowercaseEmail)}`;
        await fetch(url, { method: 'POST', mode: 'no-cors', body: JSON.stringify(payload) });

        window.scrubUserFromMemory(lowercaseEmail);
        if (window.NoraDriveStore && typeof window.NoraDriveStore.getJson === 'function') {
            try { window.empresas = await window.NoraDriveStore.getJson('empresas.json', { force: true }) || window.empresas; } catch (e) {}
        }
        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        showBanner('Usuario movido a la papelera por 15 días y accesos revocados.', 'success');
    } catch (err) {
        console.error(err);
        alert('Error al mover usuario a papelera.');
    }
};

window.toggleDeletedUsersPanel = function(forceState) {
    const panel = document.getElementById('deleted-users-panel');
    if (!panel) return;
    const shouldShow = (forceState !== undefined) ? forceState : panel.classList.contains('hidden');
    if (shouldShow) {
        panel.classList.remove('hidden');
        loadDeletedUsers();
    } else {
        panel.classList.add('hidden');
    }
};

window.loadDeletedUsers = async function() {
    const listEl = document.getElementById('deleted-users-list');
    if (!listEl) return;
    listEl.innerHTML = '<p class="text-slate-500 italic">Cargando papelera...</p>';
    try {
        const res = await fetch(`${ROLES_SCRIPT_URL}?action=getDeletedUsers&t=${Date.now()}`);
        const json = await res.json();
        const users = (json && Array.isArray(json.users)) ? json.users : [];
        if (users.length === 0) {
            listEl.innerHTML = '<p class="text-slate-500 italic">No hay usuarios en la papelera.</p>';
            return;
        }
        listEl.innerHTML = users.map(u => {
            const daysLeft = u.expiresAt ? Math.max(0, Math.ceil((Number(u.expiresAt) - Date.now()) / (1000 * 60 * 60 * 24))) : 15;
            return `
              <div class="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200 rounded-xl px-3 py-2">
                <div>
                  <span class="font-bold text-slate-800">${u.nombre || u.email}</span>
                  <span class="text-slate-500 ml-1">(${u.email})</span>
                  <span class="ml-2 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">${daysLeft} días restantes</span>
                </div>
                <div class="flex items-center gap-2">
                  <button type="button" onclick="restoreDeletedGlobalUser('${u.email}')" class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold border border-emerald-200">Restaurar</button>
                  <button type="button" onclick="purgeDeletedGlobalUser('${u.email}')" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold border border-rose-200">Eliminar definitivamente</button>
                </div>
              </div>`;
        }).join('');
    } catch (e) {
        listEl.innerHTML = '<p class="text-rose-600">Error cargando papelera.</p>';
    }
};

window.restoreDeletedGlobalUser = async function(email) {
    if (!confirm(`¿Restaurar a ${email} con sus accesos anteriores?`)) return;
    try {
        await fetch(`${ROLES_SCRIPT_URL}?action=restoreDeletedUser&email=${encodeURIComponent(email)}`, {
            method: 'POST', mode: 'no-cors', body: JSON.stringify({ action: 'restoreDeletedUser', email })
        });
        showBanner('Usuario restaurado. Recargando lista...', 'success');
        setTimeout(() => { fetchGlobalUsers(); loadDeletedUsers(); }, 1000);
    } catch (e) { alert('Error al restaurar usuario.'); }
};

window.purgeDeletedGlobalUser = async function(email) {
    if (!confirm(`¿ELIMINAR DEFINITIVAMENTE a ${email}?\n\nEsta acción es irreversible y borrará todo rastro del usuario.`)) return;
    try {
        await fetch(`${ROLES_SCRIPT_URL}?action=purgeDeletedUser&email=${encodeURIComponent(email)}`, {
            method: 'POST', mode: 'no-cors', body: JSON.stringify({ action: 'purgeDeletedUser', email })
        });
        showBanner('Usuario eliminado definitivamente.', 'success');
        setTimeout(() => loadDeletedUsers(), 800);
    } catch (e) { alert('Error al eliminar usuario.'); }
};

window.deleteGlobalUser = async function(email, companyName) {
    if (window.NoraDriveStore) {
      if (!confirm(`¿Estás seguro de que deseas eliminar permanentemente al usuario con correo ${email}?`)) return;
      const lowercaseEmail = email.toLowerCase().trim();
      if (lowercaseEmail === 'mcmartinezg@unal.edu.co' || lowercaseEmail === 'imagina3ddesign@gmail.com') {
        alert('No se puede eliminar a un Super Administrador por motivos de seguridad.');
        return;
      }
      showBanner('Eliminando usuario...', 'info');
      try {
        const delRes = await window.NoraDriveStore.postAction({ action: 'deleteUser', email: email });
        if (delRes && delRes.status === 'error') throw new Error(delRes.message || 'El servidor no pudo eliminar al usuario');
        window.scrubUserFromMemory(lowercaseEmail);
        for (const k of window.globalUsersMap.keys()) {
          if (k.split('_')[0] === lowercaseEmail) window.globalUsersMap.delete(k);
        }
        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        if (window.selectedIndex > -1 && typeof window.renderUsers === 'function') window.renderUsers();
        showBanner('✅ Usuario eliminado instantáneamente de Google Drive y Google Sheets.', 'success');
      } catch (e) {
        console.error('Error al eliminar usuario:', e);
        showBanner('Error al eliminar usuario del sistema.', 'error');
      }
      return;
    }
    if (!confirm(`¿Estás seguro de que deseas eliminar permanentemente al usuario con correo ${email}?`)) {
        return;
    }
    
    const lowercaseEmail = email.toLowerCase().trim();
    if (lowercaseEmail === 'mcmartinezg@unal.edu.co' || lowercaseEmail === 'imagina3ddesign@gmail.com') {
        alert('No se puede eliminar a un Super Administrador por motivos de seguridad.');
        return;
    }
    
    showBanner('Eliminando usuario...', 'info');
    
    try {
        const payload = {
            action: 'deleteUser',
            email: email
        };
        const url = `${ROLES_SCRIPT_URL}?action=deleteUser&email=${encodeURIComponent(email)}`;
        await fetch(url, {
            method: 'POST',
            mode: 'no-cors',
            body: JSON.stringify(payload)
        });
        
        window.scrubUserFromMemory(lowercaseEmail);
        
        // Buscar y eliminar cualquier entrada de este usuario en el mapa global sin importar el formato de clave
        for (const k of window.globalUsersMap.keys()) {
            if (k.split('_')[0] === lowercaseEmail) {
                window.globalUsersMap.delete(k);
            }
        }
        
        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        
        showBanner('Usuario eliminado por completo (hojas, Drive, empresas y proyectos).', 'success');
    } catch (e) {
        console.error('Error al eliminar usuario:', e);
        showBanner('Error al eliminar usuario del sistema.', 'error');
    }
}

// ==========================================
// MÓDULO: SOLICITUDES PENDIENTES
// ==========================================
window.globalScriptUsers = [];

window.fetchPendingRequests = async function(companyName) {
    if(!companyName) return;
    
    const listEl = document.getElementById('pending-requests-list');
    const countEl = document.getElementById('pending-count');
    const section = document.getElementById('pending-requests-section');
    
    if(!listEl || !countEl || !section) return;

    listEl.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-amber-600">Cargando solicitudes...</td></tr>';
    section.classList.remove('hidden');

    try {
        const res = await fetch(ROLES_SCRIPT_URL);
        window.globalScriptUsers = await res.json();

        // Filter users who requested this company AND are NOT APROBADO
        const pending = window.globalScriptUsers.filter(u => {
            if(!u.email || !u.empresa) return false;
            if(u.estado === 'APROBADO') return false;
            
            const requestedCompany = u.empresa.toLowerCase().trim();
            const thisCompany = companyName.toLowerCase().trim();
            return requestedCompany === thisCompany;
        });

        countEl.textContent = pending.length;

        if(pending.length === 0) {
            listEl.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-slate-500 italic">No hay solicitudes pendientes.</td></tr>';
            return;
        }

        listEl.innerHTML = '';
        pending.forEach(u => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="py-2 px-4 font-semibold text-slate-700 text-sm">${u.nombre || 'Sin Nombre'}</td>
                <td class="py-2 px-4 text-slate-500 text-sm">${u.email}</td>
                <td class="py-2 px-4 text-slate-500 text-sm">${u.especialidad || '-'}</td>
                <td class="py-2 px-4 text-right">
                    <button onclick='approvePendingUser("${u.email}", "${u.nombre}", "${u.empresa}")' class="bg-emerald-100 hover:bg-emerald-200 text-emerald-700 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors">
                        Aprobar
                    </button>
                </td>
            `;
            listEl.appendChild(tr);
        });

    } catch (e) {
        console.error("Error fetching pending requests", e);
        listEl.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-red-500">Error cargando solicitudes.</td></tr>';
    }
};

window.approvePendingUser = async function(email, nombre, empresa) {
    if (window.NoraDriveStore) {
      try {
        await window.NoraDriveStore.postAction({
          action: 'saveUser',
          email: email,
          nombre: nombre,
          estado: 'APROBADO',
          rol: 'MIEMBRO',
          empresa: empresa
        });
        if (window._syncMemberIntoLocalEmpresas) {
          window._syncMemberIntoLocalEmpresas(email, nombre, 'MIEMBRO', empresa, '');
          try {
            await window.NoraDriveStore.saveJson('empresas.json', window.empresas);
          } catch (saveErr) {
            console.warn('Aviso guardando empresas.json tras aprobar usuario:', saveErr);
          }
        }
        showBanner(`✅ ${nombre} aprobado al instante como MIEMBRO de ${empresa}.`, 'success');
        if (window.fetchPendingRequests) window.fetchPendingRequests(empresa);
        if (window.globalUsersMap.size > 0) window.fetchGlobalUsers();
      } catch (e) {
        alert('Error al aprobar el usuario.');
      }
      return;
    }
    try {
        const payload = {
            action: 'saveUser',
            email: email,
            nombre: nombre,
            estado: 'APROBADO',
            rol: 'MIEMBRO',
            empresa: empresa
        };

        const queryParams = new URLSearchParams(payload).toString();

        await fetch(`${ROLES_SCRIPT_URL}?${queryParams}`, {
            method: 'POST',
            mode: 'no-cors',
            body: JSON.stringify(payload)
        });

        alert(`${nombre} ha sido aprobado exitosamente como MIEMBRO de ${empresa}.`);
        
        // Refresh pending requests list
        if (window.fetchPendingRequests) window.fetchPendingRequests(empresa);
        // Refresh global users map if it was loaded
        if (window.globalUsersMap.size > 0) window.fetchGlobalUsers();

    } catch(e) {
        alert('Error al aprobar el usuario.');
    }
};

// ==========================================
// QUICK APPROVE: from the global users list
// ==========================================
window.quickApproveUser = async function(email, nombre, companyName = '') {
    if (window.NoraDriveStore) {
      const u = window.globalUsersMap.get(email);
      if (!u) return;
      let empresa = u.companyName && u.companyName !== 'Sin Empresa Asignada' ? u.companyName : '';
      if (!empresa) {
        empresa = prompt(`Asigna una empresa a ${nombre} para aprobar su acceso (deja en blanco para aprobar sin empresa):`, '');
        if (empresa === null) return;
        empresa = empresa.trim();
      }
      const rol = empresa ? (u.role === 'ADMINISTRADOR_EMPRESA' ? 'ADMINISTRADOR_EMPRESA' : 'MIEMBRO') : (u.role === 'INVITADO' ? 'INVITADO' : (u.role || 'INVITADO'));
      try {
        await window.NoraDriveStore.postAction({
          action: 'saveUser',
          email: email,
          nombre: u.name,
          rol: rol,
          empresa: empresa,
          especialidad: u.specialty || '',
          estado: 'APROBADO'
        });
        window.globalUsersMap.set(email, {
          ...u,
          role: rol,
          companyName: empresa || 'Sin Empresa Asignada',
          estado: 'APROBADO'
        });
        if (empresa && window._syncMemberIntoLocalEmpresas) {
          window._syncMemberIntoLocalEmpresas(email, u.name, rol, empresa, u.specialty || '');
        }
        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        showBanner(`✅ ${nombre} aprobado al instante${empresa ? ' en ' + empresa : ''}.`, 'success');
      } catch (e) {
        showBanner('❌ Error al aprobar el usuario.', 'error');
      }
      return;
    }
    const u = window.globalUsersMap.get(email);
    if (!u) return;

    // Ask for empresa if not assigned yet
    let empresa = u.companyName && u.companyName !== 'Sin Empresa Asignada' ? u.companyName : '';
    if (!empresa) {
        empresa = prompt(`Asigna una empresa a ${nombre} para aprobar su acceso (deja en blanco para aprobar sin empresa):`, '');
        if (empresa === null) return; // cancelled
        empresa = empresa.trim();
    }

    // Default approved role: MIEMBRO if empresa and not already specified as admin, else INVITADO
    const rol = empresa ? (u.role === 'ADMINISTRADOR_EMPRESA' ? 'ADMINISTRADOR_EMPRESA' : 'MIEMBRO') : (u.role === 'INVITADO' ? 'INVITADO' : (u.role || 'INVITADO'));

    try {
        const payload = {
            action: 'saveUser',
            email: email,
            nombre: u.name,
            rol: rol,
            empresa: empresa,
            especialidad: u.specialty || '',
            estado: 'APROBADO'
        };

        const queryParams = new URLSearchParams(payload).toString();

        await fetch(`${ROLES_SCRIPT_URL}?${queryParams}`, {
            method: 'POST',
            mode: 'no-cors',
            body: JSON.stringify(payload)
        });

        window.globalUsersMap.set(email, {
            ...u,
            role: rol,
            companyName: empresa || 'Sin Empresa Asignada',
            estado: 'APROBADO'
        });

        if (window.refreshGlobalUsersDatalist) window.refreshGlobalUsersDatalist();
        renderGlobalUsers();
        showBanner(`✅ ${nombre} aprobado correctamente${empresa ? ' en ' + empresa : ''}.`, 'success');
    } catch(e) {
        showBanner('❌ Error al aprobar el usuario.', 'error');
    }
};

// ==========================================
// MÓDULO: GESTIÓN GLOBAL DE PROYECTOS Y LICENCIAS (SUPER ADMINISTRADOR)
// ==========================================

let globalProjectStatusFilter = 'ALL';

window.setGlobalProjectStatusFilter = function(filter) {
    globalProjectStatusFilter = filter;
    ['all', 'suspended', 'grace', 'active', 'tester'].forEach(f => {
        const btn = document.getElementById('filter-btn-' + f);
        if (btn) {
            if (f.toUpperCase() === filter || (f === 'all' && filter === 'ALL') || (f === 'grace' && filter === 'GRACE_PERIOD')) {
                btn.className = 'px-2.5 py-1 rounded-lg bg-white shadow-sm font-black text-slate-900 transition-all';
            } else {
                btn.className = 'px-2.5 py-1 rounded-lg font-bold text-slate-500 hover:text-slate-800 transition-all';
            }
        }
    });
    renderGlobalProjects();
};

window.toggleGlobalProjectLicense = (companyId, projectSlug, checked) => {
    const config = window.companyConfigs[companyId];
    if (config && config.projects) {
        const p = config.projects.find(proj => proj.slug === projectSlug);
        if (p) {
            p.hasLicense = checked;
            showBanner(`Licencia de ${p.name} ${checked ? 'activada' : 'desactivada'}. Haz clic en 'Guardar Cambios' arriba para aplicar.`, 'info');
            renderGlobalProjects();
        }
    }
};

/**
 * Retira la condición de tester a un proyecto para que entre en cobro o suspensión según mora
 */
window.removeProjectTester = function(companyId, projectSlug) {
    const config = window.companyConfigs[companyId];
    if (!config || !config.projects) return;
    const p = config.projects.find(proj => proj.slug === projectSlug);
    if (!p) return;

    if (!confirm(`¿Deseas retirar la licencia de TESTER al proyecto "${p.name}"?\n\nEl proyecto pasará de inmediato a regirse por la fecha de corte y facturación normal, y si presenta mora superior a 5 días quedará suspendido.`)) {
        return;
    }

    p.isTester = false;
    p.tester = false;
    p.isTrial = false;
    delete p.customTrialExpiry;

    showBanner(`Licencia tester retirada de "${p.name}". Recuerda hacer clic en "Guardar Cambios" arriba a la derecha para sincronizar con Google Drive.`, 'success');
    renderGlobalProjects();
};

/**
 * Otorga o cambia la duración de la licencia tester en días (+7, +15, +30 o días personalizados)
 */
window.grantProjectTesterDays = async function(companyId, projectSlug, days) {
    const config = window.companyConfigs[companyId];
    if (!config || !config.projects) return;
    const p = config.projects.find(proj => proj.slug === projectSlug);
    if (!p) return;

    p.isTester = true;
    p.hasLicense = true;

    if (days === 0) {
        // Permanente (usar null para sobrescribir cualquier fecha previa en Drive)
        p.customTrialExpiry = null;
        showBanner(`Proyecto "${p.name}" marcado como TESTER PERMANENTE. Guardando en Drive...`, 'info');
    } else {
        // Calcular fecha base: si ya tiene expiry a futuro, sumar desde allí; si no, desde hoy
        let baseDate = new Date();
        if (p.customTrialExpiry) {
            const currentExp = new Date(p.customTrialExpiry);
            if (currentExp > baseDate) {
                baseDate = currentExp;
            }
        }
        const newExpiry = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);
        p.customTrialExpiry = newExpiry.toISOString();
        showBanner(`Licencia tester de "${p.name}" ampliada hasta el ${newExpiry.toLocaleDateString('es-CO')}. Guardando en Drive...`, 'info');
    }

    renderGlobalProjects();
    if (window.NoraDriveStore && typeof window.NoraDriveStore.saveJson === 'function') {
        try {
            const empObj = (window.empresas || []).find(e => e && e.id === companyId);
            const cfgFile = (empObj && empObj.configUrl) || `config-${companyId}.json`;
            await window.NoraDriveStore.saveJson(cfgFile, config, { companyId });
            showBanner(`✅ Licencia tester de "${p.name}" guardada en Google Drive.`, 'success');
        } catch (err) {
            console.error('Error guardando licencia tester:', err);
            showBanner(`❌ Error guardando licencia tester: ${err.message || err}`, 'error');
        }
    }
};

/**
 * Reduce los días de tester de un proyecto
 */
window.reduceProjectTesterDays = function(companyId, projectSlug, days) {
    const config = window.companyConfigs[companyId];
    if (!config || !config.projects) return;
    const p = config.projects.find(proj => proj.slug === projectSlug);
    if (!p) return;

    if (!p.customTrialExpiry) {
        // Si era permanente, fijar a partir de hoy
        const newExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        p.customTrialExpiry = newExpiry.toISOString();
        p.isTester = true;
        showBanner(`Tester permanente de "${p.name}" ajustado a 7 días (hasta ${newExpiry.toLocaleDateString('es-CO')}). Haz clic en "Guardar Cambios".`, 'info');
    } else {
        const currentExp = new Date(p.customTrialExpiry);
        const newExpiry = new Date(currentExp.getTime() - days * 24 * 60 * 60 * 1000);
        if (newExpiry <= new Date()) {
            // Ya venció
            p.customTrialExpiry = newExpiry.toISOString();
            showBanner(`Licencia tester reducida. El periodo de prueba ha expirado para "${p.name}". Haz clic en "Guardar Cambios".`, 'warning');
        } else {
            p.customTrialExpiry = newExpiry.toISOString();
            showBanner(`Licencia tester reducida en ${days} días (nueva fecha: ${newExpiry.toLocaleDateString('es-CO')}). Haz clic en "Guardar Cambios".`, 'info');
        }
    }

    renderGlobalProjects();
};

/**
 * Prompt para dar días de tester específicos
 */
window.promptProjectTester = function(companyId, projectSlug) {
    const opt = prompt(
        "OTORGAR LICENCIA TESTER A ESTE PROYECTO:\n\n" +
        "1 = 7 días de prueba\n" +
        "2 = 15 días de prueba\n" +
        "3 = 30 días de prueba\n" +
        "4 = Tester Permanente\n\n" +
        "Escribe 1, 2, 3 o 4 (o el número exacto de días):",
        "1"
    );
    if (!opt) return;
    const trim = opt.trim();
    if (trim === '1') grantProjectTesterDays(companyId, projectSlug, 7);
    else if (trim === '2') grantProjectTesterDays(companyId, projectSlug, 15);
    else if (trim === '3') grantProjectTesterDays(companyId, projectSlug, 30);
    else if (trim === '4') grantProjectTesterDays(companyId, projectSlug, 0);
    else {
        const num = parseInt(trim, 10);
        if (!isNaN(num) && num > 0) grantProjectTesterDays(companyId, projectSlug, num);
    }
};

// Bind search input once
let globalProjectSearchBound = false;

window.renderGlobalProjects = function() {
    const listEl = document.getElementById('global-projects-list');
    if (!listEl) return;

    if (!globalProjectSearchBound) {
        const searchInput = document.getElementById('global-project-search');
        if (searchInput) {
            searchInput.addEventListener('input', () => renderGlobalProjects());
            globalProjectSearchBound = true;
        }
    }

    const searchVal = (document.getElementById('global-project-search')?.value || '').toLowerCase().trim();

    let totalProjectsCount = 0;
    let activeLicensesCount = 0;
    let suspendedProjectsCount = 0;
    let testerProjectsCount = 0;

    // Build list of companies with their matching projects
    const activeCompanies = window.empresas.filter(e => !e.deleted);
    
    let html = '';

    activeCompanies.forEach((emp, empIdx) => {
        const config = window.companyConfigs[emp.id] || { projects: [] };
        const projects = config.projects || [];
        
        // Compute statistics for each project
        const evaluatedProjects = projects.map(p => {
            // Determine creation date
            let createdAtStr = 'N/D';
            let createdDate = null;
            if (p.createdAt) {
                const cd = new Date(p.createdAt);
                if (!isNaN(cd.getTime())) {
                    createdDate = cd;
                    createdAtStr = cd.toLocaleDateString('es-CO');
                }
            }
            if (!createdDate) {
                const match = String(p.slug || p.id || '').match(/(\d{10,13})/);
                if (match) {
                    const ts = parseInt(match[1], 10);
                    const cd = new Date(ts);
                    if (!isNaN(cd.getTime()) && cd.getFullYear() >= 2020 && cd.getFullYear() <= 2030) {
                        createdDate = cd;
                        createdAtStr = cd.toLocaleDateString('es-CO');
                    }
                }
            }

            // License Status from WompiModule
            const lic = window.WompiModule ? window.WompiModule.getProjectLicenseStatus(p, 3) : { status: 'ACTIVE', badgeText: 'Licencia Activa' };
            const isTester = Boolean(window.WompiModule && window.WompiModule.isTesterProject(p));

            // Suspension Date computation:
            let suspensionDateStr = 'Al día';
            let suspensionDetail = '';
            
            if (isTester) {
                if (p.customTrialExpiry) {
                    const te = new Date(p.customTrialExpiry);
                    suspensionDateStr = te.toLocaleDateString('es-CO');
                    const daysLeft = Math.ceil((te.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                    suspensionDetail = daysLeft >= 0 ? `(${daysLeft}d restantes)` : '(Vencido)';
                } else {
                    suspensionDateStr = 'Prueba Permanente';
                }
            } else if (p.hasLicense === false) {
                suspensionDateStr = 'Desactivado';
            } else if (lic.status === 'SUSPENDED' || lic.status === 'EXPIRED_PURGE') {
                // Suspended
                const overdue = lic.overdueDays || 6;
                const suspDate = new Date(Date.now() - (overdue - 5) * 24 * 60 * 60 * 1000);
                suspensionDateStr = `⛔ Suspendido ${suspDate.toLocaleDateString('es-CO')}`;
                suspensionDetail = `(${overdue}d mora)`;
            } else if (lic.status === 'GRACE_PERIOD') {
                const graceLeft = lic.graceDaysLeft || 1;
                const graceSusp = new Date(Date.now() + graceLeft * 24 * 60 * 60 * 1000);
                suspensionDateStr = `⚠️ Suspende: ${graceSusp.toLocaleDateString('es-CO')}`;
                suspensionDetail = `(${graceLeft}d de gracia)`;
            } else {
                suspensionDateStr = 'Próximo corte: Día 3';
                suspensionDetail = '(5d de gracia)';
            }

            return {
                ...p,
                createdAtStr,
                lic,
                isTester,
                suspensionDateStr,
                suspensionDetail
            };
        });

        // Filter projects by search and status filter
        const matchingProjects = evaluatedProjects.filter(p => {
            // Status filter
            if (globalProjectStatusFilter === 'SUSPENDED') {
                if (p.lic.status !== 'SUSPENDED' && p.lic.status !== 'EXPIRED_PURGE') return false;
            } else if (globalProjectStatusFilter === 'GRACE_PERIOD') {
                if (p.lic.status !== 'GRACE_PERIOD') return false;
            } else if (globalProjectStatusFilter === 'ACTIVE') {
                if (p.lic.status !== 'ACTIVE' || p.isTester || p.hasLicense === false) return false;
            } else if (globalProjectStatusFilter === 'TESTER') {
                if (!p.isTester) return false;
            }

            // Search filter
            if (!searchVal) return true;
            const nameMatch = (p.name || '').toLowerCase().includes(searchVal);
            const slugMatch = (p.slug || '').toLowerCase().includes(searchVal);
            const companyMatch = (emp.name || '').toLowerCase().includes(searchVal) || (emp.razonSocial || '').toLowerCase().includes(searchVal);
            const statusMatch = (p.lic.status || '').toLowerCase().includes(searchVal) || (p.lic.badgeText || '').toLowerCase().includes(searchVal);
            return nameMatch || slugMatch || companyMatch || statusMatch;
        });

        // Tally stats across ALL projects (not just filtered)
        totalProjectsCount += projects.length;
        evaluatedProjects.forEach(ep => {
            if (ep.isTester) testerProjectsCount++;
            else if (ep.lic.status === 'SUSPENDED' || ep.lic.status === 'EXPIRED_PURGE') suspendedProjectsCount++;
            else if (ep.hasLicense !== false) activeLicensesCount++;
        });

        if ((searchVal || globalProjectStatusFilter !== 'ALL') && matchingProjects.length === 0) {
            return; // Skip company if searching and no projects match
        }

        const companyLicensesCount = projects.filter(p => p.hasLicense !== false && !window.WompiModule?.isTesterProject(p)).length;
        const basePrice = 115600;
        const subtotal = companyLicensesCount * basePrice;
        const iva = subtotal * 0.19;
        const total = subtotal + iva;

        // Render company card
        html += `
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
            <!-- Header de la Empresa -->
            <div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-slate-200">
                <div class="flex items-center gap-3">
                    <img src="${emp.image || 'https://i.postimg.cc/02mTnnQv/21bd5ee9d2351270615280386caad1f3.jpg'}" class="w-10 h-10 rounded-xl object-cover border border-slate-200" onerror="this.src='https://i.postimg.cc/02mTnnQv/21bd5ee9d2351270615280386caad1f3.jpg'">
                    <div>
                        <h3 class="text-sm font-bold text-slate-800">${emp.razonSocial || emp.name || 'Sin Nombre'}</h3>
                        <p class="text-xs text-slate-500">ID: ${emp.id} &middot; Código: ${emp.code} &middot; Proyectos: ${projects.length}</p>
                    </div>
                </div>
                <div class="flex flex-wrap items-center gap-4 text-right">
                    <div class="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2 text-left md:text-right">
                        <div class="text-[10px] font-bold text-blue-700 uppercase tracking-wider">Facturación Mensual</div>
                        <div class="text-sm font-black text-blue-900">${total.toLocaleString('es-CO')} COP</div>
                        <div class="text-[9px] text-blue-600">Subtotal: ${subtotal.toLocaleString('es-CO')} + IVA (19%): ${iva.toLocaleString('es-CO')}</div>
                    </div>
                    <button onclick="switchGlobalView('empresas'); selectEmpresa(${empIdx});" class="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-sm transition-all flex items-center gap-1">
                        <span class="material-symbols-outlined text-sm">edit</span> Ficha Empresa
                    </button>
                </div>
            </div>

            <!-- Listado de Proyectos de esta Empresa -->
            <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                    <thead>
                        <tr class="text-slate-400 font-bold uppercase tracking-wider border-b border-slate-200 text-[10px]">
                            <th class="pb-2.5 pl-2">Proyecto & Creación</th>
                            <th class="pb-2.5">Estado Op.</th>
                            <th class="pb-2.5">Estado Licencia / Pago</th>
                            <th class="pb-2.5">Corte / Suspensión</th>
                            <th class="pb-2.5 text-center">Control Tester</th>
                            <th class="pb-2.5 text-center">Lic. Activa</th>
                            <th class="pb-2.5 text-right pr-2">Costo (COP)</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        ${matchingProjects.map(p => {
                            const licensed = p.hasLicense !== false;
                            const isTester = p.isTester;
                            const projectPrice = (licensed && !isTester) ? 115600 : 0;
                            const isSusp = p.lic.status === 'SUSPENDED' || p.lic.status === 'EXPIRED_PURGE';
                            const isGrace = p.lic.status === 'GRACE_PERIOD';

                            return `
                            <tr class="hover:bg-white/80 transition-colors ${isSusp ? 'bg-rose-50/40' : ''}">
                                <!-- Nombre y Fecha Creación -->
                                <td class="py-3 pl-2">
                                    <div class="font-bold text-slate-800 text-xs">${p.name || 'Sin Nombre'}</div>
                                    <div class="font-mono text-[9px] text-slate-400">${p.slug}</div>
                                    <div class="text-[9px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
                                        <span class="material-symbols-outlined text-[11px] text-slate-400">calendar_today</span>
                                        Creado: <strong>${p.createdAtStr}</strong>
                                    </div>
                                </td>

                                <!-- Estado Operativo -->
                                <td class="py-3">
                                    <span class="px-2 py-0.5 rounded font-bold uppercase text-[9px] tracking-wider ${p.status === 'Activo' ? 'bg-emerald-100 text-emerald-700' : p.status === 'Cerrado' ? 'bg-rose-100 text-rose-700' : 'bg-slate-200 text-slate-700'}">${p.status || 'Activo'}</span>
                                </td>

                                <!-- Estado Licencia / Pago -->
                                <td class="py-3">
                                    ${isTester ? `
                                        <div class="inline-flex flex-col gap-0.5">
                                            <span class="px-2 py-0.5 rounded-full font-extrabold text-[9px] bg-purple-100 text-purple-800 border border-purple-300 flex items-center gap-1 w-max">
                                                <span class="material-symbols-outlined text-xs">card_giftcard</span> TESTER / PRUEBA
                                            </span>
                                            <span class="text-[9px] text-purple-700 font-medium pl-1">${p.suspensionDetail || 'Acceso Libre'}</span>
                                        </div>
                                    ` : !licensed ? `
                                        <span class="px-2 py-0.5 rounded-full font-bold text-[9px] bg-slate-200 text-slate-600">DESACTIVADO</span>
                                    ` : isSusp ? `
                                        <div class="inline-flex flex-col gap-0.5">
                                            <span class="px-2 py-0.5 rounded-full font-extrabold text-[9px] bg-rose-100 text-rose-800 border border-rose-400 flex items-center gap-1 animate-pulse w-max">
                                                <span class="material-symbols-outlined text-xs">block</span> SUSPENDIDO
                                            </span>
                                            <span class="text-[9px] text-rose-700 font-bold pl-1">Sin pago ${p.suspensionDetail}</span>
                                        </div>
                                    ` : isGrace ? `
                                        <div class="inline-flex flex-col gap-0.5">
                                            <span class="px-2 py-0.5 rounded-full font-extrabold text-[9px] bg-amber-100 text-amber-900 border border-amber-400 flex items-center gap-1 w-max">
                                                <span class="material-symbols-outlined text-xs">timer</span> EN GRACIA
                                            </span>
                                            <span class="text-[9px] text-amber-700 font-semibold pl-1">${p.suspensionDetail}</span>
                                        </div>
                                    ` : `
                                        <span class="px-2 py-0.5 rounded-full font-bold text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1 w-max">
                                            <span class="material-symbols-outlined text-xs">check_circle</span> AL DÍA / ACTIVO
                                        </span>
                                    `}
                                </td>

                                <!-- Fecha Corte y Fecha Suspensión -->
                                <td class="py-3">
                                    <div class="text-[10px] font-bold text-slate-700">${p.suspensionDateStr}</div>
                                    ${p.suspensionDetail && !isTester && !isSusp ? `<div class="text-[9px] text-slate-400">${p.suspensionDetail}</div>` : ''}
                                </td>

                                <!-- Control Tester (Retirar / Reducir / Ampliar) -->
                                <td class="py-3 text-center">
                                    ${isTester ? `
                                        <div class="inline-flex items-center gap-1 bg-white p-1 rounded-xl border border-purple-200 shadow-sm">
                                            <button title="Ampliar 7 días" onclick="grantProjectTesterDays('${emp.id}', '${p.slug}', 7)" class="px-1.5 py-0.5 text-[9px] font-black bg-purple-50 text-purple-700 hover:bg-purple-100 rounded transition-all">+7d</button>
                                            <button title="Ampliar 15 días" onclick="grantProjectTesterDays('${emp.id}', '${p.slug}', 15)" class="px-1.5 py-0.5 text-[9px] font-black bg-purple-50 text-purple-700 hover:bg-purple-100 rounded transition-all">+15d</button>
                                            <button title="Ampliar 30 días" onclick="grantProjectTesterDays('${emp.id}', '${p.slug}', 30)" class="px-1.5 py-0.5 text-[9px] font-black bg-purple-50 text-purple-700 hover:bg-purple-100 rounded transition-all">+30d</button>
                                            <button title="Reducir 7 días" onclick="reduceProjectTesterDays('${emp.id}', '${p.slug}', 7)" class="px-1.5 py-0.5 text-[9px] font-black bg-slate-100 text-slate-700 hover:bg-slate-200 rounded transition-all">-7d</button>
                                            <button title="Retirar tester inmediatamente (pasa a cobro/suspensión)" onclick="removeProjectTester('${emp.id}', '${p.slug}')" class="px-2 py-0.5 text-[9px] font-black bg-rose-600 hover:bg-rose-700 text-white rounded transition-all flex items-center gap-0.5 shadow-sm">
                                                <span class="material-symbols-outlined text-[10px]">close</span> Retirar
                                            </button>
                                        </div>
                                    ` : `
                                        <button onclick="promptProjectTester('${emp.id}', '${p.slug}')" class="px-2.5 py-1 text-[10px] font-bold bg-white border border-slate-200 text-purple-700 hover:bg-purple-50 rounded-xl transition-all shadow-sm flex items-center gap-1 mx-auto">
                                            <span class="material-symbols-outlined text-xs">card_giftcard</span> + Dar Tester
                                        </button>
                                    `}
                                </td>

                                <!-- Licencia Activa -->
                                <td class="py-3 text-center">
                                    <input type="checkbox" class="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer h-4 w-4" ${licensed ? 'checked' : ''} onchange="toggleGlobalProjectLicense('${emp.id}', '${p.slug}', this.checked)">
                                </td>

                                <!-- Costo -->
                                <td class="py-3 text-right pr-2 font-bold text-slate-800">
                                    ${projectPrice > 0 ? `$137.564 <span class="text-[9px] text-slate-400 font-normal">($115.600 + IVA)</span>` : '$0'}
                                </td>
                            </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
        `;
    });

    if (!html) {
        html = `
        <div class="text-center py-12 text-slate-500 flex flex-col items-center justify-center">
            <span class="material-symbols-outlined text-4xl mb-2 text-slate-300">search_off</span>
            <p class="font-semibold">No se encontraron proyectos con el criterio seleccionado</p>
            <p class="text-xs text-slate-400">Intenta cambiar el filtro de estado o el término de búsqueda.</p>
        </div>
        `;
    }

    listEl.innerHTML = html;

    // Update global KPI stats
    const totalProjectsEl = document.getElementById('stat-total-projects');
    const activeLicensesEl = document.getElementById('stat-active-licenses');
    const suspendedProjectsEl = document.getElementById('stat-suspended-projects');
    const testerProjectsEl = document.getElementById('stat-tester-projects');
    const totalBillingEl = document.getElementById('stat-total-billing');

    const totalBillingBase = activeLicensesCount * 115600;
    const totalBillingIva = totalBillingBase * 0.19;
    const totalBillingTotal = totalBillingBase + totalBillingIva;

    if (totalProjectsEl) totalProjectsEl.textContent = totalProjectsCount;
    if (activeLicensesEl) activeLicensesEl.textContent = activeLicensesCount;
    if (suspendedProjectsEl) suspendedProjectsEl.textContent = suspendedProjectsCount;
    if (testerProjectsEl) testerProjectsEl.textContent = testerProjectsCount;
    if (totalBillingEl) {
        totalBillingEl.innerHTML = `
          <div>${totalBillingTotal.toLocaleString('es-CO')} COP</div>
          <div class="text-[9px] text-slate-400 font-normal mt-0.5">Subtotal: ${totalBillingBase.toLocaleString('es-CO')} + IVA (19%)</div>
        `;
    }
};

window.switchGlobalView = function(viewName) {
    const empresasView = document.getElementById('empresas-view');
    const usuariosView = document.getElementById('usuarios-view');
    const proyectosView = document.getElementById('proyectos-view');
    const noraAiView = document.getElementById('nora-ai-view');
    const trafficView = document.getElementById('traffic-view');

    const tabEmpresas = document.getElementById('tab-empresas');
    const tabUsuarios = document.getElementById('tab-usuarios');
    const tabProyectos = document.getElementById('tab-proyectos-global');
    const tabNoraAi = document.getElementById('tab-nora-ai');
    const tabTraffic = document.getElementById('tab-traffic');

    // Hide all views
    if(empresasView) empresasView.classList.add('hidden');
    if(usuariosView) { usuariosView.classList.add('hidden'); }
    if(proyectosView) proyectosView.classList.add('hidden');
    if(noraAiView) noraAiView.classList.add('hidden');
    if(trafficView) trafficView.classList.add('hidden');

    const defaultBtnClass = "px-5 py-2 rounded-lg text-sm font-bold text-slate-500 hover:text-slate-700 transition-all flex items-center gap-2";
    const activeBtnClass = "px-5 py-2 rounded-lg text-sm font-bold bg-white text-slate-800 shadow-sm transition-all flex items-center gap-2";

    [tabEmpresas, tabUsuarios, tabProyectos, tabNoraAi, tabTraffic].forEach(btn => {
        if(btn) btn.className = defaultBtnClass;
    });

    if (viewName === 'empresas') {
        if(empresasView) empresasView.classList.remove('hidden');
        if(tabEmpresas) tabEmpresas.className = activeBtnClass;
    } else if (viewName === 'usuarios') {
        if(usuariosView) {
            usuariosView.classList.remove('hidden');
            usuariosView.classList.add('flex');
        }
        if(tabUsuarios) tabUsuarios.className = activeBtnClass;
        if(window.fetchGlobalUsers) window.fetchGlobalUsers();
    } else if (viewName === 'proyectos') {
        if(proyectosView) {
            proyectosView.classList.remove('hidden');
            proyectosView.classList.add('flex');
        }
        if(tabProyectos) tabProyectos.className = activeBtnClass;
        if(window.renderGlobalProjects) window.renderGlobalProjects();
    } else if (viewName === 'nora-ai') {
        if(noraAiView) {
            noraAiView.classList.remove('hidden');
            noraAiView.classList.add('flex');
        }
        if(tabNoraAi) tabNoraAi.className = activeBtnClass;
        if(window.initNoraAITrainingModule) window.initNoraAITrainingModule();
    } else if (viewName === 'traffic') {
        if(trafficView) {
            trafficView.classList.remove('hidden');
            trafficView.classList.add('flex');
        }
        if(tabTraffic) tabTraffic.className = activeBtnClass;
        if(window.renderTrafficModule) window.renderTrafficModule();
    }
};

const DEFAULT_NORA_SYNONYMS = [
    { term: 'columnas, columnas de concreto, colum, pilares', ifcCategory: 'IfcColumn' },
    { term: 'pisos, losas, placas, forjados, fundaciones', ifcCategory: 'IfcSlab' },
    { term: 'muros, paredes, cerramientos, muros de contención', ifcCategory: 'IfcWall' },
    { term: 'vigas, trabes, dinteles, correas', ifcCategory: 'IfcBeam' },
    { term: 'puertas, portones, accesos', ifcCategory: 'IfcDoor' },
    { term: 'ventanas, ventanales, tragaluces', ifcCategory: 'IfcWindow' },
    { term: 'pilotes, pilotaje, zapatas, cimentaciones profundas', ifcCategory: 'IfcFooting' },
    { term: 'cubiertas, techos, tejas', ifcCategory: 'IfcRoof' }
];

const DEFAULT_NORA_VERB_ACTIONS = [
    { verbs: 'ocultar, apagar, esconder, quitar, invisible', action: 'hide' },
    { verbs: 'aislar, dejar solo, solo ver, enfocar, aisla, ver solo', action: 'isolate' },
    { verbs: 'llevarme a, hacer zoom a, volar a, centrar, enfoca', action: 'flyTo' },
    { verbs: 'resaltar en rojo, colorear, pintar, resalta', action: 'colorize' },
    { verbs: 'cuantos, cuantas, volumen, cantidad, metros cubicos, cubicaje', action: 'quantities' },
    { verbs: 'restablecer, mostrar todo, limpiar, resetea, vista completa', action: 'show_all' }
];

const DEFAULT_TS_BRAIN_CODE_TEMPLATE = `/**
 * Extensión de Código TypeScript / JS para el Cerebro de nora AI
 * 
 * @param query string - La consulta del usuario en lenguaje natural
 * @param result object - El resultado parseado determinísticamente
 * @returns object - El objeto 'result' transformado o enriquecido
 */
function noraBrainCustomPipeline(query: string, result: any) {
    const lower = query.toLowerCase();

    // 1. Regla TS: Marcar Prioridad Alta si incluye palabras críticas
    if (lower.includes('urgente') || lower.includes('crítico') || lower.includes('alerta')) {
        result.parsedJSON.priority = 'CRITICAL';
        result.parsedJSON.message = '🚨 [REGLA TS: ATENCIÓN REQUERIDA] ' + result.parsedJSON.message;
    }

    // 2. Regla TS: Enriquecer categoría de fontanería/sanitario
    if (lower.includes('hidrosanitario') || lower.includes('tubos') || lower.includes('tubería')) {
        if (!result.categoriesMatched.includes('IfcPipeSegment')) {
            result.categoriesMatched.push('IfcPipeSegment');
            result.parsedJSON.categories.push('IfcPipeSegment');
        }
    }

    return result;
}`;

window.initNoraAITrainingModule = function() {
    let rawRules = localStorage.getItem('NORA_TRAINING_RULES');
    let data = { synonyms: DEFAULT_NORA_SYNONYMS, customPrompt: '', apiKey: localStorage.getItem('NORA_GEMINI_KEY') || '' };
    if (rawRules) {
        try { data = { ...data, ...JSON.parse(rawRules) }; } catch(e) {}
    }

    let rawVerbs = localStorage.getItem('NORA_VERB_ACTIONS');
    let verbData = DEFAULT_NORA_VERB_ACTIONS;
    if (rawVerbs) {
        try { verbData = JSON.parse(rawVerbs); } catch(e) {}
    }

    let rawSchema = localStorage.getItem('NORA_LEVEL_SCHEMA');
    const schemaText = rawSchema || "piso 1, primer nivel -> NIVEL +0.00\npiso 2, segundo nivel -> NIVEL +3.20\npiso 3, tercer nivel -> NIVEL +6.40\ntecho, cubierta, terraza -> CUBIERTA";

    let rawTSCode = localStorage.getItem('NORA_CUSTOM_TS_CODE');
    const tsCode = rawTSCode !== null ? rawTSCode : DEFAULT_TS_BRAIN_CODE_TEMPLATE;

    // Populate Key
    const keyInput = document.getElementById('nora-gemini-key-input');
    if (keyInput) keyInput.value = data.apiKey || '';

    // Populate Prompt
    const promptText = document.getElementById('nora-custom-prompt-text');
    if (promptText) promptText.value = data.customPrompt || '';

    // Populate Level Schema
    const levelText = document.getElementById('nora-level-schema-text');
    if (levelText) levelText.value = schemaText;

    // Populate TS Code Editor
    const tsTextarea = document.getElementById('nora-custom-ts-code');
    if (tsTextarea) tsTextarea.value = tsCode;

    // Populate Tables
    renderSynonymTable(data.synonyms);
    renderVerbsTable(verbData);

    updateRulesKPI(data.synonyms.length, verbData.length);
    window.testCustomTSCodeSyntax();
};

function renderSynonymTable(synonyms) {
    const tbody = document.getElementById('synonyms-tbody');
    if (!tbody) return;
    tbody.innerHTML = synonyms.map((s, idx) => `
        <tr class="hover:bg-slate-50 transition-colors">
            <td class="py-2 px-3">
                <input type="text" class="w-full text-xs border border-slate-200 rounded p-1 font-sans" value="${s.term}" data-idx="${idx}" data-field="term" placeholder="ej: pilotes, cimentación">
            </td>
            <td class="py-2 px-3">
                <select class="w-full text-xs border border-slate-200 rounded p-1 font-mono font-bold text-slate-700" data-idx="${idx}" data-field="ifcCategory">
                    <option value="IfcColumn" ${s.ifcCategory==='IfcColumn'?'selected':''}>IfcColumn (Columnas / Pilotes)</option>
                    <option value="IfcSlab" ${s.ifcCategory==='IfcSlab'?'selected':''}>IfcSlab (Losas / Pisos / Placas)</option>
                    <option value="IfcWall" ${s.ifcCategory==='IfcWall'?'selected':''}>IfcWall (Muros / Paredes)</option>
                    <option value="IfcBeam" ${s.ifcCategory==='IfcBeam'?'selected':''}>IfcBeam (Vigas / Dinteles)</option>
                    <option value="IfcDoor" ${s.ifcCategory==='IfcDoor'?'selected':''}>IfcDoor (Puertas)</option>
                    <option value="IfcWindow" ${s.ifcCategory==='IfcWindow'?'selected':''}>IfcWindow (Ventanas)</option>
                    <option value="IfcFooting" ${s.ifcCategory==='IfcFooting'?'selected':''}>IfcFooting (Zapatas / Pilotes)</option>
                    <option value="IfcRoof" ${s.ifcCategory==='IfcRoof'?'selected':''}>IfcRoof (Cubiertas)</option>
                    <option value="IfcMember" ${s.ifcCategory==='IfcMember'?'selected':''}>IfcMember (Elementos Estructurales)</option>
                    <option value="IfcCovering" ${s.ifcCategory==='IfcCovering'?'selected':''}>IfcCovering (Acabados / Revestimientos)</option>
                </select>
            </td>
            <td class="py-2 px-3 text-right">
                <button onclick="deleteSynonymRow(${idx})" class="text-slate-400 hover:text-rose-600 transition-colors p-1" title="Eliminar mapeo">
                    <span class="material-symbols-outlined text-base">delete</span>
                </button>
            </td>
        </tr>
    `).join('');
}

function renderVerbsTable(verbs) {
    const tbody = document.getElementById('verbs-tbody');
    if (!tbody) return;
    tbody.innerHTML = verbs.map((v, idx) => `
        <tr class="hover:bg-slate-50 transition-colors">
            <td class="py-2 px-3">
                <input type="text" class="w-full text-xs border border-slate-200 rounded p-1 font-sans" value="${v.verbs}" data-idx="${idx}" data-field="verbs" placeholder="ej: apagar, esconder">
            </td>
            <td class="py-2 px-3">
                <select class="w-full text-xs border border-slate-200 rounded p-1 font-mono font-bold text-slate-700" data-idx="${idx}" data-field="action">
                    <option value="hide" ${v.action==='hide'?'selected':''}>hide (Ocultar elementos)</option>
                    <option value="isolate" ${v.action==='isolate'?'selected':''}>isolate (Aislar / Ver solo)</option>
                    <option value="flyTo" ${v.action==='flyTo'?'selected':''}>flyTo (Hacer zoom / Centrar)</option>
                    <option value="colorize" ${v.action==='colorize'?'selected':''}>colorize (Colorear / Resaltar)</option>
                    <option value="quantities" ${v.action==='quantities'?'selected':''}>quantities (Consultar volumen/cantidades)</option>
                    <option value="show_all" ${v.action==='show_all'?'selected':''}>show_all (Restablecer vista completa)</option>
                </select>
            </td>
            <td class="py-2 px-3 text-right">
                <button onclick="deleteVerbRow(${idx})" class="text-slate-400 hover:text-rose-600 transition-colors p-1" title="Eliminar verbo">
                    <span class="material-symbols-outlined text-base">delete</span>
                </button>
            </td>
        </tr>
    `).join('');
}

window.addSynonymRow = function() {
    const tbody = document.getElementById('synonyms-tbody');
    if (!tbody) return;
    const tr = document.createElement('tr');
    const idx = tbody.children.length;
    tr.className = "hover:bg-slate-50 transition-colors";
    tr.innerHTML = `
        <td class="py-2 px-3">
            <input type="text" class="w-full text-xs border border-slate-200 rounded p-1 font-sans" value="" data-idx="${idx}" data-field="term" placeholder="ej: zócalos, pasamanos">
        </td>
        <td class="py-2 px-3">
            <select class="w-full text-xs border border-slate-200 rounded p-1 font-mono font-bold text-slate-700" data-idx="${idx}" data-field="ifcCategory">
                <option value="IfcColumn">IfcColumn (Columnas / Pilotes)</option>
                <option value="IfcSlab">IfcSlab (Losas / Pisos / Placas)</option>
                <option value="IfcWall">IfcWall (Muros / Paredes)</option>
                <option value="IfcBeam">IfcBeam (Vigas / Dinteles)</option>
                <option value="IfcDoor">IfcDoor (Puertas)</option>
                <option value="IfcWindow">IfcWindow (Ventanas)</option>
                <option value="IfcFooting">IfcFooting (Zapatas / Pilotes)</option>
                <option value="IfcRoof">IfcRoof (Cubiertas)</option>
            </select>
        </td>
        <td class="py-2 px-3 text-right">
            <button onclick="this.closest('tr').remove()" class="text-slate-400 hover:text-rose-600 transition-colors p-1">
                <span class="material-symbols-outlined text-base">delete</span>
            </button>
        </td>
    `;
    tbody.appendChild(tr);
};

window.deleteSynonymRow = function(idx) {
    const tbody = document.getElementById('synonyms-tbody');
    if (tbody && tbody.children[idx]) {
        tbody.children[idx].remove();
    }
};

window.addVerbRow = function() {
    const tbody = document.getElementById('verbs-tbody');
    if (!tbody) return;
    const tr = document.createElement('tr');
    const idx = tbody.children.length;
    tr.className = "hover:bg-slate-50 transition-colors";
    tr.innerHTML = `
        <td class="py-2 px-3">
            <input type="text" class="w-full text-xs border border-slate-200 rounded p-1 font-sans" value="" data-idx="${idx}" data-field="verbs" placeholder="ej: apagar, esconder">
        </td>
        <td class="py-2 px-3">
            <select class="w-full text-xs border border-slate-200 rounded p-1 font-mono font-bold text-slate-700" data-idx="${idx}" data-field="action">
                <option value="hide">hide (Ocultar elementos)</option>
                <option value="isolate">isolate (Aislar / Ver solo)</option>
                <option value="flyTo">flyTo (Hacer zoom / Centrar)</option>
                <option value="colorize">colorize (Colorear / Resaltar)</option>
                <option value="quantities">quantities (Consultar volumen/cantidades)</option>
                <option value="show_all">show_all (Restablecer vista completa)</option>
            </select>
        </td>
        <td class="py-2 px-3 text-right">
            <button onclick="this.closest('tr').remove()" class="text-slate-400 hover:text-rose-600 transition-colors p-1">
                <span class="material-symbols-outlined text-base">delete</span>
            </button>
        </td>
    `;
    tbody.appendChild(tr);
};

window.deleteVerbRow = function(idx) {
    const tbody = document.getElementById('verbs-tbody');
    if (tbody && tbody.children[idx]) {
        tbody.children[idx].remove();
    }
};

window.loadDefaultSynonyms = function() {
    renderSynonymTable(DEFAULT_NORA_SYNONYMS);
};

window.loadDefaultVerbs = function() {
    renderVerbsTable(DEFAULT_NORA_VERB_ACTIONS);
};

window.insertVariableIntoPrompt = function(varName) {
    const promptText = document.getElementById('nora-custom-prompt-text');
    if (promptText) {
        promptText.value += (promptText.value ? '\n' : '') + `Contexto dinámico: ${varName}`;
        promptText.focus();
    }
};

function stripTypeScriptTypes(tsCode) {
    if (!tsCode) return '';
    let js = tsCode;

    // 1. Remove export interface / type / enum declarations
    js = js.replace(/export\s+(interface|type|enum)\s+[\s\S]*?}/g, '');
    js = js.replace(/(interface|type)\s+[A-Za-z0-9_]+\s*=?\s*[\s\S]*?(};|;|\n(?=[a-zA-Z]))/g, '');

    // 2. Remove function return type annotations, e.g. ): any { or ): { primary: string, candidates: string[] } {
    js = js.replace(/\)\s*:\s*([A-Za-z0-9_<>\[\]\{\}\s|&]+|\{[\s\S]*?\})\s*\{/g, ') {');

    // 3. Remove parameter type annotations in function signatures: (query: string, result: any)
    js = js.replace(/(\b[A-Za-z0-9_]+)\s*:\s*(string|any|boolean|number|void|never|object|unknown|string\[\]|any\[\]|number\[\]|keyof\s+typeof\s+[A-Za-z0-9_]+|[A-Za-z0-9_<>\[\]|&\s]+)(?=[,\)\s=])/g, '$1');

    // 4. Remove variable type annotations: const x: string[] = ..., let y: string | null = ...
    js = js.replace(/(\b(?:const|let|var)\s+[A-Za-z0-9_]+)\s*:\s*(string|any|boolean|number|object|unknown|string\[\]|any\[\]|number\[\]|[A-Za-z0-9_<>\[\]|&\s]+)(?=\s*=)/g, '$1');

    // 5. Remove 'as Type' assertions
    js = js.replace(/\s+as\s+[A-Za-z0-9_<>\[\]]+/g, '');

    return js;
}

window.copyNoraTSCode = function() {
    const textarea = document.getElementById('nora-custom-ts-code');
    if (!textarea || !textarea.value.trim()) {
        alert('No hay código en el editor para copiar.');
        return;
    }
    navigator.clipboard.writeText(textarea.value).then(() => {
        alert('📋 Código TypeScript copiado al portapapeles exitosamente.');
    }).catch(() => {
        textarea.select();
        document.execCommand('copy');
        alert('📋 Código TypeScript copiado al portapapeles.');
    });
};

window.clearNoraTSCode = function() {
    if (confirm('⚠️ ¿Estás seguro de que deseas borrar todo el código TypeScript del Cerebro? Esta acción dejará el hook vacío y no se puede deshacer.')) {
        const textarea = document.getElementById('nora-custom-ts-code');
        if (textarea) {
            textarea.value = '';
            window.testCustomTSCodeSyntax();
        }
    }
};

window.testCustomTSCodeSyntax = function() {
    const tsCode = (document.getElementById('nora-custom-ts-code')?.value || '').trim();
    const statusEl = document.getElementById('nora-ts-syntax-status');
    const statusKpi = document.getElementById('nora-ai-ts-status');

    if (!tsCode) {
        if (statusEl) {
            statusEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200';
            statusEl.textContent = '🟡 Vacío (Sin Hook)';
        }
        if (statusKpi) statusKpi.textContent = 'Sin Hook';
        return true;
    }

    try {
        const cleanJS = stripTypeScriptTypes(tsCode);
        new Function('query', 'result', `${cleanJS}\n return noraBrainCustomPipeline(query, result);`);

        if (statusEl) {
            statusEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
            statusEl.textContent = '🟢 Sintaxis Válida / Transpilador Activo';
        }
        if (statusKpi) statusKpi.textContent = 'Hook Habilitado';
        return true;
    } catch(err) {
        if (statusEl) {
            statusEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200';
            statusEl.textContent = `🔴 Error Sintaxis: ${err.message}`;
        }
        if (statusKpi) statusKpi.textContent = 'Error Sintaxis';
        return false;
    }
};

window.resetDefaultTSCodeTemplate = function() {
    const textarea = document.getElementById('nora-custom-ts-code');
    if (textarea) {
        textarea.value = DEFAULT_TS_BRAIN_CODE_TEMPLATE;
        window.testCustomTSCodeSyntax();
    }
};

window.saveNoraAITrainingRules = function() {
    // 1. Synonyms
    const synonymsTbody = document.getElementById('synonyms-tbody');
    const synonyms = [];
    if (synonymsTbody) {
        synonymsTbody.querySelectorAll('tr').forEach(r => {
            const termInput = r.querySelector('[data-field="term"]');
            const catSelect = r.querySelector('[data-field="ifcCategory"]');
            if (termInput && catSelect && termInput.value.trim() !== '') {
                synonyms.push({ term: termInput.value.trim(), ifcCategory: catSelect.value });
            }
        });
    }

    // 2. Verbs
    const verbsTbody = document.getElementById('verbs-tbody');
    const verbs = [];
    if (verbsTbody) {
        verbsTbody.querySelectorAll('tr').forEach(r => {
            const verbsInput = r.querySelector('[data-field="verbs"]');
            const actionSelect = r.querySelector('[data-field="action"]');
            if (verbsInput && actionSelect && verbsInput.value.trim() !== '') {
                verbs.push({ verbs: verbsInput.value.trim(), action: actionSelect.value });
            }
        });
    }

    const customPrompt = (document.getElementById('nora-custom-prompt-text')?.value || '').trim();
    const levelSchema = (document.getElementById('nora-level-schema-text')?.value || '').trim();
    const apiKey = (document.getElementById('nora-gemini-key-input')?.value || '').trim();
    const customTSCode = (document.getElementById('nora-custom-ts-code')?.value || '').trim();

    const rules = { synonyms, customPrompt, apiKey };
    localStorage.setItem('NORA_TRAINING_RULES', JSON.stringify(rules));
    localStorage.setItem('NORA_VERB_ACTIONS', JSON.stringify(verbs));
    localStorage.setItem('NORA_LEVEL_SCHEMA', levelSchema);
    localStorage.setItem('NORA_CUSTOM_TS_CODE', customTSCode);
    if (apiKey) localStorage.setItem('NORA_GEMINI_KEY', apiKey);

    updateRulesKPI(synonyms.length, verbs.length);
    window.testCustomTSCodeSyntax();
    alert('✅ Reglas de entrenamiento, mapeo de verbos, esquema RAG y Código TypeScript del Cerebro guardados exitosamente.');
};

function updateRulesKPI(synCount, verbCount) {
    const rulesKpi = document.getElementById('nora-ai-rules-count');
    const verbsKpi = document.getElementById('nora-ai-verbs-count');
    if (rulesKpi) rulesKpi.textContent = `${synCount} Entidades`;
    if (verbsKpi) verbsKpi.textContent = `${verbCount} Métodos`;
}

window.testGeminiKeyInAdmin = async function() {
    const key = document.getElementById('nora-gemini-key-input')?.value?.trim();
    if (!key) {
        alert('Ingresa una API Key para probar la conexión.');
        return;
    }

    const testBtn = document.querySelector('button[onclick="testGeminiKeyInAdmin()"]');
    if (testBtn) {
        testBtn.disabled = true;
        testBtn.innerHTML = `<span class="material-symbols-outlined text-sm animate-spin">sync</span> Probando...`;
    }

    const modelsToTry = ['gemini-1.5-flash', 'gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-2.5-flash'];
    let lastErrorDetails = '';
    let successModel = null;

    for (const modelName of modelsToTry) {
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${key}`;
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ contents: [{ parts: [{ text: 'Hola, prueba de conexion' }] }] })
            });

            if (res.ok) {
                successModel = modelName;
                break;
            } else {
                let errJson = {};
                try { errJson = await res.json(); } catch(e) {}
                const errMsg = errJson?.error?.message || `HTTP ${res.status}`;
                lastErrorDetails = `[Modelo ${modelName}]: ${errMsg}`;
                console.warn(`[Gemini Test ${modelName}] Error ${res.status}:`, errJson);
            }
        } catch(e) {
            lastErrorDetails = e.message || 'Error de red';
        }
    }

    if (testBtn) {
        testBtn.disabled = false;
        testBtn.innerHTML = `<span class="material-symbols-outlined text-sm">bolt</span> Probar`;
    }

    if (successModel) {
        alert(`🎉 Conexión exitosa con Google Gemini (${successModel})!\n\nTu API Key es válida y está lista para usarse.`);
    } else {
        let hint = '';
        if (lastErrorDetails.includes('API key not valid') || lastErrorDetails.includes('API_KEY_INVALID')) {
            hint = '\n\n👉 Causa probable: La API Key ingresada no existe o está mal copiada. Genera una clave válida en https://aistudio.google.com/';
        } else if (lastErrorDetails.includes('404')) {
            hint = '\n\n👉 Causa probable: El nombre del modelo o la API no están activos en tu proyecto de Google AI Studio.';
        } else if (lastErrorDetails.includes('quota') || lastErrorDetails.includes('429')) {
            hint = '\n\n👉 Causa probable: Límite de cuota excedido temporalmente en tu cuenta de Gemini.';
        }
        alert(`⚠️ No se pudo conectar con Gemini.\nDetalle: ${lastErrorDetails}${hint}`);
    }
};

window.parseNoraCommand = function(query) {
    const lower = query.toLowerCase();

    // 1. Match Verb Actions
    let rawVerbs = localStorage.getItem('NORA_VERB_ACTIONS');
    let verbRules = DEFAULT_NORA_VERB_ACTIONS;
    if (rawVerbs) {
        try { verbRules = JSON.parse(rawVerbs); } catch(e) {}
    }

    let detectedAction = 'none';
    for (const rule of verbRules) {
        const verbs = rule.verbs.split(',').map(v => v.trim().toLowerCase());
        if (verbs.some(v => v && lower.includes(v))) {
            detectedAction = rule.action;
            break;
        }
    }

    // Heuristic fallbacks for verb
    if (detectedAction === 'none') {
        if (lower.includes('aisl') || lower.includes('ver solo') || lower.includes('deja solo')) detectedAction = 'isolate';
        else if (lower.includes('ocult') || lower.includes('apaga') || lower.includes('escond')) detectedAction = 'hide';
        else if (lower.includes('vuela') || lower.includes('centra') || lower.includes('zoom')) detectedAction = 'flyTo';
        else if (lower.includes('colorea') || lower.includes('pinta') || lower.includes('resalta')) detectedAction = 'colorize';
        else if (lower.includes('cuant') || lower.includes('volumen') || lower.includes('metroc') || lower.includes('cantidad')) detectedAction = 'quantities';
        else if (lower.includes('todo') || lower.includes('restablece') || lower.includes('limpia')) detectedAction = 'show_all';
    }

    // 2. Match Entity Synonyms
    let rawRules = localStorage.getItem('NORA_TRAINING_RULES');
    let synonyms = DEFAULT_NORA_SYNONYMS;
    if (rawRules) {
        try { synonyms = JSON.parse(rawRules).synonyms || DEFAULT_NORA_SYNONYMS; } catch(e) {}
    }

    let categoriesMatched = [];
    synonyms.forEach(s => {
        const terms = s.term.split(',').map(t => t.trim().toLowerCase());
        for (const t of terms) {
            if (t && lower.includes(t)) {
                if (!categoriesMatched.includes(s.ifcCategory)) {
                    categoriesMatched.push(s.ifcCategory);
                }
            }
        }
    });

    // 3. Match Level / Storey (Dynamic RAG)
    let levelMatched = null;
    if (lower.includes('piso 2') || lower.includes('segundo nivel')) levelMatched = 'NIVEL +3.20 (PISO 2)';
    else if (lower.includes('piso 3') || lower.includes('tercer nivel')) levelMatched = 'NIVEL +6.40 (PISO 3)';
    else if (lower.includes('piso 1') || lower.includes('primer nivel')) levelMatched = 'NIVEL +0.00 (PISO 1)';
    else if (lower.includes('techo') || lower.includes('cubierta') || lower.includes('terraza')) levelMatched = 'CUBIERTA';

    let message = '';
    if (detectedAction === 'isolate') {
        message = `Acción 'isolate' interpretada: Aislando las categorías [${categoriesMatched.join(', ')}]${levelMatched ? ' en ' + levelMatched : ''}.`;
    } else if (detectedAction === 'hide') {
        message = `Acción 'hide' interpretada: Ocultando categorías [${categoriesMatched.join(', ')}].`;
    } else if (detectedAction === 'flyTo') {
        message = `Acción 'flyTo' interpretada: Centrando cámara sobre [${categoriesMatched.join(', ')}].`;
    } else if (detectedAction === 'colorize') {
        message = `Acción 'colorize' interpretada: Resaltando en color [${categoriesMatched.join(', ')}].`;
    } else if (detectedAction === 'quantities') {
        message = `Consulta de cantidades: Generando resumen de métricas para [${categoriesMatched.join(', ')}].`;
    } else if (detectedAction === 'show_all') {
        message = `Restableciendo visor 3D al estado completo original.`;
    } else {
        message = `Consulta generativa procesada por nora AI.`;
    }

    let result = {
        query,
        detectedAction,
        categoriesMatched,
        levelMatched,
        parsedJSON: {
            action: detectedAction,
            categories: categoriesMatched,
            levelFilter: levelMatched,
            message: message
        }
    };

    // Execute Custom TypeScript / JS Brain Pipeline Hook
    let rawTSCode = localStorage.getItem('NORA_CUSTOM_TS_CODE');
    if (rawTSCode && rawTSCode.trim()) {
        try {
            const cleanJS = stripTypeScriptTypes(rawTSCode);
            const customHook = new Function('query', 'result', `${cleanJS}\n return noraBrainCustomPipeline(query, result);`);
            const transformedResult = customHook(query, result);
            if (transformedResult) {
                result = transformedResult;
            }
        } catch(err) {
            console.warn('⚠️ Excepción en Hook de TypeScript Personalizado:', err);
        }
    }

    return result;
};

window.runSandboxQuery = function() {
    const input = document.getElementById('sandbox-input');
    const chatBox = document.getElementById('sandbox-chat-box');
    const jsonOutput = document.getElementById('sandbox-json-output');
    if (!input || !chatBox || !input.value.trim()) return;

    const query = input.value.trim();
    input.value = '';

    chatBox.innerHTML += `
        <div class="bg-indigo-50 border border-indigo-200 p-2.5 rounded-xl text-indigo-900 font-semibold text-right">
            🧑‍💻 <strong>Admin:</strong> ${query}
        </div>
    `;

    const result = window.parseNoraCommand(query);

    chatBox.innerHTML += `
        <div class="bg-white border border-slate-200 p-2.5 rounded-xl text-slate-800">
            🤖 <strong>nora AI (Sandbox):</strong> ${result.parsedJSON.message}
        </div>
    `;
    chatBox.scrollTop = chatBox.scrollHeight;

    if (jsonOutput) {
        jsonOutput.textContent = JSON.stringify(result.parsedJSON, null, 2);
    }
};

const NORA_TEST_SUITE_DATASET = [
    { prompt: "¿Cuántos metros cúbicos de concreto hay en zapatas?", expectedCategory: "IfcFooting", expectedAction: "quantities" },
    { prompt: "Aísla las columnas del piso 2", expectedCategory: "IfcColumn", expectedAction: "isolate" },
    { prompt: "Oculta toda la arquitectura y deja solo hidrosanitario", expectedCategory: "IfcWall", expectedAction: "hide" },
    { prompt: "Vuela al techo y centra la vista", expectedCategory: "IfcRoof", expectedAction: "flyTo" },
    { prompt: "Colorea los muros de rojo", expectedCategory: "IfcWall", expectedAction: "colorize" },
    { prompt: "Muestra las losas del piso 3", expectedCategory: "IfcSlab", expectedAction: "isolate" },
    { prompt: "Esconde las ventanas", expectedCategory: "IfcWindow", expectedAction: "hide" },
    { prompt: "Muestra todo el modelo de nuevo", expectedAction: "show_all" },
    { prompt: "¿Cuántas puertas hay en el proyecto?", expectedCategory: "IfcDoor", expectedAction: "quantities" },
    { prompt: "Resalta las vigas principales", expectedCategory: "IfcBeam", expectedAction: "colorize" }
];

window.runTestSuiteEvaluation = function() {
    const modal = document.getElementById('modal-test-suite');
    const tbody = document.getElementById('test-suite-tbody');
    const scoreBadge = document.getElementById('suite-score-badge');
    const passedCountEl = document.getElementById('suite-passed-count');
    const kpiAccuracyEl = document.getElementById('nora-ai-accuracy-status');
    const sandboxBadgeEl = document.getElementById('sandbox-status-badge');

    let passed = 0;
    const total = NORA_TEST_SUITE_DATASET.length;
    const results = [];

    NORA_TEST_SUITE_DATASET.forEach((tc, idx) => {
        const res = window.parseNoraCommand(tc.prompt);
        const actionMatch = res.detectedAction === tc.expectedAction;
        const catMatch = !tc.expectedCategory || res.categoriesMatched.includes(tc.expectedCategory);
        const isSuccess = actionMatch && catMatch;

        if (isSuccess) passed++;

        results.push({
            idx: idx + 1,
            prompt: tc.prompt,
            expectedAction: `${tc.expectedAction} ${tc.expectedCategory ? '('+tc.expectedCategory+')' : ''}`,
            detectedAction: `${res.detectedAction} ${res.categoriesMatched.length ? '('+res.categoriesMatched.join(',')+')' : ''}`,
            isSuccess: isSuccess
        });
    });

    const accuracyPct = Math.round((passed / total) * 100);
    let trafficLight = '🟢';
    let colorClass = 'text-emerald-600';
    if (accuracyPct < 70) {
        trafficLight = '🔴';
        colorClass = 'text-rose-600';
    } else if (accuracyPct < 90) {
        trafficLight = '🟡';
        colorClass = 'text-amber-600';
    }

    if (scoreBadge) {
        scoreBadge.className = `text-2xl font-black ${colorClass} flex items-center gap-2`;
        scoreBadge.innerHTML = `${trafficLight} ${accuracyPct}% Precisión`;
    }

    if (passedCountEl) {
        passedCountEl.textContent = `${passed} de ${total} Pasados`;
    }

    if (kpiAccuracyEl) {
        kpiAccuracyEl.className = `text-lg font-extrabold ${colorClass} flex items-center gap-1`;
        kpiAccuracyEl.innerHTML = `<span>${trafficLight} ${accuracyPct}%</span> <span class="text-xs text-slate-400 font-normal">(${passed}/${total})</span>`;
    }

    if (sandboxBadgeEl) {
        sandboxBadgeEl.textContent = `${trafficLight} Precisión: ${accuracyPct}%`;
    }

    if (tbody) {
        tbody.innerHTML = results.map(r => `
            <tr class="hover:bg-slate-50 transition-colors">
                <td class="py-2.5 px-3 font-mono font-bold text-slate-500">${r.idx}</td>
                <td class="py-2.5 px-3 font-medium text-slate-800">${r.prompt}</td>
                <td class="py-2.5 px-3 text-slate-600 font-mono text-[11px]">${r.expectedAction}</td>
                <td class="py-2.5 px-3 font-mono text-[11px] ${r.isSuccess ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold'}">${r.detectedAction}</td>
                <td class="py-2.5 px-3 text-center font-bold">
                    ${r.isSuccess ? '<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px]">PASÓ</span>' : '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px]">FALLÓ</span>'}
                </td>
            </tr>
        `).join('');
    }

    if (modal) modal.classList.remove('hidden');
};

window.closeTestSuiteModal = function() {
    const modal = document.getElementById('modal-test-suite');
    if (modal) modal.classList.add('hidden');
};

// ==========================================
// MÓDULO: SUPER ADMINISTRACIÓN - TRÁFICO Y GEOLOCALIZACIÓN IP
// ==========================================

let trafficMapInstance = null;

const DEFAULT_DEMO_TRAFFIC_LOGS = [
    { id: 'log_1', ip: '181.135.24.102', city: 'Bogotá', region: 'Cundinamarca', country: 'Colombia', countryCode: 'CO', latitude: 4.6097, longitude: -74.0817, page: 'index.html', pageTitle: 'nora BIM | CDE', timestamp: new Date(Date.now() - 1000 * 60 * 5).toISOString(), userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0', userEmail: 'imagina3ddesign@gmail.com', userRole: 'SUPER_ADMINISTRADOR' },
    { id: 'log_2', ip: '190.157.88.45', city: 'Medellín', region: 'Antioquia', country: 'Colombia', countryCode: 'CO', latitude: 6.2442, longitude: -75.5812, page: 'home.html', pageTitle: 'Portal Proyectos', timestamp: new Date(Date.now() - 1000 * 60 * 18).toISOString(), userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', userEmail: 'camilo@constructora.com', userRole: 'ADMINISTRADOR_EMPRESA' },
    { id: 'log_3', ip: '186.28.140.12', city: 'Cali', region: 'Valle del Cauca', country: 'Colombia', countryCode: 'CO', latitude: 3.4516, longitude: -76.5320, page: 'VSR_IFCA/index.html', pageTitle: 'Visor 3D IFC', timestamp: new Date(Date.now() - 1000 * 60 * 42).toISOString(), userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/127.0.0.0', userEmail: 'obras@horizonte.co', userRole: 'MIEMBRO' },
    { id: 'log_4', ip: '189.203.45.67', city: 'Ciudad de México', region: 'CDMX', country: 'México', countryCode: 'MX', latitude: 19.4326, longitude: -99.1332, page: 'index.html', pageTitle: 'nora BIM | CDE', timestamp: new Date(Date.now() - 1000 * 60 * 95).toISOString(), userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Mobile/15E148', userEmail: 'contacto@bim-mexico.mx', userRole: 'INVITADO' },
    { id: 'log_5', ip: '88.12.190.33', city: 'Madrid', region: 'Comunidad de Madrid', country: 'España', countryCode: 'ES', latitude: 40.4168, longitude: -3.7038, page: 'inse.html', pageTitle: 'Registro nora', timestamp: new Date(Date.now() - 1000 * 60 * 140).toISOString(), userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edge/126.0.0.0', userEmail: 'pedro@arquitectos.es', userRole: 'VISOR' },
    { id: 'log_6', ip: '172.56.21.90', city: 'Miami', region: 'Florida', country: 'Estados Unidos', countryCode: 'US', latitude: 25.7617, longitude: -80.1918, page: 'index.html', pageTitle: 'nora BIM | CDE', timestamp: new Date(Date.now() - 1000 * 60 * 230).toISOString(), userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/128.0.0.0', userEmail: 'info@us-build.com', userRole: 'INVITADO' },
    { id: 'log_7', ip: '181.168.12.44', city: 'Buenos Aires', region: 'CABA', country: 'Argentina', countryCode: 'AR', latitude: -34.6037, longitude: -58.3816, page: 'home.html', pageTitle: 'Portal Proyectos', timestamp: new Date(Date.now() - 1000 * 60 * 310).toISOString(), userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0', userEmail: 'marcelo@ingenieria.ar', userRole: 'MIEMBRO' }
];

window.getTrafficLogs = function() {
    let logs = [];
    try {
        logs = JSON.parse(localStorage.getItem('nora_traffic_logs') || '[]');
    } catch(e) {}
    if (!logs || logs.length === 0) {
        logs = DEFAULT_DEMO_TRAFFIC_LOGS;
        localStorage.setItem('nora_traffic_logs', JSON.stringify(logs));
    }
    return logs;
};

function getCountryFlagEmoji(countryCode) {
    if (!countryCode || countryCode.length !== 2) return '🌐';
    const codePoints = countryCode
        .toUpperCase()
        .split('')
        .map(char => 127397 + char.charCodeAt(0));
    return String.fromCodePoint(...codePoints);
}

function parseBrowserOS(ua) {
    if (!ua) return 'Desconocido';
    let os = 'OS Desconocido';
    if (ua.includes('Windows')) os = 'Windows';
    else if (ua.includes('Macintosh') || ua.includes('Mac OS')) os = 'macOS';
    else if (ua.includes('Android')) os = 'Android';
    else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
    else if (ua.includes('Linux')) os = 'Linux';

    let browser = 'Navegador';
    if (ua.includes('Edg/')) browser = 'Edge';
    else if (ua.includes('Chrome/')) browser = 'Chrome';
    else if (ua.includes('Safari/') && !ua.includes('Chrome')) browser = 'Safari';
    else if (ua.includes('Firefox/')) browser = 'Firefox';

    return `${browser} (${os})`;
}

window.renderTrafficModule = function() {
    const logs = window.getTrafficLogs();

    // 1. KPI Stats
    const totalVisitsEl = document.getElementById('stat-total-visits');
    const todayVisitsEl = document.getElementById('stat-today-visits');
    const uniqueIpsEl = document.getElementById('stat-unique-ips');
    const uniqueCountriesEl = document.getElementById('stat-unique-countries');

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayCount = logs.filter(l => (l.timestamp || '').startsWith(todayStr)).length;
    const uniqueIPs = new Set(logs.map(l => l.ip)).size;
    const uniqueCountries = new Set(logs.map(l => l.country || 'Desconocido')).size;

    if (totalVisitsEl) totalVisitsEl.textContent = logs.length.toLocaleString();
    if (todayVisitsEl) todayVisitsEl.textContent = todayCount.toLocaleString();
    if (uniqueIpsEl) uniqueIpsEl.textContent = uniqueIPs.toLocaleString();
    if (uniqueCountriesEl) uniqueCountriesEl.textContent = uniqueCountries.toLocaleString();

    // 2. Render Top Countries & Cities
    const countryMap = {};
    logs.forEach(l => {
        const key = (l.city ? `${l.city}, ` : '') + (l.country || 'Desconocido');
        const code = l.countryCode || 'CO';
        if (!countryMap[key]) countryMap[key] = { count: 0, flag: getCountryFlagEmoji(code), country: l.country };
        countryMap[key].count++;
    });

    const sortedLocations = Object.entries(countryMap).sort((a, b) => b[1].count - a[1].count);
    const topContainer = document.getElementById('traffic-top-countries');

    if (topContainer) {
        topContainer.innerHTML = sortedLocations.slice(0, 8).map(([locName, data]) => {
            const pct = Math.round((data.count / logs.length) * 100);
            return `
                <div class="space-y-1">
                    <div class="flex justify-between items-center text-xs font-semibold text-slate-700">
                        <span class="flex items-center gap-1.5 truncate">
                            <span class="text-base">${data.flag}</span>
                            <span class="truncate">${locName}</span>
                        </span>
                        <span class="text-slate-500 font-bold text-[11px]">${data.count} accesos (${pct}%)</span>
                    </div>
                    <div class="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                        <div class="bg-blue-600 h-2 rounded-full transition-all duration-500" style="width: ${pct}%"></div>
                    </div>
                </div>
            `;
        }).join('');
    }

    // 3. Render Interactive Leaflet Map
    const mapContainer = document.getElementById('traffic-map');
    if (mapContainer && typeof L !== 'undefined') {
        if (!trafficMapInstance) {
            trafficMapInstance = L.map('traffic-map').setView([4.5709, -74.2973], 3);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '&copy; OpenStreetMap'
            }).addTo(trafficMapInstance);
        }

        // Invalidate map size after tab is shown
        setTimeout(() => { trafficMapInstance.invalidateSize(); }, 300);

        // Clear existing markers
        trafficMapInstance.eachLayer(layer => {
            if (layer instanceof L.Marker) {
                trafficMapInstance.removeLayer(layer);
            }
        });

        // Group points by lat/lng to cluster repeat visits
        const locationClusters = {};
        logs.forEach(l => {
            const lat = parseFloat(l.latitude);
            const lng = parseFloat(l.longitude);
            if (!isNaN(lat) && !isNaN(lng)) {
                const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
                if (!locationClusters[key]) {
                    locationClusters[key] = {
                        lat, lng,
                        city: l.city || 'Desconocida',
                        country: l.country || 'Colombia',
                        code: l.countryCode || 'CO',
                        count: 0,
                        lastVisit: l.timestamp,
                        ips: new Set()
                    };
                }
                locationClusters[key].count++;
                locationClusters[key].ips.add(l.ip);
            }
        });

        Object.values(locationClusters).forEach(c => {
            const flag = getCountryFlagEmoji(c.code);
            const marker = L.marker([c.lat, c.lng]).addTo(trafficMapInstance);
            marker.bindPopup(`
                <div class="text-xs p-1 font-sans">
                    <div class="font-bold text-slate-900 flex items-center gap-1 text-sm mb-1">
                        <span>${flag}</span> ${c.city}, ${c.country}
                    </div>
                    <div class="text-slate-600">
                        <strong>Visitas:</strong> ${c.count}<br/>
                        <strong>IPs:</strong> ${Array.from(c.ips).join(', ')}
                    </div>
                </div>
            `);
        });
    }

    // 4. Render Access Log Table
    window.renderTrafficTable(logs);
};

window.renderTrafficTable = function(logsToRender) {
    const tbody = document.getElementById('traffic-table-tbody');
    if (!tbody) return;

    if (logsToRender.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-6 text-center text-slate-400 font-medium text-xs">No se encontraron registros de tráfico.</td></tr>`;
        return;
    }

    tbody.innerHTML = logsToRender.map(l => {
        const flag = getCountryFlagEmoji(l.countryCode || 'CO');
        const formattedDate = l.timestamp ? new Date(l.timestamp).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'medium' }) : 'Reciente';
        const browserOS = parseBrowserOS(l.userAgent);
        
        let roleBadge = 'bg-slate-100 text-slate-600';
        if (l.userRole === 'SUPER_ADMINISTRADOR') roleBadge = 'bg-purple-100 text-purple-800 font-bold';
        else if (l.userRole === 'ADMINISTRADOR_EMPRESA') roleBadge = 'bg-blue-100 text-blue-800 font-bold';
        else if (l.userRole === 'MIEMBRO') roleBadge = 'bg-emerald-100 text-emerald-800 font-medium';

        return `
            <tr class="hover:bg-slate-50/80 transition-colors">
                <td class="py-3 px-4 text-slate-500 font-mono text-[11px]">${formattedDate}</td>
                <td class="py-3 px-4 font-mono font-bold text-slate-800">${l.ip || '181.135.24.102'}</td>
                <td class="py-3 px-4 text-slate-700">
                    <span class="inline-flex items-center gap-1.5 font-medium">
                        <span>${flag}</span>
                        <span>${l.city ? l.city + ', ' : ''}${l.country || 'Colombia'}</span>
                    </span>
                </td>
                <td class="py-3 px-4">
                    <span class="bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-mono text-[11px] border border-slate-200">${l.page || 'index.html'}</span>
                </td>
                <td class="py-3 px-4">
                    <div class="flex flex-col">
                        <span class="font-bold text-slate-800 text-[11px]">${l.userEmail || 'Anónimo'}</span>
                        <span class="inline-block text-[10px] px-1.5 py-0.2 rounded w-max mt-0.5 ${roleBadge}">${l.userRole || 'Visitante'}</span>
                    </div>
                </td>
                <td class="py-3 px-4 text-slate-500 text-[11px] truncate max-w-xs" title="${l.userAgent || ''}">
                    ${browserOS}
                </td>
            </tr>
        `;
    }).join('');
};

window.filterTrafficLogsTable = function() {
    const query = (document.getElementById('traffic-search-input')?.value || '').toLowerCase().trim();
    const allLogs = window.getTrafficLogs();
    if (!query) {
        window.renderTrafficTable(allLogs);
        return;
    }
    const filtered = allLogs.filter(l => 
        (l.ip && l.ip.toLowerCase().includes(query)) ||
        (l.city && l.city.toLowerCase().includes(query)) ||
        (l.country && l.country.toLowerCase().includes(query)) ||
        (l.userEmail && l.userEmail.toLowerCase().includes(query)) ||
        (l.page && l.page.toLowerCase().includes(query))
    );
    window.renderTrafficTable(filtered);
};

window.clearAllTrafficLogs = function() {
    if (confirm('¿Estás seguro de que deseas limpiar el historial de accesos registrados?')) {
        localStorage.removeItem('nora_traffic_logs');
        window.renderTrafficModule();
    }
};


// --- GESTIÓN GLOBAL DE MÓDULOS CDE E INFORMES ---
window.openGlobalModulesModal = function() {
    const modal = document.getElementById('global-modules-modal');
    if (!modal) return;
    
    // Read from companyConfigs or portalConfig if available
    const gMods = (window.companyConfigs && window.companyConfigs['global']?.modules) || {};
    
    const chkSite = document.getElementById('global-mod-site');
    const chkQuality = document.getElementById('global-mod-quality');
    const chkEnv = document.getElementById('global-mod-env');
    const chkModels = document.getElementById('global-mod-models');
    
    if (chkSite) chkSite.checked = Boolean(gMods.enableSiteReports);
    if (chkQuality) chkQuality.checked = Boolean(gMods.enableQualityReports);
    if (chkEnv) chkEnv.checked = Boolean(gMods.enableEnvironmentalReports);
    if (chkModels) chkModels.checked = Boolean(gMods.enableModelsCDE);
    
    modal.classList.remove('hidden');
};

window.closeGlobalModulesModal = function() {
    const modal = document.getElementById('global-modules-modal');
    if (modal) modal.classList.add('hidden');
};

window.disableAllModulesEverywhere = function() {
    if (!confirm('¿Estás seguro de que deseas DESACTIVAR todos los módulos de informes y modelos CDE para TODOS los proyectos de TODAS las empresas en la plataforma?')) {
        return;
    }
    
    let count = 0;
    if (window.companyConfigs) {
        Object.keys(window.companyConfigs).forEach(compKey => {
            const conf = window.companyConfigs[compKey];
            if (conf && Array.isArray(conf.projects)) {
                conf.projects.forEach(p => {
                    if (!p.modules) p.modules = {};
                    p.modules.enableSiteReports = false;
                    p.modules.enableQualityReports = false;
                    p.modules.enableEnvironmentalReports = false;
                    p.modules.enableModelsCDE = false;
                    count++;
                });
            }
        });
    }
    
    document.getElementById('global-mod-site').checked = false;
    document.getElementById('global-mod-quality').checked = false;
    document.getElementById('global-mod-env').checked = false;
    document.getElementById('global-mod-models').checked = false;
    
    alert(`Se han desactivado todos los módulos en ${count} proyecto(s). Haz clic en 'Guardar Cambios' para persistir en la nube.`);
    if (typeof window.renderEmpresas === 'function') window.renderEmpresas();
};

window.applyGlobalModulesToAllProjects = function() {
    const siteVal = document.getElementById('global-mod-site').checked;
    const qualityVal = document.getElementById('global-mod-quality').checked;
    const envVal = document.getElementById('global-mod-env').checked;
    const modelsVal = document.getElementById('global-mod-models').checked;
    
    if (!confirm(`¿Aplicar estos estados a TODOS los proyectos del CDE?\n- Informes de Obra: ${siteVal ? 'ON' : 'OFF'}\n- Informes de Calidad: ${qualityVal ? 'ON' : 'OFF'}\n- Informes Ambientales: ${envVal ? 'ON' : 'OFF'}\n- Modelos CDE: ${modelsVal ? 'ON' : 'OFF'}`)) {
        return;
    }
    
    let count = 0;
    if (window.companyConfigs) {
        Object.keys(window.companyConfigs).forEach(compKey => {
            const conf = window.companyConfigs[compKey];
            if (conf && Array.isArray(conf.projects)) {
                conf.projects.forEach(p => {
                    if (!p.modules) p.modules = {};
                    p.modules.enableSiteReports = siteVal;
                    p.modules.enableQualityReports = qualityVal;
                    p.modules.enableEnvironmentalReports = envVal;
                    p.modules.enableModelsCDE = modelsVal;
                    count++;
                });
            }
        });
    }
    
    alert(`Configuración aplicada a ${count} proyecto(s). Haz clic en 'Guardar Cambios' para persistir en la nube.`);
    if (typeof window.renderEmpresas === 'function') window.renderEmpresas();
};
