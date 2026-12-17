import React from 'react';

// The three non-full states every data region draws (loading, empty, error).
export function LoadingState({ label = 'Yuklanmoqda…', center = false }) {
  return (
    <div className={`state ${center ? 'state--center' : ''}`} role="status" aria-live="polite">
      <div className="cluster"><span className="spinner" aria-hidden="true" /><span className="t-muted">{label}</span></div>
    </div>
  );
}

export function EmptyState({ title, body, action, center = false }) {
  return (
    <div className={`state ${center ? 'state--center' : ''}`}>
      <p className="state__title">{title}</p>
      {body && <p className="state__body">{body}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ title, body, onRetry, retryLabel = "Qayta urinish", center = false }) {
  return (
    <div className={`state ${center ? 'state--center' : ''}`} role="alert">
      <p className="state__title">{title}</p>
      {body && <p className="state__body">{body}</p>}
      {onRetry && <button type="button" className="btn" onClick={onRetry}>{retryLabel}</button>}
    </div>
  );
}

export function PageHead({ title, lead, actions }) {
  return (
    <header className="page-head">
      <div>
        <h1 className="t-page">{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      {actions && <div className="cluster">{actions}</div>}
    </header>
  );
}
