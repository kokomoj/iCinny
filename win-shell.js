'use strict';
// Windows shell helpers: taskbar overlay badges, tray state, caption-button
// colours, close-vs-quit, window cycling, IPC sender checks and the menu
// templates. Pure functions only (no electron import), so they run under
// plain node in scripts/test-windows.js. main.js does the wiring.

const APP_NAME = 'iCinny';
const NAV = require('./nav-history');
const BAR_HEIGHT = 28; // same as profile-bar.js

// --- Unread count ------------------------------------------------------------
// Counts follow the badge IPC: >0 = number of unread, -1 = unread but no
// count known (favicon fallback), 0 = nothing.

// File stem under build/win/ for a window's taskbar overlay, or null for none.
function badgeName(count) {
  if (typeof count !== 'number' || !Number.isFinite(count)) return null;
  if (count < 0) return 'badge-dot';
  if (count === 0) return null;
  if (count > 9) return 'badge-9plus';
  return `badge-${Math.floor(count)}`;
}

// Accessible description passed to win.setOverlayIcon.
function badgeDescription(count) {
  if (typeof count !== 'number' || count === 0) return '';
  if (count < 0) return 'Unread messages';
  return `${count} unread`;
}

// Tray tooltip + whether to use the dotted tray icon, from every window's count.
function trayState(counts) {
  let total = 0;
  let anyDot = false;
  for (const c of counts || []) {
    if (c > 0) total += c;
    else if (c < 0) anyDot = true;
  }
  if (total > 0) return { tooltip: `${APP_NAME} — ${total} unread`, unread: true };
  if (anyDot) return { tooltip: `${APP_NAME} — unread messages`, unread: true };
  return { tooltip: APP_NAME, unread: false };
}

// Flash the taskbar button when a window's count goes up while it isn't focused.
function shouldFlash(prev, next, focused) {
  if (focused) return false;
  const p = typeof prev === 'number' ? prev : 0;
  if (next > 0) return next > Math.max(p, 0);
  if (next < 0) return p === 0;
  return false;
}

// --- Caption-button overlay colours -------------------------------------------
// The page reports the header bar's painted colour; main turns it into
// titleBarOverlay colours. Only plain hex / rgb() strings are accepted.
function parseColor(input) {
  if (typeof input !== 'string' || input.length > 64) return null;
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(input);
  if (m) {
    const v = m.slice(1, 4).map(Number);
    if (v.every((n) => n >= 0 && n <= 255)) return v;
  }
  return null;
}

function toHex(rgb) {
  return '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('');
}

function overlayColors(tint) {
  const rgb = parseColor(tint);
  if (!rgb) return null;
  const dark = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 128;
  return { color: toHex(rgb), symbolColor: dark ? '#ffffff' : '#000000', height: BAR_HEIGHT };
}

// --- Close / quit -------------------------------------------------------------
// On Windows the X button hides the window (the app keeps running in the tray
// so notifications still arrive) until the app is really quitting.
function closeAction({ platform, quitting }) {
  return platform === 'win32' && !quitting ? 'hide' : 'close';
}

// Set on before-quit, on powerMonitor 'shutdown' and on a Windows session end
// ('query-session-end' / 'session-end'), so shutdown and sign-out never wait on
// a hidden window.
function createQuitState() {
  return {
    quitting: false,
    reason: null,
    markQuitting(reason) {
      if (this.quitting) return;
      this.quitting = true;
      this.reason = reason || 'quit';
    },
  };
}

// macOS keeps running in the Dock, Windows in the tray.
function quitWhenAllClosed(platform) {
  return platform !== 'darwin' && platform !== 'win32';
}

// --- Window cycling (Ctrl+`) ------------------------------------------------------
function nextInCycle(order, current) {
  if (!order || !order.length) return null;
  const i = order.indexOf(current);
  return order[(i + 1) % order.length];
}

// --- IPC sender checks -------------------------------------------------------------
// A per-window request (overlay colours, ☰ menu) must come from that window's
// own, live webContents.
function senderIsWindow(sender, win) {
  if (!sender || !win) return false;
  if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return false;
  if (typeof sender.isDestroyed === 'function' && sender.isDestroyed()) return false;
  return win.webContents === sender;
}

// --- Menus -----------------------------------------------------------------------
// View starts with Back / Forward (nav-history.js decides the accelerators:
// Cmd+[ / Cmd+] on the Mac, Alt+Left / Alt+Right shown-only elsewhere).
const viewMenuItems = (platform, ctx) => [
  ...NAV.menuItems(platform, (dir) => ctx.navigate && ctx.navigate(dir)),
  { type: 'separator' },
  { role: 'reload' },
  { role: 'forceReload' },
  { role: 'toggleDevTools' },
  { type: 'separator' },
  { role: 'resetZoom' },
  { role: 'zoomIn' },
  { role: 'zoomOut' },
  { type: 'separator' },
  { role: 'togglefullscreen' },
];

// ctx: appName, checkForUpdates(), profilesMenu() [darwin];
//      about(), newProfile(), editProfile(), deleteProfileItem() -> item|null,
//      closeWindow(), quit(), cycleWindows(), profileWindowItems() [win32];
//      navigate(dir) [both: View → Back / Forward].
function menuTemplate(platform, ctx) {
  if (platform !== 'win32') {
    // The macOS menu, exactly as before Windows support.
    return [
      {
        label: ctx.appName,
        submenu: [
          { role: 'about' },
          { label: 'Check for Updates…', click: () => ctx.checkForUpdates() },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      { label: 'View', submenu: viewMenuItems(platform, ctx) },
      ctx.profilesMenu(),
      // The standard Window menu lists every open window by title ("iCinny —
      // <Name>") and gives Cmd+` to cycle them.
      { role: 'windowMenu' },
    ];
  }

  const del = ctx.deleteProfileItem ? ctx.deleteProfileItem() : null;
  return [
    {
      label: '&File',
      submenu: [
        { label: 'New Profile…', click: () => ctx.newProfile() },
        { label: 'Edit This Profile…', click: () => ctx.editProfile() },
        ...(del ? [del] : []),
        { type: 'separator' },
        // Hides (the app stays in the tray), like the X button.
        { label: 'Close Window', accelerator: 'Ctrl+W', click: () => ctx.closeWindow() },
        { label: `Quit ${APP_NAME}`, accelerator: 'Ctrl+Q', click: () => ctx.quit() },
      ],
    },
    { role: 'editMenu' },
    { label: '&View', submenu: viewMenuItems(platform, ctx) },
    {
      label: '&Window',
      submenu: [
        ...ctx.profileWindowItems(),
        { type: 'separator' },
        { label: 'Next Profile Window', accelerator: 'Ctrl+`', click: () => ctx.cycleWindows() },
        { label: 'Minimize', role: 'minimize' },
      ],
    },
    {
      label: '&Help',
      submenu: [
        { label: 'Check for Updates…', click: () => ctx.checkForUpdates() },
        { type: 'separator' },
        { label: `About ${APP_NAME}`, click: () => ctx.about() },
      ],
    },
  ];
}

// ctx: profileWindowItems(), editProfiles(), checkForUpdates(), openAtLogin,
//      setOpenAtLogin(bool), quit().
function trayMenuTemplate(ctx) {
  return [
    ...ctx.profileWindowItems(),
    { type: 'separator' },
    { label: 'Profiles…', click: () => ctx.editProfiles() },
    { label: 'Check for Updates…', click: () => ctx.checkForUpdates() },
    {
      label: `Start ${APP_NAME} when Windows starts`,
      type: 'checkbox',
      checked: !!ctx.openAtLogin,
      click: (item) => ctx.setOpenAtLogin(!!(item && item.checked)),
    },
    { type: 'separator' },
    { label: `Quit ${APP_NAME}`, click: () => ctx.quit() },
  ];
}

// --- Notification click -------------------------------------------------------------
// Page-side script (main world): every notification also asks the shell to
// show its window on click, so a click works when the window is hidden in the
// tray. The page's own onclick (open the room) still runs afterwards.
function notifyShowScript() {
  return `(() => {
    if (window.__icinnyShowOnClick) return;
    const Inner = window.Notification;
    if (!Inner) return;
    function ShowOnClick(title, options) {
      const n = new Inner(title, options);
      try {
        n.addEventListener('click', () => {
          try { if (window.cinnyShell && window.cinnyShell.showWindow) window.cinnyShell.showWindow(); } catch (e) {}
        });
      } catch (e) {}
      return n;
    }
    ShowOnClick.prototype = Inner.prototype;
    Object.defineProperty(ShowOnClick, 'permission', { get() { return Inner.permission; } });
    ShowOnClick.requestPermission = (...a) => Inner.requestPermission(...a);
    try { window.Notification = ShowOnClick; } catch (e) {}
    window.__icinnyShowOnClick = true;
  })();`;
}

module.exports = {
  badgeName,
  badgeDescription,
  trayState,
  shouldFlash,
  parseColor,
  overlayColors,
  closeAction,
  createQuitState,
  quitWhenAllClosed,
  nextInCycle,
  senderIsWindow,
  menuTemplate,
  trayMenuTemplate,
  notifyShowScript,
};
