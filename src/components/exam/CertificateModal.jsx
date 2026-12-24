import React, { useRef, useState, useEffect } from 'react';
import { Download } from 'lucide-react';
import Modal from '../ui/Modal';
import { translator } from '../../lib/i18n';
import './Certificate.css';

// A printable result sheet for a mock exam. It is not an official document: the
// score is labelled as an estimate (or raw points) and no identifier or percentile
// is invented for it.
export default function CertificateModal({ isOpen, onClose, result, user, grade, lang = 'uz' }) {
  const tx = translator(lang);
  const sheetRef = useRef(null);
  const frameRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    const update = () => {
      if (frameRef.current) setScale(Math.min(1, frameRef.current.clientWidth / 1000));
    };
    update();
    const t = setTimeout(update, 100);
    window.addEventListener('resize', update);
    return () => { clearTimeout(t); window.removeEventListener('resize', update); };
  }, [isOpen]);

  if (!isOpen || !result) return null;

  const handleDownload = async () => {
    if (!sheetRef.current) return;
    setIsDownloading(true);
    setError('');
    const node = sheetRef.current;
    const original = node.style.transform;
    // html2canvas 1.4 reads the page's html and body backgrounds and cannot parse the
    // oklch tokens there: lend them the sheet's sRGB paper for the capture.
    const bg = getComputedStyle(node).backgroundColor;
    const roots = [document.documentElement, document.body];
    const saved = roots.map(el => el.style.backgroundColor);
    try {
      roots.forEach(el => { el.style.backgroundColor = bg; });
      node.style.transform = 'scale(1)';
      const { default: html2canvas } = await import('html2canvas');
      const canvas = await html2canvas(node, { scale: 2, useCORS: true, backgroundColor: bg });
      const link = document.createElement('a');
      link.download = `189prep_natija_${(user?.full_name || 'student').replace(/\s+/g, '_')}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch (err) {
      console.error('Certificate download failed:', err);
      setError(tx('Rasmni yuklab bo\'lmadi. Qayta urinib ko\'ring.', 'Не удалось скачать картинку. Попробуйте ещё раз.'));
    } finally {
      node.style.transform = original;
      roots.forEach((el, i) => { el.style.backgroundColor = saved[i]; });
      setIsDownloading(false);
    }
  };

  const userName = user?.full_name || "O'quvchi";
  const subjectName = result?.subject?.name || 'Subject';
  const displayGrade = !grade || grade === 'Fail' || grade === '-' ? 'Not graded' : grade;
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  const stats = result.rawOnly
    ? [
        { label: 'Raw points', value: `${result.earnedBall}` },
        { label: 'Score type', value: 'Raw' },
        { label: 'Issue date', value: today },
      ]
    : [
        { label: 'Estimated score', value: `${result.earnedBall} / ${result.maxBall}` },
        { label: 'Estimated grade', value: displayGrade },
        { label: 'Issue date', value: today },
      ];

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={tx('Natija varag\'i', 'Лист результата')}
      labelClose={tx('Yopish', 'Закрыть')}
      width="1080px"
      footer={
        <>
          {error && <p className="help help--error" role="alert">{error}</p>}
          <button type="button" className="btn" onClick={onClose}>{tx('Yopish', 'Закрыть')}</button>
          <button type="button" className="btn btn--primary" onClick={handleDownload} disabled={isDownloading}>
            <Download size={16} aria-hidden="true" /> {isDownloading ? tx('Tayyorlanmoqda…', 'Готовим…') : tx('PNG yuklab olish', 'Скачать PNG')}
          </button>
        </>
      }
    >
      <p className="t-small t-muted">{tx('Mashq uchun natija varag\'i. Rasmiy sertifikat emas.', 'Лист результата тренировочного теста. Это не официальный сертификат.')}</p>
      <div ref={frameRef} className="cert-frame">
        <div style={{ width: `${1000 * scale}px`, height: `${707 * scale}px` }}>
          <div ref={sheetRef} className="cert" style={{ transform: `scale(${scale})` }}>
            <div className="cert__border" aria-hidden="true" />
            <div className="cert__body">
              <img src="/logo-189prep-ink.png" alt="189 PREP" className="cert__logo" width="557" height="156" />
              <h3 className="cert__title">Mock National Certificate</h3>
              <p className="cert__lead">This certifies that</p>
              <p className="cert__name">{userName}</p>
              <p className="cert__text">
                has completed the <strong>{subjectName}</strong> mock examination organised by <strong>189 PREP</strong>.
              </p>
              <dl className="cert__stats">
                {stats.map((s) => (
                  <div key={s.label}>
                    <dt>{s.label}</dt>
                    <dd>{s.value}</dd>
                  </div>
                ))}
              </dl>
              <p className="cert__note">
                This sheet records a <strong>189 PREP</strong> mock examination and is for practice only. It is not an official National Certificate issued by government authorities.
                {result.rawOnly
                  ? ' The figure shown is raw points from the mock paper.'
                  : ' The score is a linear estimate on the 75-point scale; official scores are calculated by UZBMB using the Rasch model and may differ.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
