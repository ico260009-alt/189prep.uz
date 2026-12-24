import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import Modal from '../../components/ui/Modal';

// Replaces the browser's alert() and confirm() in the admin panel: a confirm dialog that
// resolves a promise, and a dismissible notice that success messages clear by themselves.
export function useAdminFeedback() {
  const [ask, setAsk] = useState(null);
  const [notice, setNotice] = useState(null);
  const timer = useRef(null);

  const confirm = useCallback((message, opts = {}) => new Promise((resolve) => {
    setAsk({ message, ...opts, resolve });
  }), []);

  const notify = useCallback((text, tone = 'success') => {
    clearTimeout(timer.current);
    setNotice({ text, tone });
    if (tone === 'success') timer.current = setTimeout(() => setNotice(null), 5000);
  }, []);

  const dismiss = useCallback(() => setNotice(null), []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const close = (value) => {
    ask?.resolve(value);
    setAsk(null);
  };

  const ui = (
    <>
      {notice && (
        <div className={`notice notice--${notice.tone} admin-toast`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <span style={{ flex: 1 }}>{notice.text}</span>
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Yopish" onClick={() => setNotice(null)}><X size={16} /></button>
        </div>
      )}
      <Modal
        open={!!ask}
        onClose={() => close(false)}
        title={ask?.title || 'Tasdiqlang'}
        footer={
          <>
            <button type="button" className="btn" onClick={() => close(false)}>Bekor qilish</button>
            <button type="button" className={`btn ${ask?.danger ? 'btn--danger' : 'btn--primary'}`} data-confirm onClick={() => close(true)}>
              {ask?.confirmLabel || 'Tasdiqlash'}
            </button>
          </>
        }
      >
        <p className="admin-confirm">{ask?.message}</p>
      </Modal>
    </>
  );

  return { confirm, notify, dismiss, feedbackUi: ui };
}
