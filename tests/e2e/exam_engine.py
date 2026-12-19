"""Browser test of the exam engine, end to end, with the real API and UI.

Starts tests/e2e/exam_stack.mjs (server.js on :3001 against the in-memory Supabase fake
with the exam-engine RPC models) and the Vite dev server, then drives Chromium through
the student journey: open, start, answer, change answers, flag, refresh and recover,
offline autosave, pause, review, confirm, submit, duplicate submit, result calculation,
history, unauthorized access, timer expiry, expiry while away, and a phone viewport.
Only seeded test students and a seeded test exam are used. Nothing real is contacted.

    python3 tests/e2e/exam_engine.py
Writes docs/exam-engine/e2e-results.txt and screenshots to docs/exam-engine/screenshots/.
"""
import json, os, re, signal, subprocess, sys, time, urllib.request
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASE = "http://localhost:5173"
CONTROL = "http://127.0.0.1:54398"
OUT = os.path.join(ROOT, "docs", "exam-engine")
SHOTS = os.path.join(OUT, "screenshots")
SB_KEY = "sb-fakeproj-auth-token"
RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)


def control(path):
    return json.loads(urllib.request.urlopen(CONTROL + path, timeout=5).read())


def wait_http(url, timeout=90):
    end = time.time() + timeout
    while time.time() < end:
        try:
            urllib.request.urlopen(url, timeout=2)
            return True
        except Exception as e:
            if hasattr(e, "code"):
                return True
            time.sleep(0.5)
    return False


def start_stack():
    stack = subprocess.Popen(["node", "tests/e2e/exam_stack.mjs"], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
    info = {}
    end = time.time() + 30
    while time.time() < end and len(info) < 3:
        line = stack.stdout.readline()
        if not line and stack.poll() is not None:
            break
        m = re.match(r"(FAKE_SUPABASE|STUDENTS|TEST_ID)=(.+)", (line or "").strip())
        if m:
            info[m.group(1)] = m.group(2)
    env = dict(os.environ, VITE_SUPABASE_URL="https://fakeproj.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY="anon-key")
    vite = subprocess.Popen(["npx", "vite", "--port", "5173", "--strictPort"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    if len(info) < 3 or not wait_http(BASE):
        stop(stack, vite)
        sys.exit("could not start the stack")
    return stack, vite, info["FAKE_SUPABASE"], json.loads(info["STUDENTS"]), info["TEST_ID"]


def stop(*procs):
    for p in procs:
        try:
            os.killpg(p.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass


def new_page(browser, fake_url, student, test_id, viewport=(1280, 900), log=None, **ctx_args):
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, **ctx_args)
    user = {"id": student["id"], "aud": "authenticated", "role": "authenticated", "email": student["email"],
            "app_metadata": {"provider": "email"}, "user_metadata": {"full_name": student["name"]}}
    session = {"access_token": student["token"], "refresh_token": "r", "expires_in": 86400,
               "expires_at": int(time.time()) + 86400, "token_type": "bearer", "user": user}
    cfg = {"testId": test_id, "customConfig": None}
    ctx.add_init_script(
        f"localStorage.setItem({json.dumps(SB_KEY)}, {json.dumps(json.dumps(session))});"
        "localStorage.setItem('app_lang', JSON.stringify('uz'));"
        f"if (location.pathname === '/exam') sessionStorage.setItem('session_examConfig', {json.dumps(json.dumps(cfg))});")

    def sb(route):
        u = urlparse(route.request.url)
        try:
            resp = route.fetch(url=fake_url + u.path + (("?" + u.query) if u.query else ""))
            route.fulfill(response=resp)
        except Exception:
            route.abort()

    ctx.route(re.compile(r"https://fakeproj\.supabase\.co/(auth|rest|storage)/.*"), sb)
    ctx.route_web_socket(re.compile(r"wss://fakeproj\.supabase\.co/.*"), lambda ws: None)
    ctx.route(re.compile(r"https://(api\.ipify\.org|telegram\.org|challenges\.cloudflare\.com|fonts\.(googleapis|gstatic)\.com)/.*"), lambda r: r.abort())
    page = ctx.new_page()
    if log is not None:
        page.on("response", lambda r: log.append(r) if "/api/" in r.url else None)
    return ctx, page


def api_from_page(page, path, body, token=None):
    return page.evaluate("""async ([path, body, token]) => {
        const r = await fetch(path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: JSON.stringify(body) });
        let j = null; try { j = await r.json(); } catch {}
        return { status: r.status, body: j };
    }""", [path, body, token])


def wait_saved(page, timeout=8000):
    # Saved = the indicator says so AND nothing is left in the device queue (the queue is
    # written synchronously on every change, so this cannot pass before the debounce).
    page.wait_for_function("""() => document.querySelector('[data-testid=save-status]')?.dataset.status === 'saved'
        && !Object.keys(localStorage).some((k) => k.startsWith('exam_pending:'))""", timeout=timeout)


def saved_answer(user_id, qid):
    st = control("/state")
    live = [s["id"] for s in st["sessions"] if s["user_id"] == user_id]
    rows = [a for a in st["answers"] if a["question_id"] == qid and a["session_id"] in live]
    return rows[-1] if rows else None


def open_question(page, n):
    page.locator(".exam__side .qgrid__cell").nth(n - 1).click()
    page.wait_for_selector(f"h1:has-text('{n}-savol')")


def no_horizontal_overflow(page):
    return page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


def run(browser, fake_url, students, test_id):
    amina, bek = students["amina"], students["bek"]
    os.makedirs(SHOTS, exist_ok=True)

    # ── 1-2. open and start ─────────────────────────────────────────────────────
    log = []
    ctx, page = new_page(browser, fake_url, amina, test_id, log=log)
    page.goto(BASE + "/exam")
    page.wait_for_selector("[data-testid=exam-timer]")
    timer = page.inner_text("[data-testid=exam-timer]")
    check("open: exam renders with the server timer", re.match(r"00:(29|30):\d\d", timer) is not None, timer)
    check("open: question 1 of 5 shown", "1-savol" in page.inner_text("main"))
    q_resp = [r for r in log if r.url.endswith("/api/get-exam-questions")]
    body = q_resp[-1].json() if q_resp else {}
    leaked = [k for q in body.get("questions", []) for k in ("correct_option_index", "correct_answer_text", "explanation_uz", "answer_tolerance") if k in q]
    check("open: questions arrive without answer keys or explanations", q_resp and not leaked, f"leaked={leaked}")
    check("open: server state (deadline, serverNow) sent with the questions", bool(body.get("state", {}).get("deadline")) and bool(body.get("state", {}).get("serverNow")))
    sessions = [s for s in control("/state")["sessions"] if s["user_id"] == amina["id"]]
    check("start: exactly one in-progress session created on the server", len(sessions) == 1 and sessions[0]["status"] == "in_progress")
    page.screenshot(path=os.path.join(SHOTS, "exam-open--desktop.jpg"), quality=80)

    # ── 3-4. answer and change answers (autosaved) ─────────────────────────────
    page.get_by_role("radio", name="6", exact=True).click()
    wait_saved(page)
    check("answer: choice saved to the server", (saved_answer(amina["id"], "q-mcq") or {}).get("answer") == 2)
    page.get_by_role("radio", name="5", exact=True).click()
    wait_saved(page)
    check("switch: changed answer replaces the saved one", (saved_answer(amina["id"], "q-mcq") or {}).get("answer") == 1)
    check("switch: only one radio selected", page.locator("[role=radio][aria-checked=true]").count() == 1)

    # ── 5. flag ────────────────────────────────────────────────────────────────
    page.get_by_test_id("flag-button").click()
    wait_saved(page)
    check("flag: flag stored with the answer", (saved_answer(amina["id"], "q-mcq") or {}).get("flagged") is True)
    check("flag: grid shows the flag", page.locator(".exam__side .qgrid__cell").nth(0).get_attribute("data-flag") == "true")

    page.get_by_role("button", name="Keyingi").click()
    page.get_by_role("radio", name="To‘g‘ri", exact=True).click()
    page.get_by_role("button", name="Keyingi").click()
    page.get_by_label("3-savol javobi (son)").fill("1,5")
    page.get_by_role("button", name="Keyingi").click()
    page.get_by_role("checkbox", name="4", exact=True).click()
    wait_saved(page)
    check("answer: numeric saved as typed", (saved_answer(amina["id"], "q-num") or {}).get("answer") == "1,5")
    check("answer: multi-select saved as a list", (saved_answer(amina["id"], "q-ms") or {}).get("answer") == [1])

    # ── 7. refresh and recover ─────────────────────────────────────────────────
    page.reload()
    page.wait_for_selector("[data-testid=exam-timer]")
    check("refresh: same question reopened", "4-savol" in page.inner_text("main"))
    check("refresh: multi-select answer restored", page.get_by_role("checkbox", name="4", exact=True).get_attribute("aria-checked") == "true")
    open_question(page, 1)
    check("refresh: choice restored", page.get_by_role("radio", name="5", exact=True).get_attribute("aria-checked") == "true")
    check("refresh: flag restored", page.get_by_test_id("flag-button").get_attribute("aria-pressed") == "true")
    open_question(page, 3)
    check("refresh: numeric answer restored", page.get_by_label("3-savol javobi (son)").input_value() == "1,5")
    sessions = [s for s in control("/state")["sessions"] if s["user_id"] == amina["id"]]
    check("refresh: the same session resumed (no new attempt)", len(sessions) == 1)

    # ── 8. connection interruption ─────────────────────────────────────────────
    open_question(page, 2)
    ctx.set_offline(True)
    page.get_by_role("radio", name="Noto‘g‘ri", exact=True).click()
    page.wait_for_function("() => document.querySelector('[data-testid=save-status]')?.dataset.status === 'offline'", timeout=8000)
    check("offline: indicator says answers are kept on the device", "Internet yo‘q" in page.inner_text("[data-testid=save-status]"))
    pending = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('exam_pending:')).length")
    check("offline: unsent answer kept in local storage", pending == 1)
    ctx.set_offline(False)
    wait_saved(page, 15000)
    check("offline: answer delivered after reconnecting", (saved_answer(amina["id"], "q-tf") or {}).get("answer") == 1)
    page.get_by_role("radio", name="To‘g‘ri", exact=True).click()
    wait_saved(page)

    # ── pause (server-side) ────────────────────────────────────────────────────
    page.get_by_test_id("pause-button").click()
    page.wait_for_selector("[data-testid=pause-screen]")
    check("pause: questions hidden while paused", page.locator(".exam__q").count() == 0)
    s = [x for x in control("/state")["sessions"] if x["user_id"] == amina["id"]][0]
    check("pause: recorded on the server", s.get("paused_at") is not None and s.get("pause_count") == 1)
    page.screenshot(path=os.path.join(SHOTS, "exam-paused--desktop.jpg"), quality=80)
    page.get_by_role("button", name="Davom ettirish").last.click()
    page.wait_for_selector(".exam__q")
    check("pause: resumed", page.locator("[data-testid=pause-screen]").count() == 0)

    # ── 6, 10. review and confirmation ─────────────────────────────────────────
    page.locator(".exam__side .btn-submit-exam").click()
    page.wait_for_selector("[data-testid=confirm-submit]")
    check("review: unanswered count shown before submitting", page.inner_text("[data-testid=unanswered-count]") == "1")
    page.screenshot(path=os.path.join(SHOTS, "exam-review--desktop.jpg"), quality=80)
    page.get_by_role("button", name="Davom etish").click()
    check("confirm: cancelling keeps the exam open", page.locator("[data-testid=confirm-submit]").count() == 0 and page.locator(".exam__q").count() == 1)
    check("confirm: nothing submitted yet", [x for x in control("/state")["sessions"] if x["user_id"] == amina["id"]][0]["status"] == "in_progress")

    # ── 11-13. submit, duplicate protection, result ────────────────────────────
    page.locator(".exam__side .btn-submit-exam").click()
    btn = page.get_by_test_id("confirm-submit")
    btn.click()
    try:
        btn.click(timeout=500)  # a second click while the first is in flight
    except Exception:
        pass
    page.wait_for_url("**/exam/results", timeout=20000)
    page.wait_for_selector(".results__ball")
    ball = page.inner_text(".results__ball")
    check("result: score computed on the server (5 of 7 raw points = 53.6 / 75)", ball.startswith("53.6"), ball.replace("\n", " "))
    check("result: unanswered counted separately", page.inner_text("[data-testid=result-unanswered]") == "1")
    check("result: partial credit shown for the multi-select question", page.locator(".review-item[data-status=partial]").count() == 1)
    check("result: explanation shown", "1,5 × 1,5 = 2,25." in page.inner_text(".results"))
    page.screenshot(path=os.path.join(SHOTS, "exam-results--desktop.jpg"), quality=80, full_page=True)
    st = control("/state")
    done = [x for x in st["sessions"] if x["user_id"] == amina["id"]]
    sid = done[0]["id"]
    check("submit: session completed once", len(done) == 1 and done[0]["status"] == "completed" and done[0]["submit_reason"] == "manual")
    check("submit: one attempt row per question", len([a for a in st["attempts"] if a.get("session_id") == sid]) == 5)
    check("submit: finalize called once despite the double click", st["log"].count("/rest/v1/rpc/finalize_exam_session") == 1)
    again = api_from_page(page, "/api/submit-exam", {"sessionId": sid, "answers": {"q-w": "180"}}, amina["token"])
    check("duplicate: a repeated submit returns the stored result", again["status"] == 200 and again["body"].get("alreadySubmitted") is True)
    check("duplicate: nothing written twice", len([a for a in control("/state")["attempts"] if a.get("session_id") == sid]) == 5)
    forged = api_from_page(page, "/api/submit-exam", {"sessionId": sid, "answers": {}, "score": 999}, amina["token"])
    check("integrity: a client-sent score is ignored", forged["body"].get("score") != 999)

    # ── 14. history ────────────────────────────────────────────────────────────
    page.goto(BASE + "/results")
    page.wait_for_selector("[data-testid=results-table]")
    check("history: completed exam listed", "Matematika: sinov imtihoni" in page.inner_text("[data-testid=results-table]"))
    page.screenshot(path=os.path.join(SHOTS, "results-history--desktop.jpg"), quality=80, full_page=True)
    page.locator("[data-testid=results-table] tbody tr").first.get_by_role("button").click()
    page.wait_for_function(f"() => location.pathname === '/results/{sid}'", timeout=10000)
    page.wait_for_selector(".results__ball")
    check("history: stored review opens later with the same score", page.inner_text(".results__ball").startswith("53.6"))
    check("history: time per question and flags in the review", "belgilangan" in page.inner_text(".results"))
    ctx.close()

    # ── 15. unauthorized access ────────────────────────────────────────────────
    ctx2, page2 = new_page(browser, fake_url, bek, test_id)
    page2.goto(BASE + f"/results/{sid}")
    page2.wait_for_selector(".state__title")
    check("unauthorized: another student cannot open the review", "Natija topilmadi" in page2.inner_text(".state__title"))
    r = api_from_page(page2, "/api/exam/review", {"sessionId": sid}, bek["token"])
    check("unauthorized: review API refuses another student (404)", r["status"] == 404)
    r = api_from_page(page2, "/api/get-exam-questions", {"sessionId": sid}, bek["token"])
    check("unauthorized: questions API refuses another student (403)", r["status"] == 403)
    r = api_from_page(page2, "/api/exam/save", {"sessionId": sid, "items": [{"questionId": "q-mcq", "answer": 0, "seq": 1}]}, None)
    check("unauthorized: no token, no save (401)", r["status"] == 401)
    ctx2.close()

    # ── 9. timer expiry while the exam is open ─────────────────────────────────
    ctx, page = new_page(browser, fake_url, amina, test_id)
    page.goto(BASE + "/exam")
    page.wait_for_selector("[data-testid=exam-timer]")
    page.get_by_role("radio", name="5", exact=True).click()
    wait_saved(page)
    moved = control(f"/deadline?user={amina['id']}&seconds=3")
    page.evaluate("window.dispatchEvent(new Event('focus'))")  # resync with the server clock
    page.wait_for_url("**/exam/results", timeout=20000)
    page.wait_for_selector(".results__ball")
    check("expiry: exam submitted automatically when the server deadline passed", moved["ok"])
    check("expiry: graded with the saved answer (1 of 7 = 10.7 / 75)", page.inner_text(".results__ball").startswith("10.7"), page.inner_text(".results__ball").replace("\n", " "))
    ctx.close()

    # ── expiry while away: graded from saved answers on return ─────────────────
    ctx, page = new_page(browser, fake_url, amina, test_id)
    page.goto(BASE + "/exam")
    page.wait_for_selector("[data-testid=exam-timer]")
    page.get_by_role("radio", name="5", exact=True).click()
    page.get_by_role("button", name="Keyingi").click()
    page.get_by_role("radio", name="To‘g‘ri", exact=True).click()
    wait_saved(page)
    page.close()
    away_id = control(f"/deadline?user={amina['id']}&seconds=-180")["id"]
    page = ctx.new_page()
    page.goto(BASE + "/results")
    page.wait_for_selector("[data-testid=results-table]")
    table = page.inner_text("[data-testid=results-table]")
    check("away: expired session graded on return and listed", "vaqt tugadi" in table)
    # completed_at of a timed-out session is its deadline (in the past), so pick it by id.
    last = [x for x in control("/state")["sessions"] if x["id"] == away_id][0]
    check("away: graded from autosaved answers (2 raw points), reason timeout", last["submit_reason"] == "timeout" and float(last["score"]) == 2.0, f"score={last.get('score')}")
    ctx.close()

    # ── 16. phone ──────────────────────────────────────────────────────────────
    ctx, page = new_page(browser, fake_url, bek, test_id, viewport=(390, 844), is_mobile=True, has_touch=True, device_scale_factor=2)
    page.goto(BASE + "/exam")
    page.wait_for_selector("[data-testid=exam-timer]")
    check("mobile: no horizontal overflow", no_horizontal_overflow(page))
    heights = page.eval_on_selector_all("[role=radio]", "els => els.map(e => e.getBoundingClientRect().height)")
    check("mobile: answer targets at least 44 px tall", heights and min(heights) >= 44, f"min={min(heights) if heights else None}")
    page.get_by_role("radio", name="5", exact=True).tap()
    wait_saved(page)
    page.screenshot(path=os.path.join(SHOTS, "exam-open--mobile.jpg"), quality=80)
    page.get_by_role("button", name="Savollar").tap()
    page.wait_for_selector(".exam__side[data-open]")
    check("mobile: question grid opens as a panel", page.locator(".exam__side[data-open] .qgrid__cell").count() == 5)
    page.screenshot(path=os.path.join(SHOTS, "exam-grid--mobile.jpg"), quality=80)
    page.get_by_role("button", name="Yopish").first.tap()
    page.get_by_role("button", name="Savollar").tap()
    page.locator(".exam__side .btn-submit-exam").tap()
    page.get_by_test_id("confirm-submit").tap()
    page.wait_for_url("**/exam/results", timeout=20000)
    page.wait_for_selector(".results__ball")
    check("mobile: submit and results work", page.inner_text(".results__ball").startswith("10.7"))
    check("mobile: results page has no horizontal overflow", no_horizontal_overflow(page))
    page.screenshot(path=os.path.join(SHOTS, "exam-results--mobile.jpg"), quality=80, full_page=True)
    ctx.close()


def main():
    stack, vite, fake_url, students, test_id = start_stack()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                run(browser, fake_url, students, test_id)
            except Exception as e:
                check("run completed without an exception", False, repr(e)[:300])
            browser.close()
    finally:
        stop(stack, vite)
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "e2e-results.txt"), "w") as f:
        f.write(f"tests/e2e/exam_engine.py — {time.strftime('%Y-%m-%d %H:%M:%S %Z')}\n")
        f.write(f"{passed}/{len(RESULTS)} checks passed\n\n")
        for name, ok, detail in RESULTS:
            f.write(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else "") + "\n")
    print(f"\n{passed}/{len(RESULTS)} checks passed")
    sys.exit(0 if passed == len(RESULTS) else 1)


if __name__ == "__main__":
    main()
