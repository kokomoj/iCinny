// Tests for unread-style.js (the CSS main.js injects into every profile
// window so unread rooms stand out). Run:
//   node --test scripts/test-unread-style.js
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const U = require('../unread-style');

// Selector text of every rule (everything before a `{`, comments removed).
function selectors(css) {
  const out = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{/g;
  let m;
  while ((m = re.exec(clean))) out.push(m[1].trim());
  return out;
}

test('default CSS targets unread rows through data-highlight', () => {
  assert.match(U.CSS, /\[data-highlight="true"\]/);
  assert.match(U.CSS, /\[data-highlight="false"\]/);
});

test('selectors use only stable attributes, never class names (hashed by vanilla-extract)', () => {
  for (const css of [U.CSS, U.buildCss({ accentBadge: true })]) {
    const sels = selectors(css);
    assert.ok(sels.length >= 4, 'has rules');
    for (const sel of sels) {
      assert.doesNotMatch(sel, /\.[A-Za-z_-]/, `class selector in: ${sel}`);
      assert.doesNotMatch(sel, /#[A-Za-z_-]/, `id selector in: ${sel}`);
    }
  }
});

test('every theme variable read has a fallback, so a folds rename degrades gracefully', () => {
  const uses = U.buildCss({ accentBadge: true }).match(/var\([^)]*\)/g) || [];
  assert.ok(uses.length > 0);
  for (const use of uses) assert.match(use, /var\(--[\w-]+,\s*[^)\s][^)]*\)/, use);
});

test('A: unread rows get a thin, rounded, inset accent bar', () => {
  assert.match(U.CSS, /\[data-highlight="true"\]::before\s*\{[^}]*width:\s*3px/);
  assert.match(U.CSS, /\[data-highlight="true"\]::before\s*\{[^}]*border-radius:/);
  assert.match(U.CSS, /\[data-highlight="true"\]::before\s*\{[^}]*pointer-events:\s*none/);
});

test('B: unread room names are bold 700 at full strength', () => {
  assert.match(U.CSS, /font-weight:\s*700/);
  assert.match(U.CSS, /\[data-highlight="true"\][^{]*\{[^}]*opacity:\s*1\b/);
});

test('C: read rows dim, but never the selected, hovered or focused row', () => {
  const clean = U.CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...clean.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const dims = rules.filter((r) => r.sel.includes('[data-highlight="false"]') && /opacity:\s*0?\.\d/.test(r.body));
  assert.strictEqual(dims.length, 1, 'one read-row dimming rule');
  const dim = dims[0].sel;
  assert.match(dim, /:not\(\[aria-selected="true"\]\)/);
  assert.match(dim, /:not\(:hover\)/);
  assert.match(dim, /:not\(\[data-hover="true"\]\)/);
  assert.match(dim, /:not\(:focus-within\)/);
});

test('D (accent badge) is off by default and switched by one constant', () => {
  assert.strictEqual(U.ACCENT_BADGE, false);
  assert.strictEqual(U.CSS, U.buildCss({ accentBadge: U.ACCENT_BADGE }));
  const d = U.buildCss({ accentBadge: true });
  assert.notStrictEqual(d, U.CSS);
  assert.ok(d.startsWith(U.CSS.trimEnd()) || d.includes(U.CSS.trim()), 'D is A+B+C plus the badge rule');
});

test('main.js injects the CSS into every profile window on dom-ready', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /require\('\.\/unread-style'\)/);
  assert.match(main, /on\('dom-ready',[^\n]*insertCSS\(unreadStyle\.CSS\)/);
});

test('unread-style.js ships in the packaged app', () => {
  const pkg = require('../package.json');
  const files = JSON.stringify(pkg.build || {});
  assert.match(files, /unread-style\.js/);
});
