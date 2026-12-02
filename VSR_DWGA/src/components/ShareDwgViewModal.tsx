import React, { useState, useEffect } from 'react';
import { DwgViewpointData } from '../types';
import { ProjectMember } from './SaveDwgViewModal';

interface ShareDwgViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  viewpoint: DwgViewpointData | null;
  projectMembers?: ProjectMember[];
  onSaveShare: (viewpointId: string, sharedEmails: string[]) => Promise<void> | void;
}

export const ShareDwgViewModal: React.FC<ShareDwgViewModalProps> = ({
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

  const handleAddCustomEmail = () => {
    const clean = customEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      alert('Ingresa un correo electrónico válido.');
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
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center text-sm shadow-sm">
              <i className="fa-solid fa-share-nodes"></i>
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-[0.12em] text-slate-900 dark:text-white leading-none">
                Compartir Vista
              </h3>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 truncate max-w-[240px]">
                {viewpoint.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              Miembros del Proyecto
            </label>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2 space-y-1">
              {projectMembers.length === 0 ? (
                <div className="text-center py-4 text-[10px] text-slate-500">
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
                        isChecked
                          ? 'bg-sky-600 text-white'
                          : 'hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleMember(email)}
                        className="rounded"
                      />
                      <span className="truncate flex-1">{m.name || m.email}</span>
                      <span className="text-[9px] opacity-75 font-mono truncate max-w-[120px]">{email}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              Agregar correo adicional
            </label>
            <div className="flex gap-2">
              <input
                type="email"
                value={customEmail}
                onChange={(e) => setCustomEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomEmail();
                  }
                }}
                placeholder="usuario@ejemplo.com"
                className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={handleAddCustomEmail}
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition"
              >
                Agregar
              </button>
            </div>
          </div>

          {selectedMembers.length > 0 && (
            <div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">
                Compartido con ({selectedMembers.length}):
              </span>
              <div className="flex flex-wrap gap-1 mt-1 max-h-20 overflow-y-auto">
                {selectedMembers.map(e => (
                  <span
                    key={e}
                    className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono"
                  >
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

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm disabled:opacity-50 transition"
          >
            {isSubmitting ? 'Guardando...' : 'Guardar Cambios'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShareDwgViewModal;
