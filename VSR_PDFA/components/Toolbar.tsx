import React, { useState } from 'react';
import { Tool } from '../types';
import { UserHeader } from './UserHeader';

interface ToolbarProps {
  file: File | null;
  activeTool: Tool;
  scale: number;
  showGrid: boolean;
  isBlueprint: boolean;
  onToolChange: (tool: Tool) => void;
  onZoom: (delta: number) => void;
  onRotate: () => void;
  onShowGridToggle: () => void;
  onBlueprintToggle: () => void;
  theme: 'light' | 'dark';
  onThemeToggle: () => void;
  sidebarVisible: boolean;
  onSidebarToggle: () => void;
  // Annotation & Viewpoint Props
  activeColor: string;
  onColorChange: (color: string) => void;
  onUndoAnnotation?: () => void;
  canUndoAnnotation?: boolean;
  onClearAnnotations: () => void;
  viewpointsVisible: boolean;
  onToggleViewpoints: () => void;
  onOpenSaveView: () => void;
  viewpointsCount?: number;
  incidenciasVisible?: boolean;
  onToggleIncidencias?: () => void;
  incidenciasCount?: number;
  currentUser?: any;
}

const PALETTE_COLORS = [
  { name: 'Rojo', hex: '#e53e3e' },
  { name: 'Azul', hex: '#3182ce' },
  { name: 'Verde', hex: '#38a169' },
  { name: 'Amarillo', hex: '#d69e2e' },
  { name: 'Naranja', hex: '#dd6b20' },
  { name: 'Morado', hex: '#805ad5' },
  { name: 'Negro/Blanco', hex: '#171717' }
];

export const Toolbar: React.FC<ToolbarProps> = ({
  file,
  activeTool,
  scale,
  showGrid,
  isBlueprint,
  onToolChange,
  onZoom,
  onRotate,
  onShowGridToggle,
  onBlueprintToggle,
  theme,
  onThemeToggle,
  sidebarVisible,
  onSidebarToggle,
  activeColor,
  onColorChange,
  onUndoAnnotation,
  canUndoAnnotation = false,
  onClearAnnotations,
  viewpointsVisible,
  onToggleViewpoints,
  onOpenSaveView,
  viewpointsCount = 0,
  incidenciasVisible = false,
  onToggleIncidencias,
  incidenciasCount = 0,
  currentUser
}) => {
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [pickerCoords, setPickerCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const handlePaletteClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setPickerCoords({
      top: rect.bottom + 6,
      left: Math.max(10, Math.min(rect.left - 40, window.innerWidth - 220))
    });
    setShowColorPicker(prev => !prev);
  };

  return (
    <header 
      onClick={(e) => {
        if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === 'HEADER') {
          e.stopPropagation();
        }
      }}
      className="h-[60px] bg-[var(--bg-white)] border-b border-[var(--border-color)] px-4 flex items-center justify-between z-[100] shadow-[0_2px_4px_rgba(0,0,0,0.05)] transition-colors duration-200 overflow-visible whitespace-nowrap gap-3 w-full shrink-0 select-none relative"
    >
      {/* Left brand / navigation */}
      <div className="flex items-center gap-2 shrink-0">
        <button 
          id="back-btn"
          onClick={() => window.history.back()}
          className="toolbar-btn w-9 h-9 shrink-0"
          title="Volver"
        >
          <i className="fa-solid fa-arrow-left"></i>
        </button>
        <button
          onClick={onSidebarToggle}
          className={`toolbar-btn w-9 h-9 shrink-0 ${sidebarVisible ? 'toolbar-btn-active' : ''}`}
          title={sidebarVisible ? 'Ocultar panel de planos' : 'Mostrar panel de planos'}
        >
          <i className="fa-solid fa-bars text-sm"></i>
        </button>
        <div className="flex items-center gap-2 ml-1 shrink-0">
          <a href="../home.html" title="Volver al Home" className="flex items-center shrink-0">
            <img 
              id="logo-img"
              src={theme === 'dark' ? 'https://i.postimg.cc/FFfBKzb8/LOGO-TEXTO-NORA-BLANCO.png' : 'https://i.postimg.cc/L4r0gSvV/LOGO-TEXTO-NORA-NEGRO.png'} 
              alt="nora CDE" 
              className="logo-img select-none h-[65px] max-md:h-[32px] shrink-0"
              draggable={false}
            />
          </a>
        </div>
        {file && <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1 shrink-0"></div>}
        {file && (
          <span className="text-[11px] font-semibold text-[var(--text-dark-gray)] truncate max-w-[140px] shrink-0" title={file.name}>
            {file.name}
          </span>
        )}
      </div>

      {/* Center & Right Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Navigation & Measurement Tools */}
        <div className="flex items-center gap-1 shrink-0">
          <button 
            onClick={() => onToolChange('hand')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'hand' ? 'toolbar-btn-active' : ''}`} 
            title="Mano (Pan)"
          >
            <i className="fa-solid fa-hand-pointer text-xs"></i>
          </button>
          <button 
            onClick={() => onToolChange('measure')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'measure' ? 'toolbar-btn-active' : ''}`} 
            title="Medir distancia"
          >
            <i className="fa-solid fa-ruler text-xs"></i>
          </button>
          <button 
            onClick={() => onToolChange('calibrate')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'calibrate' ? 'toolbar-btn-active' : ''}`} 
            title="Calibrar Escala"
          >
            <i className="fa-solid fa-arrows-left-right-to-line text-xs"></i>
          </button>
        </div>

        <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1 shrink-0"></div>

        {/* 2D Annotation Tools */}
        <div className="flex items-center gap-1 shrink-0">
          <button 
            onClick={() => onToolChange(activeTool === 'cloud' ? 'hand' : 'cloud')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'cloud' ? '!bg-[#0ea5e9] !text-white !border-[#0ea5e9]' : ''}`} 
            title="Nube de revisión (haz clic y arrastra o define el área para comentar)"
          >
            <i className="fa-solid fa-cloud text-xs"></i>
          </button>
          <button 
            onClick={() => onToolChange(activeTool === 'rect' ? 'hand' : 'rect')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'rect' ? '!bg-[#0ea5e9] !text-white !border-[#0ea5e9]' : ''}`} 
            title="Rectángulo"
          >
            <i className="fa-regular fa-square text-xs"></i>
          </button>
          <button 
            onClick={() => onToolChange(activeTool === 'circle' ? 'hand' : 'circle')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'circle' ? '!bg-[#0ea5e9] !text-white !border-[#0ea5e9]' : ''}`} 
            title="Círculo / Elipse"
          >
            <i className="fa-regular fa-circle text-xs"></i>
          </button>
          <button 
            onClick={() => onToolChange(activeTool === 'line' ? 'hand' : 'line')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'line' ? '!bg-[#0ea5e9] !text-white !border-[#0ea5e9]' : ''}`} 
            title="Línea recta"
          >
            <i className="fa-solid fa-minus text-xs"></i>
          </button>
          <button 
            onClick={() => onToolChange(activeTool === 'freehand' ? 'hand' : 'freehand')} 
            className={`toolbar-btn w-9 h-9 shrink-0 ${activeTool === 'freehand' ? '!bg-[#0ea5e9] !text-white !border-[#0ea5e9]' : ''}`} 
            title="Trazo libre (lápiz)"
          >
            <i className="fa-solid fa-pen text-xs"></i>
          </button>

          {/* Color Picker Dropdown */}
          <div className="relative">
            <button
              onClick={handlePaletteClick}
              className="toolbar-btn w-9 h-9 shrink-0 flex items-center justify-center relative"
              title="Color de anotación"
            >
              <i className="fa-solid fa-palette text-xs" style={{ color: activeColor }}></i>
              <span 
                className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-white"
                style={{ backgroundColor: activeColor }}
              />
            </button>

            {showColorPicker && (
              <>
                <div 
                  className="fixed inset-0 z-40" 
                  onClick={() => setShowColorPicker(false)} 
                />
                <div 
                  className="fixed bg-[var(--bg-white)] rounded-xl border border-[var(--border-color)] p-2 shadow-2xl z-50 flex items-center gap-1.5 animate-fadeIn"
                  style={{ top: `${pickerCoords.top}px`, left: `${pickerCoords.left}px` }}
                >
                  {PALETTE_COLORS.map(c => (
                    <button
                      key={c.hex}
                      onClick={() => {
                        onColorChange(c.hex);
                        setShowColorPicker(false);
                      }}
                      className={`w-6 h-6 rounded-full border-2 transition-transform hover:scale-110 ${
                        activeColor === c.hex ? 'border-[var(--primary-color)] scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.name}
                    />
                  ))}
                </div>
              </>
            )}
          </div>

          {onUndoAnnotation && (
            <button
              onClick={onUndoAnnotation}
              disabled={!canUndoAnnotation}
              className="toolbar-btn w-9 h-9 shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
              title="Deshacer última anotación (Ctrl+Z)"
            >
              <i className="fa-solid fa-rotate-left text-xs"></i>
            </button>
          )}

          <button 
            onClick={onClearAnnotations} 
            className="toolbar-btn w-9 h-9 shrink-0 text-red-500 hover:text-red-700 hover:bg-red-50/50" 
            title="Borrar anotaciones de esta página"
          >
            <i className="fa-solid fa-trash-can text-xs"></i>
          </button>
        </div>

        <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1 shrink-0"></div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button 
            onClick={() => onZoom(-0.2)} 
            className="toolbar-btn w-7 h-7 shrink-0"
            title="Zoom menos"
          >
            <i className="fa-solid fa-minus text-[10px]"></i>
          </button>
          <span className="text-[11px] font-mono font-bold w-12 text-center text-[var(--text-dark-gray)] shrink-0">
            {Math.round(scale * 100)}%
          </span>
          <button 
            onClick={() => onZoom(0.2)} 
            className="toolbar-btn w-7 h-7 shrink-0"
            title="Zoom más"
          >
            <i className="fa-solid fa-plus text-[10px]"></i>
          </button>
        </div>

        <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1 shrink-0"></div>

        {/* View adjustments */}
        <button 
          onClick={onRotate} 
          className="toolbar-btn w-9 h-9 shrink-0" 
          title="Rotar plano 90°"
        >
          <i className="fa-solid fa-rotate-right text-xs"></i>
        </button>
        <button 
          onClick={onShowGridToggle} 
          className={`toolbar-btn w-9 h-9 shrink-0 ${showGrid ? 'toolbar-btn-active' : ''}`} 
          title="Cuadrícula"
        >
          <i className="fa-solid fa-border-none text-xs"></i>
        </button>
        <button 
          onClick={onBlueprintToggle} 
          className={`toolbar-btn w-9 h-9 shrink-0 ${isBlueprint ? 'toolbar-btn-active' : ''}`} 
          title="Modo plano (alto contraste)"
        >
          <i className="fa-solid fa-file-lines text-xs"></i>
        </button>
        <button 
          onClick={onThemeToggle} 
          className="toolbar-btn w-9 h-9 shrink-0" 
          title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
        >
          <i className={`fa-solid ${theme === 'dark' ? 'fa-sun' : 'fa-moon'} text-xs`}></i>
        </button>

        <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1 shrink-0"></div>

        {/* Viewpoints Toggle & Save View */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={onOpenSaveView}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-white)] hover:bg-[var(--bg-light-gray)] text-[var(--text-black)] text-[11px] font-bold inline-flex items-center gap-1.5 shadow-sm transition"
            title="Guardar vista actual con anotaciones"
          >
            <i className="fa-solid fa-camera text-xs text-[#0ea5e9]"></i>
            <span className="hidden sm:inline">Guardar Vista</span>
          </button>

          <button
            onClick={onToggleViewpoints}
            className={`toolbar-btn h-9 px-3 shrink-0 flex items-center gap-1.5 rounded-lg ${
              viewpointsVisible ? '!bg-[#0ea5e9] !text-white !border-[#0ea5e9]' : ''
            }`}
            title="Abrir / Cerrar panel de Vistas"
          >
            <i className="fa-solid fa-bookmark text-xs"></i>
            <span className="text-[11px] font-bold">Vistas</span>
            {viewpointsCount > 0 && (
              <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-black ${
                viewpointsVisible ? 'bg-white text-[#0ea5e9]' : 'bg-[#0ea5e9] text-white'
              }`}>
                {viewpointsCount}
              </span>
            )}
          </button>

          {onToggleIncidencias && (
            <button
              onClick={onToggleIncidencias}
              className={`toolbar-btn h-9 px-3 shrink-0 flex items-center gap-1.5 rounded-lg transition-all ${
                incidenciasVisible ? '!bg-[#f59e0b] !text-white !border-[#f59e0b]' : ''
              }`}
              title="Abrir / Cerrar panel de Incidencias"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>assignment_late</span>
              <span className="text-[11px] font-bold">Incidencias</span>
              {incidenciasCount > 0 && (
                <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-black ${
                  incidenciasVisible ? 'bg-white text-[#d97706]' : 'bg-[#f59e0b] text-white'
                }`}>
                  {incidenciasCount}
                </span>
              )}
            </button>
          )}

          <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1 shrink-0"></div>

          {/* User Tag / Profile */}
          <div className="relative overflow-visible z-[100]">
            <UserHeader currentUser={currentUser} theme={theme} />
          </div>
        </div>
      </div>
    </header>
  );
};
export default Toolbar;
