import { category, tc, sleep } from './harness.mjs';
import { T, PASSWORD } from './seed.mjs';

const VIEWS = [['dashboard', 'Bosh sahifa', /Xayrli/], ['mocks', 'Mock testlar', 'Mock testlar'], ['mistakes', 'Xatolar', 'Xatolar ustida ishlash'], ['bookmarks', 'Saqlanganlar', 'Saqlangan savollar'], ['results', 'Natijalarim', 'Natijalarim'], ['progress', 'Tahlil', 'Tahlil'], ['ai-tutor', 'AI ustoz', 'AI ustoz'], ['essay-review', 'Esse tekshiruvi', 'Esse tekshiruvi'], ['pricing', 'Obuna', 'Obuna'], ['profile', 'Profil', 'Profil']];

// ───────────────────────────────────────────────────────────── 1
category('1. Навигация и маршрутизация');

tc('Главная страница и якоря меню', '/', { pre: 'Гость', steps: '1. Открыть /. 2. Нажать каждый из 4 пунктов меню.', exp: 'Страница открывается без ошибок, каждый пункт прокручивает к своему разделу', sev: 'Medium' }, async (t) => {
  const p = await t.page(); await t.open(p, '/');
  t.check(await p.getByRole('heading', { level: 1 }).isVisible(), 'заголовок главной виден');
  for (const id of ['how', 'formats', 'pricing', 'faq']) {
    await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(300);
    await p.locator(`.site-bar__links a[href="#${id}"]`).click(); await p.waitForTimeout(900);
    const y = await p.locator(`#${id}`).evaluate((e) => e.getBoundingClientRect().top);
    t.check(y > -60 && y < 420, `пункт #${id} прокручивает к разделу`, `верх раздела на ${Math.round(y)}px`);
  }
  t.clean();
});

tc('Переходы по всем пунктам бокового меню', '/dashboard и все разделы', { pre: 'Ученик Pro', steps: 'Нажать по очереди все 10 пунктов меню кабинета', exp: 'Меняется адрес, заголовок и активный пункт; ошибок нет', sev: 'High' }, async (t) => {
  const p = await t.page({ user: await t.user({ tier: 'pro' }) }); await t.open(p, '/dashboard');
  for (const [route, label, h1] of VIEWS) {
    await p.locator('.shell__sidebar .nav-item', { hasText: label }).first().click(); await t.settle(p);
    t.check(p.url().endsWith(`/${route}`) && await p.getByRole('heading', { level: 1, name: h1 }).first().isVisible().catch(() => false), `${label}: адрес и заголовок верны`, p.url());
    t.check(await p.locator('.nav-item[aria-current=page]').first().innerText() === label, `${label}: пункт выделен`);
    const err = p.locator('.state[role=alert]');
    if (!t.check(await err.count() === 0, `${label}: раздел загрузился`, await err.count() ? await err.first().innerText() : '')) await t.snap(p);
  }
  t.clean();
});

tc('Прямой адрес и обновление каждого раздела кабинета', 'Все разделы', { pre: 'Ученик Pro', steps: 'Открыть каждый из 11 адресов напрямую, нажать F5', exp: 'После обновления остаётся тот же раздел', sev: 'High' }, async (t) => {
  const p = await t.page({ user: await t.user({ tier: 'pro' }) });
  for (const [route, , h1] of [...VIEWS, ['custom-test', '', 'O‘z testingiz']]) {
    await t.open(p, `/${route}`); await p.reload(); await t.settle(p);
    t.check(p.url().endsWith(`/${route}`) && await p.getByRole('heading', { level: 1, name: h1 }).first().isVisible().catch(() => false), `/${route} открывается напрямую и после F5`, p.url());
  }
});

tc('Возврат на запрошенную страницу после входа', '/profile → /login', { pre: 'Гость, есть аккаунт', steps: '1. Открыть /profile. 2. Войти.', exp: 'Гость попадает на /login, после входа открывается /profile', sev: 'Medium' }, async (t) => {
  const u = await t.user(); const p = await t.page(); await t.open(p, '/profile');
  await p.waitForURL('**/login'); t.check(true, 'гость перенаправлен на /login');
  await t.loginUi(p, u); await p.waitForURL((x) => !x.pathname.startsWith('/login')); await sleep(1200);
  t.check(new URL(p.url()).pathname === '/profile', 'после входа открыта запрошенная страница /profile', `открыто ${new URL(p.url()).pathname}`);
});

tc('Несуществующий адрес: страница 404', '/netu-takoy', { pre: 'Гость; язык узбекский и русский', steps: '1. Открыть /netu-takoy. 2. Нажать кнопку возврата. 3. Повторить с русским языком.', exp: 'Страница 404 на выбранном языке, кнопка ведёт на главную', sev: 'Low' }, async (t) => {
  const p = await t.page(); await t.open(p, '/netu-takoy');
  t.check(await p.getByRole('heading', { name: 'Sahifa topilmadi' }).isVisible(), 'показана страница 404');
  await p.getByRole('button').first().click(); await p.waitForURL(`${t.base}/`); t.check(true, 'кнопка возвращает на главную');
  const r = await t.page({ lang: 'ru' }); await t.open(r, '/netu-takoy');
  t.soft(await r.getByText(/не найдена/i).first().isVisible().catch(() => false), 'при русском языке текст 404 на русском', await r.locator('h1').innerText());
});

tc('Кнопки браузера «Назад» и «Вперёд»', 'Кабинет', { pre: 'Ученик', steps: 'Пройти dashboard → mocks → profile → pricing, затем Назад ×3 и Вперёд ×2', exp: 'Каждый раз открывается верный раздел', sev: 'Medium' }, async (t) => {
  const p = await t.page({ user: await t.user() }); await t.open(p, '/dashboard');
  for (const l of ['Mock testlar', 'Profil', 'Obuna']) { await p.locator('.shell__sidebar .nav-item', { hasText: l }).click(); await t.settle(p); }
  for (const [dir, route, h] of [['goBack', '/profile', 'Profil'], ['goBack', '/mocks', 'Mock testlar'], ['goBack', '/dashboard', /Xayrli/], ['goForward', '/mocks', 'Mock testlar'], ['goForward', '/profile', 'Profil']]) {
    await p[dir](); await t.settle(p);
    t.check(p.url().endsWith(route) && await p.getByRole('heading', { level: 1, name: h }).isVisible(), `${dir === 'goBack' ? 'Назад' : 'Вперёд'} → ${route}`, p.url());
  }
  t.clean();
});

tc('Юридические страницы', '/legal/*', { pre: 'Гость', steps: 'Открыть 3 документа из подвала, нажать «Ortga qaytish», открыть /legal/abc', exp: 'Каждый документ открывается и возвращает назад; неизвестный документ даёт 404', sev: 'Low' }, async (t) => {
  const p = await t.page();
  for (const [link, h] of [['Maxfiylik siyosati', /MAXFIYLIK SIYOSATI/], ['Foydalanish shartlari', /FOYDALANISH SHARTLARI/], ['Ommaviy oferta', /OMMAVIY OFERTA/]]) {
    await t.open(p, '/'); await p.getByRole('contentinfo').getByRole('link', { name: link }).click(); await t.settle(p);
    t.check(await p.getByRole('heading', { level: 1, name: h }).isVisible(), `${link}: документ открыт`);
    await p.getByRole('button', { name: 'Ortga qaytish' }).click(); await p.waitForTimeout(400);
    t.check(new URL(p.url()).pathname === '/', `${link}: кнопка «Назад» возвращает на главную`, p.url());
  }
  await t.open(p, '/legal/abc');
  t.soft(await p.getByText('Sahifa topilmadi').isVisible().catch(() => false), 'неизвестный документ /legal/abc даёт 404', `показано: ${await p.locator('h1').first().innerText()}`);
});

tc('Служебные адреса без нужного состояния', '/admin, /exam, /practice, /exam/results, /results/…', { pre: 'Гость и обычный ученик', steps: 'Открыть адреса напрямую', exp: 'Гость → вход; ученик → 404 для админки и понятный раздел для остальных, без пустых экранов', sev: 'Medium' }, async (t) => {
  const g = await t.page();
  for (const r of ['/admin', '/exam', '/practice', '/exam/results']) { await t.open(g, r); t.check(g.url().endsWith('/login'), `гость ${r} → /login`, g.url()); }
  const p = await t.page({ user: await t.user() });
  for (const [r, want] of [['/admin', '/404'], ['/exam', '/mocks'], ['/practice', '/practice'], ['/exam/results', '/mocks'], ['/login', '/dashboard'], ['/', '/dashboard']]) { await t.open(p, r); t.check(p.url().endsWith(want), `ученик ${r} → ${want}`, p.url()); }
  await t.open(p, '/results/not-a-uuid'); t.check(await p.getByText('Natija topilmadi').isVisible(), 'неверный номер результата: понятное сообщение');
});

tc('Разделы админки, «Назад» и обновление', '/admin', { pre: 'Администратор', steps: '1. Открыть все 9 разделов. 2. F5. 3. Кнопка браузера «Назад».', exp: 'Все разделы загружаются, F5 сохраняет раздел, «Назад» возвращает в предыдущий раздел', sev: 'Medium' }, async (t) => {
  const p = await t.page({ user: await t.user({ role: 'admin' }) }); await t.open(p, '/dashboard');
  await p.locator('.nav-item', { hasText: 'Admin panel' }).click(); await t.settle(p);
  for (const [l, h] of [['Umumiy holat', 'Umumiy holat'], ['Foydalanuvchilar', 'Foydalanuvchilar'], ['Testlar', 'Testlar'], ['Savollar tahlili', 'Savollar va testlar tahlili'], ['Hisobotlar', 'Hisobotlar'], ['Xabarnomalar', 'Xabarnomalar'], ['Audit jurnali', 'Audit jurnali'], ['Xavfsizlik', 'Xavfsizlik'], ['Sozlamalar', 'Sozlamalar']]) {
    await p.locator('.nav-item', { hasText: l }).click(); await t.settle(p);
    t.check(await p.getByRole('heading', { level: 1, name: h }).isVisible().catch(() => false) && await p.locator('.state[role=alert], .notice--error').count() === 0, `раздел «${l}» загрузился`);
  }
  await p.locator('.nav-item', { hasText: 'Testlar' }).click(); await t.settle(p); await p.reload(); await t.settle(p);
  t.check(await p.getByRole('heading', { level: 1, name: 'Testlar' }).isVisible(), 'после F5 остаётся раздел «Testlar»');
  await p.goBack(); await t.settle(p);
  t.soft(p.url().includes('/admin'), '«Назад» возвращает в предыдущий раздел админки', `выход из админки на ${new URL(p.url()).pathname}`);
  t.clean();
});

// ───────────────────────────────────────────────────────────── 2
category('2. Регистрация, вход и выход');
const fillReg = async (p, v) => {
  await p.fill('#reg-name', v.name); await p.fill('#reg-email', v.email); await p.fill('#reg-password', v.pass); await p.fill('#reg-confirm', v.confirm ?? v.pass);
  if (v.agree !== false) for (const c of await p.locator('.auth__consents input').all()) await c.check();
};
const uniq = (s) => `${s}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`;

tc('Регистрация по email с подтверждением', '/register', { pre: 'Новый адрес, почта на локальном сервере', steps: '1. Заполнить форму. 2. Отправить. 3. Открыть ссылку из письма.', exp: 'Приходит письмо, по ссылке открывается кабинет, профиль создан', sev: 'Critical' }, async (t) => {
  const email = uniq('novyi'); const p = await t.page(); await t.open(p, '/register');
  await fillReg(p, { name: 'Dilnoza Karimova', email, pass: PASSWORD }); await p.locator('button[type=submit]').click();
  await p.getByRole('heading', { name: 'Pochtangizni tekshiring' }).waitFor(); t.check(true, 'показан экран «Проверьте почту»');
  const m = await t.mail(email); t.need(m?.link, 'письмо с ссылкой пришло');
  await p.goto(m.link); await p.waitForURL('**/onboarding**', { timeout: 10000 }).catch(() => {});
  t.check(p.url().includes('/onboarding'), 'ссылка открывает кабинет, новому ученику предложена цель', p.url());
  await p.getByRole('button', { name: 'Keyinroq' }).click(); await p.waitForURL('**/dashboard'); t.check(await p.getByRole('heading', { level: 1, name: /Dilnoza Karimova/ }).waitFor({ timeout: 4000 }).then(() => true, () => false), 'в кабинете видно имя');
  const [row] = await t.rows(t.db.from('profiles').select('role,subscription_tier,full_name').eq('email', email));
  t.check(row?.role === 'user' && row.subscription_tier === 'free', 'в БД создан бесплатный профиль ученика', JSON.stringify(row));
});

tc('Повторная регистрация на занятый email', '/register', { pre: 'Аккаунт уже есть', steps: 'Зарегистрироваться с тем же email и другим паролем', exp: 'Второй аккаунт не создаётся, старый пароль действует, ответ не раскрывает наличие аккаунта', sev: 'High' }, async (t) => {
  const u = await t.user(); const p = await t.page(); await t.open(p, '/register');
  await fillReg(p, { name: 'Boshqa Odam', email: u.email, pass: 'Drugoy-parol-77' }); await p.locator('button[type=submit]').click();
  await p.getByRole('heading', { name: 'Pochtangizni tekshiring' }).waitFor(); t.check(true, 'ответ нейтральный');
  t.check((await t.rows(t.db.from('profiles').select('id').eq('email', u.email))).length === 1, 'профиль остался один');
  t.check(!!(await t.session(u)), 'старый пароль работает');
});

tc('Проверка обязательных полей регистрации', '/register', { pre: 'Гость', steps: '1. Отправить пустую форму. 2. Разные пароли. 3. Без согласий.', exp: 'У каждого поля своё сообщение, запрос не уходит', sev: 'High' }, async (t) => {
  const p = await t.page(); let sent = 0; p.on('request', (r) => { if (r.url().includes('/api/auth/register')) sent += 1; });
  await t.open(p, '/register'); await p.locator('button[type=submit]').click();
  t.check(await p.locator('.help--error').count() >= 5, 'ошибки у всех пустых полей', `ошибок: ${await p.locator('.help--error').count()}`);
  await fillReg(p, { name: 'Ali Valiyev', email: uniq('x'), pass: PASSWORD, confirm: 'inoy-parol-1' }); await p.locator('button[type=submit]').click();
  t.check(await p.locator('#reg-confirm').getAttribute('aria-invalid') === 'true', 'несовпадение паролей отмечено');
  await p.fill('#reg-confirm', PASSWORD); await p.locator('.auth__consents input').first().uncheck(); await p.locator('button[type=submit]').click();
  t.check(await p.locator('#reg-terms-error').isVisible(), 'без согласия с условиями регистрация не идёт');
  t.check(sent === 0, 'ни один неверный вариант не отправлен на сервер', `запросов: ${sent}`);
});

tc('Вход с верным паролем и сохранение сессии', '/login', { pre: 'Есть аккаунт', steps: '1. Войти под аккаунтом Pro. 2. Открыть раздел «AI ustoz». 3. F5. 4. Открыть новую вкладку.', exp: 'Кабинет открыт, видны имя и Pro сразу после входа, вход сохраняется', sev: 'Critical' }, async (t) => {
  const u = await t.user({ name: 'Aziza Rahimova', tier: 'pro' }); const p = await t.page(); await t.open(p, '/login'); await t.loginUi(p, u);
  await p.waitForURL('**/dashboard'); const h = p.getByRole('heading', { level: 1, name: /Aziza Rahimova/ });
  await h.waitFor({ timeout: 4000 }).catch(() => {}); t.check(await h.isVisible(), 'приветствие с именем пользователя', await p.locator('h1').innerText());
  await p.locator('.shell__sidebar .nav-item', { hasText: 'AI ustoz' }).click(); await t.settle(p); if (!t.check(await p.locator('#tutor-input').isVisible(), 'сразу после входа Pro-разделы открыты', (await p.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 120))) await t.snap(p);
  await t.open(p, '/dashboard'); t.check(await h.isVisible(), 'после F5 вход сохранён');
  const q = await p.context().newPage(); await t.open(q, '/profile'); t.check(q.url().endsWith('/profile'), 'в новой вкладке вход сохранён', q.url());
  await sleep(500); t.check((await t.rows(t.db.from('login_logs').select('id').eq('user_id', u.id))).length >= 1, 'вход записан в журнал');
  t.clean();
});

tc('Вход с неверным паролем', '/login', { pre: 'Есть аккаунт', steps: '1. Ввести неверный пароль. 2. Ввести несуществующий email.', exp: 'Одинаковое понятное сообщение, вход не выполнен', sev: 'High' }, async (t) => {
  const u = await t.user(); const p = await t.page(); await t.open(p, '/login');
  await t.loginUi(p, u, 'neverniy-parol-1'); const a = await p.getByRole('alert').innerText();
  t.check(p.url().endsWith('/login') && a.length > 5, 'показана ошибка, вход не выполнен');
  t.check(await p.inputValue('#login-password') === '' && await p.inputValue('#login-email') === u.email, 'пароль очищен, email сохранён');
  await t.loginUi(p, { email: uniq('nikto'), password: 'x1234567' }); await p.waitForTimeout(600);
  t.check(await p.getByRole('alert').innerText() === a, 'для неизвестного email сообщение такое же');
  t.check(!/invalid|error/i.test(a), 'сообщение переведено, без технического текста', a);
});

tc('Выход из аккаунта', 'Кабинет', { pre: 'Ученик в кабинете', steps: '1. Нажать «Chiqish». 2. Назад. 3. Открыть /profile.', exp: 'Открыта главная, закрытые страницы недоступны', sev: 'High' }, async (t) => {
  const p = await t.page({ user: await t.user() }); await t.open(p, '/profile');
  await p.locator('.shell__foot .nav-item').click(); await sleep(800); t.check(new URL(p.url()).pathname === '/', 'после выхода открыта главная', `открыт ${new URL(p.url()).pathname}`);
  await p.goBack(); await t.settle(p); t.check(!await p.locator('.shell').isVisible(), '«Назад» не показывает кабинет', p.url());
  await t.open(p, '/profile'); t.check(p.url().endsWith('/login'), '/profile требует входа', p.url());
  t.check(await p.evaluate(() => !localStorage.getItem('sb-127-auth-token')), 'сессия удалена из браузера');
});

tc('Восстановление пароля по email', '/login → письмо → /reset-password', { pre: 'Есть аккаунт', steps: '1. «Parolni unutdingizmi?». 2. Ссылка из письма. 3. Новый пароль. 4. Войти.', exp: 'Новый пароль работает, старый нет', sev: 'Critical' }, async (t) => {
  const u = await t.user(); const p = await t.page(); await t.open(p, '/login');
  await p.getByRole('button', { name: 'Parolni unutdingizmi?' }).click(); await p.fill('#forgot-email', u.email); await p.locator('form button[type=submit]').click();
  await p.getByRole('heading', { name: 'Pochtangizni tekshiring' }).waitFor();
  const m = await t.mail(u.email); t.need(m?.link, 'письмо пришло'); await p.goto(m.link); await p.locator('#new-password').waitFor(); t.check(true, 'ссылка открывает форму нового пароля');
  await p.fill('#new-password', 'Novyi-parol-55'); await p.fill('#confirm-password', 'Novyi-parol-55'); await p.locator('button[type=submit]').click();
  await p.waitForURL('**/dashboard', { timeout: 8000 }); t.check(true, 'после смены открыт кабинет');
  t.check(!!(await t.session({ ...u, password: 'Novyi-parol-55' }).catch(() => null)), 'новый пароль работает');
  t.check(!(await t.session(u).catch(() => null)), 'старый пароль не работает');
});

tc('Вход без подтверждения email и повторное письмо', '/login', { pre: 'Аккаунт создан, email не подтверждён', steps: '1. Войти. 2. Нажать повторную отправку. 3. Открыть ссылку.', exp: 'Объяснено, что нужно подтверждение; письмо приходит, ссылка работает', sev: 'High' }, async (t) => {
  const email = uniq('nepodtv'); const r = await t.api('/api/auth/register', { fullName: 'Nodira Test', email, password: PASSWORD, confirmPassword: PASSWORD, acceptTerms: true, acceptPrivacy: true });
  t.need(r.status === 202, 'аккаунт создан', JSON.stringify(r)); await t.mail(email); await sleep(1200);
  const p = await t.page(); await t.open(p, '/login'); await t.loginUi(p, { email, password: PASSWORD });
  const a = p.getByRole('alert'); await a.waitFor(); t.check(/tasdiq/i.test(await a.innerText()), 'сообщение про подтверждение email', await a.innerText());
  const since = Date.now() - 300; await p.getByRole('button', { name: /qayta|yubor/i }).first().click();
  const m = await t.mail(email, since); t.need(m?.link, 'повторное письмо пришло'); await p.goto(m.link);
  await p.waitForURL('**/dashboard', { timeout: 9000 }).catch(() => {}); t.check(p.url().includes('/dashboard'), 'ссылка открывает кабинет', p.url());
});

tc('Вход через Google и Telegram', '/login', { pre: 'Нужны реальные аккаунты Google/Telegram и ключи бота', steps: 'Нажать кнопки входа через Google и Telegram', exp: 'Вход через внешний сервис', sev: '' }, async (t) => {
  t.blocked('Нужны реальные аккаунты и ключи внешних сервисов (Google OAuth, TELEGRAM_BOT_TOKEN), а telegram.org недоступен из тестовой среды. Серверная проверка подписи Telegram покрыта существующими API-тестами.');
});

// ───────────────────────────────────────────────────────────── 3
category('3. Личный кабинет и настройки');

tc('Сохранение профиля', '/profile', { pre: 'Ученик', steps: '1. Начать менять имя, уйти на другую вкладку и вернуться. 2. Изменить имя, телефон, вуз. 3. Сохранить. 4. F5. 5. Выйти и войти.', exp: 'Ввод не пропадает, все значения сохранены', sev: 'High' }, async (t) => {
  const u = await t.user(); const p = await t.page({ user: u }); await t.open(p, '/profile');
  await p.fill('#p-name', 'Hali saqlanmagan'); await t.tabReturn(p); const kept = await p.inputValue('#p-name'); t.check(kept === 'Hali saqlanmagan', 'несохранённый ввод не пропадает после переключения вкладки', `в поле снова «${kept}»`);
  await p.fill('#p-name', 'Jasur Aliyev'); await p.fill('#p-phone', '+998 90 123-45-67'); await p.fill('#p-uni', 'JIDU, Xalqaro huquq'); await p.getByRole('button', { name: 'Saqlash' }).click();
  await p.locator('.success-msg').waitFor(); t.check(true, 'показано сообщение об успехе');
  const ok = async () => await p.inputValue('#p-name') === 'Jasur Aliyev' && await p.inputValue('#p-phone') === '+998901234567' && await p.inputValue('#p-uni') === 'JIDU, Xalqaro huquq';
  await p.reload(); await p.locator('#p-name').waitFor(); t.check(await ok(), 'после F5 значения на месте');
  await p.locator('.shell__foot .nav-item').click(); await p.waitForURL(`${t.base}/`); await t.open(p, '/login'); await t.loginUi(p, u); await p.waitForURL('**/dashboard'); await sleep(800);
  t.check((await p.locator('h1').innerText()).includes('Jasur Aliyev'), 'на главной новое имя'); await t.open(p, '/profile'); await p.locator('#p-name').waitFor(); t.check(await ok(), 'после повторного входа значения на месте');
  t.clean();
});

tc('Дата экзамена в цели', '/onboarding?edit=1 → /profile', { pre: 'Ученик с целью', steps: '1. Указать 15.06.2027. 2. Сохранить. 3. F5.', exp: 'Профиль и форма показывают то же, что ввёл ученик', sev: 'High' }, async (t) => {
  const p = await t.page({ user: await t.user({ goal: { examSystem: 'milliy_sertifikat', subjects: ['matematika'], minutesPerDay: 30, studyDays: [1, 3, 5] } }) }); await t.open(p, '/onboarding?edit=1');
  await p.getByRole('radio', { name: 'Sanani bilaman' }).check({ force: true }); const f = p.locator('input[type=date]'); await f.fill('2027-06-15'); await p.getByRole('button', { name: 'Saqlash' }).click();
  await p.waitForURL((x) => !x.pathname.startsWith('/onboarding')); await t.open(p, '/profile'); await p.reload(); const kv = p.locator('.goal-kv'); await kv.waitFor(); const x = await kv.innerText(); t.check(/15/.test(x) && /iyun/i.test(x) && x.includes('2027'), 'в профиле 15 июня 2027', x.replace(/\s+/g, ' '));
  await t.open(p, '/onboarding?edit=1'); await f.waitFor(); const got = await f.inputValue(); t.check(got === '2027-06-15', 'в форме та же дата', got);
});

tc('Обратный отсчёт до экзамена на главной', '/profile → /dashboard', { pre: 'Ученик; часовой пояс Ташкент', steps: '1. Указать дату экзамена: завтра. 2. Открыть главную.', exp: 'Отсчёт соответствует указанной дате; в день экзамена экзамен не объявлен прошедшим', sev: 'Medium' }, async (t) => {
  const u = await t.user({ goal: { examSystem: 'milliy_sertifikat', subjects: ['matematika'], examDateKind: 'exact' } }); const p = await t.page({ user: u }); const day = (n) => new Date(Date.now() + n * 864e5 + 5 * 36e5).toISOString().slice(0, 10);
  await t.db.from('profiles').update({ exam_date: day(10) }).eq('id', u.id); await t.open(p, '/dashboard');
  const stat = p.locator('.goal-facts div', { hasText: 'Imtihongacha' }); const txt = (await stat.locator('dd').innerText()).replace(/\s+/g, ' '); t.check(/^(9|10) ?kun/.test(txt), 'за 10 дней показано 9–10 дней', txt);
  await t.db.from('profiles').update({ exam_date: day(0) }).eq('id', u.id); await t.open(p, '/dashboard'); const now = await stat.locator('dd').innerText();
  if (!t.soft(/bugun/i.test(now), 'в день экзамена показано «сегодня», а не «прошёл»', now)) await t.snap(p);
});

tc('Проверка номера телефона', '/profile', { pre: 'Ученик', steps: '1. Сохранить номера abc и 123. 2. Сохранить верный номер, затем стереть его и сохранить.', exp: 'Неверный номер отклонён с понятным сообщением, стёртый номер удаляется', sev: 'Medium' }, async (t) => {
  const u = await t.user(); const p = await t.page({ user: u }); await t.open(p, '/profile'); const save = p.getByRole('button', { name: 'Saqlash' });
  for (const bad of ['abc', '123']) { await p.fill('#p-phone', bad); await save.click(); await p.locator('.profile-error').waitFor(); t.check(/Telefon raqam formati/.test(await p.locator('.profile-error').innerText()), `«${bad}» отклонён с понятным текстом`, await p.locator('.profile-error').innerText()); }
  await p.fill('#p-phone', ''); await save.click(); await p.locator('.success-msg').waitFor(); t.check(await p.locator('.profile-error').count() === 0, 'пустой номер принимается'); const ph = (await t.rows(t.db.from('profiles').select('phone').eq('id', u.id)))[0].phone; await p.fill('#p-phone', '+998901112233'); await save.click(); await p.waitForTimeout(700); await p.fill('#p-phone', ''); await save.click(); await p.waitForTimeout(700); const kept = (await t.rows(t.db.from('profiles').select('phone').eq('id', u.id)))[0].phone; if (!t.check(!ph && !kept, 'стёртый номер удалён и из базы', `показано «сохранено», в базе остался ${kept}`)) await t.snap(p);
  await p.fill('#p-phone', '+998 (90) 123 45 67'); await save.click(); await p.waitForTimeout(700); t.soft(await p.locator('.profile-error').count() === 0, 'номер со скобками +998 (90) … принимается');
});

tc('Смена пароля из профиля', '/profile → письмо', { pre: 'Ученик', steps: '1. «Parolni yangilash havolasi». 2. Открыть ссылку из письма.', exp: 'Ссылка открывает форму нового пароля', sev: 'High' }, async (t) => {
  const u = await t.user(); const p = await t.page({ user: u }); await t.open(p, '/profile'); await p.getByRole('button', { name: 'Parolni yangilash havolasi' }).click();
  await p.getByText('Havola emailingizga yuborildi.').waitFor(); t.check(true, 'показано, что письмо отправлено'); const m = await t.mail(u.email); t.need(m?.link, 'письмо пришло');
  for (const [name, q] of [['в том же браузере', p], ['на другом устройстве', await t.page()]]) {
    if (name !== 'в том же браузере') { await p.goto(`${t.base}/profile`); const first = m.link; await sleep(1100); await p.getByRole('button', { name: 'Parolni yangilash havolasi' }).click(); for (let i = 0; i < 40 && m.link === first; i += 1) { await sleep(250); m.link = (await t.mail(u.email))?.link; } t.need(m.link !== first, 'пришло второе письмо'); }
    let landed = ''; q.on('framenavigated', (f) => { landed += ` ${f.url().replace(/#.*?(error_code=\w+|$).*/, ' $1')}`; }); await q.goto(m.link); await q.locator('#new-password').waitFor({ timeout: 6000 }).catch(() => {}); if (!t.check(await q.locator('#new-password').isVisible(), `ссылка ${name} открывает форму нового пароля`, `${landed} -> ${q.url().replace(/#.*/, '')}`)) await t.snap(q);
  }
});

const UZ_WORDS = /[a-zA-Z]+(lar|ni|ga|da|ish|ing)\b/;
tc('Русский язык в кабинете', 'Все разделы кабинета', { pre: 'Ученик Pro с результатом', steps: '1. Переключить на «Русский». 2. F5. 3. Открыть все разделы.', exp: 'Язык сохраняется, заголовки и меню на русском', sev: 'Medium' }, async (t) => {
  const p = await t.page({ user: await t.user({ tier: 'pro' }) }); await t.open(p, '/dashboard'); await p.getByRole('button', { name: 'Русский' }).click(); await p.reload(); await t.settle(p);
  for (const [r] of [...VIEWS, ['custom-test']]) { await t.open(p, `/${r}`); const h = await p.locator('h1').first().innerText(); t.check(/[а-я]/i.test(h), `/${r}: заголовок на русском`, h); }
  t.check((await p.locator('.shell__nav').innerText()).split('\n').filter((x) => UZ_WORDS.test(x)).length === 0, 'в меню нет узбекских слов');
});

tc('Русский язык на экзамене, в практике и результате', '/exam, /exam/results, /practice', { pre: 'Ученик, выбран русский язык', steps: '1. Начать тест. 2. Сдать. 3. Открыть результат. 4. Повторить ошибку.', exp: 'Кнопки и подписи на русском', sev: 'High' }, async (t) => {
  const p = await t.page({ user: await t.user(), lang: 'ru' }); await t.open(p, '/mocks'); await t.card(p, 'QA Aralash sinov').locator('.mock-card__actions button').first().click(); await p.getByTestId('exam-timer').waitFor();
  const exam = await p.locator('.exam__controls').innerText(); if (!t.check(/[а-я]/i.test(exam), 'кнопки экзамена на русском', exam.replace(/\n/g, ' / '))) await t.snap(p);
  await p.locator('.exam-option').first().click();
  await p.locator('.exam__side .btn-submit-exam').click(); await p.getByTestId('confirm-submit').click(); await p.locator('.results__ball').waitFor();
  const res = await p.locator('.results__head h1').innerText(); t.check(/[а-я]/i.test(res), 'экран результата на русском', res);
  await t.open(p, '/mistakes'); await p.locator('#mistakes-all').click(); await p.locator('.item .btn--sm').first().click(); await p.locator('.player__actions').waitFor(); const pr = await p.locator('.player__actions').innerText(); t.check(/[а-я]/i.test(pr), 'практика на русском', pr.replace(/\n/g, ' / '));
});

tc('Страница подписки для разных статусов', '/pricing', { pre: 'Аккаунты: бесплатный, активный Pro, истёкший Pro', steps: 'Открыть /pricing и /ai-tutor под каждым', exp: 'Статус верный; истёкший Pro не открывает платные разделы', sev: 'High' }, async (t) => {
  for (const [name, o, active] of [['бесплатный', {}, false], ['активный Pro', { tier: 'pro' }, true], ['истёкший Pro', { tier: 'pro', until: new Date(Date.now() - 864e5).toISOString() }, false]]) {
    const p = await t.page({ user: await t.user(o) }); await t.open(p, '/pricing'); const s = await p.locator('section').first().innerText();
    t.check(active === /gacha faol/.test(s), `${name}: статус на странице верный`, s.replace(/\n/g, ' ').slice(0, 120));
    await t.open(p, '/ai-tutor'); t.check(active === await p.locator('#tutor-input').isVisible(), `${name}: ИИ-наставник ${active ? 'открыт' : 'закрыт'}`);
  }
});

tc('Уведомления: счётчик, прочтение, закрытие', '/dashboard', { pre: 'У ученика 2 непрочитанных уведомления', steps: '1. Открыть колокольчик. 2. Отметить прочитанными. 3. F5. 4. Закрыть кликом и Escape.', exp: 'Счётчик исчезает и не возвращается, список закрывается', sev: 'Medium' }, async (t) => {
  const u = await t.user(); await t.rows(t.db.from('notifications').insert([1, 2].map((n) => ({ user_id: u.id, title: `Xabar ${n}`, message: 'Matn' }))));
  const p = await t.page({ user: u }); await t.open(p, '/dashboard'); await p.locator('.notif__count').waitFor(); t.check(await p.locator('.notif__count').innerText() === '2', 'счётчик показывает 2');
  await p.locator('.notif__btn').click(); await p.locator('.notif__item').first().waitFor(); t.check(await p.locator('.notif__item').count() === 2, 'видны оба уведомления'); await p.locator('.notif__head button').click(); await p.waitForTimeout(500);
  await p.reload(); await t.settle(p); t.check(await p.locator('.notif__count').count() === 0, 'после F5 непрочитанных нет');
  await p.locator('.notif__btn').click(); await p.locator('.notif__menu').waitFor(); await p.locator('h1').click(); t.check(await p.locator('.notif__menu').count() === 0, 'клик мимо закрывает список');
  await p.locator('.notif__btn').click(); await p.locator('.notif__menu').waitFor(); await p.keyboard.press('Escape'); t.soft(await p.locator('.notif__menu').count() === 0, 'Escape закрывает список');
});

// ───────────────────────────────────────────────────────────── 4
category('4. Кнопки, ссылки и интерактивные элементы');

tc('Кнопки призыва на главной', '/', { pre: 'Гость', steps: 'Нажать «Kirish» и все кнопки «Bepul boshlash»', exp: 'Каждая кнопка открывает вход', sev: 'High' }, async (t) => {
  const p = await t.page(); await t.open(p, '/'); const n = await p.getByRole('button', { name: 'Bepul boshlash' }).count(); t.check(n >= 4, 'кнопки найдены', n);
  for (let i = 0; i < n; i += 1) { await t.open(p, '/'); await p.getByRole('button', { name: 'Bepul boshlash' }).nth(i).click(); await p.waitForURL('**/login'); t.check(true, `кнопка «Bepul boshlash» №${i + 1} открывает вход`); }
  await t.open(p, '/'); await p.getByRole('button', { name: 'Kirish', exact: true }).click(); await p.waitForURL('**/login'); t.check(true, '«Kirish» открывает вход');
});

tc('Калькулятор балла ДТМ', '/', { pre: 'Гость', steps: '1. Двигать ползунки. 2. Нажать «Hammasi to‘g‘ri bo‘lsa?». 3. Все нули.', exp: 'Балл = 3,1a + 2,1b + 1,1c, максимум 189', sev: 'Medium' }, async (t) => {
  const p = await t.page(); await t.open(p, '/'); const box = p.getByRole('region', { name: 'DTM ballingizni hisoblang' }); const s = box.getByRole('slider');
  const set = async (v) => { for (let i = 0; i < 3; i += 1) await s.nth(i).fill(String(v[i])); await p.waitForTimeout(900); };
  const val = async () => (await box.innerText()).replace(/\s+/g, ' ');
  for (const [v, w] of [[[10, 10, 10], ['31,0', '21,0', '11,0']], [[0, 0, 0], ['0,0']], [[30, 30, 30], ['93,0', '63,0', '33,0']]]) { await set(v); const x = await val(); t.check(w.every((k) => x.includes(k)), `${v.join('/')} верных: слагаемые ${w.join(' + ')}`, x.slice(0, 200)); }
  await set([5, 5, 5]); await box.getByRole('button').click(); await p.waitForTimeout(1200); t.check(await s.nth(0).inputValue() === '30' && await s.nth(2).inputValue() === '30', 'кнопка «всё верно» ставит максимум');
});

tc('Разминка из трёх вопросов', '/', { pre: 'Гость', steps: '1. Пройти мышью. 2. «Ещё раз» и пройти с клавиатуры (A–D, Enter).', exp: 'Ответ проверяется, показан итог, работает клавиатура', sev: 'Low' }, async (t) => {
  const p = await t.page(); await t.open(p, '/'); const b = p.locator('#warmup'); await b.getByRole('button', { name: 'Boshlash' }).click();
  for (let i = 0; i < 3; i += 1) { await b.locator('.option').first().click(); t.check(await b.locator('.l-warmup__verdict').isVisible(), `вопрос ${i + 1}: ответ проверен`); await b.locator('.l-warmup__next').click(); }
  t.check(await b.locator('.l-warmup__score').isVisible(), 'показан итог'); await b.locator('.l-warmup__done .btn').nth(1).click();
  for (const k of ['b', '2', 'c']) { await p.keyboard.press(k); await b.locator('.l-warmup__next').waitFor(); await p.keyboard.press('Enter'); await p.waitForTimeout(150); } t.check(await b.locator('.l-warmup__score').isVisible(), 'клавиатурой пройдено до конца'); t.clean();
});

tc('Переключатель срока 1/3 месяца', '/ и /pricing', { pre: 'Гость и ученик', steps: 'Переключить «1 oy» и «3 oy» на обеих страницах', exp: 'Цена меняется и одинакова на обеих страницах', sev: 'Medium' }, async (t) => {
  const price = async (s) => { await s.page().waitForTimeout(900); return (await s.innerText()).replace(/\s+/g, ' ').match(/(?:^|[^\d])((?:99|199)[ ,.]?000)(?!\d)/)?.[1] || ''; };
  const g = await t.page(); await t.open(g, '/'); const p = await t.page({ user: await t.user() }); await t.open(p, '/pricing'); const seen = {};
  for (const [name, q, scope] of [['главная', g, g.locator('#pricing')], ['кабинет', p, p.locator('main')]]) { seen[name] = []; for (const m of ['1 oy', '3 oy']) { await scope.getByRole('button', { name: m, exact: true }).click(); seen[name].push(await price(scope)); } t.check(seen[name][0] && seen[name][0] !== seen[name][1], `${name}: цена меняется`, seen[name].join(' → ')); }
  const norm = (a) => a.map((x) => x.replace(/\D/g, '')).join(); t.check(norm(seen['главная']) === norm(seen['кабинет']), 'цены совпадают', JSON.stringify(seen));
  t.soft(seen['главная'][0].replace(/\s/g, ' ') === seen['кабинет'][0].replace(/\s/g, ' '), 'цена записана одинаково', JSON.stringify(seen));
});

tc('Вопросы и ответы, подвал, смена языка на главной', '/', { pre: 'Гость', steps: '1. Раскрыть 5 вопросов. 2. Проверить ссылки. 3. Переключить язык.', exp: 'Вопросы раскрываются, ссылки ведут в Telegram, язык меняется', sev: 'Low' }, async (t) => {
  const p = await t.page(); await t.open(p, '/'); const d = p.locator('#faq details'); const n = await d.count();
  for (let i = 0; i < n; i += 1) { await d.nth(i).locator('summary').click(); t.check(await d.nth(i).evaluate((e) => e.open && e.innerText.length > 60), `вопрос ${i + 1} раскрыт`); }
  const links = await p.locator('a[href*="t.me"]').evaluateAll((a) => a.map((x) => [x.href, x.target, x.rel])); t.check(links.length >= 2 && links.every(([h]) => /^https:\/\/t\.me\/\w+$/.test(h)), 'ссылки Telegram корректны', JSON.stringify(links));
  await p.getByRole('button', { name: 'Русский' }).first().click(); t.check(/[а-я]/i.test(await p.locator('h1').innerText()), 'главная переключилась на русский'); await p.reload(); await t.settle(p); t.check(/[а-я]/i.test(await p.locator('h1').innerText()), 'язык сохранён после F5');
});

tc('Быстрые действия на главной кабинета', '/dashboard', { pre: 'Новый ученик', steps: 'Нажать каждую кнопку на главной', exp: 'Каждая ведёт в свой раздел', sev: 'Medium' }, async (t) => {
  const p = await t.page({ user: await t.user() });
  for (const [b, r] of [['Mock testlar', '/mocks'], ['Mavzu bo‘yicha mashq', '/practice'], ['O‘z testingizni tuzish', '/custom-test'], ['AI ustoz', '/ai-tutor'], ['Boshlash', /\/practice\/session\/[\w-]+$/]]) { await t.open(p, '/dashboard'); await p.locator('main').getByRole('button', { name: b, exact: true }).click(); await p.waitForTimeout(400); t.check(r instanceof RegExp ? await p.waitForURL(r).then(() => true, () => false) : p.url().endsWith(r), `«${b}» → ${r}`, p.url()); }
  await t.open(p, '/profile'); await p.locator('.shell__sidebar .wordmark, .shell__sidebar button').first().click(); await p.waitForTimeout(300); t.check(p.url().endsWith('/dashboard'), 'логотип ведёт на главную', p.url());
});

tc('Элементы страниц входа и регистрации', '/login, /register', { pre: 'Гость', steps: '1. Показать пароль. 2. Ссылки между страницами. 3. На главную. 4. Карточки-витрина.', exp: 'Все элементы работают', sev: 'Low' }, async (t) => {
  const p = await t.page(); await t.open(p, '/login'); await p.fill('#login-password', 'secret'); await p.getByRole('button', { name: 'Parolni ko‘rsatish' }).click(); t.check(await p.getAttribute('#login-password', 'type') === 'text', 'пароль показывается');
  await p.getByRole('link', { name: 'Email orqali ro‘yxatdan o‘ting' }).click(); t.check(p.url().endsWith('/register'), 'ссылка на регистрацию'); const tabs = p.locator('aside button, [class*=showcase] button'); 
  await tabs.nth(1).click(); t.check(await tabs.nth(1).getAttribute('aria-pressed') === 'true', 'карточка витрины переключается');
  await p.locator('main').getByRole('link', { name: 'Kirish', exact: true }).click(); t.check(p.url().endsWith('/login'), 'ссылка на вход'); await p.getByRole('button', { name: 'Bosh sahifa' }).click(); t.check(p.url() === `${t.base}/`, 'кнопка «На главную»');
  await t.open(p, '/login'); t.soft(await p.getByRole('button', { name: 'Русский' }).isVisible().catch(() => false), 'на странице входа можно сменить язык', 'переключателя языка нет');
});

tc('Кнопки экрана результата', '/exam/results', { pre: 'Ученик завершил тест', steps: 'Нажать «Bosh sahifa», «Natijalarim», «Qayta topshirish»', exp: '«Главная» → главная, «Мои результаты» → история, «Пройти снова» → новый запуск этого теста', sev: 'Medium' }, async (t) => {
  const p = await t.page({ user: await t.user() });
  for (const [b, ok, want] of [['Natijalarim', (x) => x.endsWith('/results'), '/results'], ['Bosh sahifa', (x) => x.endsWith('/dashboard'), '/dashboard'], ['Qayta topshirish', (x) => x.endsWith('/exam'), 'новый запуск теста /exam']]) { await t.startTest(p, 'QA Bir daqiqalik sinov'); await t.submit(p); if (b === 'Bosh sahifa') await t.snap(p); await p.locator('.results__actions').getByRole('button', { name: b }).click(); await p.waitForTimeout(1200); t.check(ok(p.url()), `«${b}» → ${want}`, `открыто ${new URL(p.url()).pathname}`); }
});

tc('Лист результата и скачивание PNG', '/exam/results', { pre: 'Ученик завершил тест Milliy sertifikat', steps: '1. «Natija varag‘i». 2. Скачать PNG. 3. Закрыть Escape.', exp: 'Лист с именем и баллом, файл скачан, окно закрыто', sev: 'Medium' }, async (t) => {
  const p = await t.page({ user: await t.user({ name: 'Malika Yusupova' }) }); await t.startTest(p, 'QA Ona tili'); await t.answerAll(p, 4); await t.submit(p); await p.getByRole('button', { name: "Natija varag'i" }).click();
  const m = p.getByRole('dialog'); t.check((await m.innerText()).includes('Malika Yusupova') && (await m.innerText()).includes('75 / 75'), 'на листе имя и балл', (await m.innerText()).slice(0, 300));
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), m.getByRole('button', { name: 'PNG yuklab olish' }).click()]); const { statSync } = await import('node:fs'); t.check(statSync(await d.path()).size > 20000, `файл ${d.suggestedFilename()} скачан и не пустой`);
  await p.keyboard.press('Escape'); t.check(await m.count() === 0, 'Escape закрывает окно'); t.clean();
});
