'use strict';
// Back / forward navigation for profile windows: the pure rules. main.js is a
// thin Electron adapter over these (webContents.navigationHistory, menu,
// before-input-event, app-command, swipe), and profile-bar.js draws the arrows.
//
// Cinny uses a browser router, so every room, DM and page opened is a history
// entry in the window's own webContents: each profile window has its own
// history. Navigation is history-only (no reload) and never leaves the app.

const APP_PREFIX = 'cinny://app/';

function isAppUrl(url) {
  return typeof url === 'string' && url.startsWith(APP_PREFIX);
}

// The history index one step back/forward from `active`, or -1 when there is
// nowhere (in the app) to go.
function targetIndex(urls, active, dir) {
  if (!Array.isArray(urls) || !Number.isInteger(active) || active < 0 || active >= urls.length) return -1;
  const step = dir === 'back' ? -1 : dir === 'forward' ? 1 : 0;
  if (!step) return -1;
  const t = active + step;
  if (t < 0 || t >= urls.length) return -1;
  return isAppUrl(urls[t]) ? t : -1;
}

function navState(urls, active) {
  return {
    back: targetIndex(urls, active, 'back') >= 0,
    forward: targetIndex(urls, active, 'forward') >= 0,
  };
}

// Which input source handles what, per platform, so no gesture fires twice.
//  macOS: keys via the View menu accelerators (Cmd+[ / Cmd+]); mouse buttons
//         3/4 via a page listener (macOS has no app-command); trackpad swipe.
//  Windows/Linux: keys in before-input-event (the menu bar is hidden and its
//         accelerators are display-only); mouse buttons via app-command.
function inputSources(platform) {
  if (platform === 'darwin') {
    return { keys: 'menu', mouse: 'page', swipe: true, appCommand: false, beforeInput: false };
  }
  return { keys: 'before-input-event', mouse: 'app-command', swipe: false, appCommand: true, beforeInput: true };
}

// Electron `input` (before-input-event) → 'back' | 'forward' | null.
// Alt+Left/Right only navigates when focus is not in an editable element, so
// it never fights the composer.
function keyAction(input, { platform, editableFocused } = {}) {
  if (!input || input.type !== 'keyDown') return null;
  const k = String(input.key || '');
  if (platform === 'darwin') {
    if (input.meta && !input.control && !input.alt && !input.shift) {
      if (k === '[' || (!k && input.code === 'BracketLeft')) return 'back';
      if (k === ']' || (!k && input.code === 'BracketRight')) return 'forward';
    }
    return null;
  }
  if (k === 'BrowserBack') return 'back';
  if (k === 'BrowserForward') return 'forward';
  if (input.alt && !input.control && !input.meta && !input.shift && !editableFocused) {
    if (k === 'ArrowLeft') return 'back';
    if (k === 'ArrowRight') return 'forward';
  }
  return null;
}

function appCommandAction(cmd) {
  if (cmd === 'browser-backward') return 'back';
  if (cmd === 'browser-forward') return 'forward';
  return null;
}

// Electron's swipe 'left' is the gesture Safari and other Mac apps use for Back.
function swipeAction(direction) {
  if (direction === 'left') return 'back';
  if (direction === 'right') return 'forward';
  return null;
}

// DOM MouseEvent.button: 3 = back (X1), 4 = forward (X2).
function mouseButtonAction(button) {
  if (button === 3) return 'back';
  if (button === 4) return 'forward';
  return null;
}

// Is this element somewhere the user types? (runs in the page too, see pageScript)
function isEditable(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const nonText = ['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image', 'hidden'];
    return nonText.indexOf(String(el.type || '').toLowerCase()) < 0;
  }
  return false;
}

// View-menu items. On macOS the accelerators ARE the key handler; elsewhere
// they are shown but not registered (before-input-event handles the keys).
function menuItems(platform, navigate) {
  const mac = platform === 'darwin';
  const extra = mac ? {} : { registerAccelerator: false };
  return [
    { label: 'Back', accelerator: mac ? 'Cmd+[' : 'Alt+Left', ...extra, click: () => navigate('back') },
    { label: 'Forward', accelerator: mac ? 'Cmd+]' : 'Alt+Right', ...extra, click: () => navigate('forward') },
  ];
}

// Page script injected on dom-ready (idempotent).
//  macOS: mouse buttons 3/4 → cinnyShell.nav.go (Windows uses app-command).
//  Windows/Linux: reports whether focus is in an editable element, for the
//  Alt+Left/Right typing rule in before-input-event.
function pageScript(platform) {
  const mac = platform === 'darwin';
  return `(() => {
    if (window.__icinnyNavPage) return;
    window.__icinnyNavPage = true;
    const nav = () => (window.cinnyShell && window.cinnyShell.nav) || null;
    ${mac ? `
    window.addEventListener('mouseup', (e) => {
      const dir = e.button === 3 ? 'back' : e.button === 4 ? 'forward' : null;
      if (!dir || !nav()) return;
      e.preventDefault();
      nav().go(dir);
    }, true);` : `
    const isEditable = ${isEditable.toString()};
    let last = null;
    const report = () => {
      const v = isEditable(document.activeElement);
      if (v === last || !nav()) return;
      last = v;
      nav().setEditable(v);
    };
    document.addEventListener('focusin', report, true);
    document.addEventListener('focusout', report, true);`}
  })();`;
}

module.exports = {
  APP_PREFIX,
  isAppUrl,
  targetIndex,
  navState,
  inputSources,
  keyAction,
  appCommandAction,
  swipeAction,
  mouseButtonAction,
  isEditable,
  menuItems,
  pageScript,
};
