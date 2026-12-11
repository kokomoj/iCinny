#!/usr/bin/env bash
# Prove the Windows signing hook (scripts/sign-win.js) end to end WITHOUT Azure:
# a throwaway self-signed code-signing certificate (PKCS#12, made in a temp
# folder) signs Windows binaries through the same hook electron-builder uses,
# then osslsigncode verifies them against that certificate. The temp folder
# (certificate included) is deleted on exit.
#   scripts/test-sign-win.sh <file.exe>    sign a COPY of an existing exe
#   scripts/test-sign-win.sh --builder     run electron-builder --win nsis --x64 with the
#                                          hook and verify the app exe + the installer
# Needs: jsign (brew install jsign), osslsigncode (brew install osslsigncode, or the
# one in electron-builder's winCodeSign bundle), a JDK keytool.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
fail() { echo "FAILED: $*"; exit 1; }

KEYTOOL="${KEYTOOL:-}"
if [[ -z "$KEYTOOL" ]]; then
  JH="$(sed -n 's/^export JAVA_HOME="\${JAVA_HOME:-\(.*\)}"$/\1/p' "$(command -v jsign)" 2>/dev/null || true)"
  if [[ -n "$JH" && -x "$JH/bin/keytool" ]]; then KEYTOOL="$JH/bin/keytool"; else KEYTOOL="keytool"; fi
fi
OSSL="${OSSLSIGNCODE:-$(command -v osslsigncode || true)}"
[[ -n "$OSSL" ]] || fail "osslsigncode not found"
command -v jsign >/dev/null || fail "jsign not found (brew install jsign)"

T="$(mktemp -d "${TMPDIR:-/tmp}/icinny-signtest.XXXXXX")"
cleanup() { rm -rf -- "$T"; }
trap cleanup EXIT

PASS="$(openssl rand -hex 16)"
SUBJECT="CN=iCinny Test Publisher, O=iCinny Test, C=US"
"$KEYTOOL" -genkeypair -storetype PKCS12 -keystore "$T/test.p12" -storepass "$PASS" -keypass "$PASS" \
  -alias test -keyalg RSA -keysize 3072 -validity 2 -dname "$SUBJECT" -ext EKU=codeSigning >/dev/null 2>&1 \
  || fail "keytool could not make the test certificate"
"$KEYTOOL" -exportcert -rfc -storetype PKCS12 -keystore "$T/test.p12" -storepass "$PASS" -alias test -file "$T/test.pem" >/dev/null 2>&1
cat >"$T/sign.env" <<EOF
PKCS12_FILE=$T/test.p12
PKCS12_PASS=$PASS
PKCS12_ALIAS=test
WIN_PUBLISHER=$SUBJECT
EOF
export ICINNY_WIN_SIGN_ENV="$T/sign.env"

verify() { # $1 = signed file
  local out
  out="$("$OSSL" verify -in "$1" -CAfile "$T/test.pem" 2>&1)" || { echo "$out"; fail "osslsigncode verify $(basename "$1")"; }
  echo "== $(basename "$1")"
  echo "$out" | grep -E "Subject:|Signature verification|Message digest algorithm|Number of signers" | sed 's/^[[:space:]]*/  /'
  echo "$out" | grep -q "Signature verification: ok" || fail "not ok: $1"
  echo "$out" | grep -q "CN=iCinny Test Publisher" || fail "wrong signer on $1"
}

[[ "$(node scripts/sign-win.js --mode)" == "pkcs12" ]] || fail "hook did not pick up the test settings"
[[ "$(node scripts/sign-win.js --publisher)" == "$SUBJECT" ]] || fail "publisher not read from the env file"

if [[ "${1:-}" == "--builder" ]]; then
  [[ -d web ]] || fail "web/ missing (copy the built Cinny web app in first)"
  CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --win nsis --x64 >"$T/builder.log" 2>&1 \
    || { tail -30 "$T/builder.log"; fail "electron-builder"; }
  grep -o "sign-win: signed [^ ]* ([a-z0-9]*)" "$T/builder.log" | sort | uniq -c
  VER="$(node -p "require('./package.json').version")"
  verify "release/win-unpacked/iCinny.exe"
  verify "release/iCinny-$VER-win-x64-setup.exe"
else
  SRC="${1:?usage: test-sign-win.sh <file.exe> | --builder}"
  cp "$SRC" "$T/copy.exe"
  node scripts/sign-win.js "$T/copy.exe"
  verify "$T/copy.exe"
fi
echo "SIGN_TEST_OK (test certificate deleted on exit)"
