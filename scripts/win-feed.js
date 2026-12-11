#!/usr/bin/env node
// Write a signed Windows update feed (latest-win-<arch>.json) for release.sh.
//   node scripts/win-feed.js --arch x64 --version 4.12.8 --build 31 \
//     --file release/iCinny-4.12.8-b31-win-x64-setup.exe \
//     --url https://github.com/<owner>/<repo>/releases/download/<tag>/iCinny-win-x64-setup.exe \
//     --key <feed signing key .pem> --out release/latest-win-x64.json [--notes ..] [--electron ..]
// The signature payload is defined in updater-win.js (winPayload): it carries
// "win-<arch>", so it can never be mistaken for the Mac feed's signature.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const U = require('../updater-win.js');

function buildWinFeed({ version, build, arch, url, file, keyPem, notes = '', electron = '' }) {
  if (!['x64', 'arm64'].includes(arch)) throw new Error(`unsupported arch ${arch}`);
  if (!/^https:\/\//.test(url)) throw new Error('url must be absolute https');
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const feed = { version: `${version}`, build: Number(build), arch, url, sha256 };
  feed.sig = U.signWinFeed(feed, arch, keyPem);
  return { ...feed, notes, electron, published: new Date().toISOString() };
}

if (require.main === module) {
  const a = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) {
      console.error(`win-feed: bad argument ${argv[i]}`);
      process.exit(1);
    }
    a[argv[i].slice(2)] = argv[i + 1];
  }
  for (const k of ['arch', 'version', 'build', 'file', 'url', 'key', 'out']) {
    if (!a[k]) { console.error(`win-feed: --${k} is required`); process.exit(1); }
  }
  const feed = buildWinFeed({ ...a, keyPem: fs.readFileSync(a.key) });
  fs.writeFileSync(a.out, JSON.stringify(feed, null, 2) + '\n');
  console.log(`win-feed: ${a.out} ${feed.version} build ${feed.build} win-${feed.arch} sha256=${feed.sha256}`);
}

module.exports = { buildWinFeed };
