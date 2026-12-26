// node tests/qa/report.mjs <beforeDir> [afterDir]: TEST_CASES.csv, QA_REPORT.md, BUGS.md, FIX_PLAN.md, FINAL_REPORT data.
import fs from 'node:fs';
import path from 'node:path';
import { cases, CATEGORIES } from './harness.mjs';
import { BUGS, SEV } from './bugs.mjs';
await import('./cases1.mjs'); await import('./cases2.mjs'); await import('./cases3.mjs');
const [bDir, aDir] = process.argv.slice(2);
const load = (d) => new Map(JSON.parse(fs.readFileSync(path.join(d, 'results.json'), 'utf8')).map((r) => [r.id, r]));
const B = load(bDir); const A = aDir ? load(aDir) : null;
const ICON = { PASS: '✅ PASS', FAIL: '❌ FAIL', PARTIAL: '⚠️ PARTIAL', BLOCKED: '🔒 BLOCKED', 'NOT TESTED': '⏳ NOT TESTED' };
const FULL = { Critical: '🔴 Critical', High: '🟠 High', Medium: '🟡 Medium', Low: '🟢 Low' };
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const actual = (r) => {
  if (r.blocked) return r.blocked;
  const bad = r.checks.filter((c) => !c.ok).map((c) => `Не выполнено: ${c.text}${c.detail ? ` (${c.detail})` : ''}`);
  const ok = r.checks.filter((c) => c.ok).length;
  return one([...bad, r.error ? `Сценарий прерван: ${r.error.replace(/\u001b?\[\d+m/g, '')}` : '', `Проверок выполнено успешно: ${ok} из ${r.checks.length}`].filter(Boolean).join('. '));
};
const order = 'CHML';
const bugsOf = (id) => BUGS.filter((b) => b.tc.includes(id));
const sevOf = (id, r) => { if (r.status === 'PASS') return ''; const s = bugsOf(id).map((b) => b.sev).sort((x, y) => order.indexOf(x) - order.indexOf(y))[0]; return s ? SEV[s] : (FULL[cases.find((c) => c.id === id).sev] || '—'); };
const shot = (dir, r, id) => (fs.existsSync(`screenshots/${dir}/${id}.jpg`) && r.status !== 'PASS' ? `screenshots/${dir}/${id}.jpg` : 'tests/qa (автотест)');
const stats = (M) => { const n = { PASS: 0, FAIL: 0, PARTIAL: 0, BLOCKED: 0, 'NOT TESTED': 0 }; for (const r of M.values()) n[r.status] += 1; const exec = n.PASS + n.FAIL + n.PARTIAL; return { ...n, exec, rate: (n.PASS / exec) * 100, cover: (exec / 108) * 100 }; };
const openAfter = (b) => b.tc.some((id) => A && A.get(id).status !== 'PASS');
const score = (M, open) => { const s = stats(M); const pass = ((s.PASS + s.PARTIAL / 2) / s.exec) * 100; const pen = open.reduce((x, b) => x + { C: 15, H: 3, M: 1, L: 0.25 }[b.sev], 0); return { pass, pen, total: Math.round(pass / 2 + Math.max(0, 100 - pen) / 2) }; };
export { stats, score };
const q = (s) => `"${one(s).replace(/"/g, '""')}"`;

const head = ['ID', 'Категория', 'Название', 'Страница', 'Предусловия', 'Шаги', 'Ожидаемый результат', 'Фактический результат', 'Статус', 'Серьёзность', 'Доказательство', 'Рекомендация', ...(A ? ['Статус после исправлений', 'Фактический результат после исправлений'] : [])];
const lines = cases.map((c) => { const r = B.get(c.id); const rec = r.status === 'PASS' ? '' : r.status === 'BLOCKED' ? 'Проверить вручную на реальном аккаунте' : bugsOf(c.id).map((b) => `${b.id}: ${b.fix}`).join(' '); return [c.id, c.category, c.name, c.page, c.pre, c.steps, c.exp, actual(r), ICON[r.status], sevOf(c.id, r), shot('before', r, c.id), rec, ...(A ? [ICON[A.get(c.id).status], actual(A.get(c.id))] : [])].map(q).join(','); });
fs.writeFileSync('TEST_CASES.csv', `\uFEFF${[head.map(q).join(','), ...lines].join('\r\n')}\r\n`);

const table = (M, dir) => CATEGORIES.map((cat) => `### ${cat}\n\n| ID | Тест | Страница | Статус | Серьёзность | Что получилось | Доказательство |\n|---|---|---|---|---|---|---|\n${cases.filter((c) => c.category === cat).map((c) => { const r = M.get(c.id); const s = shot(dir, r, c.id); return `| ${c.id} | ${c.name} | ${c.page} | ${ICON[r.status]} | ${sevOf(c.id, r) || '—'} | ${actual(r).replace(/\|/g, '\\|').replace(/</g, '&lt;').slice(0, 330)} | ${s.startsWith('screenshots') ? `[снимок](${s})` : 'автотест'} |`; }).join('\n')}`).join('\n\n');
const s = stats(B); const sc = score(B, BUGS);
const list = (f) => BUGS.filter(f).map((b) => `- **${b.id}** (${SEV[b.sev]}): ${b.title} (${b.tc.join(', ')})`).join('\n');
const pick = (...ids) => list((b) => ids.includes(b.id));
const bySev = (k) => BUGS.filter((b) => b.sev === k).length;
fs.writeFileSync('QA_REPORT.md', `# Отчёт о тестировании 189prep.uz: исходное состояние, до исправлений

> Итоги после исправлений: [QA_REPORT_FINAL.md](QA_REPORT_FINAL.md). Все шаги, предусловия и ожидаемые результаты: [TEST_CASES.csv](TEST_CASES.csv).

## Как проводилось тестирование

- Проверялась **локальная копия** проекта: сборка исходного кода, сервер \`server.js\` и отдельная база Supabase в Docker со всеми миграциями. Ссылка на сайт в задании не была указана, а правила проекта запрещают создавать данные на рабочем сайте. **Рабочий сайт 189prep.uz не проверялся.**
- 108 тестов прошли в настоящем браузере: Chromium, а также Firefox (TC-107) и WebKit, движок Safari (TC-108). Каждый тест создаёт своего ученика, данные сверяются с базой.
- Размеры экрана: 360×800, 390×844, 768×1024, 1366×768, 1920×1080.
- Письма приходили на локальный почтовый сервер. Реальных платежей и сообщений не было.
- **Ответы ИИ имитировались**: ключей Groq и Gemini нет. Проверено поведение сайта вокруг ИИ, но не качество ответов. Распознавание PDF через ИИ не проверялось.

## Итоги

| № | Показатель | Значение |
|---|---|---|
| 1 | Всего тест-кейсов | 108 |
| 2 | ✅ Пройдено | ${s.PASS} |
| 3 | ❌ Провалено | ${s.FAIL} |
| 4 | ⚠️ Частично | ${s.PARTIAL} |
| 5 | 🔒 Заблокировано и ⏳ не выполнено | ${s.BLOCKED + s['NOT TESTED']} |
| 6 | Успешность среди выполненных | ${s.rate.toFixed(1)}% (${s.PASS} из ${s.exec}) |
| 7 | Покрытие из 108 | ${s.cover.toFixed(1)}% (${s.exec} из 108) |
| 15 | Готовность к запуску | **${sc.total} из 100** |

**Как посчитана готовность:** среднее двух чисел. Первое: доля пройденных тестов, где частичный считается за половину (${sc.pass.toFixed(1)}). Второе: 100 минус штрафы за баги: критический 15, высокий 3, средний 1, низкий 0,25 (100 − ${sc.pen} = ${100 - sc.pen}).

## 8. Найденные ошибки: ${BUGS.length}

🔴 ${bySev('C')} · 🟠 ${bySev('H')} · 🟡 ${bySev('M')} · 🟢 ${bySev('L')}. Подробно, с шагами и причинами: [BUGS.md](BUGS.md).

${list(() => true)}

## 9. Критические проблемы

${list((b) => b.sev === 'C')}

## 10. Неработающие кнопки и функции

${pick('BUG-02', 'BUG-03', 'BUG-05', 'BUG-16', 'BUG-17')}

## 11. Недоделанные функции

${pick('BUG-02', 'BUG-10', 'BUG-12', 'BUG-14', 'BUG-21')}

## 12. Проблемы мобильной версии

Все девять тестов мобильной версии пройдены: горизонтальной прокрутки нет, меню, экзамен, окна и админка работают от 360 px. Общие ошибки сайта на телефоне те же.

## 13. Проблемы удобства

${pick('BUG-07', 'BUG-13', 'BUG-14', 'BUG-15', 'BUG-19', 'BUG-20', 'BUG-22', 'BUG-25', 'BUG-30', 'BUG-35')}

## 14. План исправлений

См. [FIX_PLAN.md](FIX_PLAN.md).

## Результаты всех 108 тестов

${table(B, 'before')}
`);
const img = (b) => { const t = b.tc.find((id) => fs.existsSync(`screenshots/before/${id}.jpg`)); return t ? `[screenshots/before/${t}.jpg](screenshots/before/${t}.jpg)` : 'автотест'; };
const FIXED = fs.existsSync('tests/qa/fixes.json') ? JSON.parse(fs.readFileSync('tests/qa/fixes.json', 'utf8')) : {};
fs.writeFileSync('BUGS.md', `# Найденные ошибки\n\nВсего ${BUGS.length}: 🔴 ${bySev('C')}, 🟠 ${bySev('H')}, 🟡 ${bySev('M')}, 🟢 ${bySev('L')}. Описано поведение до исправлений.\n\n${BUGS.map((b) => `## ${b.id}. ${b.title}\n\n- **Серьёзность:** ${SEV[b.sev]}\n- **Тесты:** ${b.tc.join(', ')}\n- **Шаги:** ${b.steps}\n- **Что происходит:** ${b.actual}\n- **Причина:** ${b.cause}\n- **Как исправить:** ${b.fix}\n- **Доказательство:** ${img(b)}${A ? `\n- **Состояние:** ${openAfter(b) ? '❌ не исправлено' : '✅ исправлено и проверено'}${FIXED[b.id] ? `. ${FIXED[b.id]}` : ''}` : ''}`).join('\n\n')}\n`);
fs.writeFileSync('FIX_PLAN.md', `# План исправлений\n\nПорядок: от критических к низким. Общие причины исправляются вместе.\n\n| Очередь | Ошибка | Серьёзность | Что сделать | Проверка |${A ? ' Состояние |' : ''}\n|---|---|---|---|---|${A ? '---|' : ''}\n${BUGS.map((b, i) => `| ${i + 1} | ${b.id}. ${b.title} | ${SEV[b.sev]} | ${b.fix} | ${b.tc.join(', ')} |${A ? ` ${openAfter(b) ? '❌' : '✅'} |` : ''}`).join('\n')}\n\nBUG-02, 03, 11, 21 и 23 требуют новой миграции базы. Её нужно применить к рабочей базе отдельно, до публикации нового кода.\n`);
if (A) {
  const a = stats(A); const open = BUGS.filter(openAfter); const sa = score(A, open);
  fs.writeFileSync('tests/qa/.final.md', `| Показатель | ДО | ПОСЛЕ |\n|---|---|---|\n| ✅ Пройдено | ${s.PASS} | ${a.PASS} |\n| ❌ Провалено | ${s.FAIL} | ${a.FAIL} |\n| ⚠️ Частично | ${s.PARTIAL} | ${a.PARTIAL} |\n| 🔒 Заблокировано | ${s.BLOCKED} | ${a.BLOCKED} |\n| Успешность среди выполненных | ${s.rate.toFixed(1)}% | ${a.rate.toFixed(1)}% |\n| Покрытие из 108 | ${s.cover.toFixed(1)}% | ${a.cover.toFixed(1)}% |\n| Открытых ошибок | ${BUGS.length} | ${open.length} |\n| Готовность (0–100) | ${sc.total} | ${sa.total} |\n\n<!-- tests -->\n\n| ID | Тест | ДО | ПОСЛЕ |\n|---|---|---|---|\n${cases.map((c) => `| ${c.id} | ${c.name} | ${ICON[B.get(c.id).status]} | ${ICON[A.get(c.id).status]} |`).join('\n')}\n`);
  console.log('open:', open.map((b) => b.id).join(), sa);
}
const cov = new Set(BUGS.flatMap((b) => b.tc)); console.log('not passed without a bug:', [...B.values()].filter((r) => ['FAIL', 'PARTIAL'].includes(r.status) && !cov.has(r.id)).map((r) => r.id).join() || 'none', '| bug tc that passed:', [...cov].filter((id) => B.get(id).status === 'PASS').join() || 'none', s, sc);
process.exit(0);
