"""Screenshots of every screen at desktop, tablet and phone widths, with demo data.

Uses the same faked Supabase/API as verify_fixes.py, so it needs no credentials.

    VITE_SUPABASE_URL=https://fakeproj.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=anon-key npx vite --port 5173 &
    python3 tests/e2e/screens.py OUT_DIR [route ...]
"""
import json, os, sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
import verify_fixes as vf

TESTS = [
    {"id": "11111111-0000-4000-8000-000000000001", "title": "DTM: Matematika + Fizika, 1-variant", "subject": "Matematika",
     "exam_system": "dtm", "is_premium": False, "duration_minutes": 180, "question_count": 90, "created_at": "2026-11-01T00:00:00Z"},
    {"id": "11111111-0000-4000-8000-000000000002", "title": "Milliy sertifikat: Ona tili, dekabr", "subject": "Ona tili",
     "exam_system": "milliy_sertifikat", "is_premium": True, "duration_minutes": 150, "question_count": 45, "created_at": "2026-11-05T00:00:00Z"},
    {"id": "11111111-0000-4000-8000-000000000003", "title": "DTM: Ingliz tili + Ona tili, 2-variant", "subject": "Ingliz tili",
     "exam_system": "dtm", "is_premium": True, "duration_minutes": 180, "question_count": 90, "created_at": "2026-11-10T00:00:00Z",
     "available_from": "2027-01-10T09:00:00Z"},
]
SESSIONS = [
    {"id": f"s{i}", "test_id": TESTS[i % 2]["id"], "score": s, "completed_at": f"2026-12-{d:02d}T10:00:00Z",
     "mock_tests": {k: TESTS[i % 2][k] for k in ("title", "subject", "exam_system", "question_count")}}
    for i, (s, d) in enumerate([(112.4, 2), (31, 4), (128.1, 7), (34, 9), (141.3, 12), (38, 15)])
]


def overrides():
    def j(body):
        return lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    return {
        "/rest/v1/mock_tests": j(TESTS),
        "/rest/v1/mock_tests_with_unique_users": j([{"test_id": TESTS[0]["id"], "unique_users_count": 214}]),
        "/rest/v1/test_sessions": j(SESSIONS),
        "/rest/v1/notifications": j([]),
        "/rest/v1/bookmarks": j([]),
        "/rest/v1/attempts": j([]),
    }


def _q(i):
    opts = {"A": f"{i + 2}", "B": f"{i + 3}", "C": f"{i + 4}", "D": f"{i + 5}"}
    return {"id": f"q{i}", "question": f"{i + 1}-savol: x + {i} = {i + 3} bo'lsa, x nechaga teng?", "options": opts,
            "correct": "3", "topic": "Algebra", "explanation_uz": "Tenglamaning ikki tomonidan son ayiriladi."}


QUESTIONS = [_q(i) for i in range(6)]
RESULT = {
    "subject": {"name": "Milliy sertifikat: Ona tili, dekabr", "id": TESTS[1]["id"], "system": "milliy_sertifikat"},
    "questions": QUESTIONS,
    "answers": {q["id"]: ("3" if i % 3 else "5") for i, q in enumerate(QUESTIONS)},
    "correctCount": 4, "earnedBall": 50, "maxBall": 75, "timeSpent": "01:42:10", "testScore": 50,
    "essayScore": 17, "essayMax": 24, "essayFeedback": None,
}

ROUTES = ["/", "/login", "/dashboard", "/mocks", "/progress", "/mistakes", "/bookmarks", "/ai-tutor",
          "/essay-review", "/pricing", "/profile", "/custom-test", "/exam/results",
          "/legal/privacy", "/legal/offer", "/no-such-page"]
SIZES = [(1440, 900), (768, 1024), (375, 812)]

if __name__ == "__main__":
    out = sys.argv[1]
    routes = sys.argv[2:] or ROUTES
    os.makedirs(out, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for route in routes:
            for w, h in SIZES:
                logged_out = route in ("/", "/login") or route.startswith("/legal") or route == "/no-such-page"
                ctx = browser.new_context(viewport={"width": w, "height": h}) if logged_out else vf.new_context(browser, overrides())
                if not logged_out:
                    ctx.set_default_timeout(15000)
                if route == "/exam/results":
                    ctx.add_init_script("sessionStorage.setItem('session_examResult', %s)" % json.dumps(json.dumps(RESULT)))
                page = ctx.new_page()
                page.set_viewport_size({"width": w, "height": h})
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.goto(vf.BASE + route)
                page.wait_for_timeout(1800)
                name = (route.strip("/") or "landing").replace("/", "_")
                page.screenshot(path=f"{out}/{name}-{w}.png", full_page=True)
                sw = page.evaluate("document.documentElement.scrollWidth")
                print(f"{route} {w}: overflow={'YES' if sw > w else 'no'} errors={errors[:2]}")
                ctx.close()
        browser.close()
