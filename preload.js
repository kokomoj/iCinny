// Minimal bridge. Cinny is a pure web app; the shell features it talks to are the
// Dock badge and (for OAuth-only homeservers) the main-process OAuth flow.
// contextIsolation + sandbox stay on and nothing else is exposed.
const { contextBridge, ipcRenderer } = require('electron');

let gotCount = false;

// Back/forward state for this window, pushed by main after every navigation.
// Kept here so a listener registered late (the header bar is injected after
// dom-ready) still gets the current state at once.
let navState = { back: false, forward: false };
const navListeners = new Set();
ipcRenderer.on('nav:state', (_e, s) => {
  navState = { back: !!(s && s.back), forward: !!(s && s.forward) };
  navListeners.forEach((fn) => {
    try {
      fn({ ...navState });
    } catch {
      /* ignore listener errors */
    }
  });
});

// Listeners the page registers for OAuth progress ("Finish signing in in your
// browser…"). Kept in the preload so the page gets a plain callback, not an
// ipcRenderer handle.
const oauthStatusListeners = new Set();
ipcRenderer.on('oauth:status', (_e, status) => {
  oauthStatusListeners.forEach((fn) => {
    try {
      fn(status);
    } catch {
      /* ignore listener errors */
    }
  });
});

contextBridge.exposeInMainWorld('cinnyShell', {
  setBadge(count, highlight) {
    gotCount = true;
    ipcRenderer.send('badge', { count: Number(count) || 0, highlight: !!highlight });
  },

  // Back / forward for this window (header-bar arrows, Mac mouse buttons 3/4,
  // and the Windows typing rule). The shell checks the sender and only ever
  // moves within this window's own cinny://app history.
  nav: {
    go(dir) {
      if (dir === 'back' || dir === 'forward') ipcRenderer.send('nav:go', dir);
    },
    setEditable(on) {
      ipcRenderer.send('nav:editable', on === true);
    },
    // fn({ back, forward }) now and after every navigation. Returns unsubscribe.
    onState(fn) {
      if (typeof fn !== 'function') return () => {};
      navListeners.add(fn);
      try {
        fn({ ...navState });
      } catch {
        /* ignore listener errors */
      }
      return () => navListeners.delete(fn);
    },
  },

  // OAuth sign-in for OAuth-only (MAS) homeservers. Each call returns the
  // main-process result object { ok, result?/error? }. The access token comes
  // back to the page (to be stored like a normal login); the refresh token
  // never leaves the main process.
  oauth: {
    // Begin sign-in for an https homeserver base URL. Resolves when the browser
    // round-trip completes (or rejects via { ok:false }).
    start(baseUrl) {
      return ipcRenderer.invoke('oauth:start', String(baseUrl || ''));
    },
    // Abort an in-flight start() (the Cancel button).
    cancel() {
      return ipcRenderer.invoke('oauth:cancel');
    },
    // Refresh the access token using the stored refresh token.
    refresh() {
      return ipcRenderer.invoke('oauth:refresh');
    },
    // Revoke + clear the stored OAuth session (sign out). accessToken optional.
    logout(accessToken) {
      return ipcRenderer.invoke('oauth:logout', accessToken ? String(accessToken) : undefined);
    },
    // Stored-session info: account_management_uri, userId, expiry (for the OIDC
    // dashboard link and startup refresh).
    info() {
      return ipcRenderer.invoke('oauth:info');
    },
    // Subscribe to progress phases. Returns an unsubscribe function.
    onStatus(fn) {
      if (typeof fn !== 'function') return () => {};
      oauthStatusListeners.add(fn);
      return () => oauthStatusListeners.delete(fn);
    },
  },

  // Windows only: the header bar's ☰ menu, caption-button colours, and showing
  // a window hidden in the tray when its notification is clicked. Main checks
  // that each request comes from the sending window itself.
  ...(process.platform === 'win32'
    ? {
        popupMenu(x, y) {
          ipcRenderer.send('shell:popup-menu', { x: Number(x) || 0, y: Number(y) || 0 });
        },
        setTitleBarColors(tint) {
          ipcRenderer.send('shell:title-bar-colors', String(tint || ''));
        },
        showWindow() {
          ipcRenderer.send('shell:show-window');
        },
      }
    : {}),
});

// Fallback for when the build-time count patch is missing: Cinny swaps the favicon to
// cinny-unread / cinny-highlight. Watch it and show a dot.
window.addEventListener('DOMContentLoaded', () => {
  const fav = document.getElementById('favicon');
  if (!fav) return;
  const report = () => {
    if (gotCount) return;
    const href = fav.getAttribute('href') || '';
    const unread = /unread|highlight/i.test(href);
    ipcRenderer.send('badge', { count: unread ? -1 : 0, highlight: /highlight/i.test(href) });
  };
  new MutationObserver(report).observe(fav, { attributes: true, attributeFilter: ['href'] });
  report();
});
