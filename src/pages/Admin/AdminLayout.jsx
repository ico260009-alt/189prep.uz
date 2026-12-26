import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  LayoutDashboard, Users, BookOpen, Settings, LogOut, ArrowLeft, BarChart2, Bell, Shield, FileText, List, Menu, X,
} from 'lucide-react';
import Wordmark from '../../components/ui/Wordmark';
import { LoadingState } from '../../components/ui/States';
import './Admin.css';

const VIEWS = {
  dashboard: lazy(() => import('./views/AdminDashboard')),
  users: lazy(() => import('./views/AdminUsers')),
  tests: lazy(() => import('./views/AdminTests')),
  analytics: lazy(() => import('./views/AdminAnalytics')),
  reports: lazy(() => import('./views/AdminReports')),
  notifications: lazy(() => import('./views/AdminNotifications')),
  audit: lazy(() => import('./views/AdminAuditLogs')),
  security: lazy(() => import('./views/AdminSecurity')),
  settings: lazy(() => import('./views/AdminSettings')),
};

const NAV = [
  { group: 'Boshqaruv', items: [
    { id: 'dashboard', label: 'Umumiy holat', icon: LayoutDashboard },
    { id: 'users', label: 'Foydalanuvchilar', icon: Users },
    { id: 'tests', label: 'Testlar', icon: BookOpen },
  ] },
  { group: 'Sifat', items: [
    { id: 'analytics', label: 'Savollar tahlili', icon: BarChart2 },
    { id: 'reports', label: 'Hisobotlar', icon: FileText },
  ] },
  { group: 'Tizim', items: [
    { id: 'notifications', label: 'Xabarnomalar', icon: Bell },
    { id: 'audit', label: 'Audit jurnali', icon: List },
    { id: 'security', label: 'Xavfsizlik', icon: Shield },
    { id: 'settings', label: 'Sozlamalar', icon: Settings },
  ] },
];

export default function AdminLayout({ onLogout, onExitAdmin }) {
  // The section is in the address (?view=), so the browser's Back button moves between
  // sections. Without it: the section that was open last.
  const [params, setParams] = useSearchParams();
  const [lastView] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('admin_activeView'));
      return Object.hasOwn(VIEWS, saved) ? saved : 'dashboard';
    } catch { return 'dashboard'; }
  });
  const asked = params.get('view');
  const activeView = asked && Object.hasOwn(VIEWS, asked) ? asked : lastView;
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => { try { localStorage.setItem('admin_activeView', JSON.stringify(activeView)); } catch { /* storage blocked */ } }, [activeView]);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const go = (id) => { if (id !== activeView) setParams({ view: id }); setMenuOpen(false); };
  const View = VIEWS[activeView];

  return (
    <div className="shell admin">
      <div className="shell__topbar">
        <span className="cluster"><Wordmark onClick={() => go('dashboard')} /><span className="tag tag--ink">Admin</span></span>
        <button type="button" className="btn btn--icon btn--ghost" aria-expanded={menuOpen} aria-controls="admin-nav" aria-label="Menyu" onClick={() => setMenuOpen((v) => !v)}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      <aside id="admin-nav" className="shell__sidebar" data-open={menuOpen}>
        <span className="cluster"><Wordmark onClick={() => go('dashboard')} /><span className="tag tag--ink">Admin</span></span>
        <nav className="shell__nav" aria-label="Admin bo'limlari">
          {NAV.map((g) => (
            <React.Fragment key={g.group}>
              <span className="shell__nav-label">{g.group}</span>
              {g.items.map((it) => (
                <button key={it.id} type="button" className="nav-item" aria-current={activeView === it.id ? 'page' : undefined} onClick={() => go(it.id)}>
                  <it.icon size={18} aria-hidden="true" /> <span>{it.label}</span>
                </button>
              ))}
            </React.Fragment>
          ))}
        </nav>
        <div className="shell__foot stack">
          <button type="button" className="nav-item" onClick={onExitAdmin}>
            <ArrowLeft size={18} aria-hidden="true" /> <span>O'quvchi paneliga</span>
          </button>
          <button type="button" className="nav-item" onClick={onLogout}>
            <LogOut size={18} aria-hidden="true" /> <span>Chiqish</span>
          </button>
        </div>
      </aside>
      {menuOpen && <div className="shell__scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <main className="shell__main">
        <div className="shell__content admin__content">
          <Suspense fallback={<LoadingState />}>
            <View />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
