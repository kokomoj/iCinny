#!/usr/bin/env node
// Windows code signing for iCinny, used as electron-builder's custom signer
// (package.json build.win.signtoolOptions.sign) — electron-builder calls it for
// every file it signs (the app exe, the uninstaller, the installer).
//
// Settings come from an env file whose PATH is in $ICINNY_WIN_SIGN_ENV
// (KEY=VALUE lines; nothing secret ever lives in this repo or gets printed):
//   Azure Trusted Signing (normal):
//     AZ_TENANT_ID, AZ_CLIENT_ID, AZ_CLIENT_SECRET   service principal
//     TS_ENDPOINT   e.g. weu.codesigning.azure.net
//     TS_ACCOUNT, TS_PROFILE                         account / certificate profile
//     WIN_PUBLISHER  the certificate subject (or its CN); baked into build-info.json
//   Local PKCS#12 (testing the hook only, never for releases):
//     PKCS12_FILE, PKCS12_PASS, PKCS12_ALIAS (optional), WIN_PUBLISHER
// No variable / no file → the build is left UNSIGNED with one WARN line.
//
// CLI:  node scripts/sign-win.js --publisher   → prints WIN_PUBLISHER ('' if unsigned)
//       node scripts/sign-win.js --mode        → prints azure | pkcs12 | unsigned
//       node scripts/sign-win.js <file.exe>    → signs one file with the same settings
'use strict';

const fs = require('fs');
const { execFile } = require('child_process');

const TS_SCOPE = 'https://codesigning.azure.net/.default';
const TIMESTAMP_URL = 'http://timestamp.acs.microsoft.com';
const AZURE_KEYS = ['AZ_TENANT_ID', 'AZ_CLIENT_ID', 'AZ_CLIENT_SECRET', 'TS_ENDPOINT', 'TS_ACCOUNT', 'TS_PROFILE', 'WIN_PUBLISHER'];

function parseEnvFile(text) {
  const out = {};
  for (const raw of `${text}`.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

// → { mode: 'unsigned' | 'azure' | 'pkcs12', settings, why? }
function loadSettings(env = process.env) {
  const file = env.ICINNY_WIN_SIGN_ENV;
  if (!file) return { mode: 'unsigned', settings: {}, why: 'ICINNY_WIN_SIGN_ENV is not set' };
  if (!fs.existsSync(file)) return { mode: 'unsigned', settings: {}, why: 'the ICINNY_WIN_SIGN_ENV file does not exist' };
  const s = parseEnvFile(fs.readFileSync(file, 'utf8'));
  if (s.PKCS12_FILE) {
    if (!fs.existsSync(s.PKCS12_FILE)) throw new Error('sign-win: PKCS12_FILE does not exist');
    return { mode: 'pkcs12', settings: s };
  }
  const missing = AZURE_KEYS.filter((k) => !s[k]);
  if (missing.length) throw new Error(`sign-win: signing env file is missing ${missing.join(', ')}`);
  return { mode: 'azure', settings: s };
}

const redact = (text, secrets) =>
  secrets.filter(Boolean).reduce((t, s) => t.split(s).join('[REDACTED]'), `${text}`);

// Azure AD client-credentials token for Trusted Signing (cached per process).
let tokenCache = null;
async function azureToken(s, fetchImpl = fetch) {
  if (tokenCache && tokenCache.expires > Date.now() + 5 * 60 * 1000) return tokenCache.token;
  const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(s.AZ_TENANT_ID)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: s.AZ_CLIENT_ID,
      client_secret: s.AZ_CLIENT_SECRET,
      scope: TS_SCOPE,
    }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`sign-win: Azure token request failed (HTTP ${res.status}${body.error ? `, ${body.error}` : ''})`);
  }
  tokenCache = { token: body.access_token, expires: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
  return tokenCache.token;
}

// jsign arguments. Secrets never go on the command line (visible in `ps`):
// jsign reads them from the environment via "env:NAME".
function jsignArgs(mode, s, file) {
  const common = ['--alg', 'SHA-256', '--name', 'iCinny', '--replace'];
  if (mode === 'pkcs12') {
    const a = ['--storetype', 'PKCS12', '--keystore', s.PKCS12_FILE, '--storepass', 'env:ICINNY_SIGN_SECRET'];
    if (s.PKCS12_ALIAS) a.push('--alias', s.PKCS12_ALIAS);
    return [...a, ...common, file];
  }
  const endpoint = `${s.TS_ENDPOINT}`.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return [
    '--storetype', 'TRUSTEDSIGNING',
    '--keystore', endpoint,
    '--storepass', 'env:ICINNY_SIGN_SECRET',
    '--alias', `${s.TS_ACCOUNT}/${s.TS_PROFILE}`,
    '--tsaurl', TIMESTAMP_URL, '--tsmode', 'RFC3161',
    ...common, file,
  ];
}

const jsignBin = () => process.env.JSIGN || 'jsign';

function runJsign(args, secret, secrets) {
  return new Promise((resolve, reject) =>
    execFile(jsignBin(), args, { env: { ...process.env, ICINNY_SIGN_SECRET: secret }, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const hint = err.code === 'ENOENT' ? ' (jsign not found: brew install jsign)' : '';
        return reject(new Error(redact(`sign-win: jsign failed${hint}: ${stderr || stdout || err.message}`, secrets)));
      }
      resolve(stdout);
    })
  );
}

let warned = false;
async function signFile(file, env = process.env) {
  const { mode, settings: s, why } = loadSettings(env);
  if (mode === 'unsigned') {
    if (!warned) console.log(`WARN: Windows build is UNSIGNED (${why})`);
    warned = true;
    return false;
  }
  const secret = mode === 'pkcs12' ? s.PKCS12_PASS || '' : await azureToken(s);
  await runJsign(jsignArgs(mode, s, file), secret, [secret, s.AZ_CLIENT_SECRET, s.PKCS12_PASS]);
  console.log(`sign-win: signed ${require('path').basename(file)} (${mode})`);
  return true;
}

// electron-builder custom sign hook: configuration.path is the file to sign.
// signingHashAlgorithms is ["sha256"]; any other pass is a no-op.
async function sign(configuration) {
  if (configuration.hash && configuration.hash !== 'sha256') return;
  await signFile(configuration.path);
}

module.exports = sign;
module.exports.default = sign;
Object.assign(module.exports, { parseEnvFile, loadSettings, jsignArgs, azureToken, signFile, redact });

if (require.main === module) {
  const arg = process.argv[2];
  (async () => {
    if (arg === '--publisher') {
      const { settings } = loadSettings();
      process.stdout.write(settings.WIN_PUBLISHER || '');
    } else if (arg === '--mode') {
      process.stdout.write(loadSettings().mode);
    } else if (arg && !arg.startsWith('--')) {
      await signFile(arg);
    } else {
      console.error('usage: sign-win.js --publisher | --mode | <file.exe>');
      process.exit(2);
    }
  })().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
