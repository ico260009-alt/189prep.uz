import React from 'react';

// Two languages: a groove with both visible beats a dropdown.
export default function LangSwitch({ lang, setLang }) {
  return (
    <div className="groove" role="group" aria-label="Til / Язык">
      <button type="button" aria-pressed={lang === 'uz'} onClick={() => setLang('uz')} lang="uz">O'zbekcha</button>
      <button type="button" aria-pressed={lang === 'ru'} onClick={() => setLang('ru')} lang="ru">Русский</button>
    </div>
  );
}
