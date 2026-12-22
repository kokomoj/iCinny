// Every local module the packaged shell requires must be listed in
// package.json build.files, or the packaged app crashes at launch with
// MODULE_NOT_FOUND (tests run from the repo, so they never notice).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const files = pkg.build.files;
const listed = (f) =>
  files.some((g) => g === f || (g.endsWith('/**/*') && f.startsWith(g.slice(0, -4))));

function localRequires(file) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
  return [...src.matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)].map((m) => {
    const name = m[1];
    return name.endsWith('.js') || name.endsWith('.json') ? name : `${name}.js`;
  });
}

test('every local require reachable from the entry files is packaged', () => {
  const seen = new Set();
  const queue = ['main.js', 'preload.js', 'profile-preload.js'];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    assert.ok(listed(f), `${f} is required by the app but missing from package.json build.files`);
    if (f.endsWith('.js')) queue.push(...localRequires(f));
  }
  assert.ok(seen.has('nav-history.js'));
});
