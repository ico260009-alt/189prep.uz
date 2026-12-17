import React, { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource-variable/onest'
import '@fontsource/geist-mono/latin-400.css'
import 'katex/dist/katex.min.css'
import './styles/app.css'
import App from './App.jsx'

// Styles hide reveal and drawer states only under .js, so nothing is invisible if the script fails.
document.documentElement.classList.add('js')

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, info) {
    console.error(error, info?.componentStack);
  }
  render() {
    if (this.state.hasError) {
      const ru = (() => { try { return JSON.parse(localStorage.getItem('app_lang')) === 'ru'; } catch { return false; } })();
      return (
        <main className="container" style={{ paddingBlock: 'var(--space-3xl)' }}>
          <div className="state" role="alert">
            <p className="state__title">{ru ? 'Страница не загрузилась' : 'Sahifa yuklanmadi'}</p>
            <p className="state__body">
              {ru
                ? 'Произошла ошибка в приложении. Обновите страницу; если ошибка повторится, напишите нам в Telegram.'
                : "Ilovada xatolik yuz berdi. Sahifani yangilang; xato takrorlansa, bizga Telegram orqali yozing."}
            </p>
            <div className="cluster">
              <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
                {ru ? 'Обновить страницу' : 'Sahifani yangilash'}
              </button>
              <a className="btn" href="/">{ru ? 'На главную' : 'Bosh sahifa'}</a>
            </div>
            {this.state.error && (
              <details className="t-small t-muted">
                <summary>{ru ? 'Технические детали' : 'Texnik tafsilotlar'}</summary>
                <pre style={{ whiteSpace: 'pre-wrap' }}>{String(this.state.error)}</pre>
              </details>
            )}
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
)
