// Unit tests for the Windows shell helpers (win-shell.js) and the Windows
// header-bar additions (profile-bar.js). Run: node scripts/test-windows.js
// Pure logic only: no electron, no GUI.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const vm = require('vm');

const W = require('../win-shell.js');
const profileBar = require('../profile-bar.js');

// --- Taskbar overlay badge -------------------------------------------------
test('badgeName: no badge at 0, digits 1-9, "9+" from 10 up, dot for unread-without-count', () => {
  assert.strictEqual(W.badgeName(0), null);
  assert.strictEqual(W.badgeName(1), 'badge-1');
  assert.strictEqual(W.badgeName(9), 'badge-9');
  assert.strictEqual(W.badgeName(10), 'badge-9plus');
  assert.strictEqual(W.badgeName(150), 'badge-9plus');
  assert.strictEqual(W.badgeName(-1), 'badge-dot');
  assert.strictEqual(W.badgeName(undefined), null);
  assert.strictEqual(W.badgeName('7'), null);
});

test('badgeDescription: screen-reader text for the overlay', () => {
  assert.strictEqual(W.badgeDescription(0), '');
  assert.strictEqual(W.badgeDescription(1), '1 unread');
  assert.strictEqual(W.badgeDescription(150), '150 unread');
  assert.strictEqual(W.badgeDescription(-1), 'Unread messages');
});

test('trayState: total across windows drives tooltip and dotted icon', () => {
  assert.deepStrictEqual(W.trayState([]), { tooltip: 'iCinny', unread: false });
  assert.deepStrictEqual(W.trayState([0, 0]), { tooltip: 'iCinny', unread: false });
  assert.deepStrictEqual(W.trayState([3, 0, 4]), { tooltip: 'iCinny — 7 unread', unread: true });
  assert.deepStrictEqual(W.trayState([0, -1]), { tooltip: 'iCinny — unread messages', unread: true });
  assert.deepStrictEqual(W.trayState([2, -1]), { tooltip: 'iCinny — 2 unread', unread: true });
});

test('shouldFlash: only when the count goes up in an unfocused window', () => {
  assert.strictEqual(W.shouldFlash(0, 1, false), true);
  assert.strictEqual(W.shouldFlash(3, 5, false), true);
  assert.strictEqual(W.shouldFlash(3, 5, true), false);
  assert.strictEqual(W.shouldFlash(5, 3, false), false);
  assert.strictEqual(W.shouldFlash(4, 4, false), false);
  assert.strictEqual(W.shouldFlash(0, 0, false), false);
  assert.strictEqual(W.shouldFlash(0, -1, false), true); // unread dot appears
  assert.strictEqual(W.shouldFlash(-1, -1, false), false);
  assert.strictEqual(W.shouldFlash(2, -1, false), false); // count went away
});

// --- Caption-button overlay colours ----------------------------------------
test('overlayColors: follows the bar tint; light symbols on dark bars and vice versa', () => {
  assert.deepStrictEqual(W.overlayColors('rgb(31, 47, 77)'), { color: '#1f2f4d', symbolColor: '#ffffff', height: 28 });
  assert.deepStrictEqual(W.overlayColors('rgb(210,226,252)'), { color: '#d2e2fc', symbolColor: '#000000', height: 28 });
  assert.deepStrictEqual(W.overlayColors('#1A1A1A'), { color: '#1a1a1a', symbolColor: '#ffffff', height: 28 });
  assert.deepStrictEqual(W.overlayColors('#fff'), { color: '#ffffff', symbolColor: '#000000', height: 28 });
});

test('overlayColors: rejects anything that is not a plain rgb()/hex colour', () => {
  for (const bad of [
    null, undefined, 42, {}, '', 'red', 'rgb(300,0,0)', 'rgb(1,2)', 'rgba(1,2,3,0.5)',
    '#12345', '#ggg', 'rgb(1,2,3); background:url(x)', 'rgb(1,2,3)\n', 'x'.repeat(500),
  ]) {
    assert.strictEqual(W.overlayColors(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
});

// --- Close vs quit ------------------------------------------------------------
test('closeAction: X hides on Windows until the app is quitting; other platforms close', () => {
  assert.strictEqual(W.closeAction({ platform: 'win32', quitting: false }), 'hide');
  assert.strictEqual(W.closeAction({ platform: 'win32', quitting: true }), 'close');
  assert.strictEqual(W.closeAction({ platform: 'darwin', quitting: false }), 'close');
  assert.strictEqual(W.closeAction({ platform: 'linux', quitting: false }), 'close');
});

test('quit state: before-quit, a shutdown and a Windows session end all let windows close', () => {
  for (const reason of ['before-quit', 'shutdown', 'session-end']) {
    const q = W.createQuitState();
    assert.strictEqual(W.closeAction({ platform: 'win32', quitting: q.quitting }), 'hide');
    q.markQuitting(reason);
    assert.strictEqual(q.reason, reason);
    assert.strictEqual(W.closeAction({ platform: 'win32', quitting: q.quitting }), 'close');
  }
});

test('quitWhenAllClosed: never on macOS (Dock) or Windows (tray); yes elsewhere', () => {
  assert.strictEqual(W.quitWhenAllClosed('darwin'), false);
  assert.strictEqual(W.quitWhenAllClosed('win32'), false);
  assert.strictEqual(W.quitWhenAllClosed('linux'), true);
});

// --- Window cycling (Ctrl+`) ---------------------------------------------------
test('nextInCycle: wraps around and starts at the first when nothing is current', () => {
  assert.strictEqual(W.nextInCycle(['default', 'work', 'home'], 'default'), 'work');
  assert.strictEqual(W.nextInCycle(['default', 'work', 'home'], 'home'), 'default');
  assert.strictEqual(W.nextInCycle(['default', 'work'], null), 'default');
  assert.strictEqual(W.nextInCycle(['default'], 'default'), 'default');
  assert.strictEqual(W.nextInCycle([], 'x'), null);
});

// --- IPC sender checks ------------------------------------------------------------
test('senderIsWindow: only the window\'s own, live webContents is accepted', () => {
  const wc = { id: 1, isDestroyed: () => false };
  const other = { id: 2, isDestroyed: () => false };
  const win = { webContents: wc, isDestroyed: () => false };
  assert.strictEqual(W.senderIsWindow(wc, win), true);
  assert.strictEqual(W.senderIsWindow(other, win), false);
  assert.strictEqual(W.senderIsWindow({ id: 1, isDestroyed: () => false }, win), false); // look-alike
  assert.strictEqual(W.senderIsWindow(wc, null), false);
  assert.strictEqual(W.senderIsWindow(null, win), false);
  assert.strictEqual(W.senderIsWindow(wc, { webContents: wc, isDestroyed: () => true }), false);
});

// --- Menu templates ------------------------------------------------------------------
function ctx() {
  const calls = [];
  const fn = (name) => () => calls.push(name);
  return {
    calls,
    appName: 'iCinny',
    checkForUpdates: fn('update'),
    about: fn('about'),
    newProfile: fn('new'),
    editProfile: fn('edit'),
    closeWindow: fn('close'),
    quit: fn('quit'),
    cycleWindows: fn('cycle'),
    profilesMenu: () => ({ label: 'Profiles', submenu: [{ label: 'Work' }] }),
    profileWindowItems: () => [{ label: 'iCinny', type: 'checkbox' }, { label: 'Work', type: 'checkbox' }],
    deleteProfileItem: () => null,
  };
}
const labelsOf = (menu) => (menu.submenu || []).map((i) => i.label || i.role || i.type);
const find = (tpl, label) => tpl.find((m) => m.label === label || m.role === label);

test('menuTemplate darwin: the Mac menu is the app menu, Edit, View, Profiles, Window', () => {
  const tpl = W.menuTemplate('darwin', ctx());
  assert.deepStrictEqual(tpl.map((m) => m.label || m.role), ['iCinny', 'editMenu', 'View', 'Profiles', 'windowMenu']);
  assert.deepStrictEqual(labelsOf(tpl[0]), [
    'about', 'Check for Updates…', 'separator', 'services', 'separator',
    'hide', 'hideOthers', 'unhide', 'separator', 'quit',
  ]);
  assert.deepStrictEqual(labelsOf(find(tpl, 'View')), [
    'reload', 'forceReload', 'toggleDevTools', 'separator', 'resetZoom', 'zoomIn', 'zoomOut', 'separator', 'togglefullscreen',
  ]);
});

test('menuTemplate win32: File, Edit, View, Window, Help with Windows items', () => {
  const c = ctx();
  const tpl = W.menuTemplate('win32', c);
  assert.deepStrictEqual(tpl.map((m) => m.label || m.role), ['&File', 'editMenu', '&View', '&Window', '&Help']);
  const file = tpl[0];
  assert.deepStrictEqual(labelsOf(file), ['New Profile…', 'Edit This Profile…', 'separator', 'Close Window', 'Quit iCinny']);
  const quit = file.submenu.find((i) => i.label === 'Quit iCinny');
  assert.strictEqual(quit.accelerator, 'Ctrl+Q');
  const close = file.submenu.find((i) => i.label === 'Close Window');
  assert.strictEqual(close.accelerator, 'Ctrl+W');
  close.click();
  quit.click();
  // View has the same items as on the Mac.
  assert.deepStrictEqual(labelsOf(tpl[2]), labelsOf(find(W.menuTemplate('darwin', ctx()), 'View')));
  // Window: the profile list plus a Ctrl+` cycle item.
  const win = tpl[3];
  assert.deepStrictEqual(labelsOf(win), ['iCinny', 'Work', 'separator', 'Next Profile Window', 'Minimize']);
  const next = win.submenu.find((i) => i.label === 'Next Profile Window');
  assert.strictEqual(next.accelerator, 'Ctrl+`');
  next.click();
  const help = tpl[4];
  assert.deepStrictEqual(labelsOf(help), ['Check for Updates…', 'separator', 'About iCinny']);
  help.submenu[0].click();
  help.submenu[2].click();
  assert.deepStrictEqual(c.calls, ['close', 'quit', 'cycle', 'update', 'about']);
  // No Mac-only roles on Windows.
  const roles = JSON.stringify(tpl);
  for (const r of ['services', 'hideOthers', 'unhide', 'windowMenu']) assert.ok(!roles.includes(`"${r}"`), r);
});

test('menuTemplate win32: Delete Profile appears in File when there are named profiles', () => {
  const c = ctx();
  c.deleteProfileItem = () => ({ label: 'Delete Profile', submenu: [{ label: 'Work…' }] });
  const file = W.menuTemplate('win32', c)[0];
  assert.deepStrictEqual(labelsOf(file), ['New Profile…', 'Edit This Profile…', 'Delete Profile', 'separator', 'Close Window', 'Quit iCinny']);
});

test('trayMenuTemplate: profiles, Profiles…, updates, start-at-login, quit', () => {
  const calls = [];
  const tpl = W.trayMenuTemplate({
    profileWindowItems: () => [{ label: 'iCinny', type: 'checkbox', checked: true }, { label: 'Work', type: 'checkbox', checked: false }],
    editProfiles: () => calls.push('profiles'),
    checkForUpdates: () => calls.push('update'),
    openAtLogin: false,
    setOpenAtLogin: (v) => calls.push(`login:${v}`),
    quit: () => calls.push('quit'),
  });
  assert.deepStrictEqual(tpl.map((i) => i.label || i.type), [
    'iCinny', 'Work', 'separator', 'Profiles…', 'Check for Updates…', 'Start iCinny when Windows starts', 'separator', 'Quit iCinny',
  ]);
  const login = tpl.find((i) => i.label === 'Start iCinny when Windows starts');
  assert.strictEqual(login.type, 'checkbox');
  assert.strictEqual(login.checked, false);
  login.click({ checked: true });
  tpl.find((i) => i.label === 'Profiles…').click();
  tpl.find((i) => i.label === 'Check for Updates…').click();
  tpl.find((i) => i.label === 'Quit iCinny').click();
  assert.deepStrictEqual(calls, ['login:true', 'profiles', 'update', 'quit']);
});

// --- Notification click shows a hidden window ---------------------------------------
test('notifyShowScript: clicking a notification asks the shell to show the window, keeps page onclick', () => {
  const shown = [];
  class FakeNotification {
    constructor(title, options) { this.title = title; this.options = options; this.listeners = []; }
    addEventListener(type, fn) { if (type === 'click') this.listeners.push(fn); }
    click() { this.listeners.forEach((f) => f()); if (this.onclick) this.onclick(); }
  }
  FakeNotification.permission = 'granted';
  FakeNotification.requestPermission = () => Promise.resolve('granted');
  const window = { Notification: FakeNotification, cinnyShell: { showWindow: () => shown.push('show') } };
  vm.runInNewContext(W.notifyShowScript(), { window });
  vm.runInNewContext(W.notifyShowScript(), { window }); // idempotent
  const n = new window.Notification('Alice', { body: 'hi' });
  let pageClick = 0;
  n.onclick = () => { pageClick += 1; };
  n.click();
  assert.deepStrictEqual(shown, ['show']);
  assert.strictEqual(pageClick, 1);
  assert.strictEqual(n.title, 'Alice');
  assert.ok(n instanceof FakeNotification);
  assert.strictEqual(window.Notification.permission, 'granted');
});

// --- Updater on Windows ------------------------------------------------------------
// updater.js swaps macOS bundles; on Windows it must never run ditto/codesign/
// xattr. It checks the Windows feed on the Mac schedule (15 s, every 4 h) and
// only ever starts an installer that passed the gates (scripts/test-updater-win.js).
test('updater on win32: Windows feed, Mac schedule, plain dialogs, no bundle swap', async () => {
  const Module = require('module');
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const dialogs = [];
  const spawned = [];
  const fetched = [];
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'icinny-upd-'));
  const electronStub = {
    app: { isPackaged: true, quit() {}, getPath: () => ud },
    dialog: { showMessageBox: (...a) => { dialogs.push(a[a.length - 1]); return Promise.resolve({ response: 1 }); } },
    net: { fetch: (u) => { fetched.push(u); throw new Error('no network in this test'); } },
    Notification: function () {},
  };
  const origLoad = Module._load;
  const cp = require('child_process');
  const origSpawn = cp.spawn;
  const origExecFile = cp.execFile;
  const origPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const origArch = Object.getOwnPropertyDescriptor(process, 'arch');
  const origSetTimeout = global.setTimeout;
  const origSetInterval = global.setInterval;
  const timers = [];
  try {
    Module._load = function (req, ...rest) {
      if (req === 'electron') return electronStub;
      return origLoad.call(this, req, ...rest);
    };
    cp.spawn = (...a) => { spawned.push(a[0]); return { unref() {} }; };
    cp.execFile = (cmd, args, cb) => { spawned.push(cmd); cb(new Error('blocked')); };
    Object.defineProperty(process, 'platform', { value: 'win32' });
    Object.defineProperty(process, 'arch', { value: 'arm64' });
    delete require.cache[require.resolve('../updater.js')];
    const u = require('../updater.js');

    await u.check({ manual: true });
    assert.strictEqual(fetched.length, 1);
    assert.match(fetched[0], /\/releases\/latest\/download\/latest-win-arm64\.json$/);
    assert.strictEqual(dialogs.length, 1);
    assert.strictEqual(dialogs[0].message, "Couldn't check for updates");

    await u.check();
    assert.strictEqual(dialogs.length, 1, 'background check must stay quiet');

    global.setTimeout = (fn, ms) => { timers.push(['timeout', ms]); return 0; };
    global.setInterval = (fn, ms) => { timers.push(['interval', ms]); return 0; };
    u.start(() => null, {});
    global.setTimeout = origSetTimeout;
    global.setInterval = origSetInterval;
    assert.deepStrictEqual(timers, [['timeout', 15000], ['interval', 4 * 60 * 60 * 1000]]);

    u.installOnQuit({});
    assert.deepStrictEqual(spawned, [], 'nothing staged → nothing run, and no ditto/codesign/xattr');
  } finally {
    global.setTimeout = origSetTimeout;
    global.setInterval = origSetInterval;
    Object.defineProperty(process, 'platform', origPlatform);
    Object.defineProperty(process, 'arch', origArch);
    Module._load = origLoad;
    cp.spawn = origSpawn;
    cp.execFile = origExecFile;
    delete require.cache[require.resolve('../updater.js')];
    fs.rmSync(ud, { recursive: true, force: true });
  }
});

// --- Header bar on Windows ------------------------------------------------------------
test('barScript: the Mac script is unchanged when no platform options are given', () => {
  const mac = profileBar.barScript('red', 'Work');
  assert.strictEqual(profileBar.barScript('red', 'Work', {}), mac);
  assert.strictEqual(profileBar.barScript('red', 'Work', { platform: 'darwin' }), mac);
  assert.ok(!mac.includes('icinny-menu-button'));
  assert.ok(!mac.includes('setTitleBarColors'));
});

test('barScript win32: caption-button padding, ☰ button, reports the tint to the shell', () => {
  const js = profileBar.barScript('red', 'Work', { platform: 'win32' });
  assert.ok(js.includes('icinny-menu-button'));
  assert.ok(js.includes('padding-right:' + profileBar.WIN_CAPTION_WIDTH + 'px'));
  assert.ok(js.includes('setTitleBarColors'));
  assert.ok(js.includes('popupMenu'));
  assert.ok(js.includes('-webkit-app-region:no-drag'));
});

// Runs a bar script against a tiny fake DOM; returns what it told the shell.
function runBar(js) {
  const els = {};
  const mk = (tag) => {
    const el = {
      tag, id: '', style: {}, children: [], listeners: {}, attrs: {}, textContent: '',
      appendChild(c) { this.children.push(c); if (c.id) els[c.id] = c; return c; },
      addEventListener(t, f) { this.listeners[t] = f; },
      setAttribute(k, v) { this.attrs[k] = v; },
      getBoundingClientRect: () => ({ left: 4.2, bottom: 26.4 }),
    };
    return el;
  };
  const calls = [];
  const document = {
    head: mk('head'), body: mk('body'), documentElement: mk('html'),
    getElementById: (id) => els[id] || null,
    createElement: mk,
    elementFromPoint: () => null,
  };
  const window = {
    cinnyShell: {
      setTitleBarColors: (t) => calls.push(['colors', t]),
      popupMenu: (x, y) => calls.push(['menu', x, y]),
    },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
  };
  const ctx = vm.createContext({
    window, document,
    getComputedStyle: () => ({ backgroundColor: 'rgb(26, 26, 26)' }),
    MutationObserver: class { observe() {} },
    requestAnimationFrame: () => {}, setInterval: () => {},
  });
  vm.runInContext(js, ctx);
  return { els, calls, again: (more) => vm.runInContext(more, ctx) };
}

test('barScript win32 (run): label in its own span, ☰ opens the menu, tint sent once', () => {
  const js = profileBar.barScript('red', 'Work', { platform: 'win32' });
  const { els, calls, again } = runBar(js);
  assert.strictEqual(els['icinny-profile-label'].textContent, 'Work');
  assert.strictEqual(els['icinny-menu-button'].textContent, '\u2630');
  // dark page (26,26,26) mixed 32% with red #E0303C = (89.36, 33.04, 36.88)
  assert.deepStrictEqual(calls, [['colors', 'rgb(89,33,37)']]);
  els['icinny-menu-button'].listeners.click();
  assert.deepStrictEqual(calls[1], ['menu', 4, 26]);
  // Re-applying (profile edit) updates the label, adds no second button and
  // does not resend an unchanged tint; a new colour is sent.
  again(profileBar.barScript('red', 'Home', { platform: 'win32' }));
  assert.strictEqual(els['icinny-profile-label'].textContent, 'Home');
  assert.strictEqual(els['icinny-profile-bar'].children.length, 2);
  assert.strictEqual(calls.length, 2);
  again(profileBar.barScript('green', 'Home', { platform: 'win32' }));
  assert.deepStrictEqual(calls[2][0], 'colors');
  assert.notStrictEqual(calls[2][1], 'rgb(89,33,37)');
});

test('barScript darwin (run): label is the bar text, nothing sent to the shell', () => {
  const { els, calls } = runBar(profileBar.barScript('red', 'Work'));
  assert.strictEqual(els['icinny-profile-bar'].textContent, 'Work');
  assert.strictEqual(els['icinny-menu-button'], undefined);
  assert.deepStrictEqual(calls, []);
});
