# Browser testing setup

The Claude Code skills in `.claude/skills/` test pages in a real browser:

| Skill | Needs |
| --- | --- |
| `webapp-testing` | Python Playwright and a Chromium build it can launch |
| `hallmark` (`sloplint.mjs --render`, `capture.mjs`) | `puppeteer-core` installed globally, and `CHROME_PATH` pointing at a Chrome or Chromium |

The app itself also needs its npm dependencies installed (`npm ci`) before it can be started and tested.

All of this is installed by one script, `.claude/hooks/session-start.sh`. Nothing machine-specific is committed: no browsers, no binaries, no absolute paths. The script finds or generates them on each machine.

## Cloud sessions (automatic)

`.claude/settings.json` registers the script as a `SessionStart` hook. In a Claude Code cloud session (`CLAUDE_CODE_REMOTE=true`) it runs at every session start, resume, clear and compact. Each step is skipped when it has already been done, so a warm container takes a few seconds.

Steps, in order:

1. **puppeteer-core** — `npm install -g puppeteer-core` if `$(npm root -g)/puppeteer-core` is missing. Hallmark finds it with `npm root -g`.
2. **Python Playwright** — `pip install playwright==<version>`, where the version is the one of the globally installed Node Playwright, so both expect the same Chromium build. If there is no Node Playwright, the latest is installed.
3. **Chromium** — uses `$CHROME_BIN` if set (cloud images set it); otherwise asks Playwright for its Chromium. It downloads nothing unless you pass `--install-browser`.
4. **No-sandbox launcher** — Chrome refuses to start as root without `--no-sandbox`, and Hallmark's scripts pass no launch flags. When running as root, the script writes `~/.local/bin/chrome-nosandbox`, a two-line launcher that adds the flag. It is generated per machine and is never committed.
5. **CHROME_PATH** — exported into the session through `$CLAUDE_ENV_FILE`, pointing at the launcher (as root) or at Chromium itself.
6. **Project dependencies** — `npm ci`, only when `package.json` or `package-lock.json` changed since the last successful install (a hash is kept in `node_modules/.session-start.sha256`, which git ignores). `npm ci` never edits package files.

### Network requirement

`xlsx` is not on the npm registry; the lockfile pins `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. The cloud environment must allow `cdn.sheetjs.com`, or step 6 fails. A personal cloud environment named **189prep.uz** allows it. If `npm ci` fails, the script logs it and the browser tools still work.

## Your own machine (manual)

The hook does nothing outside cloud sessions. To set up a local machine:

```bash
bash .claude/hooks/session-start.sh --local
```

If you have no Chromium yet, let Playwright download one:

```bash
bash .claude/hooks/session-start.sh --local --install-browser
```

To use a Chrome you already have, set `CHROME_BIN` first:

```bash
CHROME_BIN="/path/to/chrome" bash .claude/hooks/session-start.sh --local
```

Outside a Claude session the script prints an `export CHROME_PATH=...` line; run it in your shell, or add it to your profile.

## Checking that it works

```bash
python3 -c "from playwright.sync_api import sync_playwright as s; p=s().start(); b=p.chromium.launch(); print(b.version); b.close(); p.stop()"
```

```bash
node .claude/skills/hallmark/scripts/sloplint.mjs path/to/page.html --render
```

The second prints `render tier: N screenshots in ...` when the browser check ran.

## Re-running the redesign audit

`docs/redesign/tools/run_audit.py` re-creates the screenshots and `report.json` in `docs/redesign/screenshots/`. It covers guest, free, Pro and admin states at desktop, tablet and mobile sizes. It intercepts Supabase and `/api/*` requests and returns **fake** fixture data, so it needs no keys and never touches production. Start the dev server first, then run it:

```bash
npx vite --port 5173
```

```bash
python3 docs/redesign/tools/run_audit.py docs/redesign/screenshots
```

To capture only some pages (desktop only, written to `report-partial.json`), set `ONLY`:

```bash
ONLY=free-dashboard,exam-question python3 docs/redesign/tools/run_audit.py docs/redesign/screenshots
```

Use it as a visual regression baseline during the redesign: the per-page checks in `report.json` (overflow, small targets, unnamed buttons, unlabelled inputs, landmarks, `<h1>`, console errors) should only improve.
