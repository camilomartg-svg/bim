import React, { useState, useEffect } from 'react';

interface ProjectMember {
  email: string;
  name?: string;
  role?: string;
}

interface SaveViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  previewImage: string | null;
  drawingName: string;
  pageNumber: number;
  annotationCount: number;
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

export const SaveViewModal: React.FC<SaveViewModalProps> = ({
  isOpen,
  onClose,
  previewImage,
  drawingName,
  pageNumber,
  annotationCount,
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
      setTitle(`Vista ${drawingName ? drawingName.slice(0, 24) : 'Plano'} - Pág ${pageNumber}`);
      setDescription('');
      setCategory('General');
      setSelectedMembers([]);
      setIsSubmitting(false);
    }
  }, [isOpen, drawingName, pageNumber]);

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
      console.error('Error al guardar la vista:', err);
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fadeIn">
      <div 
        className="w-full max-w-lg bg-[var(--bg-white)] rounded-2xl border border-[var(--border-color)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between bg-[var(--bg-white)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] flex items-center justify-center text-sm shadow-sm">
              <i className="fa-solid fa-bookmark"></i>
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-[0.14em] text-[var(--text-black)] leading-none">
                Guardar Vista 2D
              </h3>
              <p className="text-[10px] text-[var(--text-med-gray)] mt-1">
                Guarda el plano, escala, encuadre y anotaciones actuales
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-med-gray)] hover:text-[var(--text-black)] hover:bg-[var(--bg-light-gray)] transition"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Thumbnail & Info Bar */}
          <div className="flex gap-4 p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-light-gray)]">
            <div className="w-32 h-20 bg-black/10 rounded-lg overflow-hidden flex-shrink-0 flex items-center justify-center border border-[var(--border-color)]">
              {previewImage ? (
                <img src={previewImage} alt="Miniatura" className="w-full h-full object-cover" />
              ) : (
                <i className="fa-solid fa-file-pdf text-2xl text-[var(--text-med-gray)]"></i>
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-col justify-center">
              <span className="text-[11px] font-bold text-[var(--text-black)] truncate" title={drawingName}>
                {drawingName || 'Plano sin nombre'}
              </span>
              <span className="text-[10px] text-[var(--text-med-gray)] mt-0.5">
                Página {pageNumber}
              </span>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded bg-[var(--primary-color)] text-[var(--bg-white)]">
                  <i className="fa-solid fa-camera text-[8px]"></i>
                  <span>2D PDF</span>
                </span>
                {annotationCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded bg-[#e53e3e] text-white">
                    <i className="fa-solid fa-draw-polygon text-[8px]"></i>
                    <span>{annotationCount} {annotationCount === 1 ? 'anotación' : 'anotaciones'}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Title */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-dark-gray)] mb-1">
              Nombre de la vista <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Observación Viga Eje 4"
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-white)] text-xs text-[var(--text-black)] focus:outline-none focus:border-[var(--primary-color)] transition"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-dark-gray)] mb-1">
              Descripción u observaciones
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Añade detalles sobre esta vista o revisión..."
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-white)] text-xs text-[var(--text-black)] focus:outline-none focus:border-[var(--primary-color)] transition resize-none"
            />
          </div>

          {/* Category */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-dark-gray)] mb-1">
              Categoría
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-white)] text-xs text-[var(--text-black)] focus:outline-none focus:border-[var(--primary-color)] transition"
            >
              {CATEGORIES.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>

          {/* Share with project members */}
          {projectMembers.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-dark-gray)]">
                  Compartir con miembros ({selectedMembers.length}/{projectMembers.length})
                </label>
                <button
                  type="button"
                  onClick={selectAllMembers}
                  className="text-[10px] text-[#0ea5e9] hover:underline font-bold"
                >
                  Seleccionar todos
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-light-gray)] p-2 space-y-1">
                {projectMembers.map(member => {
                  const emailClean = member.email.trim().toLowerCase();
                  const isSelected = selectedMembers.includes(emailClean);
                  return (
                    <label
                      key={emailClean}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md cursor-pointer transition text-[11px] ${
                        isSelected ? 'bg-[var(--primary-color)] text-[var(--bg-white)]' : 'hover:bg-[var(--bg-white)] text-[var(--text-dark-gray)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleMember(emailClean)}
                        className="rounded border-[var(--border-color)] text-[var(--primary-color)]"
                      />
                      <span className="truncate flex-1">{member.name || member.email}</span>
                      {member.role && (
                        <span className={`text-[9px] uppercase font-mono px-1.5 py-0.5 rounded ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-black/5 text-[var(--text-med-gray)]'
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

          {/* Modal Actions */}
          <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-lg border border-[var(--border-color)] text-[var(--text-dark-gray)] hover:bg-[var(--bg-light-gray)] text-xs font-bold transition"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] hover:opacity-90 text-xs font-bold transition flex items-center gap-2 shadow-sm disabled:opacity-50"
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
export default SaveViewModal;
