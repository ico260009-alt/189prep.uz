"""AI PDF import in the admin question manager, run against the production build under the production CSP.

    export VITE_SUPABASE_URL=https://fakeproj.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=anon-key
    npx vite build && npx vite preview --port 5173 &
    python3 tests/e2e/pdf_import.py

Uploads a real one-page PDF through "AI orqali PDF o'qish". The AI endpoints are mocked; the test checks that
pdf.js loads from our own origin, renders the page, sends it to /api/detect-boxes, sends the crop to
/api/parse-cropped, and adds the parsed question for review, with no CSP violations or page errors.
"""
import base64, json, os, re, sys
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
import verify_fixes as vf
import admin_screens as ad
import screens as sc

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = "http://127.0.0.1:5173"
CSP = next(h["value"] for block in json.load(open(os.path.join(ROOT, "vercel.json")))["headers"]
           for h in block["headers"] if h["key"].lower() == "content-security-policy")


def tiny_pdf():
    """A valid one-page PDF with a line of text, built by hand so the test needs no PDF library."""
    stream = b"BT /F1 24 Tf 72 720 Td (1. 2 + 2 = ?  A) 3  B) 4) Tj ET"
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, o)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    out += b"".join(b"%010d 00000 n \n" % off for off in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return out


def main():
    calls, problems = [], []

    def api(route):
        path = route.request.url.split("/api/")[-1]
        body = json.loads(route.request.post_data or "{}")
        calls.append(path)
        if path == "detect-boxes":
            img = base64.b64decode(body.get("pageBase64", ""))
            calls.append(("page-jpeg", img[:3] == b"\xff\xd8\xff", len(img)))
            return route.fulfill(status=200, content_type="application/json",
                                 body=json.dumps({"boxes": [{"isValid": True, "xmin": 50, "ymin": 50, "xmax": 900, "ymax": 200}]}))
        if path == "parse-cropped":
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"question": {
                "text": "PDFDAN-OLINGAN: 2 + 2 = ?", "options": ["3", "4", "5", "6"], "correct_option_index": 1, "question_type": "mcq"}}))
        route.fulfill(status=200, content_type="application/json", body="{}")

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = vf.new_context(browser, ad.overrides(), api_handler=api)
        ctx.set_default_timeout(20000)
        ctx.add_init_script("localStorage.setItem('admin_activeView', %s);" % json.dumps(json.dumps("tests")))

        def document_with_csp(route):  # serve the app shell with the header Vercel sends
            resp = route.fetch()
            route.fulfill(response=resp, headers={**resp.headers, "content-security-policy": CSP})
        # Served from 127.0.0.1, not "localhost", so the app takes its production path: API calls to its own origin.
        ctx.route(re.compile(BASE + r"/(admin)?$"), document_with_csp)
        ctx.route(re.compile(BASE + r"/api/.*"), api)

        page = ctx.new_page()
        page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
        page.on("console", lambda m: problems.append(f"console: {m.text[:160]}")
                if m.type == "error" and "Content Security Policy" in m.text else None)
        page.on("dialog", lambda d: (problems.append(f"dialog: {d.message}"), d.dismiss()))
        page.goto(BASE + "/admin")
        page.get_by_role("button", name=f"{sc.TESTS[0]['title']}: savollar").click()

        path = os.path.join(os.environ.get("TMPDIR", "/tmp"), "pdf_import_test.pdf")
        open(path, "wb").write(tiny_pdf())
        page.locator("label:has-text('AI orqali PDF') input[type=file]").set_input_files(path)
        try:
            page.get_by_text("PDFDAN-OLINGAN").first.wait_for(timeout=30000)
        except Exception:
            problems.append("the parsed question never appeared in the list")
        browser.close()

    jpeg = [c for c in calls if isinstance(c, tuple)]
    ok = True
    for name, cond in [
        ("page rendered and sent to detect-boxes as JPEG", bool(jpeg) and jpeg[0][1] and jpeg[0][2] > 5000),
        ("crop sent to parse-cropped", "parse-cropped" in calls),
        ("no CSP violations, page errors or native dialogs", not problems),
    ]:
        ok &= bool(cond)
        print(("PASS " if cond else "FAIL ") + name)
    for pr in problems:
        print("   ", pr)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
