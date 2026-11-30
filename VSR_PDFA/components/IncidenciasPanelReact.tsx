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
  width = 640,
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
        viewerType: '2d_pdf'
      });
    } else {
      if (instanceRef.current.getContainer() !== containerRef.current) {
        instanceRef.current.setContainer(containerRef.current);
      }
      instanceRef.current.updateOptions({
        captureCurrentView,
        getSavedViews,
        onRestoreViewpoint,
        onShareViewpoint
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
    return () => {
      window.removeEventListener('nora_incidents_updated', handleSync);
    };
  }, [onCountsUpdate]);

  return (
    <aside
      id="properties-panel"
      style={{ width: `${width}px`, display: isOpen ? 'flex' : 'none' }}
      className={`relative max-w-[95vw] h-full flex flex-col border-l border-[var(--border-color)] bg-[var(--bg-white)] shadow-[-4px_0_20px_rgba(0,0,0,0.1)] z-40 incidencias-mode ${
        isResizing ? 'transition-none select-none' : 'transition-[width] duration-200'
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

      {/* Top Navigation Tabs: Switch between Vistas and Incidencias */}
      <div className="px-3 pt-2.5 pb-2 border-b border-[var(--border-color)] flex items-center justify-between bg-[var(--bg-white)] shrink-0">
        <div className="flex items-center gap-1">
          {onSwitchToViewpoints && (
            <button
              onClick={onSwitchToViewpoints}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-[var(--text-med-gray)] hover:text-[var(--text-black)] hover:bg-[var(--bg-light-gray)] transition flex items-center gap-1.5"
              title="Cambiar a panel de vistas del plano"
            >
              <i className="fa-solid fa-bookmark text-xs text-[#0ea5e9]"></i>
              <span>Vistas</span>
              {viewpointsCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#0ea5e9]/10 text-[#0ea5e9]">
                  {viewpointsCount}
                </span>
              )}
            </button>
          )}

          <button
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#f59e0b]/15 text-[#d97706] transition flex items-center gap-1.5 shadow-sm"
            title="Panel de incidencias activo"
          >
            <span className="material-symbols-outlined" style={{ fontSize: '15px', color: '#f59e0b' }}>assignment_late</span>
            <span>Incidencias</span>
            {activeCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#f59e0b] text-white">
                {activeCount}
              </span>
            )}
          </button>
        </div>

        <button
          onClick={onClose}
          className="toolbar-btn w-8 h-8 text-[var(--text-med-gray)] hover:text-[var(--text-black)]"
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
