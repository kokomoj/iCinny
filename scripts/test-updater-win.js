// Gate tests for the Windows updater (updater-win.js). Run: node scripts/test-updater-win.js
// Pure logic with mocks: no electron, no Windows, no network. A throwaway
// Ed25519 key stands in for the release feed key.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

const U = require('../updater-win.js');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const PUBKEY = publicKey.export({ type: 'spki', format: 'pem' });
const signText = (text) => crypto.sign(null, Buffer.from(text), privateKey).toString('base64');

const SHA = 'a'.repeat(64);
const CURRENT = { version: '4.12.8', build: 30 };

// A feed exactly as release.sh writes it; the payload is spelled out here as a
// literal (the spec), not computed with the module's own helper.
function goodFeed(over = {}) {
  const f = {
    version: '4.12.8',
    build: 31,
    arch: 'x64',
    url: 'https://example.test/releases/download/v4.12.8-b31/iCinny-win-x64-setup.exe',
    sha256: SHA,
    ...over,
  };
  f.sig = over.sig || signText(`app.icinny.mac|win-${f.arch}|${f.version}|${f.build}|${f.sha256}`);
  return f;
}
const feedCtx = (over = {}) => ({ arch: 'x64', current: CURRENT, pubkey: PUBKEY, ...over });

// --- Feed location + payload -------------------------------------------------
test('winFeedUrl: same release folder as the Mac feed, per-arch file name', () => {
  const mac = 'https://github.com/o/r/releases/latest/download/latest.json';
  assert.strictEqual(U.winFeedUrl(mac, 'x64'), 'https://github.com/o/r/releases/latest/download/latest-win-x64.json');
  assert.strictEqual(U.winFeedUrl(mac, 'arm64'), 'https://github.com/o/r/releases/latest/download/latest-win-arm64.json');
});

test('winPayload: bundle id, platform+arch, version, build, sha256', () => {
  assert.strictEqual(
    U.winPayload({ version: '4.12.8', build: 31, sha256: 'ab12' }, 'arm64'),
    'app.icinny.mac|win-arm64|4.12.8|31|ab12'
  );
});

// --- Feed gates (before anything is downloaded) ------------------------------
test('good feed: newer, right arch, valid signature → ok', () => {
  const r = U.checkWinFeed(goodFeed(), feedCtx());
  assert.strictEqual(r.ok, true, r.reason);
});

test('newer: higher version wins even with a lower build number', () => {
  const r = U.checkWinFeed(goodFeed({ version: '4.13.0', build: 1 }), feedCtx());
  assert.strictEqual(r.ok, true, r.reason);
});

test('older or same build → not ok, flagged upToDate (not an error)', () => {
  for (const f of [goodFeed({ build: 30 }), goodFeed({ build: 29 }), goodFeed({ version: '4.12.7', build: 99 })]) {
    const r = U.checkWinFeed(f, feedCtx());
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.upToDate, true);
    assert.match(r.reason, /not newer/);
  }
});

test('bad signature → rejected', () => {
  const f = goodFeed();
  f.build = 32; // signed for 31, claims 32
  const r = U.checkWinFeed(f, feedCtx());
  assert.strictEqual(r.ok, false);
  assert.ok(!r.upToDate);
  assert.match(r.reason, /signature INVALID/);
});

test('missing signature → rejected', () => {
  const f = goodFeed();
  delete f.sig;
  const r = U.checkWinFeed(f, feedCtx());
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /signature/);
});

test('Mac feed signature replayed onto a Windows feed → rejected', () => {
  // Valid Mac payload (app.icinny.mac|ver|build|sha) for the same numbers.
  const macSig = signText(`app.icinny.mac|4.12.8|31|${SHA}`);
  const r = U.checkWinFeed(goodFeed({ sig: macSig }), feedCtx());
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /signature INVALID/);
  // The Mac latest.json shape (field "signature") is no Windows feed either.
  const mac = { version: '4.12.8', build: 31, url: 'x.zip', sha256: SHA, signature: macSig };
  assert.strictEqual(U.checkWinFeed(mac, feedCtx()).ok, false);
});

test('feed for the other arch → rejected (arm64 feed on an x64 install)', () => {
  const r = U.checkWinFeed(goodFeed({ arch: 'arm64' }), feedCtx({ arch: 'x64' }));
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /arch arm64.*x64/);
});

test('other-arch signature with the arch field stripped → still rejected by the signature', () => {
  const f = goodFeed({ arch: 'arm64' });
  delete f.arch;
  const r = U.checkWinFeed(f, feedCtx({ arch: 'x64' }));
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /signature INVALID/);
});

test('malformed feed (bad sha256) → rejected', () => {
  const r = U.checkWinFeed(goodFeed({ sha256: 'nothex' }), feedCtx());
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /malformed/);
});

// --- Installer gates (after download) ------------------------------------------
const RUNNING = 'C:\\Users\\u\\AppData\\Local\\Programs\\iCinny\\iCinny.exe';
const INSTALLER = 'C:\\Users\\u\\AppData\\Roaming\\iCinny\\updates\\iCinny-win-x64-setup.exe';
const PUB_SUBJECT = 'CN=Example Publisher, O=Example Publisher, L=Town, C=US';
// Mock Get-AuthenticodeSignature: path → { status, subject }.
const probe = (map) => async (p) => {
  if (!(p in map)) throw new Error(`unexpected probe ${p}`);
  if (map[p] instanceof Error) throw map[p];
  return map[p];
};
const signedBy = (subject) => ({ status: 'Valid', subject });
const UNSIGNED = { status: 'NotSigned', subject: '' };
const instCtx = (over = {}) => ({
  feed: goodFeed(),
  sha256: SHA,
  installerPath: INSTALLER,
  runningExePath: RUNNING,
  winPublisher: PUB_SUBJECT,
  authenticode: probe({ [RUNNING]: signedBy(PUB_SUBJECT), [INSTALLER]: signedBy(PUB_SUBJECT) }),
  ...over,
});

test('installer: right sha, signed by the same publisher as the running exe → ok', async () => {
  const r = await U.checkWinInstaller(instCtx());
  assert.strictEqual(r.ok, true, r.reason);
});

test('installer: wrong sha256 → rejected, Authenticode never consulted', async () => {
  let probed = false;
  const r = await U.checkWinInstaller(instCtx({ sha256: 'b'.repeat(64), authenticode: async () => { probed = true; } }));
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /checksum mismatch/);
  assert.strictEqual(probed, false);
});

test('installer: unsigned installer while the running exe is signed → rejected', async () => {
  const r = await U.checkWinInstaller(instCtx({
    authenticode: probe({ [RUNNING]: signedBy(PUB_SUBJECT), [INSTALLER]: UNSIGNED }),
  }));
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /installer signature NotSigned/);
});

test('installer: validly signed by a different publisher → rejected', async () => {
  const r = await U.checkWinInstaller(instCtx({
    authenticode: probe({ [RUNNING]: signedBy(PUB_SUBJECT), [INSTALLER]: signedBy('CN=Someone Else, O=Someone Else, C=US') }),
  }));
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /publisher .*Someone Else.* != .*Example Publisher/);
});

test('installer: winPublisher given as the bare CN also matches', async () => {
  const r = await U.checkWinInstaller(instCtx({ winPublisher: 'Example Publisher' }));
  assert.strictEqual(r.ok, true, r.reason);
});

test('installer: signed running exe but no winPublisher baked in → must match the running exe signer', async () => {
  const ok = await U.checkWinInstaller(instCtx({ winPublisher: '' }));
  assert.strictEqual(ok.ok, true, ok.reason);
  const bad = await U.checkWinInstaller(instCtx({
    winPublisher: '',
    authenticode: probe({ [RUNNING]: signedBy(PUB_SUBJECT), [INSTALLER]: signedBy('CN=Other') }),
  }));
  assert.strictEqual(bad.ok, false);
});

test('installer: unsigned running build (no winPublisher) → publisher gate off, sha+feed signature suffice', async () => {
  const r = await U.checkWinInstaller(instCtx({
    winPublisher: '',
    authenticode: probe({ [RUNNING]: UNSIGNED, [INSTALLER]: UNSIGNED }),
  }));
  assert.strictEqual(r.ok, true, r.reason);
  assert.match(r.reason, /publisher gate off/);
});

test('installer: build says it is signed but the probe fails → rejected (fail closed)', async () => {
  const r = await U.checkWinInstaller(instCtx({
    authenticode: probe({ [RUNNING]: new Error('probe unavailable'), [INSTALLER]: new Error('probe unavailable') }),
  }));
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /Authenticode check failed/);
});

// --- Feed writer (scripts/win-feed.js, used by release.sh) --------------------
test('win-feed: writes a feed the updater accepts, with the stable-name url and file sha256', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { buildWinFeed } = require('./win-feed.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'win-feed-test-'));
  try {
    const exe = path.join(dir, 'setup.exe');
    fs.writeFileSync(exe, 'installer bytes');
    // sha256("installer bytes"), computed independently with shasum.
    const want = 'e34210a6de4f653edf588301431c3d69a633638cbf587345cc50a7fed9f38f4c';
    const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const feed = buildWinFeed({
      version: '4.12.8', build: 31, arch: 'arm64', file: exe, keyPem,
      url: 'https://example.test/releases/download/v4.12.8-b31/iCinny-win-arm64-setup.exe',
      notes: 'n', electron: '44.7.0',
    });
    assert.strictEqual(feed.sha256, want);
    assert.strictEqual(feed.arch, 'arm64');
    assert.strictEqual(feed.url, 'https://example.test/releases/download/v4.12.8-b31/iCinny-win-arm64-setup.exe');
    assert.strictEqual(U.checkWinFeed(feed, feedCtx({ arch: 'arm64' })).ok, true);
    assert.strictEqual(U.checkWinFeed(feed, feedCtx({ arch: 'x64' })).ok, false);
    // Never a Mac-feed signature: the Mac payload does not verify against it.
    const macPayload = `app.icinny.mac|4.12.8|31|${want}`;
    assert.strictEqual(crypto.verify(null, Buffer.from(macPayload), PUBKEY, Buffer.from(feed.sig, 'base64')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- Get-AuthenticodeSignature output parsing ----------------------------------
test('parseAuthenticode: PowerShell JSON → { status, subject }', () => {
  assert.deepStrictEqual(U.parseAuthenticode('{"Status":"Valid","Subject":"CN=A, O=A"}\r\n'), { status: 'Valid', subject: 'CN=A, O=A' });
  assert.deepStrictEqual(U.parseAuthenticode('{"Status":"NotSigned","Subject":""}'), { status: 'NotSigned', subject: '' });
  assert.throws(() => U.parseAuthenticode('garbage'));
});

test('authenticodeCommand: path travels in an env var, never inside the script text', () => {
  const evil = "C:\\x'; Remove-Item -Recurse C:\\ ;'.exe";
  const c = U.authenticodeCommand(evil, { SystemRoot: 'C:\\Windows' });
  assert.strictEqual(c.file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.ok(!c.args.join(' ').includes('Remove-Item'));
  assert.strictEqual(c.env.ICINNY_SIG_PATH, evil);
  assert.ok(c.args.includes('-NoProfile'));
});
