#!/usr/bin/env bash
# Windows half of an iCinny release, called by release.sh when it gets --win
# (it can also be run on its own; it never publishes or uploads anything).
# Builds the x64 and arm64 NSIS installers with electron-builder (signed by
# scripts/sign-win.js when $ICINNY_WIN_SIGN_ENV is set, otherwise UNSIGNED),
# checks the signer, copies them to --out and, for a release, writes the signed
# update feeds latest-win-<arch>.json.
#
#   scripts/release-win.sh --version V --build N --out DIR --test
#       → DIR/iCinny-V-bN-test-win-<arch>-setup.exe (no feeds)
#   scripts/release-win.sh --version V --build N --out DIR --tag TAG --repo OWNER/REPO --key FEEDKEY.pem [--notes ..] [--electron ..]
#       → DIR/iCinny-V-bN-win-<arch>-setup.exe (versioned), DIR/iCinny-win-<arch>-setup.exe (stable
#         name, what the feed points at) and DIR/latest-win-<arch>.json
# Expects build-info.json / package.json / web/ already prepared by release.sh.
# Output lines: WIN_ASSET <path> · WIN_SIGNED yes|no · and one WARN when unsigned.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
fail() { echo "FAILED: $*"; exit 1; }

VER=""; BUILD=""; OUT=""; TEST=""; TAG=""; REPO=""; KEY=""; NOTES=""; ELECTRON=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) shift; VER="$1" ;;
    --build) shift; BUILD="$1" ;;
    --out) shift; OUT="$1" ;;
    --test) TEST=1 ;;
    --tag) shift; TAG="$1" ;;
    --repo) shift; REPO="$1" ;;
    --key) shift; KEY="$1" ;;
    --notes) shift; NOTES="$1" ;;
    --electron) shift; ELECTRON="$1" ;;
    *) fail "release-win: unknown arg $1" ;;
  esac
  shift
done
[[ -n "$VER" && -n "$BUILD" && -n "$OUT" ]] || fail "release-win: --version, --build and --out are required"
[[ -n "$TEST" || ( -n "$TAG" && -n "$REPO" && -f "$KEY" ) ]] || fail "release-win: a release needs --tag, --repo and --key"
mkdir -p "$OUT"

MODE="$(node scripts/sign-win.js --mode)" || fail "Windows signing settings are broken (see above)"
PUBLISHER="$(node scripts/sign-win.js --publisher)"
if [[ "$MODE" == "unsigned" ]]; then
  echo "WARN: Windows build is UNSIGNED (ICINNY_WIN_SIGN_ENV not set) — SmartScreen will warn on install"
  SIGNED=no
else
  SIGNED=yes
  OSSL="${OSSLSIGNCODE:-$(command -v osslsigncode || true)}"
  [[ -n "$OSSL" ]] || fail "osslsigncode is needed to check the Windows signatures (brew install osslsigncode)"
fi

# Signed builds: the installer must carry a signature from WIN_PUBLISHER.
# (No CA check here: the Azure chain isn't in osslsigncode's bundle. Windows
# itself checks the chain; the updater checks Status=Valid + publisher.)
check_signer() { # $1 = exe
  local out cn
  out="$("$OSSL" verify -in "$1" 2>&1 || true)"
  cn="$(printf '%s' "$PUBLISHER" | sed -n 's/.*CN=\([^,]*\).*/\1/p')"; [[ -n "$cn" ]] || cn="$PUBLISHER"
  echo "$out" | grep "Subject:" | grep -qF "CN=$cn" || { echo "$out" | head -20; fail "$(basename "$1") is not signed by $PUBLISHER"; }
}

for ARCH in x64 arm64; do
  LOG="/tmp/cinny-builder-win-$ARCH.log"
  CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win nsis "--$ARCH" >"$LOG" 2>&1 \
    || fail "electron-builder --win --$ARCH (see $LOG)"
  SRC="release/iCinny-$VER-win-$ARCH-setup.exe"
  [[ -f "$SRC" ]] || fail "missing $SRC"
  if [[ "$SIGNED" == "yes" ]]; then
    check_signer "$SRC"
    if [[ "$ARCH" == "x64" ]]; then check_signer "release/win-unpacked/iCinny.exe"; else check_signer "release/win-arm64-unpacked/iCinny.exe"; fi
  fi
  if [[ -n "$TEST" ]]; then
    EXE="$OUT/iCinny-$VER-b$BUILD-test-win-$ARCH-setup.exe"
    cp "$SRC" "$EXE"
    echo "WIN_ASSET $EXE"
  else
    EXE="$OUT/iCinny-$VER-b$BUILD-win-$ARCH-setup.exe"
    STABLE="$OUT/iCinny-win-$ARCH-setup.exe"
    cp "$SRC" "$EXE"
    cp "$SRC" "$STABLE"
    node scripts/win-feed.js --arch "$ARCH" --version "$VER" --build "$BUILD" --file "$STABLE" \
      --url "https://github.com/$REPO/releases/download/$TAG/iCinny-win-$ARCH-setup.exe" \
      --key "$KEY" --out "$OUT/latest-win-$ARCH.json" --notes "$NOTES" --electron "$ELECTRON" >/dev/null
    echo "WIN_ASSET $EXE"
    echo "WIN_ASSET $STABLE"
    echo "WIN_ASSET $OUT/latest-win-$ARCH.json"
  fi
done
echo "WIN_SIGNED $SIGNED"
