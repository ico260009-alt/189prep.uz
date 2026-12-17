#!/bin/bash
# Sets up browser testing for the Claude Code skills in .claude/skills
# (webapp-testing needs Python Playwright; hallmark's --render check needs
# puppeteer-core and a Chrome binary). Safe to run any number of times.
#
# Runs on its own in Claude Code cloud sessions (CLAUDE_CODE_REMOTE=true).
# On your own machine, run it by hand:
#   bash .claude/hooks/session-start.sh --local                     # use a Chromium you already have
#   bash .claude/hooks/session-start.sh --local --install-browser   # also download Playwright's Chromium
# See docs/redesign/browser-testing-setup.md.
set -euo pipefail

LOCAL=false; INSTALL_BROWSER=false
for a in "$@"; do
  case "$a" in
    --local) LOCAL=true ;;
    --install-browser) INSTALL_BROWSER=true ;;
  esac
done
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ] && [ "$LOCAL" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
log() { echo "[browser-setup] $*" >&2; }
NPM_GLOBAL="$(npm root -g)"

# 1. puppeteer-core, global (Hallmark looks it up with `npm root -g`).
if [ ! -d "$NPM_GLOBAL/puppeteer-core" ]; then
  log "installing puppeteer-core globally"
  npm install -g puppeteer-core --no-audit --no-fund --loglevel=error >&2
fi

# 2. Python Playwright, the same version as the Node Playwright that owns the
#    browsers, so both look for the same Chromium build.
PW_VERSION=""
if [ -f "$NPM_GLOBAL/playwright/package.json" ]; then
  PW_VERSION="$(node -p "require('$NPM_GLOBAL/playwright/package.json').version")"
fi
have_py_pw="$(python3 -I -c 'import importlib.metadata as m; print(m.version("playwright"))' 2>/dev/null || true)"
if [ -z "$have_py_pw" ] || { [ -n "$PW_VERSION" ] && [ "$have_py_pw" != "$PW_VERSION" ]; }; then
  spec="playwright${PW_VERSION:+==$PW_VERSION}"
  log "installing Python $spec"
  python3 -m pip install --quiet --disable-pip-version-check "$spec" >&2 2>/dev/null \
    || python3 -m pip install --quiet --disable-pip-version-check --break-system-packages "$spec" >&2
fi

# 3. Find Chromium. Cloud sessions ship one; locally, download it only on request.
find_chrome() {
  python3 -I -c '
from playwright.sync_api import sync_playwright
import os
with sync_playwright() as p:
    path = p.chromium.executable_path
    print(path if os.path.exists(path) else "")
' 2>/dev/null || true
}
CHROME="${CHROME_BIN:-$(find_chrome)}"
if [ -z "$CHROME" ] && [ "$INSTALL_BROWSER" = "true" ]; then
  log "downloading Playwright Chromium"
  python3 -m playwright install chromium >&2
  CHROME="$(find_chrome)"
fi
if [ -z "$CHROME" ]; then
  log "no Chromium found: rerun with --install-browser, or set CHROME_BIN to a Chrome/Chromium binary"
fi

# 4. Chrome refuses to start as root without --no-sandbox, and Hallmark's
#    scripts pass no flags, so give them a launcher that adds it. The launcher
#    is generated per machine and never committed.
CHROME_PATH_OUT="$CHROME"
if [ -n "$CHROME" ] && [ "$(id -u)" = "0" ]; then
  mkdir -p "$HOME/.local/bin"
  wrapper="$HOME/.local/bin/chrome-nosandbox"
  printf '#!/bin/sh\nexec "%s" --no-sandbox "$@"\n' "$CHROME" > "$wrapper"
  chmod +x "$wrapper"
  CHROME_PATH_OUT="$wrapper"
fi

# 5. Tell the session (and Hallmark) where Chrome is.
if [ -z "$CHROME_PATH_OUT" ]; then :
elif [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  echo "export CHROME_PATH=\"$CHROME_PATH_OUT\"" >> "$CLAUDE_ENV_FILE"
else
  echo "export CHROME_PATH=\"$CHROME_PATH_OUT\""
fi
[ -n "$CHROME_PATH_OUT" ] && log "ready: CHROME_PATH=$CHROME_PATH_OUT"

# 6. Project dependencies, exactly as the lockfile pins them (never edits
#    package files). Last, so a blocked download cannot stop the browser setup.
#    The xlsx package comes from cdn.sheetjs.com, which the network must allow.
hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  rm -f "$hashes"
  log "installing project dependencies with npm ci"
  if npm ci --no-audit --no-fund --loglevel=error >&2; then
    sha256sum package.json package-lock.json > "$hashes"
  else
    log "npm ci failed (is cdn.sheetjs.com allowed?); browser tools are still set up"
  fi
fi
