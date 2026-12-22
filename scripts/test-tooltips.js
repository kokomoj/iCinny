// Tests for scripts/patch-cinny-tooltips.js (tooltips + aria-labels on the
// message hover buttons). Run:
//   node --test scripts/test-tooltips.js
// It patches a scratch copy of the pinned Cinny tag's Message.tsx, read with
// `git show` from a cinny-web clone (default: ../cinny-web next to this repo;
// override with CINNY_WEB_REPO). The clone's checkout is never touched.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PATCH = path.join(__dirname, 'patch-cinny-tooltips.js');
const REL = 'src/app/features/room/message/Message.tsx';
const TAG = fs.readFileSync(path.join(ROOT, 'cinny-tag'), 'utf8').trim();
const REPO = process.env.CINNY_WEB_REPO || path.join(ROOT, '..', 'cinny-web');

function upstreamMessage() {
  try {
    return execFileSync('git', ['-C', REPO, 'show', `${TAG}:${REL}`], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

const ORIGINAL = upstreamMessage();
const skip = ORIGINAL ? false : `no cinny-web clone with tag ${TAG} at ${REPO} (set CINNY_WEB_REPO)`;

function scratch(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinny-tooltips-'));
  fs.mkdirSync(path.join(dir, path.dirname(REL)), { recursive: true });
  fs.writeFileSync(path.join(dir, REL), src);
  return dir;
}

function run(dir) {
  const r = spawnSync(process.execPath, [PATCH, dir], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, src: fs.readFileSync(path.join(dir, REL), 'utf8') };
}

const LABELS = ['Add Reaction', 'Reply', 'Reply in Thread', 'Edit', 'More Options'];
const count = (s, needle) => s.split(needle).length - 1;

// Region of one exported component, so Message and Event are checked separately.
function region(src, name) {
  const start = src.indexOf(`export const ${name} = as<`);
  const next = src.indexOf('\nexport ', start + 1);
  return src.slice(start, next === -1 ? src.length : next);
}

test('the five Message hover buttons and the Event menu button get tooltips + aria-labels', { skip }, () => {
  const r = run(scratch(ORIGINAL));
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.out, /tooltips: applied 6\/6/);
  const msg = region(r.src, 'Message');
  for (const label of LABELS) {
    assert.strictEqual(count(msg, `aria-label="${label}"`), 1, `Message aria-label ${label}`);
    assert.strictEqual(count(msg, `<Text>${label}</Text>`), 1, `Message tooltip ${label}`);
  }
  assert.strictEqual(count(msg, '<TooltipProvider'), 5);
  const ev = region(r.src, 'Event');
  assert.strictEqual(count(ev, 'aria-label="More Options"'), 1);
  assert.strictEqual(count(ev, '<TooltipProvider'), 1);
  assert.strictEqual(count(r.src, 'position="Top"'), count(ORIGINAL, 'position="Top"') + 6);
  // Each wrapped button is the tooltip's trigger.
  assert.strictEqual(count(r.src, 'ref={triggerRef}'), 6);
  // folds import gains TooltipProvider + Tooltip exactly once.
  const foldsImport = r.src.slice(0, r.src.indexOf("} from 'folds';"));
  assert.strictEqual(count(foldsImport, '  TooltipProvider,\n'), 1);
  assert.strictEqual(count(foldsImport, '  Tooltip,\n'), 1);
  // Reply and Reply in Thread keep their handlers.
  assert.match(msg, /aria-label="Reply"[\s\S]*?onClick=\{onReplyClick\}/);
  assert.match(msg, /aria-label="Reply in Thread"[\s\S]*?onClick=\{\(ev\) => onReplyClick\(ev, true\)\}/);
});

test('running the patch twice changes nothing', { skip }, () => {
  const dir = scratch(ORIGINAL);
  const once = run(dir);
  const twice = run(dir);
  assert.strictEqual(twice.code, 0);
  assert.strictEqual(twice.src, once.src);
  assert.match(twice.out, /tooltips: applied 6\/6/);
});

test('a mangled anchor warns, skips only that button and exits 0', { skip }, () => {
  const mangled = ORIGINAL.replace('<Icon src={Icons.ThreadPlus} size="100" />', '<Icon src={Icons.SomethingElse} size="100" />');
  assert.notStrictEqual(mangled, ORIGINAL);
  const r = run(scratch(mangled));
  assert.strictEqual(r.code, 0);
  assert.match(r.err, /WARN.*Reply in Thread/);
  assert.match(r.out, /tooltips: applied 5\/6/);
  const msg = region(r.src, 'Message');
  assert.strictEqual(count(msg, 'aria-label="Reply in Thread"'), 0);
  assert.strictEqual(count(msg, 'aria-label="Reply"'), 1);
});

test('a missing folds import skips everything and exits 0 (file untouched)', { skip }, () => {
  const mangled = ORIGINAL.replace("} from 'folds';", "} from 'folds-renamed';");
  const r = run(scratch(mangled));
  assert.strictEqual(r.code, 0);
  assert.match(r.err, /WARN/);
  assert.match(r.out, /tooltips: applied 0\/6/);
  assert.strictEqual(r.src, mangled);
});

test('a missing Message.tsx warns and exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinny-tooltips-'));
  const r = spawnSync(process.execPath, [PATCH, dir], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.match(r.stderr, /WARN/);
});
