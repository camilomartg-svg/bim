import React, { useState, useEffect } from 'react';

export interface ProjectMember {
  email: string;
  name?: string;
  role?: string;
}

interface SaveDwgViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  previewImage: string | null;
  drawingName: string;
  layoutName: string;
  measureCount: number;
  annotationCount?: number;
  projectMembers?: ProjectMember[];
  onSave: (data: {
    title: string;
    description: string;
    category: string;
    sharedWith: string[];
  }) => Promise<void> | void;
}

const CATEGORIES = [
  'General',
  'Arquitectura',
  'Estructura',
  'Hidrosanitario',
  'Eléctrico',
  'HVAC / Mecánico',
  'Coordinación',
  'Incidencia / Hallazgo'
];

export const SaveDwgViewModal: React.FC<SaveDwgViewModalProps> = ({
  isOpen,
  onClose,
  previewImage,
  drawingName,
  layoutName,
  measureCount,
  annotationCount = 0,
  projectMembers = [],
  onSave
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('General');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const base = (drawingName || 'Plano').replace(/\.(dwg|dxf)$/i, '').slice(0, 26);
      setTitle(`Vista ${base} - ${layoutName || 'Modelo'}`);
      setDescription('');
      setCategory('General');
      setSelectedMembers([]);
      setIsSubmitting(false);
    }
  }, [isOpen, drawingName, layoutName]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      alert('Por favor ingresa un título para la vista.');
      return;
    }
    setIsSubmitting(true);
    try {
      await onSave({
        title: title.trim(),
        description: description.trim(),
        category,
        sharedWith: selectedMembers
      });
      onClose();
    } catch (err) {
      console.error('Error al guardar la vista DWG:', err);
      alert('Ocurrió un error al guardar la vista.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleMember = (email: string) => {
    const clean = email.trim().toLowerCase();
    setSelectedMembers(prev =>
      prev.includes(clean) ? prev.filter(e => e !== clean) : [...prev, clean]
    );
  };

  const selectAllMembers = () => {
    const all = projectMembers.map(m => m.email.trim().toLowerCase()).filter(Boolean);
    setSelectedMembers(all);
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center justify-center text-sm shadow-sm">
              <i className="fa-solid fa-bookmark"></i>
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-[0.12em] text-slate-900 dark:text-white leading-none">
                Guardar Vista DWG
              </h3>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                Guarda el plano, encuadre, zoom, capas y anotaciones visuales (no edita el DWG)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Thumbnail & Metadata */}
          <div className="flex gap-4 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="w-32 h-20 bg-[#181718] rounded-lg overflow-hidden shrink-0 flex items-center justify-center border border-slate-200 dark:border-slate-800">
              {previewImage ? (
                <img src={previewImage} alt="Miniatura" className="w-full h-full object-cover" />
              ) : (
                <i className="fa-solid fa-compass-drafting text-2xl text-slate-500"></i>
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-col justify-center">
              <span className="text-[11px] font-bold text-slate-900 dark:text-white truncate" title={drawingName}>
                {drawingName || 'Plano sin nombre'}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                Espacio: {layoutName || 'Modelo'}
              </span>
              <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded bg-amber-500 text-white">
                  <i className="fa-solid fa-camera text-[8px]"></i>
                  <span>2D DWG</span>
                </span>
                {annotationCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded bg-rose-600 text-white">
                    <i className="fa-solid fa-pen text-[8px]"></i>
                    <span>{annotationCount} {annotationCount === 1 ? 'anotación' : 'anotaciones'}</span>
                  </span>
                )}
                {measureCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded bg-sky-600 text-white">
                    <i className="fa-solid fa-ruler-combined text-[8px]"></i>
                    <span>{measureCount} {measureCount === 1 ? 'medición' : 'mediciones'}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Title */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              Nombre de la vista <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Revisión Eje B - Piso 2"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 transition"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              Descripción u observaciones
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Añade detalles sobre esta vista o revisión..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 transition resize-none"
            />
          </div>

          {/* Category */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              Categoría
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 transition"
            >
              {CATEGORIES.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>

          {/* Share with members */}
          {projectMembers.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Compartir con miembros ({selectedMembers.length}/{projectMembers.length})
                </label>
                <button
                  type="button"
                  onClick={selectAllMembers}
                  className="text-[10px] text-sky-500 hover:underline font-bold"
                >
                  Seleccionar todos
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2 space-y-1">
                {projectMembers.map(member => {
                  const emailClean = member.email.trim().toLowerCase();
                  const isSelected = selectedMembers.includes(emailClean);
                  return (
                    <label
                      key={emailClean}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md cursor-pointer transition text-[11px] ${
                        isSelected
                          ? 'bg-sky-600 text-white'
                          : 'hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleMember(emailClean)}
                        className="rounded"
                      />
                      <span className="truncate flex-1">{member.name || member.email}</span>
                      {member.role && (
                        <span className={`text-[9px] uppercase font-mono px-1.5 py-0.5 rounded ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-black/5 dark:bg-white/10 text-slate-500 dark:text-slate-400'
                        }`}>
                          {member.role}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold transition"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition flex items-center gap-2 shadow-sm disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <i className="fa-solid fa-spinner animate-spin text-xs"></i>
                  <span>Guardando...</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-check text-xs"></i>
                  <span>Guardar Vista</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SaveDwgViewModal;
