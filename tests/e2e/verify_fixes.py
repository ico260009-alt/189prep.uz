"""Browser verification of the Phase 1-3 client fixes (profile save, A-Level submission,
presence payload, pricing/payment copy).

Runs against the Vite dev server on :5173 with Supabase, the Express API and the realtime
socket all faked by Playwright interception, so it needs no credentials and writes nothing.

    VITE_SUPABASE_URL=https://fakeproj.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=anon-key npx vite --port 5173 &   # in another shell
    python3 tests/e2e/verify_fixes.py
"""
import base64, json, re, sys, time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

BASE = "http://localhost:5173"
SB_KEY = "sb-fakeproj-auth-token"
UID = "00000000-0000-4000-8000-000000000001"
RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""))


def b64(d):
    return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")


EXP = int(time.time()) + 3600 * 24
JWT = b64({"alg": "HS256", "typ": "JWT"}) + "." + b64(
    {"sub": UID, "exp": EXP, "role": "authenticated", "aud": "authenticated", "email": "student@example.com"}) + ".sig"
AUTH_USER = {"id": UID, "aud": "authenticated", "role": "authenticated", "email": "student@example.com",
             "app_metadata": {"provider": "google"}, "user_metadata": {"full_name": "Demo Student"},
             "created_at": "2026-01-01T00:00:00Z"}
SESSION = {"access_token": JWT, "refresh_token": "fake", "expires_in": 86400, "expires_at": EXP,
           "token_type": "bearer", "user": AUTH_USER}
PROFILE = {"id": UID, "email": AUTH_USER["email"], "full_name": "Demo Student", "phone": None,
           "target_university": "TATU", "target_score": "170", "exam_date": "2027-08-01", "role": "user",
           "subscription_tier": "plus", "subscription_until": "2027-12-31T00:00:00Z", "is_suspended": False}


def new_context(browser, sb_overrides=None, api_handler=None, ws_log=None, requests=None):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_init_script(f"localStorage.setItem({json.dumps(SB_KEY)}, {json.dumps(json.dumps(SESSION))});"
                        "localStorage.setItem('app_lang', JSON.stringify('uz'));")
    sb_overrides = sb_overrides or {}

    def sb(route):
        req = route.request
        path = urlparse(req.url).path
        if requests is not None:
            requests.append((req.method, req.url, req.post_data))
        for suffix, handler in sb_overrides.items():
            if path.endswith(suffix):
                return handler(route)
        single = "vnd.pgrst.object" in (req.headers.get("accept") or "")
        body = []
        if path.endswith("/auth/v1/user"):
            body = AUTH_USER
        elif "/auth/v1/" in path:
            body = {}
        elif path.endswith("/rest/v1/profiles"):
            body = PROFILE if single else [PROFILE]
        if single and isinstance(body, list):
            body = body[0] if body else {}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))

    def api(route):
        if requests is not None:
            requests.append((route.request.method, route.request.url, route.request.post_data))
        if api_handler:
            return api_handler(route)
        route.fulfill(status=200, content_type="application/json", body="{}")

    def ws(wsroute):
        def on_msg(message):
            try:
                msg = json.loads(message)
            except Exception:
                return
            if ws_log is not None:
                ws_log.append(msg)
            if isinstance(msg, list):  # protocol 2.0.0: [join_ref, ref, topic, event, payload]
                join_ref, ref, topic, event, _ = msg
                if event == "phx_join" or event == "heartbeat":
                    wsroute.send(json.dumps([join_ref, ref, topic, "phx_reply", {"status": "ok", "response": {}}]))
            elif isinstance(msg, dict) and msg.get("event") in ("phx_join", "heartbeat"):
                wsroute.send(json.dumps({"topic": msg["topic"], "event": "phx_reply", "ref": msg.get("ref"),
                                         "payload": {"status": "ok", "response": {}}}))
        wsroute.on_message(on_msg)

    ctx.route(re.compile(r"https://[a-z0-9]+\.supabase\.co/.*"), sb)
    ctx.route(re.compile(r"http://localhost:5173/api/.*"), api)
    ctx.route(re.compile(r"https://(api\.ipify\.org|telegram\.org)/.*"), lambda r: r.abort())
    ctx.route_web_socket(re.compile(r"wss://[a-z0-9]+\.supabase\.co/realtime/.*"), ws)
    return ctx


def profile_checks(browser):
    # Success: the RPC returns the saved row -> success message, no alert.
    saved = {**PROFILE, "full_name": "Yangi Ism", "phone": "+998901234567"}
    rpc_calls = []

    def ok_rpc(route):
        rpc_calls.append(json.loads(route.request.post_data or "{}"))
        route.fulfill(status=200, content_type="application/json", body=json.dumps(saved))

    ctx = new_context(browser, {"/rest/v1/rpc/update_my_profile": ok_rpc})
    page = ctx.new_page()
    dialogs = []
    page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
    page.goto(BASE + "/profile")
    page.wait_for_selector("input[name=phone]", timeout=20000)
    page.fill("input[name=phone]", "+998 90 123-45-67")
    page.locator("button[type=submit]").click()
    page.wait_for_timeout(1000)
    success = page.locator(".success-msg").all_inner_texts()
    check("profile save shows success message", "Ma'lumotlar saqlandi!" in " ".join(success), str(success))
    check("profile save raises no alert", not dialogs, str(dialogs))
    check("profile RPC receives cleaned phone", rpc_calls and rpc_calls[0].get("p_phone") == "+998901234567",
          str(rpc_calls[:1]))
    ctx.close()

    # Error: database rejects the phone -> friendly message, no success message.
    def bad_rpc(route):
        route.fulfill(status=400, content_type="application/json",
                      body=json.dumps({"code": "P0001", "message": "Invalid phone number format", "details": None, "hint": None}))

    ctx = new_context(browser, {"/rest/v1/rpc/update_my_profile": bad_rpc})
    page = ctx.new_page()
    dialogs = []
    page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
    page.goto(BASE + "/profile")
    page.wait_for_selector("input[name=phone]", timeout=20000)
    page.fill("input[name=phone]", "12345")
    page.locator("button[type=submit]").click()
    page.wait_for_timeout(1000)
    error_text = " ".join(page.locator(".profile-error").all_inner_texts())
    check("profile error shows friendly phone message",
          "Telefon raqam formati noto'g'ri" in error_text, error_text)
    check("profile error raises no alert", not dialogs, str(dialogs))
    check("profile error shows no success message", page.locator(".success-msg").count() == 0)
    ctx.close()


def presence_checks(browser):
    ws_log, requests = [], []
    ctx = new_context(browser, ws_log=ws_log, requests=requests)
    page = ctx.new_page()
    page.goto(BASE + "/dashboard")
    page.wait_for_timeout(4000)
    tracks = []
    for m in ws_log:
        payload = m[4] if isinstance(m, list) else m.get("payload")
        if isinstance(payload, dict) and payload.get("event") == "track":
            tracks.append(payload.get("payload"))
    joins = [m for m in ws_log if (m[3] if isinstance(m, list) else m.get("event")) == "phx_join"]
    check("presence track message sent", bool(tracks), f"{len(ws_log)} realtime messages")
    if tracks:
        check("presence payload is only a timestamp", sorted(tracks[0].keys()) == ["online_at"], str(tracks[0]))
    blob = json.dumps(ws_log)
    check("no user id, email, name or user agent on the realtime socket",
          UID not in blob and "student@example.com" not in blob and "Demo Student" not in blob and "Mozilla" not in blob)
    check("presence channel joined", bool(joins))
    check("signed-in tab sends the touch_presence heartbeat",
          any(m == "POST" and u.endswith("/rest/v1/rpc/touch_presence") for m, u, _ in requests))
    check("no IP lookup request (api.ipify.org)", not any("ipify" in u for _, u, _ in requests))
    ctx.close()


def admin_online_checks(browser):
    admin = {**PROFILE, "role": "admin"}
    other = "99999999-0000-4000-8000-000000000009"
    seen = []

    def presence(route):
        seen.append(route.request.url)
        route.fulfill(status=200, content_type="application/json",
                      body=json.dumps([{"user_id": other, "last_seen_at": "2026-12-17T10:00:00Z"}]))

    def profiles(route):
        single = "vnd.pgrst.object" in (route.request.headers.get("accept") or "")
        rows = [admin, {**PROFILE, "id": other, "full_name": "Aziza Karimova", "email": "aziza@example.com",
                        "created_at": "2026-01-02T00:00:00Z"}]
        route.fulfill(status=200, content_type="application/json", body=json.dumps(admin if single else rows))

    def logs(route):
        route.fulfill(status=200, content_type="application/json", body=json.dumps([
            {"user_id": other, "email": "aziza@example.com", "success": True, "ip_address": "203.0.113.7",
             "user_agent": "TestBrowser/1.0", "created_at": "2026-12-17T09:00:00Z"}]))

    ctx = new_context(browser, {"/rest/v1/user_presence": presence, "/rest/v1/profiles": profiles,
                                "/rest/v1/login_logs": logs})
    ctx.add_init_script("localStorage.setItem('admin_activeView', JSON.stringify('security'));")
    page = ctx.new_page()
    page.goto(BASE + "/admin")
    page.get_by_role("heading", name="Xavfsizlik").wait_for(timeout=20000)
    page.locator("button.admin-tab").nth(1).click()   # second tab: active sessions
    page.wait_for_timeout(1500)
    text = page.inner_text("body")
    check("admin online list is loaded from user_presence", bool(seen) and "last_seen_at=gte." in seen[0], seen[:1])
    check("admin online list shows the user's details from admin-only tables",
          "Hozir saytda 1" in text and "Aziza Karimova" in text and "203.0.113.7" in text)
    ctx.close()


def admin_renewal_checks(browser):
    admin = {**PROFILE, "role": "admin"}
    other = "99999999-0000-4000-8000-000000000009"
    active_user = {**PROFILE, "id": other, "full_name": "Aziza Karimova", "email": "aziza@example.com",
                   "subscription_tier": "pro", "subscription_until": "2099-01-31T10:00:00Z",
                   "created_at": "2026-01-02T00:00:00Z"}
    calls, dialogs = [], []

    def profiles(route):
        single = "vnd.pgrst.object" in (route.request.headers.get("accept") or "")
        route.fulfill(status=200, content_type="application/json",
                      body=json.dumps(admin if single else [admin, active_user]))

    def rpc(route):
        body = json.loads(route.request.post_data or "{}")
        calls.append(body)
        if len(calls) == 2 and not body.get("p_allow_recent"):
            return route.fulfill(status=400, content_type="application/json", body=json.dumps(
                {"code": "P0001", "message": "recent_renewal: this user was renewed less than 10 minutes ago"}))
        route.fulfill(status=200, content_type="application/json", body=json.dumps(
            {"basis": "extend_active", "new_until": "2099-02-28T10:00:00+00:00", "months": body.get("p_months")}))

    ctx = new_context(browser, {"/rest/v1/profiles": profiles, "/rest/v1/rpc/admin_renew_subscription": rpc})
    ctx.add_init_script("localStorage.setItem('admin_activeView', JSON.stringify('users'));")
    page = ctx.new_page()
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    page.goto(BASE + "/admin")
    page.wait_for_selector("text=Aziza Karimova", timeout=20000)
    page.locator("button[title=\"Batafsil ma'lumot\"]").nth(1).click()
    page.wait_for_selector("text=Obunani Boshqarish", timeout=10000)
    submit = page.locator("form button[type=submit]")
    check("admin renewal: nothing is preselected and Save is disabled", submit.is_disabled())

    page.locator("form select").select_option("pro_monthly")
    preview = page.inner_text("[data-testid=renewal-preview]")
    check("admin renewal: preview extends an active subscription from its expiry (calendar month, clamped)",
          "joriy muddat tugashidan (2099-01-31)" in preview and "2099-02-28" in preview, preview)

    submit.dblclick()
    page.wait_for_timeout(1200)
    check("admin renewal: a double click sends one renewal", len(calls) == 1, str(calls))
    check("admin renewal: the call carries the user, the term and a request id",
          bool(calls) and calls[0].get("p_user_id") == other and calls[0].get("p_months") == 1
          and re.fullmatch(r"[0-9a-f-]{36}", calls[0].get("p_request_id") or "") is not None, str(calls[:1]))

    page.locator("form select").select_option("pro_quarterly")
    submit.click()
    # The confirmation is an in-page dialog now, not window.confirm().
    asked = page.get_by_role("dialog", name="Qayta uzaytirish")
    asked.wait_for(timeout=10000)
    asked_text = asked.inner_text()
    asked.locator("[data-confirm]").click()
    page.wait_for_timeout(1500)
    check("admin renewal: a renewal within 10 minutes asks for confirmation, then retries with the same id",
          len(calls) == 3 and calls[2].get("p_allow_recent") is True
          and calls[1]["p_request_id"] == calls[2]["p_request_id"] != calls[0]["p_request_id"]
          and "10 daqiqa" in asked_text, str(calls))
    check("admin renewal: no native browser dialogs", not dialogs, str(dialogs))
    ctx.close()


def pricing_checks(browser):
    ctx = new_context(browser)
    page = ctx.new_page()
    page.goto(BASE + "/pricing")
    page.wait_for_timeout(2500)
    text = page.inner_text("body")
    for pat in [r"\bPayme\b", r"\bUzum\b", r"avtomatik faollash", r"1 daqiqada onlayn"]:
        check(f"pricing page does not claim /{pat}/", not re.search(pat, text, re.I))
    check("pricing page explains manual activation", "Obunani faollashtirish" in text)
    check("pricing page links to admin Telegram", page.locator("a[href='https://t.me/maxmuraliyev']").count() > 0)
    ctx.close()


def alevel_checks(browser):
    papers = [
        {"id": "aaaaaaaa-0000-4000-8000-000000000001", "title": "Paper 1 (Pure 1)", "duration_minutes": 110,
         "paper_number": 1, "exam_system": "alevel"},
        {"id": "aaaaaaaa-0000-4000-8000-000000000002", "title": "Paper 4 (Mechanics)", "duration_minutes": 80,
         "paper_number": 4, "exam_system": "alevel"},
    ]
    sessions = {papers[0]["id"]: "bbbbbbbb-0000-4000-8000-000000000001",
                papers[1]["id"]: "bbbbbbbb-0000-4000-8000-000000000002"}
    questions = {
        sessions[papers[0]["id"]]: [
            {"id": "c0000000-0000-4000-8000-000000000001", "question_type": "mcq", "points": 3, "order_num": 1,
             "text": "1. Pick the root of x - 2 = 0", "options": ["2", "3", "4", "5"], "image_url": None},
            {"id": "c0000000-0000-4000-8000-000000000002", "question_type": "written", "points": 5, "order_num": 2,
             "text": "2. Differentiate x^2", "options": None, "image_url": None},
        ],
        sessions[papers[1]["id"]]: [
            {"id": "c0000000-0000-4000-8000-000000000003", "question_type": "mcq", "points": 4, "order_num": 1,
             "text": "1. g is approximately", "options": ["9.8", "1", "0", "100"], "image_url": None},
        ],
    }
    # What the server returns for each paper (graded with the stored keys).
    graded = {
        sessions[papers[0]["id"]]: {"success": True, "score": 8, "maxScore": 8, "correctCount": 2,
                                    "gradedQuestions": [{**q, "is_correct": True, "correct": "x"} for q in questions[sessions[papers[0]["id"]]]]},
        sessions[papers[1]["id"]]: {"success": True, "score": 0, "maxScore": 4, "correctCount": 0,
                                    "gradedQuestions": [{**q, "is_correct": False, "correct": "9.8"} for q in questions[sessions[papers[1]["id"]]]]},
    }
    submits, other_api = [], []

    def api(route):
        path = urlparse(route.request.url).path
        body = json.loads(route.request.post_data or "{}")
        if path == "/api/start-exam":
            out = {"success": True, "sessionId": sessions[body["testId"]]}
        elif path == "/api/get-exam-questions":
            out = {"questions": questions[body["sessionId"]]}
        elif path == "/api/submit-exam":
            submits.append(body)
            out = graded[body["sessionId"]]
        else:
            other_api.append(path)
            out = {"success": True}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(out))

    ctx = new_context(browser, api_handler=api)
    cfg = {"testId": papers[0]["id"], "customConfig": {"isALevel": True, "level": "AS", "combo": "P1+M1", "papers": papers}}
    ctx.add_init_script(f"sessionStorage.setItem('session_examConfig', {json.dumps(json.dumps(cfg))});")
    page = ctx.new_page()
    dialogs = []
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    page.goto(BASE + "/exam")
    page.wait_for_selector("text=Pick the root", timeout=20000)
    # Answer option A (index 0) on question 1 and type an answer on question 2.
    page.locator(".exam-option:visible").first.click()
    page.get_by_role("button", name="Keyingi").first.click()
    page.locator(".exam-written-answer textarea:visible, .exam-written-answer input:visible").first.fill("2x")
    page.wait_for_timeout(300)

    def finish_paper():
        page.locator(".btn-submit-exam:visible").first.click()
        page.wait_for_timeout(500)
        page.locator(".btn-submit-exam:visible").last.click()

    finish_paper()
    page.wait_for_selector("text=Tanaffus vaqti", timeout=10000)
    check("A-Level paper 1 submitted to the server", len(submits) == 1 and submits[0]["sessionId"] == sessions[papers[0]["id"]],
          str(submits))
    sent = submits[0]["answers"] if submits else {}
    check("A-Level paper 1 sends option A as 0 and the written answer",
          sent.get("c0000000-0000-4000-8000-000000000001") == 0 and sent.get("c0000000-0000-4000-8000-000000000002") == "2x",
          str(sent))
    page.get_by_role("button", name=re.compile("Keyingi qismga o['‘]tish")).click()
    try:
        page.wait_for_selector("text=g is approximately", timeout=20000)
    except Exception:
        print("page text:", page.inner_text("body")[:500])
        raise
    finish_paper()
    page.wait_for_url("**/exam/results", timeout=15000)
    page.wait_for_timeout(1000)
    check("A-Level paper 2 submitted to the server", len(submits) == 2 and submits[1]["sessionId"] == sessions[papers[1]["id"]])
    check("A-Level never calls /api/grade-answer from the client", "/api/grade-answer" not in other_api, str(other_api))
    stored = page.evaluate("""() => { for (const k of Object.keys(localStorage)) if (k.startsWith('exam_result:'))
        return JSON.parse(localStorage.getItem(k)); return JSON.parse(sessionStorage.getItem('session_examResult') || 'null'); }""")
    res = (stored or {}).get("examResult", stored) or {}
    check("A-Level result sums server scores (8 of 12)", res.get("earnedBall") == 8 and res.get("maxBall") == 12,
          f"earned={res.get('earnedBall')} max={res.get('maxBall')}")
    check("A-Level correctCount counts correct questions (2)", res.get("correctCount") == 2, str(res.get("correctCount")))
    check("A-Level flow raised no alert", not dialogs, str(dialogs))
    ctx.close()


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for fn in (profile_checks, presence_checks, admin_online_checks, admin_renewal_checks, pricing_checks, alevel_checks):
            try:
                fn(browser)
            except Exception as e:  # report and carry on with the other groups
                check(fn.__name__ + " ran to completion", False, repr(e)[:1200])
        browser.close()

    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if failed else 0)
