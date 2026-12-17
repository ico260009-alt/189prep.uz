"""Read-only browser audit of 189prep.uz (Vite dev server on :5173).

Supabase and the Express API are unreachable from this sandbox, so signed-in pages
are rendered with Playwright network interception returning FAKE data. Nothing in the
app is modified.
"""
import base64, json, os, re, sys, time
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

BASE = "http://localhost:5173"
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
REPORT = []

SB_KEY = "sb-fleiexbcgxrfsfyjrdbn-auth-token"
UID = "00000000-0000-4000-8000-000000000001"


def b64(d):
    return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")


EXP = int(time.time()) + 3600 * 24 * 30
JWT = b64({"alg": "HS256", "typ": "JWT"}) + "." + b64(
    {"sub": UID, "exp": EXP, "role": "authenticated", "aud": "authenticated", "email": "demo.student@example.com"}
) + ".sig"
AUTH_USER = {
    "id": UID, "aud": "authenticated", "role": "authenticated",
    "email": "demo.student@example.com", "app_metadata": {"provider": "google"},
    "user_metadata": {"full_name": "Demo Student"}, "created_at": "2026-01-01T00:00:00Z",
}
SESSION = {"access_token": JWT, "refresh_token": "fake", "expires_in": 3600 * 24 * 30,
           "expires_at": EXP, "token_type": "bearer", "user": AUTH_USER}


def profile(plan):
    p = {"id": UID, "email": AUTH_USER["email"], "full_name": "Demo Student", "phone": None,
         "target_university": "TATU", "target_score": "170", "exam_date": "2027-08-01",
         "role": "user", "subscription_tier": "free", "subscription_until": None, "is_suspended": False}
    if plan in ("pro", "admin"):
        p.update(subscription_tier="pro", subscription_until="2027-12-31T00:00:00Z")
    if plan == "admin":
        p["role"] = "admin"
    return p


T1, T2, T3, T4 = ("11111111-1111-4111-8111-11111111111" + str(i) for i in range(1, 5))
TESTS = [
    {"id": T1, "title": "DTM Blok test №1 (Matematika | Fizika)", "subject": "Matematika|Fizika", "exam_system": "dtm",
     "duration_minutes": 180, "question_count": 90, "is_premium": False, "is_hidden": False, "created_at": "2026-11-01"},
    {"id": T2, "title": "Milliy Sertifikat — Ona tili (C1)", "subject": "Ona tili", "exam_system": "milliy_sertifikat",
     "duration_minutes": 120, "question_count": 45, "is_premium": True, "is_hidden": False, "created_at": "2026-11-02"},
    {"id": T3, "title": "Ingliz tili CEFR B2 Mock", "subject": "Ingliz tili", "exam_system": "milliy_sertifikat",
     "duration_minutes": 90, "question_count": 40, "is_premium": False, "is_hidden": False,
     "available_from": "2027-03-01T09:00:00Z", "created_at": "2026-11-03"},
    {"id": T4, "title": "Tarix — Milliy Sertifikat B2", "subject": "Tarix", "exam_system": "milliy_sertifikat",
     "duration_minutes": 60, "question_count": 30, "is_premium": False, "is_hidden": False, "created_at": "2026-11-04"},
]
SESSIONS = [
    {"id": "s1", "score": 132.4, "completed_at": "2026-12-16T10:00:00Z", "test_id": T1,
     "mock_tests": {"title": TESTS[0]["title"], "subject": "Matematika|Fizika", "exam_system": "dtm", "question_count": 90}},
    {"id": "s2", "score": 58.0, "completed_at": "2026-12-15T10:00:00Z", "test_id": T4,
     "mock_tests": {"title": TESTS[3]["title"], "subject": "Tarix", "exam_system": "milliy_sertifikat", "question_count": 30}},
    {"id": "s3", "score": 118.7, "completed_at": "2026-12-10T10:00:00Z", "test_id": T1,
     "mock_tests": {"title": TESTS[0]["title"], "subject": "Matematika|Fizika", "exam_system": "dtm", "question_count": 90}},
]
QUESTIONS = [
    {"id": f"q{i}", "test_id": T4, "order_num": i, "question_type": "mcq", "points": 1, "topic": "Tarix",
     "text": f"{i}. Amir Temur davlatining poytaxti qaysi shahar bo'lgan? (namuna savol)",
     "options": ["Samarqand", "Buxoro", "Xiva", "Shahrisabz"], "image_url": None}
    for i in range(1, 31)
]
QUESTIONS[4] = {**QUESTIONS[4], "question_type": "written", "options": None,
                "text": "5. Agar $x^2 - 5x + 6 = 0$ bo'lsa, $x_1 + x_2$ ni toping."}


def install_routes(ctx, plan):
    prof = profile(plan)

    def sb(route):
        req = route.request
        u = urlparse(req.url)
        path = u.path
        single = "vnd.pgrst.object" in (req.headers.get("accept") or "")
        body = []
        if path.endswith("/auth/v1/user"):
            body = AUTH_USER
        elif "/auth/v1/" in path:
            body = {}
        elif path.endswith("/rest/v1/profiles"):
            body = prof if single else [prof]
            if plan == "admin" and not single:
                body = [prof, {**profile("free"), "id": "u2", "full_name": "Aziza K.", "email": "a@example.com"}]
        elif path.endswith("/rest/v1/mock_tests"):
            q = parse_qs(u.query)
            if "id" in q:
                tid = q["id"][0].replace("eq.", "")
                t = next((t for t in TESTS if t["id"] == tid), TESTS[0])
                body = t if single else [t]
            else:
                body = TESTS
        elif path.endswith("/rest/v1/mock_tests_with_unique_users"):
            body = [{"test_id": T1, "unique_users_count": 214}, {"test_id": T4, "unique_users_count": 37}]
        elif path.endswith("/rest/v1/test_sessions"):
            body = SESSIONS
        elif path.endswith("/rest/v1/questions"):
            body = QUESTIONS[:5]
        elif "/rest/v1/rpc/" in path:
            body = []
        if single and isinstance(body, list):
            body = body[0] if body else {}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))

    def api(route):
        path = urlparse(route.request.url).path
        if path == "/api/start-exam":
            body = {"success": True, "sessionId": "22222222-2222-4222-8222-222222222222"}
        elif path == "/api/get-exam-questions":
            body = {"questions": QUESTIONS}
        elif path == "/api/submit-exam":
            graded = [{**q, "is_correct": i % 3 != 0, "correct": (q["options"] or ["5"])[0]} for i, q in enumerate(QUESTIONS)]
            body = {"success": True, "score": 20, "gradedQuestions": graded}
        else:
            body = {"success": True}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))

    ctx.route(re.compile(r"https://[a-z0-9]+\.supabase\.co/.*"), sb)
    ctx.route(re.compile(r"http://localhost:5173/api/.*"), api)
    ctx.route(re.compile(r"https://api\.ipify\.org/.*"), lambda r: r.abort())
    ctx.route(re.compile(r"https://telegram\.org/.*"), lambda r: r.abort())


CHECKS_JS = r"""
() => {
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const name = el => (el.getAttribute('aria-label') || el.innerText || el.title || '').trim();
  const clickables = [...document.querySelectorAll('button, a[href], [onclick], input, select, textarea')].filter(vis);
  const small = clickables.filter(el => { const r = el.getBoundingClientRect(); return (r.width < 24 || r.height < 24); });
  const unnamed = [...document.querySelectorAll('button')].filter(vis).filter(b => !name(b));
  const pointerDivs = [...document.querySelectorAll('div, span, li, td, h4')].filter(vis)
     .filter(el => getComputedStyle(el).cursor === 'pointer' && !el.closest('button, a'));
  const inputsNoLabel = [...document.querySelectorAll('input, textarea, select')].filter(vis)
     .filter(i => !(i.labels && i.labels.length) && !i.getAttribute('aria-label'));
  const imgsNoAlt = [...document.images].filter(i => !i.hasAttribute('alt'));
  return {
    title: document.title,
    lang: document.documentElement.lang,
    h1: [...document.querySelectorAll('h1')].map(h => h.innerText.trim().slice(0, 80)),
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    smallTargets: small.length,
    unnamedButtons: unnamed.length,
    pointerNonButtons: pointerDivs.length,
    inputsWithoutLabel: inputsNoLabel.length,
    imagesWithoutAlt: imgsNoAlt.length,
    landmarks: { main: document.querySelectorAll('main').length, nav: document.querySelectorAll('nav').length,
                 header: document.querySelectorAll('header').length, footer: document.querySelectorAll('footer').length },
    fontsUsed: [...new Set([...document.querySelectorAll('h1,h2,h3,p,button,span')].slice(0, 400)
                 .map(e => getComputedStyle(e).fontFamily.split(',')[0].replace(/"/g, '')))],
  };
}
"""

VIEWPORTS = {"desktop": (1440, 900), "tablet": (768, 1024), "mobile": (390, 844)}


def shoot(browser, plan, route_path, label, viewports=("desktop", "tablet", "mobile"), action=None, full=True):
    if os.environ.get("ONLY") and label not in os.environ["ONLY"].split(","):
        return
    if os.environ.get("ONLY"):
        viewports = [v for v in viewports if v == "desktop"]
    for vp in viewports:
        w, h = VIEWPORTS[vp]
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1,
                                  is_mobile=(vp == "mobile"), has_touch=(vp != "desktop"))
        install_routes(ctx, plan)
        if plan != "guest":
            ctx.add_init_script(f"localStorage.setItem({json.dumps(SB_KEY)}, {json.dumps(json.dumps(SESSION))});"
                                "localStorage.setItem('app_lang', JSON.stringify('uz'));")
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)[:200]))
        try:
            page.goto(BASE + route_path, wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(2500)
            if action:
                action(page)
                page.wait_for_timeout(1500)
            fname = f"{label}--{vp}.jpg"
            page.screenshot(path=os.path.join(OUT, fname), full_page=full, type="jpeg", quality=62)
            checks = page.evaluate(CHECKS_JS)
            REPORT.append({"page": label, "viewport": vp, "plan": plan, "url": page.url.replace(BASE, ""),
                           "screenshot": fname, "checks": checks,
                           "consoleErrors": sorted(set(e for e in errors if "Failed to load resource" not in e))[:8]})
            print("ok", label, vp, page.url.replace(BASE, ""), flush=True)
        except Exception as e:
            REPORT.append({"page": label, "viewport": vp, "error": str(e)[:300]})
            print("FAIL", label, vp, e, flush=True)
        ctx.close()


def open_faq(page):
    page.locator(".minimal-faq-item").first.click()


def open_lang(page):
    page.locator(".lang-switcher").click()


def start_exam(page):
    page.locator("button:has-text('Testni Boshlash')").nth(1).click()  # second free card = Tarix (milliy)
    page.wait_for_timeout(2500)
    page.locator(".exam-option").first.click()


def exam_written(page):
    start_exam(page)
    for _ in range(4):
        page.locator(".exam-btn-primary").click()


def exam_review(page):
    start_exam(page)
    page.locator(".btn-submit-exam:visible").first.click()


def exam_results(page):
    exam_review(page)
    page.wait_for_timeout(500)
    page.locator("button:has-text('Tasdiqlash va Yuborish')").click()
    page.wait_for_timeout(3000)


def mobile_menu(page):
    page.locator(".workspace-mobile-header .btn-icon").click()


def admin_tab(name):
    def act(page):
        page.locator(f"button:has-text('{name}')").first.click()
    return act


with sync_playwright() as p:
    browser = p.chromium.launch()
    # public
    shoot(browser, "guest", "/", "landing")
    shoot(browser, "guest", "/", "landing-faq-open", ("desktop",), open_faq, full=False)
    shoot(browser, "guest", "/", "landing-lang-menu", ("desktop",), open_lang, full=False)
    shoot(browser, "guest", "/login", "login")
    shoot(browser, "guest", "/legal/privacy", "legal-privacy", ("desktop", "mobile"))
    shoot(browser, "guest", "/legal/offer", "legal-offer", ("desktop",))
    shoot(browser, "guest", "/404", "not-found", ("desktop", "mobile"))
    shoot(browser, "guest", "/reset-password", "reset-password", ("desktop", "mobile"))
    shoot(browser, "guest", "/dashboard", "guard-guest-dashboard", ("desktop",), full=False)
    # free student
    for path in ["dashboard", "mocks", "bookmarks", "mistakes", "custom-test", "progress", "ai-tutor",
                 "essay-review", "pricing", "profile"]:
        shoot(browser, "free", "/" + path, "free-" + path)
    shoot(browser, "free", "/dashboard", "free-dashboard-menu-open", ("mobile",), mobile_menu, full=False)
    shoot(browser, "free", "/exam", "guard-exam-direct", ("desktop",), full=False)
    # pro student
    for path in ["progress", "ai-tutor", "essay-review", "mocks"]:
        shoot(browser, "pro", "/" + path, "pro-" + path)
    # exam flow (free account, free test)
    shoot(browser, "free", "/mocks", "exam-question", ("desktop", "tablet", "mobile"), start_exam, full=False)
    shoot(browser, "free", "/mocks", "exam-written-question", ("desktop",), exam_written, full=False)
    shoot(browser, "free", "/mocks", "exam-review-modal", ("desktop", "mobile"), exam_review, full=False)
    shoot(browser, "free", "/mocks", "exam-results", ("desktop", "mobile"), exam_results)
    # admin
    shoot(browser, "admin", "/admin", "admin-dashboard", ("desktop", "mobile"))
    for tab in ["Foydalanuvchilar", "Testlar", "Analitika", "Hisobotlar", "Xabarnomalar", "Audit", "Xavfsizlik", "Sozlamalar"]:
        shoot(browser, "admin", "/admin", "admin-" + tab.lower().split()[0], ("desktop",), admin_tab(tab))
    browser.close()

json.dump(REPORT, open(os.path.join(OUT, "report-partial.json" if os.environ.get("ONLY") else "report.json"), "w"), indent=1, ensure_ascii=False)
print("done", len(REPORT))
