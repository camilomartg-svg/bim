import React, { useEffect, useRef, useState, useCallback } from 'react';
import { IncidenciasPanel } from './incidencias-panel';

interface IncidenciasPanelReactProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  projectId: string;
  driveFolderName: string;
  currentUser: any;
  onRestoreViewpoint: (viewpointData: any) => void;
  captureCurrentView: () => { name: string; thumbnail: string; viewpointData: any } | null;
  getSavedViews: () => Array<{ id: string; title: string; previewImage?: string; viewpointData: any }>;
  onShareViewpoint: (viewpointData: any, memberEmails: string[]) => void;
  width?: number;
  onStartResizing?: (e: React.MouseEvent | React.TouchEvent) => void;
  isResizing?: boolean;
  onCountsUpdate?: (count: number) => void;
  onSwitchToViewpoints?: () => void;
  viewpointsCount?: number;
}

export const IncidenciasPanelReact: React.FC<IncidenciasPanelReactProps> = ({
  isOpen,
  onClose,
  companyId,
  projectId,
  driveFolderName,
  currentUser,
  onRestoreViewpoint,
  captureCurrentView,
  getSavedViews,
  onShareViewpoint,
  width = 620,
  onStartResizing,
  isResizing = false,
  onCountsUpdate,
  onSwitchToViewpoints,
  viewpointsCount = 0
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<IncidenciasPanel | null>(null);
  const [activeCount, setActiveCount] = useState<number>(0);

  const initOrUpdatePanel = useCallback(() => {
    if (!containerRef.current) return;

    if (!instanceRef.current) {
      instanceRef.current = new IncidenciasPanel({
        container: containerRef.current,
        companyId,
        projectId,
        driveFolderName,
        currentUser,
        captureCurrentView,
        getSavedViews,
        onRestoreViewpoint,
        onShareViewpoint,
        onClose,
        viewerType: 'dwg'
      });
    } else {
      if (instanceRef.current.getContainer() !== containerRef.current) {
        instanceRef.current.setContainer(containerRef.current);
      }
      instanceRef.current.updateOptions({
        captureCurrentView,
        getSavedViews,
        onRestoreViewpoint,
        onShareViewpoint,
        viewerType: 'dwg'
      });
      instanceRef.current.updateContext(companyId, projectId, driveFolderName, currentUser);
    }

    if (instanceRef.current) {
      const counts = instanceRef.current.getCounts();
      setActiveCount(counts.all);
      onCountsUpdate?.(counts.all);
    }
  }, [companyId, projectId, driveFolderName, currentUser, captureCurrentView, getSavedViews, onRestoreViewpoint, onShareViewpoint, onClose, onCountsUpdate]);

  useEffect(() => {
    if (isOpen) {
      initOrUpdatePanel();
    }
  }, [isOpen, initOrUpdatePanel]);

  useEffect(() => {
    const handleSync = () => {
      if (instanceRef.current) {
        const counts = instanceRef.current.getCounts();
        setActiveCount(counts.all);
        onCountsUpdate?.(counts.all);
      }
    };
    window.addEventListener('nora_incidents_updated', handleSync);
    return () => window.removeEventListener('nora_incidents_updated', handleSync);
  }, [onCountsUpdate]);

  return (
    <aside
      id="dwg-incidencias-panel"
      style={{ width: `${width}px`, display: isOpen ? 'flex' : 'none' }}
      className={`relative max-w-[95vw] h-full flex flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-black shadow-[-4px_0_20px_rgba(0,0,0,0.2)] z-40 incidencias-mode shrink-0 select-none ${
        isResizing ? 'transition-none' : 'transition-[width] duration-200'
      }`}
    >
      {/* Left Resize Handle */}
      {onStartResizing && (
        <div
          onMouseDown={onStartResizing}
          onTouchStart={onStartResizing}
          className={`absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize z-50 transition-colors ${
            isResizing ? 'bg-amber-500' : 'hover:bg-amber-500/60'
          }`}
          title="Arrastra para ajustar el ancho del panel"
        />
      )}

      {/* Top Tabs: Vistas | Incidencias */}
      <div className="px-3 pt-2.5 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-black shrink-0">
        <div className="flex items-center gap-1.5">
          {onSwitchToViewpoints && (
            <button
              type="button"
              onClick={onSwitchToViewpoints}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1.5"
              title="Cambiar a panel de vistas del plano DWG"
            >
              <i className="fa-solid fa-bookmark text-xs text-sky-500"></i>
              <span>Vistas</span>
              {viewpointsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-sky-500/15 text-sky-600 dark:text-sky-400 leading-none">
                  {viewpointsCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center gap-1.5 shadow-sm"
            title="Panel de incidencias activo"
          >
            <span className="material-symbols-outlined" style={{ fontSize: '15px', color: '#f59e0b' }}>assignment_late</span>
            <span>Incidencias</span>
            {activeCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500 text-white leading-none">
                {activeCount}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          title="Cerrar panel de incidencias"
        >
          <i className="fa-solid fa-xmark text-sm"></i>
        </button>
      </div>

      {/* Main Incidencias Container Mount */}
      <div
        ref={containerRef}
        id="incidencias-container"
        className="flex-1 flex flex-col overflow-hidden w-full h-[calc(100%-48px)] relative"
      />
    </aside>
  );
};

export default IncidenciasPanelReact;
