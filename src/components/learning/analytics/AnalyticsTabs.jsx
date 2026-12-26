// The two screens about results: analytics (/progress) and the points map (/points).
import { Link } from 'react-router-dom';
import './analytics.css';

const TABS = [['progress', 'Tahlil', 'Аналитика'], ['points', 'Ball xaritasi', 'Карта баллов']];

export default function AnalyticsTabs({ active, lang }) {
  return (
    <nav className="tabs an-tabs" aria-label={lang === 'ru' ? 'Аналитика и карта баллов' : 'Tahlil va ball xaritasi'}>
      {TABS.map(([id, uz, ru]) => (
        <Link key={id} to={`/${id}`} className="tab" aria-current={active === id ? 'page' : undefined}>{lang === 'ru' ? ru : uz}</Link>
      ))}
    </nav>
  );
}
