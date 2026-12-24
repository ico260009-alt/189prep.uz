"""Practice flow with demo data: mistakes -> retry -> pick -> check, at three widths.

    VITE_SUPABASE_URL=https://fakeproj.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=anon-key npx vite --port 5173 &
    python3 tests/e2e/practice_screens.py OUT_DIR
"""
import json, os, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
import verify_fixes as vf
import screens as sc

QS = [{"q_id": f"q{i}", "text": f"{i + 1}-savol: 2x + {i} = {i + 8} bo'lsa, x ni toping.", "options": ["2", "3", "4", "5"],
       "question_type": "mcq", "difficulty": "O'rta"} for i in range(8)]
ATTEMPTS = [{"question_id": q["q_id"], "is_correct": False, "created_at": "2026-12-10T10:00:00Z",
             "questions": {"text": q["text"], "topic": "Algebra", "mock_tests": {"title": "DTM: Matematika"}}} for q in QS]


def j(body):
    return lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(body))


def api(route):
    url = route.request.url
    if url.endswith("/api/start-practice"):
        return j({"sessionId": "p1"})(route)
    if url.endswith("/api/check-answer"):
        body = json.loads(route.request.post_data or "{}")
        return j({"isCorrect": body.get("userAnswer") == 2, "correctOptionIndex": 2, "correctAnswer": "4",
                  "explanation_uz": "Ikki tomondan sonni ayirib, 2 ga bo'lamiz: x = 4."})(route)
    return j({})(route)


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    over = sc.overrides()
    # The mistakes list reads every attempt; the practice screen's own "past answers" read
    # (mode=eq.practice) gets none, so each question starts unanswered.
    over["/rest/v1/attempts"] = lambda route: j([] if "mode=eq.practice" in route.request.url else ATTEMPTS)(route)
    over["/rest/v1/rpc/get_practice_questions"] = j(QS)
    ok = True
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for w, h in sc.SIZES:
            ctx = vf.new_context(browser, over, api_handler=api)
            ctx.set_default_timeout(15000)
            page = ctx.new_page()
            page.set_viewport_size({"width": w, "height": h})
            errors, dialogs = [], []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            page.goto(vf.BASE + "/mistakes")
            page.get_by_role("button", name="Qayta ishlash").first.click()
            page.wait_for_url("**/practice")
            page.wait_for_selector(".exam__q")
            page.locator(".exam-option").nth(1).click()
            page.screenshot(path=f"{out}/practice-selected-{w}.png", full_page=True)
            page.get_by_role("button", name="Javobni tekshirish").click()
            page.wait_for_selector(".practice__result")
            wrong = page.locator(".option--wrong").count() == 1 and page.locator(".option--correct").count() == 1
            page.screenshot(path=f"{out}/practice-checked-{w}.png", full_page=True)
            sw = page.evaluate("document.documentElement.scrollWidth")
            print(f"practice {w}: overflow={'YES' if sw > w else 'no'} wrong+correct shown={wrong} errors={errors[:2]} dialogs={dialogs}")
            ok = ok and wrong and not errors and not dialogs and sw <= w
            ctx.close()
        browser.close()
    sys.exit(0 if ok else 1)
