// Unit tests for back/forward navigation (nav-history.js). Run:
//   node --test scripts/test-navigation.js
// Pure logic only — no electron. The Electron wiring in main.js is a thin
// adapter over these functions; the real window/keys/mouse/swipe are on the
// hand-check list in docs/back-forward-people-check.md.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const N = require('../nav-history.js');

const APP = 'cinny://app/';

// --- Which history entries may be navigated to ------------------------------
test('isAppUrl: only cinny://app pages count as in-app', () => {
  assert.ok(N.isAppUrl('cinny://app/'));
  assert.ok(N.isAppUrl('cinny://app/home/!abc:example.org/'));
  assert.ok(N.isAppUrl('cinny://app/direct/!dm:example.org/?x=1'));
  assert.ok(!N.isAppUrl('about:blank'));
  assert.ok(!N.isAppUrl(''));
  assert.ok(!N.isAppUrl(undefined));
  assert.ok(!N.isAppUrl('https://example.org/'));
  assert.ok(!N.isAppUrl('cinny://apple/')); // host must be exactly "app"
  assert.ok(!N.isAppUrl('cinny://app.evil/'));
});

test('targetIndex: one step back/forward, only onto in-app entries', () => {
  const urls = [APP, APP + 'home/', APP + 'direct/', APP + 'settings/'];
  assert.strictEqual(N.targetIndex(urls, 2, 'back'), 1);
  assert.strictEqual(N.targetIndex(urls, 2, 'forward'), 3);
  assert.strictEqual(N.targetIndex(urls, 0, 'back'), -1); // nothing before
  assert.strictEqual(N.targetIndex(urls, 3, 'forward'), -1); // nothing after
  assert.strictEqual(N.targetIndex(urls, 1, 'sideways'), -1);
  // Never back to about:blank or out of the app.
  assert.strictEqual(N.targetIndex(['about:blank', APP], 1, 'back'), -1);
  assert.strictEqual(N.targetIndex([APP, 'https://example.org/'], 0, 'forward'), -1);
  // Bad input is safe.
  assert.strictEqual(N.targetIndex([], 0, 'back'), -1);
  assert.strictEqual(N.targetIndex(null, 0, 'back'), -1);
  assert.strictEqual(N.targetIndex(urls, -1, 'back'), -1);
});

test('navState: arrows enabled exactly when targetIndex finds an entry', () => {
  const urls = [APP, APP + 'home/', APP + 'direct/'];
  assert.deepStrictEqual(N.navState(urls, 0), { back: false, forward: true });
  assert.deepStrictEqual(N.navState(urls, 1), { back: true, forward: true });
  assert.deepStrictEqual(N.navState(urls, 2), { back: true, forward: false });
  assert.deepStrictEqual(N.navState([APP], 0), { back: false, forward: false });
  assert.deepStrictEqual(N.navState(['about:blank', APP], 1), { back: false, forward: false });
});

// --- Keys ------------------------------------------------------------------
const key = (o) => Object.assign({ type: 'keyDown', key: '', code: '', meta: false, control: false, alt: false, shift: false }, o);

test('keyAction darwin: Cmd+[ / Cmd+] (handled by the menu accelerator, typing or not)', () => {
  const mac = { platform: 'darwin', editableFocused: true };
  assert.strictEqual(N.keyAction(key({ key: '[', code: 'BracketLeft', meta: true }), mac), 'back');
  assert.strictEqual(N.keyAction(key({ key: ']', code: 'BracketRight', meta: true }), mac), 'forward');
  // Alt+Left is word-jump on the Mac: never navigation.
  assert.strictEqual(N.keyAction(key({ key: 'ArrowLeft', code: 'ArrowLeft', alt: true }), { platform: 'darwin', editableFocused: false }), null);
  // Cmd+Shift+[ is something else (tab switching elsewhere); leave it.
  assert.strictEqual(N.keyAction(key({ key: '{', code: 'BracketLeft', meta: true, shift: true }), mac), null);
  assert.strictEqual(N.keyAction(key({ key: '[', code: 'BracketLeft' }), mac), null);
});

test('keyAction win32/linux: Alt+Left / Alt+Right, but not while typing', () => {
  for (const platform of ['win32', 'linux']) {
    const idle = { platform, editableFocused: false };
    const typing = { platform, editableFocused: true };
    assert.strictEqual(N.keyAction(key({ key: 'ArrowLeft', code: 'ArrowLeft', alt: true }), idle), 'back');
    assert.strictEqual(N.keyAction(key({ key: 'ArrowRight', code: 'ArrowRight', alt: true }), idle), 'forward');
    assert.strictEqual(N.keyAction(key({ key: 'ArrowLeft', code: 'ArrowLeft', alt: true }), typing), null);
    assert.strictEqual(N.keyAction(key({ key: 'ArrowRight', code: 'ArrowRight', alt: true }), typing), null);
    // Other modifiers, key-up, plain arrows and the Mac keys do nothing.
    assert.strictEqual(N.keyAction(key({ key: 'ArrowLeft', alt: true, control: true }), idle), null);
    assert.strictEqual(N.keyAction(key({ key: 'ArrowLeft', alt: true, shift: true }), idle), null);
    assert.strictEqual(N.keyAction(key({ type: 'keyUp', key: 'ArrowLeft', alt: true }), idle), null);
    assert.strictEqual(N.keyAction(key({ key: 'ArrowLeft' }), idle), null);
    assert.strictEqual(N.keyAction(key({ key: '[', meta: true }), idle), null);
    // Dedicated Back/Forward keyboard keys work regardless of focus.
    assert.strictEqual(N.keyAction(key({ key: 'BrowserBack' }), typing), 'back');
    assert.strictEqual(N.keyAction(key({ key: 'BrowserForward' }), typing), 'forward');
  }
});

// --- Mouse buttons, app-command, swipe ---------------------------------------
test('appCommandAction / swipeAction / mouseButtonAction map to back/forward', () => {
  assert.strictEqual(N.appCommandAction('browser-backward'), 'back');
  assert.strictEqual(N.appCommandAction('browser-forward'), 'forward');
  assert.strictEqual(N.appCommandAction('media-play'), null);
  // Electron's swipe "left" is the gesture Safari treats as Back.
  assert.strictEqual(N.swipeAction('left'), 'back');
  assert.strictEqual(N.swipeAction('right'), 'forward');
  assert.strictEqual(N.swipeAction('up'), null);
  assert.strictEqual(N.mouseButtonAction(3), 'back');
  assert.strictEqual(N.mouseButtonAction(4), 'forward');
  assert.strictEqual(N.mouseButtonAction(0), null);
  assert.strictEqual(N.mouseButtonAction(1), null);
});

test('inputSources: each platform has exactly one source per input (no double fire)', () => {
  assert.deepStrictEqual(N.inputSources('darwin'), {
    keys: 'menu', mouse: 'page', swipe: true, appCommand: false, beforeInput: false,
  });
  for (const p of ['win32', 'linux']) {
    assert.deepStrictEqual(N.inputSources(p), {
      keys: 'before-input-event', mouse: 'app-command', swipe: false, appCommand: true, beforeInput: true,
    });
  }
});

// --- Menu items ----------------------------------------------------------------
test('menuItems: View → Back / Forward with the platform accelerators', () => {
  const calls = [];
  const go = (d) => calls.push(d);
  const mac = N.menuItems('darwin', go);
  assert.deepStrictEqual(mac.map((i) => [i.label, i.accelerator]), [['Back', 'Cmd+['], ['Forward', 'Cmd+]']]);
  assert.ok(mac.every((i) => i.registerAccelerator !== false), 'the Mac menu is the key handler');
  mac[0].click();
  mac[1].click();
  const win = N.menuItems('win32', go);
  assert.deepStrictEqual(win.map((i) => [i.label, i.accelerator]), [['Back', 'Alt+Left'], ['Forward', 'Alt+Right']]);
  // Shown in the menu but not registered: before-input-event handles the keys
  // (with the typing rule), so the menu must not fire a second time.
  assert.ok(win.every((i) => i.registerAccelerator === false));
  win[0].click();
  assert.deepStrictEqual(calls, ['back', 'forward', 'back']);
});

// --- Page script (focus tracking + Mac mouse buttons) ---------------------------
function runPage(platform) {
  const listeners = {};
  const sent = [];
  const document = {
    activeElement: null,
    addEventListener(t, f, cap) { (listeners[t] = listeners[t] || []).push({ f, cap }); },
  };
  const window = {
    cinnyShell: { nav: { go: (d) => sent.push(['go', d]), setEditable: (b) => sent.push(['editable', b]) } },
    addEventListener(t, f, cap) { (listeners[t] = listeners[t] || []).push({ f, cap }); },
  };
  const ctx = vm.createContext({ window, document });
  const js = N.pageScript(platform);
  vm.runInContext(js, ctx);
  const fire = (t, ev) => (listeners[t] || []).forEach((l) => l.f(Object.assign({ preventDefault() { ev.prevented = true; } }, ev)));
  return { listeners, sent, document, fire, again: () => vm.runInContext(js, ctx) };
}

const el = (o) => Object.assign({ tagName: 'DIV', isContentEditable: false, type: '' }, o);

test('isEditable: composer (contenteditable), text inputs and textareas', () => {
  assert.ok(N.isEditable(el({ isContentEditable: true })));
  assert.ok(N.isEditable(el({ tagName: 'TEXTAREA' })));
  assert.ok(N.isEditable(el({ tagName: 'INPUT', type: 'text' })));
  assert.ok(N.isEditable(el({ tagName: 'INPUT', type: 'search' })));
  assert.ok(N.isEditable(el({ tagName: 'INPUT', type: '' })));
  assert.ok(N.isEditable(el({ tagName: 'SELECT' })));
  assert.ok(!N.isEditable(el({ tagName: 'INPUT', type: 'checkbox' })));
  assert.ok(!N.isEditable(el({ tagName: 'BUTTON' })));
  assert.ok(!N.isEditable(el({})));
  assert.ok(!N.isEditable(null));
});

test('pageScript win32: reports editable focus to the shell; no mouse listener', () => {
  const p = runPage('win32');
  assert.strictEqual(p.listeners.mouseup, undefined, 'Windows uses app-command, not the page');
  p.document.activeElement = el({ isContentEditable: true });
  p.fire('focusin', {});
  p.document.activeElement = el({ tagName: 'BUTTON' });
  p.fire('focusin', {});
  p.document.activeElement = null;
  p.fire('focusout', {});
  assert.deepStrictEqual(p.sent, [['editable', true], ['editable', false]]);
  // Re-injecting (every dom-ready / profile edit) adds no second listener.
  p.again();
  assert.strictEqual(p.listeners.focusin.length, 1);
});

test('pageScript darwin: mouse buttons 3/4 navigate once; no focus reporting', () => {
  const p = runPage('darwin');
  assert.strictEqual(p.listeners.focusin, undefined);
  const ev3 = { button: 3 };
  p.fire('mouseup', ev3);
  p.fire('mouseup', { button: 4 });
  p.fire('mouseup', { button: 0 });
  assert.deepStrictEqual(p.sent, [['go', 'back'], ['go', 'forward']]);
  assert.ok(ev3.prevented);
  p.again();
  assert.strictEqual(p.listeners.mouseup.length, 1);
});
