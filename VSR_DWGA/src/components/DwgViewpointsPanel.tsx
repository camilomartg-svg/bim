import React, { useState, useMemo } from 'react';
import { DwgViewpointData } from '../types';

interface DwgViewpointsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  viewpoints: DwgViewpointData[];
  activeViewpointId: string | null;
  onApplyViewpoint: (vp: DwgViewpointData) => void;
  onDeleteViewpoint: (id: string) => void;
  onShareViewpoint: (vp: DwgViewpointData) => void;
  onOpenSaveModal: () => void;
  currentUser: any;
  isLoading?: boolean;
  onRefresh?: () => void;
  hasActiveDrawing: boolean;
  onSwitchToIncidencias?: () => void;
  incidenciasCount?: number;
  width?: number;
  onStartResizing?: (e: React.MouseEvent | React.TouchEvent) => void;
  isResizing?: boolean;
}

export const DwgViewpointsPanel: React.FC<DwgViewpointsPanelProps> = ({
  isOpen,
  onClose,
  viewpoints,
  activeViewpointId,
  onApplyViewpoint,
  onDeleteViewpoint,
  onShareViewpoint,
  onOpenSaveModal,
  currentUser,
  isLoading = false,
  onRefresh,
  hasActiveDrawing,
  onSwitchToIncidencias,
  incidenciasCount = 0,
  width = 360,
  onStartResizing,
  isResizing = false
}) => {
  const [activeTab, setActiveTab] = useState<'mine' | 'shared' | 'shared_with_me'>('mine');
  const [searchQuery, setSearchQuery] = useState('');

  const currentEmail = (currentUser?.email || currentUser?.username || currentUser?.userAccount || '').trim().toLowerCase();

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
        const planMatch = (vp.dwgState?.drawingName || '').toLowerCase().includes(q);
        const layoutMatch = (vp.dwgState?.layout || '').toLowerCase().includes(q);
        if (!titleMatch && !descMatch && !catMatch && !planMatch && !layoutMatch) return false;
      }

      return true;
    });
  }, [viewpoints, activeTab, searchQuery, currentEmail]);

  const formatDate = (timestamp: number) => {
    if (!timestamp) return '';
    try {
      return new Date(timestamp).toLocaleDateString('es-CO', {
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

  const handleExportJson = (vp: DwgViewpointData) => {
    try {
      const jsonStr = JSON.stringify(vp, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vista_dwg_${(vp.title || 'vista').replace(/\s+/g, '_')}_${vp.id.slice(-6)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Error exportando vista DWG:', e);
    }
  };

  if (!isOpen) return null;

  return (
    <aside
      id="dwg-viewpoints-panel"
      style={{ width: `${width}px` }}
      className={`relative max-w-[90vw] h-full flex flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-black shadow-[-4px_0_20px_rgba(0,0,0,0.2)] z-40 shrink-0 select-none ${
        isResizing ? 'transition-none' : 'transition-[width] duration-200'
      }`}
    >
      {/* Left Resize Handle */}
      {onStartResizing && (
        <div
          onMouseDown={onStartResizing}
          onTouchStart={onStartResizing}
          className={`absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize z-50 transition-colors ${
            isResizing ? 'bg-sky-500' : 'hover:bg-sky-500/60'
          }`}
          title="Arrastra para ajustar el ancho del panel"
        />
      )}

      {/* Header */}
      <div className="px-3 pt-2.5 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-black shrink-0">
        <div className="flex items-center gap-1.5">
          <div className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
            <i className="fa-solid fa-bookmark text-xs"></i>
            <span>Vistas</span>
            {viewpoints.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-sky-500 text-white leading-none">
                {viewpoints.length}
              </span>
            )}
          </div>
          {onSwitchToIncidencias && (
            <button
              type="button"
              onClick={onSwitchToIncidencias}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1.5"
              title="Cambiar a panel de Incidencias"
            >
              <i className="fa-solid fa-triangle-exclamation text-amber-500 text-xs"></i>
              <span>Incidencias</span>
              {incidenciasCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500 text-white leading-none">
                  {incidenciasCount}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className={`w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition ${isLoading ? 'animate-spin' : ''}`}
              title="Sincronizar vistas"
            >
              <i className="fa-solid fa-arrows-rotate text-xs"></i>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSaveModal}
            disabled={!hasActiveDrawing}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition text-[11px] font-bold flex items-center gap-1.5 shadow-sm"
            title={hasActiveDrawing ? 'Crear nueva vista con el encuadre y capas actuales' : 'Selecciona primero un plano DWG/DXF'}
          >
            <i className="fa-solid fa-plus text-xs"></i>
            <span>Nueva</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition ml-0.5"
            title="Cerrar panel de vistas"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 bg-slate-50 dark:bg-slate-950">
        <button
          type="button"
          onClick={() => setActiveTab('mine')}
          className={`flex-1 py-1.5 px-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider transition truncate ${
            activeTab === 'mine'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
          title="Vistas creadas por mí"
        >
          Mis Vistas
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('shared')}
          className={`flex-1 py-1.5 px-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider transition truncate ${
            activeTab === 'shared'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
          title="Vistas compartidas en el proyecto"
        >
          Compartidas
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('shared_with_me')}
          className={`flex-1 py-1.5 px-1 rounded-md text-[9.5px] font-bold uppercase tracking-wider transition truncate ${
            activeTab === 'shared_with_me'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
          title="Vistas compartidas conmigo"
        >
          Conmigo
        </button>
      </div>

      {/* Search Bar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-black">
        <div className="relative flex items-center">
          <i className="fa-solid fa-magnifying-glass absolute left-3 text-xs text-slate-400 pointer-events-none"></i>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por título, plano o categoría..."
            className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 text-xs text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          )}
        </div>
      </div>

      {/* Viewpoints List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-slate-50 dark:bg-slate-950">
        {filteredViewpoints.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center text-slate-400 text-lg">
              <i className="fa-regular fa-bookmark"></i>
            </div>
            <p className="text-[12px] font-bold text-slate-700 dark:text-slate-200">
              {activeTab === 'shared_with_me' ? 'No tienes vistas compartidas contigo' : 'No hay vistas guardadas'}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 max-w-xs mx-auto leading-relaxed">
              {searchQuery
                ? 'No se encontraron resultados para tu búsqueda.'
                : activeTab === 'shared_with_me'
                ? 'Cuando otros miembros del equipo te compartan vistas DWG, aparecerán aquí.'
                : activeTab === 'shared'
                ? 'Las vistas compartidas en el proyecto aparecerán aquí.'
                : 'Usa el botón "+ Nueva" para guardar el plano, encuadre, zoom, capas y cotas actuales.'}
            </p>
            {!searchQuery && activeTab === 'mine' && (
              <button
                type="button"
                onClick={onOpenSaveModal}
                disabled={!hasActiveDrawing}
                className="mt-4 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold inline-flex items-center gap-1.5 shadow-sm hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <i className="fa-solid fa-plus text-xs"></i>
                <span>Crear Primera Vista</span>
              </button>
            )}
          </div>
        ) : (
          filteredViewpoints.map((vp) => {
            const isActive = activeViewpointId === vp.id;
            const measureCount = (vp.dwgState?.dimensions?.length || 0) + (vp.dwgState?.areas?.length || 0);
            const annCount = vp.dwgState?.annotations?.length || 0;
            const isOwner = !currentEmail || (vp.userId || '').trim().toLowerCase() === currentEmail;
            const zoomPct = Math.round((vp.dwgState?.zoom || 1) * 100);

            return (
              <div
                key={vp.id}
                className={`group rounded-xl border bg-white dark:bg-slate-900 overflow-hidden transition-all duration-200 shadow-sm hover:shadow-md ${
                  isActive
                    ? 'border-sky-500 ring-2 ring-sky-500/25'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                }`}
              >
                {/* Thumbnail */}
                <div
                  onClick={() => onApplyViewpoint(vp)}
                  className="relative h-32 bg-[#181718] overflow-hidden cursor-pointer flex items-center justify-center border-b border-slate-200 dark:border-slate-800"
                >
                  {vp.previewImage ? (
                    <img
                      src={vp.previewImage}
                      alt={vp.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-slate-500">
                      <i className="fa-solid fa-compass-drafting text-2xl"></i>
                      <span className="text-[9px] font-mono uppercase tracking-wider">Sin miniatura</span>
                    </div>
                  )}

                  {/* Top Left Badges */}
                  <div className="absolute top-2 left-2 flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[9px] font-bold text-white uppercase tracking-wider">
                      {vp.category || 'General'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/90 text-[8px] font-black text-white uppercase">
                      DWG
                    </span>
                  </div>

                  {/* Top Right Counts */}
                  {(annCount > 0 || measureCount > 0) && (
                    <div className="absolute top-2 right-2 flex items-center gap-1">
                      {annCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-600/90 text-[9px] font-bold text-white flex items-center gap-1 shadow-sm" title="Anotaciones visuales guardadas">
                          <i className="fa-solid fa-pen text-[8px]"></i>
                          <span>{annCount}</span>
                        </span>
                      )}
                      {measureCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-sky-600/90 text-[9px] font-bold text-white flex items-center gap-1 shadow-sm" title="Cotas y áreas guardadas">
                          <i className="fa-solid fa-ruler-combined text-[8px]"></i>
                          <span>{measureCount}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Bottom Bar */}
                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
                    <span className="px-2 py-0.5 rounded bg-black/70 backdrop-blur-sm text-[9px] text-slate-200 font-mono truncate max-w-[210px]">
                      {vp.dwgState?.drawingName || 'Plano'} • {vp.dwgState?.layout || 'Modelo'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-black/70 backdrop-blur-sm text-[9px] text-white font-mono shrink-0">
                      {zoomPct}%
                    </span>
                  </div>
                </div>

                {/* Card Content */}
                <div className="p-3">
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <h3
                      onClick={() => onApplyViewpoint(vp)}
                      className="text-[12px] font-bold text-slate-900 dark:text-white hover:text-sky-500 cursor-pointer line-clamp-1 leading-tight transition"
                      title={vp.title}
                    >
                      {vp.title}
                    </h3>
                  </div>

                  {vp.description && (
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 line-clamp-2 mb-2 leading-relaxed">
                      {vp.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between text-[9px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                    <span className="truncate max-w-[165px]" title={vp.userId}>
                      <i className="fa-regular fa-user mr-1 text-[8px]"></i>
                      {vp.userId ? vp.userId.split('@')[0] : 'Usuario'}
                    </span>
                    <span className="shrink-0">{formatDate(vp.date)}</span>
                  </div>

                  {/* Shared info */}
                  {Array.isArray(vp.sharedWith) && vp.sharedWith.length > 0 && (
                    <div className="mt-1.5 flex items-center gap-1 text-[9px] text-sky-600 dark:text-sky-400 font-semibold">
                      <i className="fa-solid fa-share-nodes text-[8px]"></i>
                      <span>Compartida con {vp.sharedWith.length} {vp.sharedWith.length === 1 ? 'persona' : 'personas'}</span>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => onApplyViewpoint(vp)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-bold transition flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <i className="fa-solid fa-eye text-[10px]"></i>
                      <span>Aplicar Vista</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onShareViewpoint(vp)}
                      className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-sky-500 hover:border-sky-500 flex items-center justify-center transition"
                      title="Compartir vista"
                    >
                      <i className="fa-solid fa-share-nodes text-[10px]"></i>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportJson(vp)}
                      className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition"
                      title="Exportar vista JSON"
                    >
                      <i className="fa-solid fa-download text-[10px]"></i>
                    </button>

                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`¿Eliminar la vista "${vp.title}"?`)) {
                            onDeleteViewpoint(vp.id);
                          }
                        }}
                        className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-red-500 hover:border-red-500 flex items-center justify-center transition"
                        title="Eliminar vista"
                      >
                        <i className="fa-solid fa-trash-can text-[10px]"></i>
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

export default DwgViewpointsPanel;
