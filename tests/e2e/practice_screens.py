"""Practice flow with demo data: mistakes -> solve one -> check -> result, at three widths.
Needs no database. The flow against the real API is tests/e2e/learning_practice.mjs.

    VITE_SUPABASE_URL=https://fakeproj.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=anon-key npx vite --port 5173 &
    python3 tests/e2e/practice_screens.py OUT_DIR
"""
import json, os, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
import verify_fixes as vf
import screens as sc

SESSION = "22222222-0000-4000-8000-000000000001"
QS = [{"id": f"33333333-0000-4000-8000-00000000000{i}", "text": f"{i + 1}-savol: 2x + {i} = {i + 8} bo'lsa, x ni toping.", "imageUrl": None,
       "options": ["2", "3", "4", "5"], "questionType": "mcq", "difficulty": "medium", "subject": "matematika", "topic": "algebra",
       "topicLabel": "Algebra", "subtopic": None, "bookmarked": False, "answered": False, "timeMs": None, "result": None} for i in range(2)]
KEY = {"correctOptionIndex": 2, "correctAnswer": None, "explanationUz": "Ikki tomondan sonni ayirib, 2 ga bo'lamiz: x = 4.", "explanationRu": None}
USAGE = {"premium": False, "day": "2026-12-25", "resetAt": "2099-01-01T00:00:00Z", "practice": {"used": 0, "limit": 20, "remaining": 20},
         "review": {"used": 0, "limit": 10, "remaining": 10}}
REVIEWS = {"counts": {"due": 2, "upcoming": 0, "mastered": 0, "repeated": 0, "total": 2, "nextDueOn": None}, "reviewedToday": 0, "usage": USAGE,
           "topics": [{"subject": "matematika", "topic": "algebra", "label": "Algebra", "count": 2, "due": 2}],
           "items": [{"questionId": q["id"], "state": "due", "stage": 0, "dueOn": "2026-12-25", "wrongCount": 1, "reviewCount": 0, "subject": "matematika",
                      "topic": "algebra", "topicLabel": "Algebra", "testTitle": "DTM: Matematika", "questionType": "mcq", "available": True, "locked": False,
                      "text": q["text"], "imageUrl": None, "history": [{"day": "2026-12-24", "result": "added", "stage": 0}]} for q in QS]}


def api_for(answers):
    """The learning API for one student: remembers the answers of one session."""
    def reply(route, body, status=200):
        route.fulfill(status=status, content_type="application/json", body=json.dumps(body))

    def session():
        qs = [{**q, "answered": q["id"] in answers, "timeMs": 4000 if q["id"] in answers else None,
               "result": {**KEY, "userAnswer": answers[q["id"]], "isCorrect": answers[q["id"]] == "2", "hadMistake": True} if q["id"] in answers else None} for q in QS]
        right = sum(a == "2" for a in answers.values())
        n = len(answers)
        return {"id": SESSION, "kind": "retry", "config": {}, "status": "completed" if n == len(QS) else "in_progress", "startedAt": "2026-12-25T10:00:00Z",
                "completedAt": None, "day": None, "questions": qs, "usage": USAGE, "premium": False,
                "summary": {"total": len(QS), "answered": n, "correct": right, "incorrect": n - right, "accuracy": right / n if n else None, "seconds": 4 * n, "recovered": right}}

    def handle(route):
        path = route.request.url.split("/api/")[1].split("?")[0]
        if path == "learning/reviews":
            return reply(route, REVIEWS)
        if path == "learning/retry/start":
            return reply(route, {"sessionId": SESSION, "count": len(QS)})
        if path == f"learning/session/{SESSION}":
            return reply(route, session())
        if path == f"learning/session/{SESSION}/answer":
            body = json.loads(route.request.post_data)
            answers.setdefault(body["questionId"], body["answer"])
            right = answers[body["questionId"]] == "2"
            return reply(route, {**KEY, "isCorrect": right, "repeated": False, "review": {"result": "advanced" if right else "reset", "stage": 1 if right else 0, "dueOn": "2099-01-01"},
                                 "status": session()["status"], "usage": USAGE})
        # Only the advice under the result: the screen must stand without it.
        return reply(route, {"error": "not in this demo"}, 404)
    return handle


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    ok = True
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for w, h in sc.SIZES:
            ctx = vf.new_context(browser, sc.overrides(), api_handler=api_for({}))
            ctx.set_default_timeout(15000)
            page = ctx.new_page()
            page.set_viewport_size({"width": w, "height": h})
            errors, dialogs = [], []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            page.goto(vf.BASE + "/mistakes")
            page.get_by_role("button", name="Ishlash", exact=True).first.click()
            page.wait_for_url("**/practice/session/*")
            page.locator(".exam-option").nth(1).click()
            page.screenshot(path=f"{out}/practice-selected-{w}.png", full_page=True)
            page.get_by_role("button", name="Tekshirish").click()
            page.wait_for_selector(".explanation")
            wrong = page.locator(".option--wrong").count() == 1 and page.locator(".option--correct").count() == 1
            page.screenshot(path=f"{out}/practice-checked-{w}.png", full_page=True)
            page.get_by_role("button", name="Keyingi").click()
            page.locator(".exam-option").nth(2).click()
            page.get_by_role("button", name="Tekshirish").click()
            page.get_by_role("button", name="Natijani ko‘rish").click()
            page.wait_for_selector(".stats")
            result = page.locator(".stat__value").all_inner_texts()[:3] == ["1", "1", "50%"]
            page.screenshot(path=f"{out}/practice-result-{w}.png", full_page=True)
            sw = page.evaluate("document.documentElement.scrollWidth")
            print(f"practice {w}: overflow={'YES' if sw > w else 'no'} wrong+correct shown={wrong} result={result} errors={errors[:2]} dialogs={dialogs}")
            ok = ok and wrong and result and not errors and not dialogs and sw <= w
            ctx.close()
        browser.close()
    sys.exit(0 if ok else 1)
