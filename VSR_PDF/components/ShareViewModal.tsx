import React, { useState, useEffect } from 'react';
import { PdfViewpointData } from '../types';

interface ProjectMember {
  email: string;
  name?: string;
  role?: string;
}

interface ShareViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  viewpoint: PdfViewpointData | null;
  projectMembers?: ProjectMember[];
  onSaveShare: (viewpointId: string, sharedEmails: string[]) => Promise<void> | void;
}

export const ShareViewModal: React.FC<ShareViewModalProps> = ({
  isOpen,
  onClose,
  viewpoint,
  projectMembers = [],
  onSaveShare
}) => {
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [customEmail, setCustomEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen && viewpoint) {
      const existing = (viewpoint.sharedWith || []).map(e => String(e).trim().toLowerCase());
      setSelectedMembers(existing);
      setCustomEmail('');
      setIsSubmitting(false);
    }
  }, [isOpen, viewpoint]);

  if (!isOpen || !viewpoint) return null;

  const toggleMember = (email: string) => {
    const clean = email.trim().toLowerCase();
    setSelectedMembers(prev => 
      prev.includes(clean) ? prev.filter(e => e !== clean) : [...prev, clean]
    );
  };

  const handleAddCustomEmail = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      alert('Ingresa un correo electrónico válido');
      return;
    }
    if (!selectedMembers.includes(clean)) {
      setSelectedMembers(prev => [...prev, clean]);
    }
    setCustomEmail('');
  };

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      await onSaveShare(viewpoint.id, selectedMembers);
      onClose();
    } catch (e) {
      console.error('Error guardando compartición:', e);
      alert('No se pudo guardar la compartición.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fadeIn">
      <div 
        className="w-full max-w-md bg-[var(--bg-white)] rounded-2xl border border-[var(--border-color)] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#0ea5e9] text-white flex items-center justify-center text-sm shadow-sm">
              <i className="fa-solid fa-share-nodes"></i>
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-[0.14em] text-[var(--text-black)] leading-none">
                Compartir Vista
              </h3>
              <p className="text-[10px] text-[var(--text-med-gray)] mt-1 truncate max-w-[240px]">
                {viewpoint.title}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-med-gray)] hover:text-[var(--text-black)]">
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-dark-gray)] mb-1">
              Miembros del Proyecto
            </label>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--bg-light-gray)] p-2 space-y-1">
              {projectMembers.length === 0 ? (
                <div className="text-center py-4 text-[10px] text-[var(--text-med-gray)]">
                  No hay miembros cargados en este proyecto.
                </div>
              ) : (
                projectMembers.map(m => {
                  const email = m.email.trim().toLowerCase();
                  const isChecked = selectedMembers.includes(email);
                  return (
                    <label
                      key={email}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md cursor-pointer transition text-[11px] ${
                        isChecked ? 'bg-[var(--primary-color)] text-[var(--bg-white)]' : 'hover:bg-[var(--bg-white)] text-[var(--text-dark-gray)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleMember(email)}
                        className="rounded"
                      />
                      <span className="truncate flex-1">{m.name || m.email}</span>
                      <span className="text-[9px] opacity-70 font-mono truncate max-w-[120px]">{email}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-dark-gray)] mb-1">
              Agregar correo adicional
            </label>
            <div className="flex gap-2">
              <input
                type="email"
                value={customEmail}
                onChange={(e) => setCustomEmail(e.target.value)}
                placeholder="usuario@ejemplo.com"
                className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-white)] text-xs text-[var(--text-black)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCustomEmail}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-light-gray)] hover:bg-[var(--border-color)] text-[var(--text-dark-gray)] text-xs font-bold transition"
              >
                Agregar
              </button>
            </div>
          </div>

          {selectedMembers.length > 0 && (
            <div>
              <span className="text-[10px] text-[var(--text-med-gray)] font-bold uppercase">
                Compartido con ({selectedMembers.length}):
              </span>
              <div className="flex flex-wrap gap-1 mt-1 max-h-20 overflow-y-auto">
                {selectedMembers.map(e => (
                  <span key={e} className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-full bg-[var(--primary-color)]/10 text-[var(--primary-color)] font-mono">
                    <span>{e}</span>
                    <button type="button" onClick={() => toggleMember(e)} className="hover:text-red-500">
                      <i className="fa-solid fa-xmark text-[8px]"></i>
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="p-4 border-t border-[var(--border-color)] flex items-center justify-end gap-2 bg-[var(--bg-light-gray)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[var(--border-color)] text-xs font-bold text-[var(--text-dark-gray)] hover:bg-[var(--bg-white)]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-5 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] text-xs font-bold shadow-sm hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting ? 'Guardando...' : 'Guardar Cambios'}
          </button>
        </div>
      </div>
    </div>
  );
};
export default ShareViewModal;
