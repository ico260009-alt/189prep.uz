import React, { useState } from 'react';
import { PlayCircle } from 'lucide-react';
import Modal from '../../../components/ui/Modal';

export default function ALevelConfigModal({ isOpen, onClose, onStart, availablePapers, isUz }) {
  const [level, setLevel] = useState('AS'); // 'AS' or 'A2'
  const [combo, setCombo] = useState('P1_P4');
  const [error, setError] = useState(null);


  if (!isOpen) return null;

  const handleStart = () => {
    let requiredPapers = [];
    if (level === 'AS') {
      if (combo === 'P1_P4') requiredPapers = [1, 4];
      if (combo === 'P1_P5') requiredPapers = [1, 5];
      if (combo === 'P1_P2') requiredPapers = [1, 2];
    } else {
      if (combo === 'P1_P3_P4_P5') requiredPapers = [1, 3, 4, 5];
      if (combo === 'P1_P3_P5_P6') requiredPapers = [1, 3, 5, 6];
    }

    // Group papers by variant
    const groups = {};
    availablePapers.forEach(p => {
      const variant = p.title.split(' - Paper')[0];
      if (!groups[variant]) groups[variant] = [];
      groups[variant].push(p);
    });

    // Find the first variant group that has all the required papers
    let selectedTests = [];
    let foundGroup = null;

    for (const variant in groups) {
      const papersInGroup = groups[variant];
      const hasAll = requiredPapers.every(num => papersInGroup.some(p => p.paper_number === num));
      if (hasAll) {
        selectedTests = requiredPapers.map(num => papersInGroup.find(p => p.paper_number === num));
        foundGroup = variant;
        break; // Use the first complete mock we find
      }
    }

    if (selectedTests.length !== requiredPapers.length) {
      setError(isUz ? 'Bu kombinatsiya uchun hamma paperlar hali qo‘shilmagan. Boshqasini tanlang.' : 'Для этой комбинации ещё не загружены все работы. Выберите другую.');
      return;
    }

    onStart({
      isALevel: true,
      level,
      combo,
      papers: selectedTests
    });
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={isUz ? 'A-Level mock sozlamalari' : 'Настройка A-Level'}
      labelClose={isUz ? 'Yopish' : 'Закрыть'}
    >
      <div className="stack stack-lg">
        <div className="field">
          <span className="label" id="alevel-level">{isUz ? 'Bosqich' : 'Уровень'}</span>
          <div className="groove" role="group" aria-labelledby="alevel-level">
            <button type="button" aria-pressed={level === 'AS'} onClick={() => { setLevel('AS'); setCombo('P1_P4'); setError(null); }}>AS Level</button>
            <button type="button" aria-pressed={level === 'A2'} onClick={() => { setLevel('A2'); setCombo('P1_P3_P4_P5'); setError(null); }}>{isUz ? 'To‘liq A-Level' : 'Полный A-Level'}</button>
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="alevel-combo">{isUz ? 'Paperlar' : 'Работы'}</label>
          <select id="alevel-combo" className="select" value={combo} onChange={e => { setCombo(e.target.value); setError(null); }}>
            {level === 'AS' ? (
              <>
                <option value="P1_P4">Paper 1 + Paper 4 (Mechanics)</option>
                <option value="P1_P5">Paper 1 + Paper 5 (Statistics)</option>
                <option value="P1_P2">Paper 1 + Paper 2 (Pure Math 2)</option>
              </>
            ) : (
              <>
                <option value="P1_P3_P4_P5">P1 + P3 + P4 + P5</option>
                <option value="P1_P3_P5_P6">P1 + P3 + P5 + P6</option>
              </>
            )}
          </select>
        </div>
        {error && <div className="notice notice--error" role="alert"><p>{error}</p></div>}
        <button type="button" onClick={handleStart} className="btn btn--primary btn--lg btn--block">
          <PlayCircle size={18} aria-hidden="true" /> {isUz ? 'Imtihonni boshlash' : 'Начать экзамен'}
        </button>
      </div>
    </Modal>
  );
}
