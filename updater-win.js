// Windows half of the iCinny updater: pure gate logic plus the Authenticode
// probe. No electron import, so it can be unit-tested anywhere
// (scripts/test-updater-win.js). updater.js calls into this on win32 only;
// the macOS path never touches it.
//
// Feed: releases/latest/download/latest-win-<arch>.json
//   { version, build, arch, url, sha256, sig, notes?, electron?, published? }
// sig = Ed25519 (same key as the Mac feed) over
//   app.icinny.mac|win-<arch>|<version>|<build>|<sha256>
// The "win-<arch>" part means a Mac feed signature (app.icinny.mac|ver|build|sha)
// can never validate a Windows feed, and an x64 feed never an arm64 one.
'use strict';

const crypto = require('crypto');
const path = require('path');
const { execFile } = require('child_process');

const BUNDLE_ID = 'app.icinny.mac';

function winFeedUrl(macFeedUrl, arch) {
  const u = new URL(macFeedUrl);
  u.pathname = u.pathname.replace(/[^/]*$/, `latest-win-${arch}.json`);
  return u.toString();
}

function winPayload(feed, arch) {
  return `${BUNDLE_ID}|win-${arch}|${feed.version}|${feed.build}|${feed.sha256}`;
}

function signWinFeed(feed, arch, privateKeyPem) {
  return crypto.sign(null, Buffer.from(winPayload(feed, arch)), crypto.createPrivateKey(privateKeyPem)).toString('base64');
}

// Same rule as the Mac updater: semver first, then the build number.
function isNewer(feed, current) {
  const a = `${feed.version}`.split('.').map(Number);
  const b = `${current.version}`.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return Number(feed.build) > Number(current.build);
}

function verifyWinFeed(feed, arch, pubkey) {
  if (typeof feed.sig !== 'string' || !feed.sig) return false;
  try {
    return crypto.verify(null, Buffer.from(winPayload(feed, arch)), pubkey, Buffer.from(feed.sig, 'base64'));
  } catch {
    return false;
  }
}

// Gates that run BEFORE anything is downloaded: shape, arch, newer, signature.
// ctx = { arch, current: { version, build }, pubkey }
// → { ok, reason, upToDate? }   upToDate = "nothing newer", not an error.
function checkWinFeed(feed, ctx) {
  if (!feed || typeof feed !== 'object') return { ok: false, reason: 'feed malformed: not an object' };
  if (!/^\d+(\.\d+){0,2}$/.test(`${feed.version}`) || !Number.isInteger(Number(feed.build)) || !/^[0-9a-f]{64}$/.test(`${feed.sha256}`) || typeof feed.url !== 'string') {
    return { ok: false, reason: 'feed malformed: version/build/sha256/url' };
  }
  if (feed.arch !== undefined && feed.arch !== ctx.arch) {
    return { ok: false, reason: `feed is for arch ${feed.arch}, this install is ${ctx.arch}` };
  }
  if (!isNewer(feed, ctx.current)) {
    return { ok: false, upToDate: true, reason: `feed ${feed.version} build ${feed.build} is not newer than ${ctx.current.version} build ${ctx.current.build}` };
  }
  if (!verifyWinFeed(feed, ctx.arch, ctx.pubkey)) {
    return { ok: false, reason: `update signature INVALID for win-${ctx.arch} — refusing` };
  }
  return { ok: true, reason: `update ${feed.version} build ${feed.build} for win-${ctx.arch}, signature valid` };
}

// --- Authenticode (Get-AuthenticodeSignature) ---------------------------------
// The file path goes in through an environment variable, never into the script
// text, so an unusual path can't change what PowerShell runs.
const PS_SCRIPT = [
  '$s = Get-AuthenticodeSignature -LiteralPath $env:ICINNY_SIG_PATH',
  "$subj = ''",
  'if ($s.SignerCertificate) { $subj = $s.SignerCertificate.Subject }',
  '[pscustomobject]@{ Status = [string]$s.Status; Subject = $subj } | ConvertTo-Json -Compress',
].join('; ');

function authenticodeCommand(filePath, env = process.env) {
  const root = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
  return {
    file: path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
    env: { ...env, ICINNY_SIG_PATH: filePath },
  };
}

function parseAuthenticode(stdout) {
  const o = JSON.parse(`${stdout}`.trim());
  return { status: `${o.Status || ''}`, subject: `${o.Subject || ''}` };
}

// Real probe (Windows only): resolves { status, subject }, rejects when
// PowerShell can't be run or prints something unexpected.
function authenticode(filePath) {
  const c = authenticodeCommand(filePath);
  return new Promise((resolve, reject) =>
    execFile(c.file, c.args, { env: c.env, windowsHide: true, timeout: 60 * 1000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      try { resolve(parseAuthenticode(stdout)); } catch (e) { reject(e); }
    })
  );
}

const cnOf = (subject) => {
  const m = /(?:^|,\s*)CN=("([^"]*)"|[^,]*)/.exec(subject || '');
  return m ? (m[2] !== undefined ? m[2] : m[1]).trim() : '';
};
// winPublisher may be the full subject ("CN=…, O=…, C=…") or just the CN.
function subjectMatches(subject, expected) {
  if (!subject || !expected) return false;
  return subject === expected || (!expected.includes('=') && cnOf(subject) === expected);
}

// Gates that run AFTER the installer is downloaded: sha256, then (only when the
// running build is signed) Authenticode status + same publisher.
// ctx = { feed, sha256 (of the downloaded file), installerPath, runningExePath,
//         winPublisher (build-info.json; '' for unsigned builds), authenticode }
async function checkWinInstaller(ctx) {
  if (ctx.sha256 !== ctx.feed.sha256) {
    return { ok: false, reason: `update checksum mismatch (${ctx.sha256} != ${ctx.feed.sha256}) — refusing` };
  }
  const probe = ctx.authenticode || authenticode;
  const expectSigned = !!ctx.winPublisher;
  let running;
  try {
    running = await probe(ctx.runningExePath);
  } catch (e) {
    if (expectSigned) return { ok: false, reason: `Authenticode check failed for the running app: ${e.message}` };
    return { ok: true, reason: 'running app unsigned (no winPublisher, probe unavailable); publisher gate off' };
  }
  const runningSigned = running.status === 'Valid';
  if (!runningSigned && !expectSigned) {
    return { ok: true, reason: `running app not Authenticode-signed (${running.status}); publisher gate off` };
  }
  const expected = ctx.winPublisher || running.subject;
  let inst;
  try {
    inst = await probe(ctx.installerPath);
  } catch (e) {
    return { ok: false, reason: `Authenticode check failed for the installer: ${e.message}` };
  }
  if (inst.status !== 'Valid') return { ok: false, reason: `installer signature ${inst.status || 'unknown'} (expected Valid) — refusing` };
  if (!subjectMatches(inst.subject, expected)) {
    return { ok: false, reason: `installer publisher "${inst.subject}" != "${expected}" — refusing` };
  }
  return { ok: true, reason: `installer signed by ${cnOf(inst.subject) || inst.subject}` };
}

module.exports = {
  BUNDLE_ID, winFeedUrl, winPayload, signWinFeed, isNewer, verifyWinFeed, checkWinFeed,
  authenticodeCommand, parseAuthenticode, authenticode, subjectMatches, checkWinInstaller,
};
