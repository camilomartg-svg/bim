import React, { useState, useMemo } from 'react';
import { PdfViewpointData } from '../types';

interface ViewpointsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  viewpoints: PdfViewpointData[];
  activeViewpointId: string | null;
  onApplyViewpoint: (vp: PdfViewpointData) => void;
  onDeleteViewpoint: (id: string) => void;
  onShareViewpoint: (vp: PdfViewpointData) => void;
  onOpenSaveModal: () => void;
  currentUser: any;
  theme: 'light' | 'dark';
  isLoading?: boolean;
  onRefresh?: () => void;
  width?: number;
  onStartResizing?: (e: React.MouseEvent | React.TouchEvent) => void;
  isResizing?: boolean;
  onSwitchToIncidencias?: () => void;
  incidenciasCount?: number;
}

export const ViewpointsPanel: React.FC<ViewpointsPanelProps> = ({
  isOpen,
  onClose,
  viewpoints,
  activeViewpointId,
  onApplyViewpoint,
  onDeleteViewpoint,
  onShareViewpoint,
  onOpenSaveModal,
  currentUser,
  theme,
  isLoading = false,
  onRefresh,
  width = 380,
  onStartResizing,
  isResizing = false,
  onSwitchToIncidencias,
  incidenciasCount = 0
}) => {
  const [activeTab, setActiveTab] = useState<'mine' | 'shared' | 'shared_with_me'>('mine');
  const [searchQuery, setSearchQuery] = useState('');

  const currentEmail = (currentUser?.email || currentUser?.username || '').trim().toLowerCase();

  const filteredViewpoints = useMemo(() => {
    return viewpoints.filter(vp => {
      const author = (vp.userId || '').trim().toLowerCase();
      const isOwner = !author || !currentEmail || author === currentEmail;
      const isSharedWithMe = (
        !isOwner && (
          (Array.isArray(vp.sharedWith) && vp.sharedWith.some(e => String(e).trim().toLowerCase() === currentEmail)) ||
          (Array.isArray(vp.sharedAccess) && vp.sharedAccess.some(entry => String(entry.userId).trim().toLowerCase() === currentEmail)) ||
          vp.status === 'COMPARTIDO'
        )
      );
      const isShared = vp.status === 'COMPARTIDO' || (Array.isArray(vp.sharedWith) && vp.sharedWith.length > 0) || isSharedWithMe;

      if (activeTab === 'mine' && !isOwner) return false;
      if (activeTab === 'shared' && !isShared) return false;
      if (activeTab === 'shared_with_me' && !isSharedWithMe) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const titleMatch = (vp.title || '').toLowerCase().includes(q);
        const descMatch = (vp.description || '').toLowerCase().includes(q);
        const catMatch = (vp.category || '').toLowerCase().includes(q);
        const planMatch = (vp.pdfState?.drawingName || '').toLowerCase().includes(q);
        if (!titleMatch && !descMatch && !catMatch && !planMatch) return false;
      }

      return true;
    });
  }, [viewpoints, activeTab, searchQuery, currentEmail]);

  const formatDate = (timestamp: number) => {
    if (!timestamp) return '';
    try {
      const d = new Date(timestamp);
      return d.toLocaleDateString('es-CO', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '';
    }
  };

  const handleExportJson = (vp: PdfViewpointData) => {
    try {
      const jsonStr = JSON.stringify(vp, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vista_2d_${vp.title.replace(/\s+/g, '_')}_${vp.id.slice(-6)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Error exportando vista:', e);
    }
  };

  return (
    <aside
      id="viewpoints-panel"
      style={{ width: `${width}px`, display: isOpen ? 'flex' : 'none' }}
      className={`relative max-w-[90vw] h-full flex flex-col border-l border-[var(--border-color)] bg-[var(--bg-white)] shadow-[-4px_0_20px_rgba(0,0,0,0.1)] z-40 ${
        isResizing ? 'transition-none' : 'transition-[width] duration-200'
      } shrink-0 select-none`}
    >
      {/* Resizer Handle on Left Border */}
      {onStartResizing && (
        <div
          onMouseDown={onStartResizing}
          onTouchStart={onStartResizing}
          className={`resizer-left ${isResizing ? 'resizing' : ''}`}
          title="Arrastra para ajustar el tamaño del panel"
        />
      )}

      {/* Header */}
      <div className="px-3 pt-2.5 pb-2 border-b border-[var(--border-color)] flex items-center justify-between bg-[var(--bg-white)] shrink-0">
        <div className="flex items-center gap-1">
          <button
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#0ea5e9]/15 text-[#0ea5e9] transition flex items-center gap-1.5 shadow-sm"
            title="Panel de vistas activo"
          >
            <i className="fa-solid fa-bookmark text-xs"></i>
            <span>Vistas</span>
            {viewpoints.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#0ea5e9] text-white">
                {viewpoints.length}
              </span>
            )}
          </button>

          {onSwitchToIncidencias && (
            <button
              onClick={onSwitchToIncidencias}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-[var(--text-med-gray)] hover:text-[var(--text-black)] hover:bg-[var(--bg-light-gray)] transition flex items-center gap-1.5"
              title="Cambiar a panel de incidencias"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '15px', color: '#f59e0b' }}>assignment_late</span>
              <span>Incidencias</span>
              {incidenciasCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#f59e0b]/20 text-[#d97706]">
                  {incidenciasCount}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {onRefresh && (
            <button
              onClick={onRefresh}
              className={`toolbar-btn w-8 h-8 ${isLoading ? 'animate-spin' : ''}`}
              title="Sincronizar vistas"
            >
              <i className="fa-solid fa-arrows-rotate text-xs"></i>
            </button>
          )}
          <button
            onClick={onOpenSaveModal}
            className="px-2.5 py-1.5 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] hover:opacity-90 transition text-[11px] font-bold flex items-center gap-1.5 shadow-sm"
            title="Crear nueva vista con el encuadre actual"
          >
            <i className="fa-solid fa-plus text-xs"></i>
            <span>Nueva</span>
          </button>
          <button
            onClick={onClose}
            className="toolbar-btn w-8 h-8 text-[var(--text-med-gray)] hover:text-[var(--text-black)] ml-1"
            title="Cerrar panel de vistas"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2.5 pb-2 border-b border-[var(--border-color)] flex items-center gap-1 bg-[var(--bg-light-gray)]">
        <button
          onClick={() => setActiveTab('mine')}
          className={`flex-1 py-1.5 px-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider transition truncate ${
            activeTab === 'mine'
              ? 'bg-[var(--bg-white)] text-[var(--primary-color)] shadow-sm'
              : 'text-[var(--text-med-gray)] hover:text-[var(--text-black)]'
          }`}
          title="Vistas creadas por mí"
        >
          Mis Vistas
        </button>
        <button
          onClick={() => setActiveTab('shared')}
          className={`flex-1 py-1.5 px-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider transition truncate ${
            activeTab === 'shared'
              ? 'bg-[var(--bg-white)] text-[var(--primary-color)] shadow-sm'
              : 'text-[var(--text-med-gray)] hover:text-[var(--text-black)]'
          }`}
          title="Vistas compartidas en el proyecto"
        >
          Compartidas
        </button>
        <button
          onClick={() => setActiveTab('shared_with_me')}
          className={`flex-1 py-1.5 px-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider transition truncate ${
            activeTab === 'shared_with_me'
              ? 'bg-[var(--bg-white)] text-[var(--primary-color)] shadow-sm'
              : 'text-[var(--text-med-gray)] hover:text-[var(--text-black)]'
          }`}
          title="Vistas compartidas conmigo por otros usuarios"
        >
          Compartidas Conmigo
        </button>
      </div>

      {/* Search Bar */}
      <div className="px-3 py-2 border-b border-[var(--border-color)]">
        <div className="relative flex items-center">
          <i className="fa-solid fa-magnifying-glass absolute left-3 text-xs text-[var(--text-med-gray)] pointer-events-none"></i>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por título, plano o categoría..."
            className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-white)] text-[11px] text-[var(--text-dark-gray)] placeholder-[var(--text-med-gray)] focus:outline-none focus:border-[var(--primary-color)] transition"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2 text-xs text-[var(--text-med-gray)] hover:text-[var(--text-black)]"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          )}
        </div>
      </div>

      {/* Viewpoints List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[var(--bg-light-gray)]">
        {filteredViewpoints.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-[var(--border-color)]/50 flex items-center justify-center text-[var(--text-med-gray)] text-lg">
              <i className="fa-regular fa-bookmark"></i>
            </div>
            <p className="text-[12px] font-bold text-[var(--text-dark-gray)]">
              {activeTab === 'shared_with_me' ? 'No tienes vistas compartidas contigo' : 'No hay vistas guardadas'}
            </p>
            <p className="text-[10px] text-[var(--text-med-gray)] mt-1 max-w-xs mx-auto">
              {searchQuery
                ? 'No se encontraron resultados para tu búsqueda.'
                : activeTab === 'shared_with_me'
                ? 'Cuando otros miembros del equipo te compartan vistas o hallazgos, aparecerán aquí.'
                : activeTab === 'shared'
                ? 'Las vistas compartidas en el proyecto aparecerán aquí.'
                : 'Usa el botón "+ Nueva" para guardar el plano, escala, encuadre y anotaciones actuales.'}
            </p>
            {!searchQuery && (
              <button
                onClick={onOpenSaveModal}
                className="mt-4 px-3 py-1.5 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] text-[11px] font-bold inline-flex items-center gap-1.5 shadow-sm hover:opacity-90 transition"
              >
                <i className="fa-solid fa-plus text-xs"></i>
                <span>Crear Primera Vista</span>
              </button>
            )}
          </div>
        ) : (
          filteredViewpoints.map((vp) => {
            const isActive = activeViewpointId === vp.id;
            const annCount = vp.annotations?.length || 0;
            const isOwner = !currentEmail || (vp.userId || '').trim().toLowerCase() === currentEmail;

            return (
              <div
                key={vp.id}
                className={`group rounded-xl border bg-[var(--bg-white)] overflow-hidden transition-all duration-200 shadow-sm hover:shadow-md ${
                  isActive
                    ? 'border-[#0ea5e9] ring-2 ring-[#0ea5e9]/20'
                    : 'border-[var(--border-color)] hover:border-[var(--text-med-gray)]'
                }`}
              >
                {/* Thumbnail Header */}
                <div 
                  onClick={() => onApplyViewpoint(vp)}
                  className="relative h-32 bg-[#1b2124] overflow-hidden cursor-pointer flex items-center justify-center border-b border-[var(--border-color)]"
                >
                  {vp.previewImage ? (
                    <img
                      src={vp.previewImage}
                      alt={vp.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-[#605E62]">
                      <i className="fa-solid fa-file-pdf text-2xl"></i>
                      <span className="text-[9px] font-mono uppercase tracking-wider">Sin miniatura</span>
                    </div>
                  )}

                  {/* Overlays */}
                  <div className="absolute top-2 left-2 flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[9px] font-bold text-white uppercase tracking-wider">
                      {vp.category || 'General'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#0ea5e9]/90 text-[8px] font-black text-white uppercase">
                      2D
                    </span>
                  </div>

                  <div className="absolute top-2 right-2">
                    {annCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-[#e53e3e]/90 text-[9px] font-bold text-white flex items-center gap-1 shadow-sm">
                        <i className="fa-solid fa-draw-polygon text-[8px]"></i>
                        <span>{annCount}</span>
                      </span>
                    )}
                  </div>

                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between pointer-events-none">
                    <span className="px-2 py-0.5 rounded bg-black/60 backdrop-blur-sm text-[9px] text-[#C5C0C8] font-mono truncate max-w-[200px]">
                      {vp.pdfState?.drawingName || 'Plano'} • Pág. {vp.pdfState?.page || 1}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-sm text-[9px] text-white font-mono">
                      {Math.round((vp.pdfState?.scale || 1) * 100)}%
                    </span>
                  </div>
                </div>

                {/* Card Content */}
                <div className="p-3">
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <h3
                      onClick={() => onApplyViewpoint(vp)}
                      className="text-[12px] font-bold text-[var(--text-black)] hover:text-[#0ea5e9] cursor-pointer line-clamp-1 leading-tight transition"
                      title={vp.title}
                    >
                      {vp.title}
                    </h3>
                  </div>

                  {vp.description && (
                    <p className="text-[10px] text-[var(--text-dark-gray)] line-clamp-2 mb-2 leading-relaxed">
                      {vp.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between text-[9px] text-[var(--text-med-gray)] pt-1 border-t border-[var(--border-color)]">
                    <span className="truncate max-w-[170px]" title={vp.userId}>
                      <i className="fa-regular fa-user mr-1 text-[8px]"></i>
                      {vp.userId || 'Autor desconocido'}
                    </span>
                    <span>{formatDate(vp.date)}</span>
                  </div>

                  {/* Actions */}
                  <div className="mt-2.5 pt-2 border-t border-[var(--border-color)] flex items-center justify-between gap-1">
                    <button
                      onClick={() => onApplyViewpoint(vp)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] hover:opacity-90 transition text-[10px] font-bold flex items-center justify-center gap-1.5 shadow-sm"
                      title="Cargar y centrar esta vista en el visor"
                    >
                      <i className="fa-solid fa-eye text-xs"></i>
                      <span>Aplicar Vista</span>
                    </button>

                    <button
                      onClick={() => onShareViewpoint(vp)}
                      className="toolbar-btn w-7 h-7 text-[var(--text-dark-gray)] hover:text-[#0ea5e9]"
                      title="Compartir con miembros del proyecto"
                    >
                      <i className="fa-solid fa-share-nodes text-xs"></i>
                    </button>

                    <button
                      onClick={() => handleExportJson(vp)}
                      className="toolbar-btn w-7 h-7 text-[var(--text-dark-gray)] hover:text-[var(--primary-color)]"
                      title="Descargar como archivo JSON"
                    >
                      <i className="fa-solid fa-download text-xs"></i>
                    </button>

                    {isOwner && (
                      <button
                        onClick={() => {
                          if (confirm(`¿Eliminar la vista "${vp.title}"?`)) {
                            onDeleteViewpoint(vp.id);
                          }
                        }}
                        className="toolbar-btn w-7 h-7 text-red-500 hover:bg-red-50 hover:text-red-700"
                        title="Eliminar vista"
                      >
                        <i className="fa-solid fa-trash-can text-xs"></i>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
export default ViewpointsPanel;
