import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';

interface CloudCommentModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialComment?: string;
  onSave: (comment: string) => void;
  onDelete?: () => void;
}

export const CloudCommentModal: React.FC<CloudCommentModalProps> = ({
  isOpen,
  onClose,
  initialComment = '',
  onSave,
  onDelete
}) => {
  const [comment, setComment] = useState('');

  useEffect(() => {
    if (isOpen) {
      setComment(initialComment || '');
    }
  }, [isOpen, initialComment]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(comment.trim());
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-rose-600 text-white flex items-center justify-center text-xs shadow-sm">
              <i className="fa-solid fa-cloud"></i>
            </div>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
              Comentario de Nube de Revisión
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white transition"
          >
            <i className="fa-solid fa-xmark text-xs"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          <textarea
            autoFocus
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                onSave(comment.trim());
                onClose();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
              }
            }}
            placeholder="Escribe aquí tu observación o comentario para esta nube..."
            className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-sky-500 transition resize-none"
          />

          <div className="flex items-center justify-between pt-1">
            {onDelete ? (
              <button
                type="button"
                onClick={() => {
                  onDelete();
                  onClose();
                }}
                className="text-[11px] font-bold text-rose-500 hover:text-rose-600 hover:underline flex items-center gap-1"
              >
                <i className="fa-solid fa-trash-can text-xs"></i>
                <span>Eliminar nube</span>
              </button>
            ) : <div />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition"
              >
                Guardar
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};

export default CloudCommentModal;
