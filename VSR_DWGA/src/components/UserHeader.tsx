import React, { useState, useEffect, useRef } from 'react';

interface UserHeaderProps {
  currentUser?: any;
  theme?: 'light' | 'dark';
}

interface EmpresaItem {
  id?: string;
  name: string;
  code?: string;
  admins?: string[];
  members?: Array<{ email?: string; username?: string; name?: string }>;
}

export const UserHeader: React.FC<UserHeaderProps> = ({ currentUser: propUser, theme = 'light' }) => {
  const isDark = theme === 'dark';
  const [user, setUser] = useState<any>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [repModalOpen, setRepModalOpen] = useState(false);
  const [userCompanies, setUserCompanies] = useState<EmpresaItem[]>([]);
  const [currentRep, setCurrentRep] = useState<string>('');
  const [selectedRepInModal, setSelectedRepInModal] = useState<string>('');
  
  const containerRef = useRef<HTMLDivElement>(null);

  // Load user
  useEffect(() => {
    if (propUser) {
      setUser(propUser);
      return;
    }
    try {
      const raw = sessionStorage.getItem('userAccount') || localStorage.getItem('userAccount');
      if (raw) {
        setUser(JSON.parse(raw));
      }
    } catch (e) {
      console.warn('Error cargando usuario en UserHeader:', e);
    }
  }, [propUser]);

  // Load empresas and resolve represented company
  useEffect(() => {
    if (!user) return;

    let isMounted = true;
    const loadData = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const empParam = params.get('empresa') || '';
        const projectSlug = params.get('project') || '';
        const userEmail = (user.email || user.username || '').toLowerCase().trim();

        let allEmpresas: EmpresaItem[] = [];
        if (Array.isArray((window as any).allEmpresasGlobal) && (window as any).allEmpresasGlobal.length > 0) {
          allEmpresas = (window as any).allEmpresasGlobal;
        } else {
          try {
            const res = await fetch('../empresas.json');
            if (res.ok) {
              allEmpresas = await res.json();
              (window as any).allEmpresasGlobal = allEmpresas;
            }
          } catch {}
        }

        // Filter companies user belongs to
        const matchedCompanies = allEmpresas.filter(c => {
          const inAdmins = Array.isArray(c.admins) && c.admins.some(a => String(a).toLowerCase().trim() === userEmail);
          const inMembers = Array.isArray(c.members) && c.members.some(m => String(m.email || m.username || '').toLowerCase().trim() === userEmail);
          return inAdmins || inMembers;
        });

        if (!isMounted) return;
        setUserCompanies(matchedCompanies);

        // Check stored representation for this project
        let rep = '';
        if (projectSlug && userEmail) {
          rep = localStorage.getItem(`project_rep_company_${projectSlug}_${userEmail}`) || '';
        }

        if (!rep) {
          if (user.empresaRepresentada) {
            rep = user.empresaRepresentada;
          } else if (empParam) {
            const found = allEmpresas.find(e => e.id === empParam || (e.name && e.name.toLowerCase() === empParam.toLowerCase()));
            if (found) rep = found.name;
          } else if (user.empresaUsuario || user.empresa) {
            rep = user.empresaUsuario || user.empresa;
          } else if (matchedCompanies.length > 0) {
            rep = matchedCompanies[0].name;
          }
        }

        setCurrentRep(rep || 'Representación');
        setSelectedRepInModal(rep || (matchedCompanies[0] ? matchedCompanies[0].name : ''));
      } catch (err) {
        console.warn('Error resolviendo representación en UserHeader:', err);
      }
    };

    loadData();

    return () => {
      isMounted = false;
    };
  }, [user]);

  // Click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleSaveRepresentation = (newRep: string) => {
    setCurrentRep(newRep);
    const params = new URLSearchParams(window.location.search);
    const projectSlug = params.get('project') || '';
    const userEmail = (user?.email || user?.username || '').toLowerCase().trim();
    if (projectSlug && userEmail) {
      localStorage.setItem(`project_rep_company_${projectSlug}_${userEmail}`, newRep);
    }
    setRepModalOpen(false);
  };

  const handleLogout = () => {
    if (window.confirm('¿Deseas cerrar sesión?')) {
      sessionStorage.removeItem('userAccount');
      localStorage.removeItem('userAccount');
      window.location.replace('https://norabim.com/inse.html');
    }
  };

  const params = new URLSearchParams(window.location.search);
  const empParamVal = params.get('empresa') || '';
  const projectSlugVal = params.get('project') || '';
  const perfilUrl = `../perfil.html${empParamVal ? `?empresa=${encodeURIComponent(empParamVal)}` : ''}${projectSlugVal ? `${empParamVal ? '&' : '?'}project=${encodeURIComponent(projectSlugVal)}` : ''}`;

  if (!user) {
    return (
      <div id="auth-container" className="flex items-center shrink-0">
        <a
          href="https://norabim.com/inse.html"
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-bold transition shadow-sm ${
            isDark
              ? 'bg-[#111827] hover:bg-slate-800 border-slate-700 text-white'
              : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
          }`}
        >
          <span className="material-symbols-outlined text-[15px] text-[#0ea5e9]">login</span>
          <span className="hidden sm:inline">Iniciar Sesión</span>
        </a>
      </div>
    );
  }

  const userName = user.name || user.nombre || user.username || 'Usuario';
  const userEmail = user.email || user.username || '';
  const userInitial = (userName.trim()[0] || 'U').toUpperCase();

  return (
    <div id="auth-container" ref={containerRef} className="relative flex items-center shrink-0 overflow-visible z-[100]">
      {/* User Chip Button */}
      <div
        id="nora-header-user-btn"
        onClick={() => setDropdownOpen(prev => !prev)}
        className={`flex items-center gap-2 border rounded-full py-1 px-2.5 shadow-sm hover:shadow transition-all cursor-pointer select-none ${
          isDark
            ? 'bg-[#111827] hover:bg-slate-800 border-slate-700 text-white'
            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
        }`}
        title={`${userName} (${userEmail})`}
      >
        {/* Avatar circle */}
        <div
          className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black uppercase shadow-inner shrink-0 ${
            isDark ? 'bg-white text-[#111827]' : 'bg-[#111827] text-white'
          }`}
        >
          {userInitial}
        </div>

        {/* User name & company */}
        <div className="flex flex-col text-left justify-center leading-none">
          <span
            className={`text-[11px] font-bold leading-tight truncate max-w-[110px] sm:max-w-[140px] ${
              isDark ? 'text-white' : 'text-slate-900'
            }`}
          >
            {userName}
          </span>
          <span
            className={`text-[9px] font-bold flex items-center gap-1 truncate max-w-[110px] sm:max-w-[140px] mt-0.5 ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
            <span id="nora-header-rep-badge" className="truncate">{currentRep || 'Representación'}</span>
          </span>
        </div>

        <span className={`material-symbols-outlined text-[15px] ml-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {dropdownOpen ? 'expand_less' : 'expand_more'}
        </span>
      </div>

      {/* Dropdown Menu */}
      {dropdownOpen && (
        <>
          <div
            className="fixed inset-0 z-[99998]"
            onClick={(e) => {
              e.stopPropagation();
              setDropdownOpen(false);
            }}
          />
          <div
            id="nora-header-dropdown-menu"
            className={`absolute right-0 top-full mt-2 w-72 border rounded-2xl shadow-2xl p-3 z-[99999] animate-in fade-in zoom-in-95 duration-150 text-left select-none ${
              isDark
                ? 'bg-[#111827] border-slate-700 text-white'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            style={{ zIndex: 999999 }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header section */}
            <div className={`px-2.5 py-2 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <p className={`text-[9px] font-black uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Sesión Activa</p>
              <p className={`text-xs font-bold truncate mt-0.5 ${isDark ? 'text-white' : 'text-slate-900'}`}>{userName}</p>
              <p className={`text-[10px] truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{userEmail}</p>
            </div>

            {/* Empresa Representada */}
            <div
              className={`p-2.5 my-2 rounded-xl border space-y-1 ${
                isDark
                  ? 'bg-slate-800/60 border-slate-800'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={`text-[9px] font-black uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>En este proyecto:</span>
                {userCompanies.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDropdownOpen(false);
                      setSelectedRepInModal(currentRep);
                      setRepModalOpen(true);
                    }}
                    className="text-[9px] font-bold text-[#0ea5e9] hover:underline"
                  >
                    Cambiar
                  </button>
                )}
              </div>
              <p className={`text-xs font-extrabold flex items-center gap-1.5 truncate ${isDark ? 'text-white' : 'text-slate-900'}`}>
                <span className="material-symbols-outlined text-[14px] text-emerald-500 shrink-0">domain</span>
                <span id="nora-dropdown-rep-badge" className="truncate">{currentRep || 'Sin definir'}</span>
              </p>
            </div>

            {/* Links and Actions */}
            <div className="pt-1 flex flex-col gap-1">
              <a
                href={perfilUrl}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  isDark
                    ? 'text-slate-200 hover:bg-slate-800'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="material-symbols-outlined text-[16px] text-slate-400">badge</span>
                <span>Mi Perfil de Usuario</span>
              </a>
              <button
                id="nora-btn-logout"
                type="button"
                onClick={handleLogout}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-600 transition-colors text-left w-full cursor-pointer ${
                  isDark ? 'hover:bg-rose-950/30' : 'hover:bg-rose-50'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">logout</span>
                <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Representation Change Modal */}
      {repModalOpen && (
        <div
          className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setRepModalOpen(false)}
        >
          <div
            className={`relative w-full max-w-md rounded-3xl shadow-2xl border p-6 space-y-5 animate-in zoom-in-95 duration-200 text-left ${
              isDark
                ? 'bg-[#111827] border-slate-700 text-white'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#0ea5e9]/10 text-[#0ea5e9] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-2xl">domain</span>
              </div>
              <div>
                <h3 className={`text-base font-black leading-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>¿Qué Empresa Representas?</h3>
                <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Selecciona con qué empresa interactúas en este proyecto:</p>
              </div>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {userCompanies.map((comp) => {
                const isSelected = comp.name.toLowerCase() === selectedRepInModal.toLowerCase();
                return (
                  <label
                    key={comp.name}
                    onClick={() => setSelectedRepInModal(comp.name)}
                    className={`flex items-center justify-between p-3.5 rounded-2xl border cursor-pointer transition-all ${
                      isSelected
                        ? `border-[#0ea5e9] bg-[#0ea5e9]/10 ${isDark ? 'text-white' : 'text-slate-900'}`
                        : isDark
                          ? 'border-slate-700 hover:border-slate-500 text-white'
                          : 'border-slate-200 hover:border-slate-400 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center text-xs font-bold uppercase ${
                          isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {(comp.code || comp.name.substring(0, 2)).toUpperCase()}
                      </div>
                      <span className="text-xs font-bold">{comp.name}</span>
                    </div>
                    <input
                      type="radio"
                      name="rep-company-radio"
                      value={comp.name}
                      checked={isSelected}
                      onChange={() => setSelectedRepInModal(comp.name)}
                      className="w-4 h-4 text-[#0ea5e9] border-slate-300 focus:ring-[#0ea5e9]"
                    />
                  </label>
                );
              })}
            </div>

            <div className={`flex items-center justify-end gap-2 pt-2 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <button
                type="button"
                onClick={() => setRepModalOpen(false)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                  isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleSaveRepresentation(selectedRepInModal)}
                className="px-5 py-2.5 rounded-xl bg-[#0ea5e9] hover:bg-[#0284c7] text-white text-xs font-black uppercase tracking-wider shadow-lg transition-all"
              >
                Guardar Representación
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
