import React from 'react';
import katex from 'katex';
import { toMathSegments } from './mathFormat';

// Escape HTML entities to prevent XSS in non-math text
function escapeHtml(text) {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export default function MathText({ children, style, className }) {
  if (!children) return null;
  
  const parts = toMathSegments(children);

  return (
    <div className={`math-text-container ${className || ''}`} style={{ ...style, lineHeight: '1.6', display: 'inline-block', width: '100%' }}>
      {parts.map((part, index) => {
        if (part.type !== 'text') {
          try {
            const html = katex.renderToString(part.value, { displayMode: part.type === 'block', throwOnError: false });
            return <span key={index} dangerouslySetInnerHTML={{ __html: html }} />;
          } catch {
            return <span key={index}>{part.value}</span>;
          }
        } else {
          return <span key={index} dangerouslySetInnerHTML={{ __html: escapeHtml(part.value).replace(/\n/g, '<br/>') }} />;
        }
      })}
    </div>
  );
}
