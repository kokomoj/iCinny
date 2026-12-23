// Tests for scripts/patch-cinny-longpaste.js (long text paste → "Pasted text.txt"
// attachment). Run: node --test scripts/test-longpaste.js
// Patches a scratch copy of the pinned Cinny tag's useFilePasteHandler.ts (read
// with `git show` from a cinny-web clone: ../cinny-web or CINNY_WEB_REPO), then
// compiles the patched hook with that clone's TypeScript and runs it against
// fake paste events.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PATCH = path.join(__dirname, 'patch-cinny-longpaste.js');
const REL = 'src/app/hooks/useFilePasteHandler.ts';
const TAG = fs.readFileSync(path.join(ROOT, 'cinny-tag'), 'utf8').trim();
const REPO = process.env.CINNY_WEB_REPO || path.join(ROOT, '..', 'cinny-web');

function upstream() {
  try {
    return execFileSync('git', ['-C', REPO, 'show', `${TAG}:${REL}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}
const ORIGINAL = upstream();
let ts = null;
try { ts = require(path.join(REPO, 'node_modules', 'typescript')); } catch { /* skip below */ }
const skip = ORIGINAL ? false : `no cinny-web clone with tag ${TAG} at ${REPO}`;
const skipRun = skip || (ts ? false : 'no typescript in cinny-web/node_modules');

function scratch(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinny-longpaste-'));
  fs.mkdirSync(path.join(dir, path.dirname(REL)), { recursive: true });
  fs.writeFileSync(path.join(dir, REL), src);
  return dir;
}
function run(dir) {
  const r = spawnSync(process.execPath, [PATCH, dir], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, src: fs.readFileSync(path.join(dir, REL), 'utf8') };
}

// Compile the patched hook and load it with stubbed react/dom + a fake window.
function load(src) {
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const listeners = {};
  const win = { addEventListener: (type, fn) => { listeners[type] = fn; } };
  const mod = { exports: {} };
  const req = (name) => {
    if (name === 'react') return { useCallback: (fn) => fn };
    if (name === '../utils/dom') {
      return { getDataTransferFiles: (dt) => (dt.files && dt.files.length ? dt.files : undefined) };
    }
    throw new Error(`unexpected require ${name}`);
  };
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: req, window: win, File, Date });
  return { hook: mod.exports.useFilePasteHandler, mod: mod.exports, win, listeners };
}

function pasteEvent(text, files = []) {
  const evt = {
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    clipboardData: { files, getData: (t) => (t === 'text/plain' ? text : '') },
  };
  return evt;
}

test('patch applies to the pinned tag, is idempotent, and is wired into release.sh', { skip }, () => {
  const dir = scratch(ORIGINAL);
  const r1 = run(dir);
  assert.strictEqual(r1.code, 0);
  assert.match(r1.out, /longpaste: applied/);
  assert.match(r1.src, /iCinny long-paste/);
  const r2 = run(dir);
  assert.strictEqual(r2.code, 0);
  assert.match(r2.out, /already/);
  assert.strictEqual(r2.src, r1.src);
  assert.match(fs.readFileSync(path.join(__dirname, 'release.sh'), 'utf8'), /node scripts\/patch-cinny-longpaste\.js "\$WEB"/);
});

test('a changed upstream hook is skipped with a WARN (no edit, exit 0)', { skip }, () => {
  const changed = ORIGINAL.replace('if (files) onPaste(files);', 'if (files?.length) onPaste(files);');
  const r = run(scratch(changed));
  assert.strictEqual(r.code, 0);
  assert.match(r.err, /WARN/);
  assert.strictEqual(r.src, changed);
});

test('short paste: left alone (goes into the message box)', { skip: skipRun }, () => {
  const { hook } = load(run(scratch(ORIGINAL)).src);
  const got = [];
  const evt = pasteEvent('hello\nworld');
  hook((f) => got.push(...f))(evt);
  assert.deepStrictEqual(got, []);
  assert.strictEqual(evt.defaultPrevented, false);
});

test('over 2,000 chars or over 40 lines: becomes one "Pasted text.txt" attachment', { skip: skipRun }, async () => {
  const { hook } = load(run(scratch(ORIGINAL)).src);
  for (const text of ['x'.repeat(2001), Array(41).fill('line').join('\n'), Array(41).fill('l').join('\r\n')]) {
    const got = [];
    const evt = pasteEvent(text);
    hook((f) => got.push(...f))(evt);
    assert.strictEqual(evt.defaultPrevented, true);
    assert.strictEqual(got.length, 1);
    assert.strictEqual(got[0].name, 'Pasted text.txt');
    assert.strictEqual(got[0].type, 'text/plain');
    assert.strictEqual(await got[0].text(), text);
  }
});

test('exactly 2,000 chars / 40 lines: still pasted inline', { skip: skipRun }, () => {
  const { hook } = load(run(scratch(ORIGINAL)).src);
  for (const text of ['x'.repeat(2000), Array(40).fill('line').join('\n')]) {
    const got = [];
    const evt = pasteEvent(text);
    hook((f) => got.push(...f))(evt);
    assert.deepStrictEqual(got, []);
    assert.strictEqual(evt.defaultPrevented, false);
  }
});

test('Cmd/Ctrl+Shift+V or the shell stamp: long paste goes inline, once', { skip: skipRun }, () => {
  const { hook, win, listeners } = load(run(scratch(ORIGINAL)).src);
  const long = 'y'.repeat(5000);
  const got = [];
  const h = hook((f) => got.push(...f));

  listeners.keydown({ shiftKey: true, metaKey: true, ctrlKey: false, key: 'V' });
  let evt = pasteEvent(long);
  h(evt);
  assert.strictEqual(evt.defaultPrevented, false);

  win.icinnyPasteInlineAt = Date.now(); // what the shell's pasteInline() does
  evt = pasteEvent(long);
  h(evt);
  assert.strictEqual(evt.defaultPrevented, false);

  evt = pasteEvent(long); // stamp used up → attachment again
  h(evt);
  assert.strictEqual(evt.defaultPrevented, true);

  win.icinnyPasteInlineAt = Date.now() - 5000; // stale stamp doesn't count
  evt = pasteEvent(long);
  h(evt);
  assert.strictEqual(evt.defaultPrevented, true);
  assert.strictEqual(got.length, 2);

  listeners.keydown({ shiftKey: false, metaKey: true, ctrlKey: false, key: 'v' }); // plain Cmd+V
  evt = pasteEvent(long);
  h(evt);
  assert.strictEqual(evt.defaultPrevented, true);
});

test('pasted files (screenshots) still go to the tray as before, text ignored', { skip: skipRun }, () => {
  const { hook } = load(run(scratch(ORIGINAL)).src);
  const shot = new File(['png'], 'image.png', { type: 'image/png' });
  const got = [];
  const evt = pasteEvent('z'.repeat(9000), [shot]);
  hook((f) => got.push(...f))(evt);
  assert.deepStrictEqual(got, [shot]);
});
