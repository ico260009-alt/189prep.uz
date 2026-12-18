"""Browser test of the e-mail registration and sign-in journey, end to end.

Starts the real Express API against the in-memory Supabase fake (tests/e2e/auth_stack.mjs)
and the Vite dev server, then drives Chromium. The page's Supabase calls are forwarded by
Playwright to the same fake the API uses, so /register -> e-mail confirmation -> /login ->
dashboard -> reload -> sign-out all run through the real code. Nothing real is contacted.

    python3 tests/e2e/auth_flow.py            # screenshots go to docs/redesign/screenshots/
"""
import json, os, re, signal, subprocess, sys, time, urllib.request
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASE = "http://localhost:5173"
SHOTS = os.path.join(ROOT, "docs", "redesign", "screenshots")
RESULTS = []
PASSWORD = "Kitob-Daftar-2026"


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)


def wait_http(url, timeout=60):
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
    # Own process groups, so stopping them also stops npx's vite child.
    stack = subprocess.Popen(["node", "tests/e2e/auth_stack.mjs"], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
    fake_url = None
    end = time.time() + 30
    while time.time() < end and fake_url is None:
        line = stack.stdout.readline()
        if not line and stack.poll() is not None:
            break
        m = re.match(r"FAKE_SUPABASE=(\S+)", line or "")
        if m:
            fake_url = m.group(1)
    env = dict(os.environ, VITE_SUPABASE_URL="https://fakeproj.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY="anon-key")
    vite = subprocess.Popen(["npx", "vite", "--port", "5173", "--strictPort"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    if not fake_url or not wait_http(BASE):
        stop(stack, vite)
        sys.exit("could not start the stack")
    return stack, vite, fake_url


def stop(*procs):
    for p in procs:
        try:
            os.killpg(p.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass


def confirm(fake_url, email):
    req = urllib.request.Request(fake_url + "/__test/confirm", data=json.dumps({"email": email}).encode(), method="POST")
    urllib.request.urlopen(req).read()


def new_page(browser, fake_url, api_log, viewport=(1280, 900), lang="uz"):
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
    ctx.add_init_script(f"localStorage.setItem('app_lang', JSON.stringify('{lang}'));")

    def sb(route):
        req = route.request
        u = urlparse(req.url)
        try:
            resp = route.fetch(url=fake_url + u.path + (("?" + u.query) if u.query else ""))
            route.fulfill(response=resp)
        except Exception:
            route.abort()

    ctx.route(re.compile(r"https://fakeproj\.supabase\.co/(auth|rest)/.*"), sb)
    ctx.route_web_socket(re.compile(r"wss://fakeproj\.supabase\.co/.*"), lambda ws: None)  # mocked: never reaches the network
    ctx.route(re.compile(r"https://(api\.ipify\.org|telegram\.org|challenges\.cloudflare\.com)/.*"), lambda r: r.abort())
    page = ctx.new_page()
    page.on("request", lambda r: api_log.append((r.method, r.url, r.post_data)) if "/api/" in r.url else None)
    return ctx, page


def run(browser, fake_url):
    api = []
    ctx, page = new_page(browser, fake_url, api)

    # ── /register renders as its own page ──────────────────────────────────────
    page.goto(BASE + "/register")
    page.wait_for_selector("h1")
    check("register: heading", "ro‘yxatdan o‘tish" in page.inner_text("h1").lower())
    for label in ["Ism va familiya", "Email", "Parol", "Parolni takrorlang"]:
        check(f"register: labelled field '{label}'", page.get_by_label(label, exact=True).count() == 1)
    check("register: terms + privacy checkboxes", page.locator("input[type=checkbox]").count() == 2)
    check("register: link to login", page.locator("a[href='/login']").count() >= 1)
    page.screenshot(path=os.path.join(SHOTS, "register--desktop.jpg"), quality=80, full_page=True)

    # ── client validation ──────────────────────────────────────────────────────
    page.get_by_role("button", name="Ro‘yxatdan o‘tish").click()
    errors = page.locator(".help--error").all_inner_texts()
    check("validation: every required field reports an error", len(errors) >= 6, f"{len(errors)} errors")
    check("validation: first invalid field focused", page.evaluate("document.activeElement.id") == "reg-name")
    check("validation: no request sent for an invalid form", not any("/api/auth/register" in u for _, u, _ in api))
    check("validation: invalid fields have aria-invalid", page.locator("[aria-invalid=true]").count() >= 4)
    page.screenshot(path=os.path.join(SHOTS, "register-errors--desktop.jpg"), quality=80, full_page=True)

    page.get_by_label("Email", exact=True).fill("tg_1@t.me")
    page.get_by_label("Ism va familiya", exact=True).focus()
    check("validation: reserved Telegram address refused", "Telegram orqali kiring" in page.inner_text("form"))

    page.get_by_label("Parol", exact=True).fill("password123")
    meter = page.locator(".pw-meter").inner_text()
    check("password: strength meter shown", "Juda zaif" in meter, meter.replace("\n", " "))
    page.get_by_label("Parolni takrorlang", exact=True).focus()
    check("password: common password refused on blur", "keng tarqalgan" in page.inner_text("form"))
    page.get_by_label("Parol", exact=True).fill(PASSWORD)
    check("password: strong password rated well", page.locator(".pw-meter").get_attribute("data-score") in ("3", "4"))
    page.get_by_role("button", name="Parolni ko‘rsatish").first.click()
    check("password: show/hide toggles input type", page.get_by_label("Parol", exact=True).get_attribute("type") == "text")
    page.get_by_role("button", name="Parolni yashirish").first.click()
    check("password: hidden again", page.get_by_label("Parol", exact=True).get_attribute("type") == "password")
    page.get_by_label("Parolni takrorlang", exact=True).fill(PASSWORD + "x")
    page.get_by_label("Ism va familiya", exact=True).focus()
    check("password: mismatch reported", "mos kelmadi" in page.inner_text("form"))

    # ── successful registration ────────────────────────────────────────────────
    email = "lola.karimova@example.com"
    page.get_by_label("Ism va familiya", exact=True).fill("Lola Karimova")
    page.get_by_label("Email", exact=True).fill("  Lola.Karimova@Example.com ")
    page.get_by_label("Parolni takrorlang", exact=True).fill(PASSWORD)
    page.locator("input[type=checkbox]").nth(0).check()
    page.locator("input[type=checkbox]").nth(1).check()
    with page.expect_response(lambda r: "/api/auth/register" in r.url) as resp:
        page.get_by_role("button", name="Ro‘yxatdan o‘tish").click()
    check("register: API accepted", resp.value.status == 202, str(resp.value.status))
    page.wait_for_selector("text=Pochtangizni tekshiring")
    check("register: verify-your-email screen", email in page.inner_text("main"))
    sent = [p for m, u, p in api if "/api/auth/register" in u][-1]
    check("register: password not kept in the page after success", page.locator("input[type=password]").count() == 0)
    page.screenshot(path=os.path.join(SHOTS, "register-check-email--desktop.jpg"), quality=80, full_page=True)

    # ── unverified sign-in is refused, with a resend option ────────────────────
    page.get_by_role("button", name="Kirish sahifasiga o‘tish").click()
    page.wait_for_url(BASE + "/login")
    check("login: e-mail prefilled from registration", page.get_by_label("Email", exact=True).input_value() == email)
    page.get_by_label("Parol", exact=True).fill(PASSWORD)
    page.get_by_role("button", name="Kirish", exact=True).click()
    page.wait_for_selector("text=hali tasdiqlanmagan")
    check("login: unverified e-mail refused", "/login" in page.url)
    page.get_by_role("button", name="Xatni qayta yuborish").click()
    page.wait_for_selector("text=yangi xat yubordik")
    check("login: confirmation e-mail can be resent", True)
    page.screenshot(path=os.path.join(SHOTS, "login-unverified--desktop.jpg"), quality=80, full_page=True)

    # ── wrong password: generic message ────────────────────────────────────────
    page.get_by_label("Parol", exact=True).fill("Wrong-Password-1")
    page.get_by_role("button", name="Kirish", exact=True).click()
    page.wait_for_selector("text=Email yoki parol noto‘g‘ri")
    msg_wrong = page.locator(".notice--error").inner_text()
    page.get_by_label("Email", exact=True).fill("nobody@example.com")
    page.get_by_label("Parol", exact=True).fill("Wrong-Password-1")
    page.get_by_role("button", name="Kirish", exact=True).click()
    page.wait_for_timeout(500)
    msg_unknown = page.locator(".notice--error").inner_text()
    check("login: unknown e-mail and wrong password give the same message", msg_wrong == msg_unknown, msg_unknown)
    check("login: password field cleared after a failure", page.get_by_label("Parol", exact=True).input_value() == "")

    # ── confirm, then sign in ──────────────────────────────────────────────────
    confirm(fake_url, email)
    page.get_by_label("Email", exact=True).fill(email)
    page.get_by_label("Parol", exact=True).fill(PASSWORD)
    page.get_by_role("button", name="Kirish", exact=True).click()
    page.wait_for_url(re.compile(r".*/dashboard$"), timeout=15000)
    check("login: confirmed account reaches the dashboard", page.url.endswith("/dashboard"))
    page.wait_for_timeout(800)
    check("login: sign-in logged on the server", any("/api/auth/log" in u for _, u, _ in api))

    page.reload()
    page.wait_for_timeout(1500)
    check("session: persists across reload", page.url.endswith("/dashboard"))
    page.goto(BASE + "/register")
    page.wait_for_timeout(800)
    check("guest-only: signed-in user is sent away from /register", page.url.endswith("/dashboard"))

    # ── sign-out ───────────────────────────────────────────────────────────────
    token = page.evaluate("Object.entries(localStorage).find(([k]) => k.includes('auth-token'))?.[1]")
    access = json.loads(token)["access_token"] if token else None
    page.evaluate("""() => { const b = [...document.querySelectorAll('button')].find(x => /Chiqish/.test(x.textContent)); b && b.click(); }""")
    page.wait_for_timeout(1200)
    # Existing behaviour: SIGNED_OUT re-renders the protected route before handleLogout's
    # navigate('/') runs, so the user lands on /login or /. Either way they are signed out.
    check("logout: leaves the protected area", urlparse(page.url).path in ("/", "/login"), page.url)
    check("logout: session removed from storage", page.evaluate("Object.keys(localStorage).some(k => k.includes('auth-token'))") is False)
    if access:
        r = page.request.post(BASE + "/api/auth/log", headers={"Authorization": "Bearer " + access})
        check("logout: the old access token is revoked server-side", r.status == 401, str(r.status))
    page.goto(BASE + "/dashboard")
    page.wait_for_timeout(800)
    check("protected route: /dashboard without a session redirects to /login", page.url.endswith("/login"))
    page.goto(BASE + "/admin")
    page.wait_for_timeout(800)
    check("protected route: /admin without a session redirects to /login", page.url.endswith("/login"))

    # ── duplicate registration looks identical ─────────────────────────────────
    page.goto(BASE + "/register")
    page.get_by_label("Ism va familiya", exact=True).fill("Boshqa Odam")
    page.get_by_label("Email", exact=True).fill(email)
    page.get_by_label("Parol", exact=True).fill("Another-Pass-77")
    page.get_by_label("Parolni takrorlang", exact=True).fill("Another-Pass-77")
    page.locator("input[type=checkbox]").nth(0).check()
    page.locator("input[type=checkbox]").nth(1).check()
    page.get_by_role("button", name="Ro‘yxatdan o‘tish").click()
    page.wait_for_selector("text=Pochtangizni tekshiring")
    check("enumeration: duplicate e-mail shows the same screen", True)

    # ── forgot password ───────────────────────────────────────────────────────
    page.goto(BASE + "/login")
    page.get_by_role("button", name="Parolni unutdingizmi?").click()
    page.get_by_label("Email", exact=True).fill("nobody@example.com")
    page.get_by_role("button", name="Havola yuborish").click()
    page.wait_for_selector("text=Pochtangizni tekshiring")
    check("reset: generic confirmation for an unknown address", "hisob bo‘lsa" in page.inner_text("main"))
    page.screenshot(path=os.path.join(SHOTS, "forgot-sent--desktop.jpg"), quality=80, full_page=True)

    page.goto(BASE + "/reset-password")
    page.wait_for_selector("text=Havola eskirgan")
    check("reset: opening /reset-password without a recovery session shows an expired-link state", page.locator("form").count() == 0)

    # ── open redirect: state.from is only ever an internal path ────────────────
    page.goto(BASE + "//evil.example/login")
    page.wait_for_timeout(500)
    check("redirect: protocol-relative path stays on the site", urlparse(page.url).hostname == "localhost", page.url)
    ctx.close()

    # ── mobile layout + Russian ───────────────────────────────────────────────
    ctx, page = new_page(browser, fake_url, [], viewport=(390, 844), lang="ru")
    page.goto(BASE + "/register")
    page.wait_for_selector("h1")
    overflow = page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth")
    check("mobile: no horizontal overflow", not overflow)
    check("mobile: Russian copy", "Регистрация" in page.inner_text("h1"))
    small = page.evaluate("""() => [...document.querySelectorAll('main button, main input, main a')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height < 24 && e.type !== 'checkbox'; }).length""")
    check("mobile: controls are not tiny", small <= 3, f"{small} small (inline links)")
    page.screenshot(path=os.path.join(SHOTS, "register--mobile.jpg"), quality=80, full_page=True)
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    outline = page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
    check("keyboard: focused control shows a visible outline", outline not in ("none", ""), outline)
    page.goto(BASE + "/login")
    page.wait_for_selector("h1")
    page.screenshot(path=os.path.join(SHOTS, "login--mobile.jpg"), quality=80, full_page=True)
    ctx.close()


def main():
    stack, vite, fake_url = start_stack()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                run(browser, fake_url)
            finally:
                browser.close()
    finally:
        stop(stack, vite)
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
