import React, { useCallback, useEffect, useState } from 'react';
import { examApi } from '../../lib/examApiClient';
import { translator } from '../../lib/i18n';

const MESSAGE = { // [uz, ru]
  expired: ['Imtihon vaqti tugagan.', 'Время экзамена вышло.'],
  closed: ['Bu imtihon allaqachon topshirilgan.', 'Этот экзамен уже сдан.'],
  paused: ['Imtihon pauzada.', 'Экзамен на паузе.'],
};

// The exam paper. The API checks the session and returns a link that lives for a minute;
// the file is then held in memory and shown from a blob: URL, so the page never exposes a
// lasting address and the CSP needs no outside frame source.
export default function ExamPdf({ sessionId, lang }) {
  const tx = translator(lang);
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null); // [uz, ru]
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!sessionId) return undefined;
    let live = true;
    let objectUrl = null;
    setError(null);
    setUrl(null);
    (async () => {
      try {
        const link = await examApi.pdf(sessionId);
        const res = await fetch(link.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = await res.arrayBuffer();
        // Only a PDF is ever put in the frame: a blob: page would run with our origin.
        if (new TextDecoder('latin1').decode(bytes.slice(0, 1024)).indexOf('%PDF-') === -1) throw new Error('not a PDF');
        if (!live) return;
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        setUrl(objectUrl);
      } catch (err) {
        console.error('Exam PDF failed:', err);
        if (live) setError(MESSAGE[err.code] || ['Imtihon varaqasini yuklab bo‘lmadi.', 'Не удалось загрузить вариант.']);
      }
    })();
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [sessionId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (error) {
    return (
      <div className="state" role="alert">
        <p className="state__body">{tx(...error)}</p>
        <button type="button" className="btn" onClick={retry}>{tx('Qayta urinish', 'Повторить')}</button>
      </div>
    );
  }
  if (!url) return <div className="state" role="status"><p className="state__body">{tx('Imtihon varaqasi yuklanmoqda…', 'Загружаем вариант…')}</p></div>;
  return (
    <>
      {/* Many phone browsers do not show a PDF inside a page. */}
      <p className="t-small" style={{ margin: 0, padding: 'var(--space-xs) var(--space-md)' }}>
        <a href={url} target="_blank" rel="noopener noreferrer">{tx('Varaqani yangi oynada ochish', 'Открыть вариант в новом окне')}</a>
      </p>
      <iframe src={url} title={tx('Imtihon varaqasi', 'Экзаменационный вариант')} />
    </>
  );
}
