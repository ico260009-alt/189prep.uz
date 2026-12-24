"""Screenshots of every admin view at desktop, tablet and phone widths, with demo data.

    VITE_SUPABASE_URL=https://fakeproj.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=anon-key npx vite --port 5173 &
    python3 tests/e2e/admin_screens.py OUT_DIR [view ...]

Views are the admin_activeView keys, plus "questions" (the question manager of the first test).
Prints horizontal overflow, page errors and native dialogs for each screen.
"""
import json, os, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
import verify_fixes as vf
import screens as sc

ADMIN = {**vf.PROFILE, "role": "admin"}
USERS = [ADMIN] + [
    {**vf.PROFILE, "id": f"99999999-0000-4000-8000-00000000000{i}", "full_name": name, "email": f"user{i}@example.com",
     "subscription_tier": tier, "subscription_until": until, "created_at": f"2026-12-{10 + i:02d}T08:00:00Z"}
    for i, (name, tier, until) in enumerate([
        ("Aziza Karimova", "pro", "2027-01-31T10:00:00Z"), ("Bekzod Tursunov", "free", None),
        ("Dilnoza Rahimova", "pro", "2026-11-01T10:00:00Z"), ("Javohir Aliyev", "free", None)], start=1)
]
QUESTIONS = [
    {"id": f"qq{i}", "test_id": sc.TESTS[0]["id"], "order_num": i + 1, "text": f"{i + 1}-savol: $x^2 = {(i + 2) ** 2}$ bo'lsa, musbat x nechaga teng?",
     "options": [str(i + 1), str(i + 2), str(i + 3), str(i + 4)], "correct_option_index": 1, "status": st,
     "question_type": "mcq", "topic": "Algebra", "difficulty": "medium", "explanation_uz": "Ildiz olinadi."}
    for i, st in enumerate(["published", "published", "pending_review", "draft"])
] + [{"id": "qq9", "test_id": sc.TESTS[0]["id"], "order_num": 5, "text": "Ifodani soddalashtiring.", "options": None,
      "question_type": "multipart_ab", "correct_answer_text": json.dumps({"a": "2x", "b": "x+1"}), "status": "pending_review"}]
NOW = "2026-12-17T09:00:00Z"
VIEWS = ["dashboard", "users", "tests", "questions", "analytics", "reports", "notifications", "audit", "security", "settings"]
SIZES = [(1440, 900), (768, 1024), (375, 812)]


def overrides():
    def j(body):
        return lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(body))

    def profiles(route):
        single = "vnd.pgrst.object" in (route.request.headers.get("accept") or "")
        route.fulfill(status=200, content_type="application/json", body=json.dumps(ADMIN if single else USERS))

    sessions = [{**s, "user_id": USERS[1 + i % 4]["id"], "status": "completed", "profiles": {"full_name": USERS[1 + i % 4]["full_name"], "email": USERS[1 + i % 4]["email"]}}
                for i, s in enumerate(sc.SESSIONS)]
    return {
        **sc.overrides(),
        "/rest/v1/profiles": profiles,
        "/rest/v1/test_sessions": j(sessions),
        "/rest/v1/questions": j(QUESTIONS),
        "/rest/v1/user_presence": j([{"user_id": USERS[1]["id"], "last_seen_at": NOW}]),
        "/rest/v1/login_logs": j([{"user_id": USERS[1]["id"], "email": USERS[1]["email"], "success": True, "ip_address": "203.0.113.7",
                                   "user_agent": "TestBrowser/1.0", "created_at": NOW}]),
        "/rest/v1/admin_audit_logs": j([{"id": 1, "admin_id": ADMIN["id"], "action": "renew_subscription", "target_id": USERS[1]["id"],
                                         "details": {"months": 1, "plan": "pro_monthly"}, "created_at": NOW}]),
        "/rest/v1/ip_blacklist": j([{"id": 1, "ip_address": "198.51.100.4", "reason": "Ko'p muvaffaqiyatsiz kirish", "created_at": NOW}]),
        "/rest/v1/error_reports": j([]),
        "/rest/v1/exam_integrity_events": j([]),
        "/rest/v1/transactions": j([]),
    }


if __name__ == "__main__":
    out = sys.argv[1]
    views = sys.argv[2:] or VIEWS
    os.makedirs(out, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for view in views:
            for w, h in SIZES:
                ctx = vf.new_context(browser, overrides())
                ctx.set_default_timeout(15000)
                key = "tests" if view == "questions" else view
                ctx.add_init_script("localStorage.setItem('admin_activeView', %s);" % json.dumps(json.dumps(key)))
                page = ctx.new_page()
                page.set_viewport_size({"width": w, "height": h})
                errors, dialogs = [], []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
                page.goto(vf.BASE + "/admin")
                page.wait_for_timeout(1800)
                if view == "questions":
                    page.get_by_role("button", name=f"{sc.TESTS[0]['title']}: savollar").click()
                    page.wait_for_timeout(1200)
                page.screenshot(path=f"{out}/admin_{view}-{w}.png", full_page=True)
                sw = page.evaluate("document.documentElement.scrollWidth")
                print(f"{view} {w}: overflow={'YES' if sw > w else 'no'} errors={errors[:2]} dialogs={dialogs[:2]}")
                ctx.close()
        browser.close()
