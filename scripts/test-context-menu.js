// Right-click menu rules (context-menu.js). Run: node --test scripts/test-context-menu.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildTemplate, isPasteInlineKey } = require('../context-menu');

test('paste-inline key: Cmd+Shift+V on Mac, Ctrl+Shift+V elsewhere, keyDown only, no Alt', () => {
  const k = (o) => ({ type: 'keyDown', key: 'v', shift: true, meta: false, control: false, alt: false, ...o });
  assert.strictEqual(isPasteInlineKey(k({ meta: true }), true), true);
  assert.strictEqual(isPasteInlineKey(k({ meta: true, key: 'V' }), true), true);
  assert.strictEqual(isPasteInlineKey(k({ control: true }), true), false);
  assert.strictEqual(isPasteInlineKey(k({ control: true }), false), true);
  assert.strictEqual(isPasteInlineKey(k({ meta: true }), false), false);
  assert.strictEqual(isPasteInlineKey(k({ meta: true, shift: false }), true), false);
  assert.strictEqual(isPasteInlineKey(k({ meta: true, alt: true }), true), false);
  assert.strictEqual(isPasteInlineKey(k({ meta: true, type: 'keyUp' }), true), false);
  assert.strictEqual(isPasteInlineKey(k({ meta: true, key: 'c' }), true), false);
});

function recorder() {
  const calls = [];
  const act = new Proxy({}, { get: (_t, name) => (...args) => calls.push([name, ...args]) });
  return { act, calls };
}
const labels = (t) => t.map((i) => (i.type === 'separator' ? '---' : i.label));
const item = (t, label) => t.find((i) => i.label === label);

test('nothing to act on → no menu', () => {
  const { act } = recorder();
  assert.deepStrictEqual(buildTemplate({ selectionText: '', editFlags: {} }, act), []);
  assert.deepStrictEqual(buildTemplate({ selectionText: '   \n' }, act), []);
});

test('selected message text → Copy (Mac adds Look Up)', () => {
  const { act, calls } = recorder();
  const t = buildTemplate({ selectionText: 'hello there', editFlags: { canCopy: true } }, act, { isMac: true });
  assert.deepStrictEqual(labels(t), ['Copy', 'Look Up “hello there”']);
  item(t, 'Copy').click();
  assert.deepStrictEqual(calls, [['copy']]);
  const w = buildTemplate({ selectionText: 'hello', editFlags: { canCopy: true } }, act, { isMac: false });
  assert.deepStrictEqual(labels(w), ['Copy']);
});

test('long selection is shortened in Look Up label', () => {
  const { act } = recorder();
  const t = buildTemplate({ selectionText: 'a'.repeat(60) }, act, { isMac: true });
  assert.ok(t[1].label.length < 40 && t[1].label.includes('…'));
});

test('message box → Undo/Redo, Cut/Copy/Paste/Select All, enabled per editFlags', () => {
  const { act, calls } = recorder();
  const t = buildTemplate({
    isEditable: true,
    selectionText: '',
    editFlags: { canUndo: false, canRedo: false, canCut: false, canCopy: false, canPaste: true, canSelectAll: true },
  }, act);
  assert.deepStrictEqual(labels(t), ['Undo', 'Redo', '---', 'Cut', 'Copy', 'Paste', 'Paste and Match Style', 'Select All']);
  assert.strictEqual(item(t, 'Cut').enabled, false);
  assert.strictEqual(item(t, 'Copy').enabled, false);
  assert.strictEqual(item(t, 'Paste').enabled, true);
  item(t, 'Paste').click();
  item(t, 'Select All').click();
  assert.deepStrictEqual(calls, [['paste'], ['selectAll']]);
});

test('misspelled word → suggestions first, then Add to Dictionary', () => {
  const { act, calls } = recorder();
  const t = buildTemplate({
    isEditable: true, misspelledWord: 'helo',
    dictionarySuggestions: ['hello', 'help', 'hero', 'helot', 'halo', 'hell'],
    editFlags: { canPaste: true },
  }, act);
  assert.deepStrictEqual(labels(t).slice(0, 7), ['hello', 'help', 'hero', 'helot', 'halo', 'Add to Dictionary', '---']);
  item(t, 'hello').click();
  item(t, 'Add to Dictionary').click();
  assert.deepStrictEqual(calls, [['replaceMisspelling', 'hello'], ['addToDictionary', 'helo']]);
  const none = buildTemplate({ isEditable: true, misspelledWord: 'zzqx', dictionarySuggestions: [] }, act);
  assert.strictEqual(none[0].label, 'No Guesses Found');
  assert.strictEqual(none[0].enabled, false);
});

test('link → Open Link in Browser + Copy Link', () => {
  const { act, calls } = recorder();
  const t = buildTemplate({ linkURL: 'https://example.org/x', selectionText: '' }, act);
  assert.deepStrictEqual(labels(t), ['Open Link in Browser', 'Copy Link']);
  item(t, 'Copy Link').click();
  item(t, 'Open Link in Browser').click();
  assert.deepStrictEqual(calls, [['copyText', 'https://example.org/x'], ['openExternal', 'https://example.org/x']]);
});

test('mailto link → Send Email + Copy Email Address (without mailto:)', () => {
  const { act, calls } = recorder();
  const t = buildTemplate({ linkURL: 'mailto:someone@example.org' }, act);
  assert.deepStrictEqual(labels(t), ['Send Email', 'Copy Email Address']);
  item(t, 'Copy Email Address').click();
  assert.deepStrictEqual(calls, [['copyText', 'someone@example.org']]);
});

test('non-web link (javascript:, cinny://, file:) gets no link items', () => {
  const { act } = recorder();
  for (const u of ['javascript:alert(1)', 'cinny://app/home', 'file:///etc/passwd']) {
    assert.deepStrictEqual(buildTemplate({ linkURL: u }, act), [], u);
  }
});

test('link with selected text → link group, separator, Copy', () => {
  const { act } = recorder();
  const t = buildTemplate({ linkURL: 'https://example.org', selectionText: 'example' }, act, { isMac: false });
  assert.deepStrictEqual(labels(t), ['Open Link in Browser', 'Copy Link', '---', 'Copy']);
});

test('image → Copy Image (at click point) + Save Image As…', () => {
  const { act, calls } = recorder();
  const t = buildTemplate({ mediaType: 'image', srcURL: 'blob:cinny://app/abc', x: 10, y: 20 }, act);
  assert.deepStrictEqual(labels(t), ['Copy Image', 'Save Image As…']);
  item(t, 'Copy Image').click();
  item(t, 'Save Image As…').click();
  assert.deepStrictEqual(calls, [['copyImage', 10, 20], ['saveImage', 'blob:cinny://app/abc']]);
});
