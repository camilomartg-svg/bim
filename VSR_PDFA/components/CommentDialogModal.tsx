import React, { useState, useEffect } from 'react';

interface CommentDialogModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialComment?: string;
  onSave: (comment: string) => void;
  onDelete?: () => void;
}

export const CommentDialogModal: React.FC<CommentDialogModalProps> = ({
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fadeIn">
      <div 
        className="w-full max-w-sm bg-[var(--bg-white)] rounded-2xl border border-[var(--border-color)] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#e53e3e] text-white flex items-center justify-center text-xs shadow-sm">
              <i className="fa-solid fa-cloud"></i>
            </div>
            <h3 className="text-xs font-black uppercase tracking-wider text-[var(--text-black)]">
              Comentario de Nube de Revisión
            </h3>
          </div>
          <button onClick={onClose} className="w-7 h-7 rounded flex items-center justify-center text-[var(--text-med-gray)] hover:text-[var(--text-black)]">
            <i className="fa-solid fa-xmark text-xs"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          <textarea
            autoFocus
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Escribe aquí tu observación o comentario para esta nube..."
            className="w-full p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-light-gray)] text-xs text-[var(--text-black)] focus:outline-none focus:border-[var(--primary-color)] transition resize-none"
          />

          <div className="flex items-center justify-between pt-1">
            {onDelete ? (
              <button
                type="button"
                onClick={() => {
                  onDelete();
                  onClose();
                }}
                className="text-[11px] font-bold text-red-500 hover:text-red-700 hover:underline flex items-center gap-1"
              >
                <i className="fa-solid fa-trash-can text-xs"></i>
                <span>Eliminar nube</span>
              </button>
            ) : <div />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-bold text-[var(--text-dark-gray)] hover:bg-[var(--bg-light-gray)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[var(--primary-color)] text-[var(--bg-white)] text-xs font-bold shadow-sm hover:opacity-90 transition"
              >
                Guardar
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
export default CommentDialogModal;
