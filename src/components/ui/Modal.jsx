import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

// Accessible dialog: focus moves in on open and back on close, Escape and the backdrop
// close it (unless `dismissible` is false), Tab stays inside.
export default function Modal({ open, onClose, title, children, footer, width, dismissible = true, labelClose = 'Yopish' }) {
  const ref = useRef(null);
  const lastFocus = useRef(null);
  // Kept in a ref: re-running the effect below on every render of the parent would move
  // the focus out of the field being typed in.
  const latest = useRef({ onClose, dismissible });
  useEffect(() => { latest.current = { onClose, dismissible }; });
  const titleId = useId();

  useEffect(() => {
    if (!open) return undefined;
    lastFocus.current = document.activeElement;
    const node = ref.current;
    const focusables = () => node ? [...node.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled) : [];
    (focusables()[0] || node)?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape' && latest.current.dismissible) { e.stopPropagation(); latest.current.onClose?.(); }
      if (e.key === 'Tab') {
        const list = focusables();
        if (!list.length) return;
        const first = list[0]; const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      lastFocus.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => { if (dismissible && e.target === e.currentTarget) onClose?.(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1} style={width ? { '--modal-w': width } : undefined}>
        <div className="modal__head">
          <h2 id={titleId} className="t-title">{title}</h2>
          {dismissible && (
            <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={onClose} aria-label={labelClose}><X size={18} /></button>
          )}
        </div>
        {children}
        {footer && <div className="modal__foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
