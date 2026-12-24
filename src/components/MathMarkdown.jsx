// Markdown with formulas ($…$, $$…$$, \(…\), \[…\]), as the AI writes them. Formulas are set
// aside before Markdown reads the text, because it treats \, _ and * as its own signs.
import React from 'react';
import ReactMarkdown from 'react-markdown';
import katex from 'katex';
import { extractMath, MATH_MARK } from './mathFormat';

export default function MathMarkdown({ children }) {
  const { text, formulas } = extractMath(children);
  const code = ({ node: _node, children: body, ...props }) => {
    const mark = MATH_MARK.exec(String(body));
    const f = mark && formulas[Number(mark[1])];
    if (!f) return <code {...props}>{body}</code>;
    return <span dangerouslySetInnerHTML={{ __html: katex.renderToString(f.value, { displayMode: f.block, throwOnError: false }) }} />;
  };
  return <ReactMarkdown components={{ code }}>{text}</ReactMarkdown>;
}
