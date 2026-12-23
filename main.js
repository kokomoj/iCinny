// Cinny in an Electron (Chromium) shell.
// Serves the bundled Cinny web build from a privileged custom scheme (cinny://app)
// so it gets a secure context + a working service worker (Cinny's SW injects the
// access token into authenticated media requests; without it images/files break).
//
// Profiles: ONE process, one Dock icon, a window per profile (like Chrome
// windows). The DEFAULT profile uses session.defaultSession (today's userData,
// so its login is untouched); every NAMED profile uses its own persisted
// session partition so its storage is isolated. The coloured header bar and the
// notification tag — applied per window — are how profiles are told apart.
const { app, BrowserWindow, protocol, net, shell, session, Menu, dialog, ipcMain, nativeImage, Tray, powerMonitor, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const updater = require('./updater');
const P = require('./profiles');
const oauth = require('./oauth');
const profileBar = require('./profile-bar');
const unreadStyle = require('./unread-style');
const NAV = require('./nav-history');
const W = require('./win-shell');
const contextMenu = require('./context-menu');

// Windows-only behaviour (tray, taskbar overlay, caption buttons, X hides) is
// behind IS_WIN; every macOS path is unchanged.
const IS_WIN = process.platform === 'win32';
const WIN_ICON_DIR = path.join(__dirname, 'build', 'win');

const SCHEME = 'cinny';
const HOST = 'app';
const ORIGIN = `${SCHEME}://${HOST}`;
const WEB_ROOT = path.join(__dirname, 'web');
const SELFTEST = process.env.CINNY_SELFTEST === '1';
const APP_NAME = 'iCinny';
const PROFILE_ICON_DIR = path.join(__dirname, 'build', 'profile-icons');

app.setName(APP_NAME);
// Windows drops toasts from an app without an AppUserModelID; it must match
// the Start-menu shortcut the installer creates (electron-builder uses appId).
if (IS_WIN) app.setAppUserModelId('app.icinny.mac');

// --- userData (default profile) --------------------------------------------
// There is only one process. userData is the DEFAULT profile's store: the
// legacy "<appData>/Cinny" folder if it exists (so the existing login survives
// the iCinny rename), else electron's normal default dir. Named profiles live
// in their own session partitions inside this same userData, isolated by
// Chromium — no per-profile userData override.
const APP_DATA = app.getPath('appData');
const DEFAULT_USER_DATA = app.getPath('userData'); // electron's default before override
const LEGACY_DIR = path.join(APP_DATA, P.LEGACY_DIRNAME);
app.setPath('userData', P.userDataDir({
  slug: P.DEFAULT_SLUG,
  appData: APP_DATA,
  defaultUserData: DEFAULT_USER_DATA,
  legacyExists: fs.existsSync(LEGACY_DIR),
}));
const BASE_USER_DATA = app.getPath('userData');

function readRegistry() {
  return P.readRegistry(APP_DATA);
}
// The profile object for a slug (safe on a corrupt/missing registry).
function profileFor(slug) {
  return P.findProfile(readRegistry(), slug) || P.defaultProfile();
}
function isDefaultSlug(slug) {
  return !slug || slug === P.DEFAULT_SLUG;
}
// Display name for a profile. Default: its registry name if set, else "iCinny".
function profileName(slug) {
  const p = profileFor(slug);
  if (p && p.name) return p.name;
  return isDefaultSlug(slug) ? APP_NAME : slug;
}
// Is there more than one profile (default + at least one named)? Governs
// whether the window title and notifications get a profile tag.
function multiProfile() {
  try {
    return readRegistry().some((p) => p.slug !== P.DEFAULT_SLUG);
  } catch {
    return false;
  }
}
// Window base title: a lone default profile → "iCinny"; otherwise
// "iCinny — <Name>".
function windowBaseTitle(slug) {
  if (isDefaultSlug(slug) && !multiProfile()) return APP_NAME;
  return `${APP_NAME} — ${profileName(slug)}`;
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      allowServiceWorkers: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
]);

// Keep the sync loop alive while the window is hidden/backgrounded — the
// desktop-app disconnects we are escaping were background throttling.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// One single-instance lock for the whole app (all profiles share the process).
if (!SELFTEST && !app.requestSingleInstanceLock()) {
  app.quit();
}

function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const candidate = path.normalize(path.join(WEB_ROOT, clean));
  if (!candidate.startsWith(WEB_ROOT + path.sep)) return null; // path traversal guard (no sibling-prefix escape)
  try {
    if (clean && fs.statSync(candidate).isFile()) return candidate;
  } catch {}
  return null;
}

// --- Per-session setup -----------------------------------------------------
// Everything that used to live on the default session is installed on EVERY
// profile session here, so named profiles behave identically to the default
// one (protocol, permissions, downloads).
const configuredSessions = new WeakSet();
function setupSession(ses) {
  if (!ses || configuredSessions.has(ses)) return;
  configuredSessions.add(ses);

  // cinny://app → the bundled web build (SPA fallback to index.html).
  ses.protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== HOST) return new Response('Not found', { status: 404 });
    const file = resolveFile(url.pathname) || path.join(WEB_ROOT, 'index.html');
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    if (file.endsWith('.js') || file.endsWith('.mjs')) headers.set('Content-Type', 'text/javascript');
    if (file.endsWith('.json')) headers.set('Content-Type', 'application/json');
    if (file.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm');
    if (path.basename(file) === 'sw.js') headers.set('Service-Worker-Allowed', '/');
    return new Response(res.body, { status: res.status, headers });
  });

  // Only our own origin may use notifications/media/clipboard/fullscreen.
  const allowed = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
  ses.setPermissionRequestHandler((wc, permission, cb) => {
    cb(wc.getURL().startsWith(ORIGIN) && allowed.has(permission));
  });

  // Real "Save As" for downloads (the thing broken in Cinny Desktop). Target
  // the window that initiated the download when we can find it.
  ses.on('will-download', (_event, item, webContents) => {
    const owner = BrowserWindow.fromWebContents(webContents) || frontWindow();
    const target = dialog.showSaveDialogSync(owner || undefined, {
      defaultPath: path.join(app.getPath('downloads'), item.getFilename()),
    });
    if (target) item.setSavePath(target);
    else item.cancel();
  });
}

// --- Windows (one per profile) ---------------------------------------------
const windows = new Map(); // slug -> BrowserWindow
const wcToSlug = new Map(); // webContents.id -> slug
let lastUsedSlug = null; // Windows: the profile window focused most recently
// Windows: set when the app is really quitting (Quit, shutdown, sign-out), so
// the X-hides-the-window close handler lets windows close.
const quitState = W.createQuitState();

function slugForWebContents(wc) {
  return wc ? (wcToSlug.get(wc.id) || null) : null;
}
// The profile window currently focused, or any open one as a fallback.
function frontWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && wcToSlug.has(focused.webContents.id)) return focused;
  if (IS_WIN) {
    // Windows: the last-used window, even when hidden in the tray.
    const last = lastUsedSlug && windows.get(lastUsedSlug);
    if (last && !last.isDestroyed()) return last;
  }
  for (const w of windows.values()) if (w && !w.isDestroyed()) return w;
  return null;
}

// Coloured dot per profile colour, used in notification titles.
const COLOR_DOT = { blue: '🔵', red: '🔴', green: '🟢', purple: '🟣', orange: '🟠', graphite: '⚫' };

// The profile's coloured iCinny PNG as a 128px data URL, for the notification
// picture. Returns null if the icon is missing (notifications then show no
// custom picture). build/profile-icons/*.png is kept for exactly this.
function iconDataUrl(color) {
  const file = path.join(PROFILE_ICON_DIR, `${P.sanitizeColor(color)}.png`);
  try {
    if (fs.existsSync(file)) {
      const img = nativeImage.createFromPath(file);
      if (!img.isEmpty()) return img.resize({ width: 128, height: 128 }).toDataURL();
    }
  } catch {}
  return null;
}

// --- Per-window header bar + notification tag ------------------------------
function applyProfileBar(win, slug) {
  if (!win || win.isDestroyed()) return;
  const color = (profileFor(slug) || {}).color || P.DEFAULT_COLOR;
  const opts = IS_WIN ? { platform: 'win32' } : undefined;
  win.webContents.executeJavaScript(profileBar.barScript(color, profileName(slug), opts), true).catch(() => {});
}

// Tag notifications (coloured dot + name prefix, coloured icon) once there is
// more than one profile; a lone default profile keeps plain notifications.
function notificationTag(slug) {
  if (isDefaultSlug(slug) && !multiProfile()) return null;
  const color = (profileFor(slug) || {}).color || P.DEFAULT_COLOR;
  return {
    prefix: `${COLOR_DOT[color] || COLOR_DOT.blue} ${profileName(slug)} · `,
    icon: iconDataUrl(color),
  };
}

function applyNotificationTag(win, slug) {
  if (!win || win.isDestroyed()) return;
  const tag = notificationTag(slug);
  const js = `(() => {
    window.__icinnyNotifyTag = ${JSON.stringify(tag)};
    if (window.__icinnyNotifyWrapped) return;
    const Native = window.Notification;
    if (!Native) return;
    function Wrapped(title, options) {
      const tag = window.__icinnyNotifyTag;
      if (!tag) return new Native(title, options);
      const t = typeof title === 'string' && title.indexOf(tag.prefix) !== 0 ? tag.prefix + title : title;
      const o = Object.assign({}, options || {});
      if (tag.icon) o.icon = tag.icon;
      return new Native(t, o);
    }
    Wrapped.prototype = Native.prototype;
    Object.defineProperty(Wrapped, 'permission', { get() { return Native.permission; } });
    Wrapped.requestPermission = (...a) => Native.requestPermission(...a);
    try { window.Notification = Wrapped; } catch (e) {}
    window.__icinnyNotifyWrapped = true;
  })();`;
  win.webContents.executeJavaScript(js, true).catch(() => {});
}

// Create (or focus) a profile's window in THIS process.
function openProfileWindow(slug) {
  const existing = windows.get(slug);
  if (existing && !existing.isDestroyed()) {
    if (IS_WIN && existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return existing;
  }

  const partition = P.partitionFor(slug);
  const ses = partition ? session.fromPartition(partition) : session.defaultSession;
  setupSession(ses);

  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 480,
    minHeight: 500,
    title: windowBaseTitle(slug),
    show: !SELFTEST && process.env.CINNY_UPDATE_TEST !== '1',
    backgroundColor: '#1a1a1a',
    // The native title bar is replaced by a profile-coloured header bar drawn
    // in the page (profile-bar.js); the traffic lights stay, centred in it.
    // Windows: the OS draws minimise/maximise/close over the bar's right end
    // (titleBarOverlay); their colours follow the bar (shell:title-bar-colors).
    titleBarStyle: 'hidden',
    ...(IS_WIN
      ? { titleBarOverlay: { color: '#1a1a1a', symbolColor: '#ffffff', height: profileBar.BAR_HEIGHT } }
      : { trafficLightPosition: { x: 12, y: 7 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: false,
      session: ses,
    },
  });

  windows.set(slug, win);
  wcToSlug.set(win.webContents.id, slug);

  // Cinny sets document.title to "Cinny…"; show the app/profile name instead.
  win.on('page-title-updated', (e, title) => {
    e.preventDefault();
    if (isDefaultSlug(slug) && !multiProfile()) {
      win.setTitle(String(title || APP_NAME).replace(/Cinny/g, APP_NAME));
    } else {
      win.setTitle(`${APP_NAME} — ${profileName(slug)}`);
    }
  });

  // Per-window notification tag + header bar; re-applied on each load.
  win.webContents.on('dom-ready', () => applyNotificationTag(win, slug));
  win.webContents.on('dom-ready', () => applyProfileBar(win, slug));
  // Unread rooms stand out in the room list (unread-style.js); every platform.
  win.webContents.on('dom-ready', () => win.webContents.insertCSS(unreadStyle.CSS).catch(() => {}));
  // Right-click menu (Copy/Paste, links, images, spelling) wherever Cinny
  // doesn't show its own message menu (context-menu.js).
  contextMenu.attach(win.webContents, { Menu, clipboard, shell, BrowserWindow });

  // External links → default browser, never a new Electron window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(ORIGIN)) return { action: 'allow' };
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) {
      e.preventDefault();
      if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    }
  });

  win.loadURL(`${ORIGIN}/`);

  // Closing a profile window closes just that window (no app-wide hide): the
  // process stays alive for the other profiles. The badge drops this window's
  // contribution.
  // Capture the id now: after 'closed' the window and its webContents are
  // destroyed and reading win.webContents throws.
  const wcId = win.webContents.id;
  win.on('closed', () => {
    badgeCounts.delete(wcId);
    editableFocus.delete(wcId);
    refreshBadge();
    wcToSlug.delete(wcId);
    if (windows.get(slug) === win) windows.delete(slug);
  });

  if (IS_WIN) setupWindowsWindow(win, slug);
  setupNavigation(win);

  return win;
}

// --- Back / forward (per window; rules in nav-history.js) --------------------
// Each profile window has its own webContents history (Cinny's router pushes
// an entry per room/DM/page). Navigation is history-only and never leaves
// cinny://app.
const editableFocus = new Map(); // webContents.id -> focus is in an editable element

function historyOf(wc) {
  const h = wc.navigationHistory;
  const urls = [];
  const n = h.length();
  for (let i = 0; i < n; i++) {
    const entry = h.getEntryAtIndex(i);
    urls.push(entry ? entry.url : '');
  }
  return { urls, active: h.getActiveIndex() };
}

function navigateWindow(win, dir) {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  const { urls, active } = historyOf(wc);
  const t = NAV.targetIndex(urls, active, dir);
  if (t >= 0) wc.navigationHistory.goToIndex(t);
}

function pushNavState(win) {
  if (!win || win.isDestroyed()) return;
  const { urls, active } = historyOf(win.webContents);
  win.webContents.send('nav:state', NAV.navState(urls, active));
}

// The focused profile window (menu items act on it; no-op for other windows).
function navigateFocused(dir) {
  const w = BrowserWindow.getFocusedWindow();
  if (w && wcToSlug.has(w.webContents.id)) navigateWindow(w, dir);
}

function setupNavigation(win) {
  const wc = win.webContents;
  const wcId = wc.id;
  const src = NAV.inputSources(process.platform);
  const push = () => pushNavState(win);
  wc.on('did-navigate', push);
  wc.on('did-navigate-in-page', push);
  wc.on('dom-ready', () => {
    wc.executeJavaScript(NAV.pageScript(process.platform), true).catch(() => {});
    push();
  });
  // macOS trackpad (only with the "Swipe between pages" three-finger setting).
  if (src.swipe) {
    win.on('swipe', (_e, direction) => {
      const dir = NAV.swipeAction(direction);
      if (dir) navigateWindow(win, dir);
    });
  }
  // Windows/Linux mouse back/forward buttons (macOS: the page listener).
  if (src.appCommand) {
    win.on('app-command', (e, cmd) => {
      const dir = NAV.appCommandAction(cmd);
      if (!dir) return;
      e.preventDefault();
      navigateWindow(win, dir);
    });
  }
  // Windows/Linux keys: the menu bar is hidden and its Back/Forward
  // accelerators are display-only, so this is the single key handler.
  if (src.beforeInput) {
    wc.on('before-input-event', (e, input) => {
      const dir = NAV.keyAction(input, { platform: process.platform, editableFocused: !!editableFocus.get(wcId) });
      if (!dir) return;
      e.preventDefault();
      navigateWindow(win, dir);
    });
  }
}

function setupNavigationIpc() {
  ipcMain.on('nav:go', (e, dir) => {
    if (dir !== 'back' && dir !== 'forward') return;
    const win = senderWindow(e);
    if (win) navigateWindow(win, dir);
  });
  ipcMain.on('nav:editable', (e, on) => {
    if (!senderWindow(e)) return;
    editableFocus.set(e.sender.id, on === true);
  });
}

// --- Dock badge (sum across windows) ---------------------------------------
const badgeCounts = new Map(); // webContents.id -> count (>0 number, -1 dot, 0 none)
let lastBadge = null;

function refreshBadge() {
  if (IS_WIN) updateTray(); // tooltip shows the exact total, so before the early return
  let total = 0;
  let anyDot = false;
  for (const c of badgeCounts.values()) {
    if (c > 0) total += c;
    else if (c < 0) anyDot = true;
  }
  const text = total > 0 ? (total > 99 ? '99+' : String(total)) : anyDot ? '•' : '';
  if (text === lastBadge) return;
  lastBadge = text;
  if (process.platform === 'darwin') {
    if (app.dock) app.dock.setBadge(text);
  } else {
    app.setBadgeCount(total > 0 ? total : 0);
  }
}

function setupBadge() {
  ipcMain.on('badge', (e, { count }) => {
    if (!wcToSlug.has(e.sender.id)) return; // only our profile windows
    const prev = badgeCounts.get(e.sender.id) || 0;
    badgeCounts.set(e.sender.id, Number(count) || 0);
    if (IS_WIN) windowBadge(e.sender, prev, badgeCounts.get(e.sender.id));
    refreshBadge();
  });
}

// --- Windows: taskbar, tray, caption buttons, close-to-tray ------------------
let tray = null;

function winIcon(name) {
  const img = nativeImage.createFromPath(path.join(WIN_ICON_DIR, `${name}.png`));
  return img.isEmpty() ? null : img;
}

function showWindow(w) {
  if (!w || w.isDestroyed()) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

// Per-window taskbar overlay (app.setBadgeCount does nothing on Windows), and
// a taskbar flash when that window's count goes up while it isn't focused.
function windowBadge(wc, prev, next) {
  const win = BrowserWindow.fromWebContents(wc);
  if (!win || win.isDestroyed()) return;
  const name = W.badgeName(next);
  win.setOverlayIcon(name ? winIcon(name) : null, W.badgeDescription(next));
  if (W.shouldFlash(prev, next, win.isFocused())) win.flashFrame(true);
}

function isProfileVisible(slug) {
  const w = windows.get(slug);
  return !!w && !w.isDestroyed() && w.isVisible();
}

function trayMenu() {
  return Menu.buildFromTemplate(W.trayMenuTemplate({
    profileWindowItems: () => profileWindowItems(isProfileVisible),
    editProfiles: () => editFrontProfile(),
    checkForUpdates: () => updater.check({ manual: true }),
    openAtLogin: app.getLoginItemSettings().openAtLogin,
    setOpenAtLogin: (on) => {
      app.setLoginItemSettings({ openAtLogin: on });
      updateTray();
    },
    quit: () => app.quit(),
  }));
}

function updateTray() {
  if (!tray || tray.isDestroyed()) return;
  const st = W.trayState(badgeCounts.values());
  tray.setToolTip(st.tooltip);
  const img = winIcon(st.unread ? 'tray-unread' : 'tray');
  if (img) tray.setImage(img);
  tray.setContextMenu(trayMenu());
}

function createTray() {
  tray = new Tray(winIcon('tray') || nativeImage.createEmpty());
  tray.on('click', () => {
    const w = frontWindow();
    if (w) showWindow(w);
    else openProfileWindow(P.DEFAULT_SLUG);
  });
  updateTray();
}

// Ctrl+`: the next visible profile window.
function cycleWindows() {
  const order = [];
  for (const [slug, w] of windows.entries()) if (w && !w.isDestroyed() && w.isVisible()) order.push(slug);
  const focused = BrowserWindow.getFocusedWindow();
  const current = focused ? slugForWebContents(focused.webContents) : null;
  const next = W.nextInCycle(order, current);
  if (next) showWindow(windows.get(next));
}

function hideFocusedWindow() {
  const w = BrowserWindow.getFocusedWindow();
  if (w && wcToSlug.has(w.webContents.id)) w.hide();
  else if (w) w.close();
}

// Shutdown / sign-out: never block it. before-quit is not emitted then on
// Windows, so remember the open windows here too.
function markQuitting(reason) {
  if (quitState.quitting) return;
  quitState.markQuitting(reason);
  app.isQuitting = true;
  if (reason !== 'before-quit') persistOpenWindows();
}

function setupWindowsWindow(win, slug) {
  win.on('focus', () => {
    lastUsedSlug = slug;
    win.flashFrame(false);
  });
  // X hides the window (notifications keep arriving); really closing only
  // happens while quitting.
  win.on('close', (e) => {
    if (W.closeAction({ platform: process.platform, quitting: quitState.quitting }) === 'hide') {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('show', rebuildMenu); // menu + tray ticks follow visibility
  win.on('hide', rebuildMenu);
  win.on('closed', rebuildMenu);
  win.on('query-session-end', () => markQuitting('session-end'));
  win.on('session-end', () => markQuitting('session-end'));
  // A notification click shows the window first (it may be hidden in the
  // tray); the page then opens the room.
  win.webContents.on('dom-ready', () => {
    win.webContents.executeJavaScript(W.notifyShowScript(), true).catch(() => {});
  });
  // Keyboard shortcuts, also when the (hidden) menu bar doesn't see them.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !input.control || input.alt || input.meta) return;
    const key = String(input.key || '').toLowerCase();
    if (key === 'q') { e.preventDefault(); app.quit(); }
    else if (key === 'w') { e.preventDefault(); win.hide(); }
    else if (input.code === 'Backquote') { e.preventDefault(); cycleWindows(); }
  });
}

// Requests from a profile window's page (via preload). Each one must come from
// that window's own webContents.
function senderWindow(e) {
  const slug = slugForWebContents(e.sender);
  const win = slug ? windows.get(slug) : null;
  return W.senderIsWindow(e.sender, win) ? win : null;
}

function setupWindowsIpc() {
  ipcMain.on('shell:title-bar-colors', (e, tint) => {
    const win = senderWindow(e);
    const colors = W.overlayColors(tint);
    if (win && colors) win.setTitleBarOverlay(colors);
  });
  ipcMain.on('shell:popup-menu', (e, pos) => {
    const win = senderWindow(e);
    const menu = Menu.getApplicationMenu();
    if (!win || !menu) return;
    const x = Number(pos && pos.x);
    const y = Number(pos && pos.y);
    const ok = Number.isFinite(x) && Number.isFinite(y);
    menu.popup(ok ? { window: win, x: Math.round(x), y: Math.round(y) } : { window: win });
  });
  ipcMain.on('shell:show-window', (e) => {
    showWindow(senderWindow(e));
  });
}

// --- OAuth (next-gen auth / MAS) -------------------------------------------
// One flow + token store per profile (inside oauth.js), resolved from the
// sender window. Named profiles store under <userData>/oauth/<slug>/; the
// default profile keeps the legacy location.
let oauthCtl = null;
function setupOAuth() {
  oauthCtl = oauth.registerOAuthIpc({
    getProfileWindows: () => windows,
    slugForSender: slugForWebContents,
    baseUserDataDir: BASE_USER_DATA,
  });
}

// --- Profile editor window (New / Edit) ------------------------------------
let editorWin = null;
function openProfileEditor(mode, slug) {
  if (editorWin && !editorWin.isDestroyed()) { editorWin.focus(); return; }
  let parent = frontWindow();
  // Windows: a window hidden in the tray can't host a modal editor.
  if (IS_WIN && parent && !parent.isVisible()) parent = null;
  editorWin = new BrowserWindow({
    width: 420,
    height: 460,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: parent || undefined,
    modal: !!parent,
    title: mode === 'new' ? 'New Profile' : 'Edit Profile',
    backgroundColor: '#1f1f22',
    webPreferences: {
      preload: path.join(__dirname, 'profile-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  editorWin.setMenuBarVisibility(false);
  contextMenu.attach(editorWin.webContents, { Menu, clipboard, shell, BrowserWindow });
  editorWin.loadFile(path.join(__dirname, 'ui', 'profile-editor.html'));
  editorWin.on('closed', () => { editorWin = null; });

  editorWin.editTargetSlug = mode === 'edit' ? (slug || P.DEFAULT_SLUG) : null;

  editorWin.webContents.on('did-finish-load', () => {
    const target = editorWin.editTargetSlug;
    const existing = mode === 'edit' ? profileFor(target) : null;
    editorWin.webContents.send('editor:init', {
      mode,
      colors: P.COLORS,
      slug: target || '',
      name: existing ? existing.name : '',
      color: existing ? existing.color : P.DEFAULT_COLOR,
      openAtLaunch: existing ? !!existing.openAtLaunch : false,
      isDefault: mode === 'edit' ? isDefaultSlug(target) : false,
    });
  });
}

// IPC from the editor window (validated here; the editor has no privileges).
function setupProfileIpc() {
  ipcMain.handle('profile:save', (_e, payload) => {
    if (!editorWin || editorWin.isDestroyed() || _e.sender !== editorWin.webContents) {
      return { ok: false, error: 'Not allowed.' };
    }
    const data = payload && typeof payload === 'object' ? payload : {};
    const name = P.sanitizeName(data.name, '');
    const color = P.sanitizeColor(data.color);
    const openAtLaunch = data.openAtLaunch === true;
    const reg = readRegistry();

    if (data.mode === 'edit') {
      const target = editorWin.editTargetSlug || P.DEFAULT_SLUG;
      const def = isDefaultSlug(target);
      const idx = reg.findIndex((p) => p.slug === target);
      const entry = {
        slug: target,
        name: name || (def ? P.DEFAULT_NAME : target),
        color,
        openAtLaunch: def ? false : openAtLaunch,
      };
      if (idx >= 0) reg[idx] = entry; else reg.push(entry);
      P.writeRegistry(APP_DATA, reg);
      // Apply live to that profile's window (if open).
      const win = windows.get(target);
      if (win && !win.isDestroyed()) {
        applyProfileBar(win, target);
        applyNotificationTag(win, target);
        win.setTitle(windowBaseTitle(target));
      }
      rebuildMenu();
      updateAboutPanel();
      return { ok: true };
    }

    // New named profile.
    if (!name) return { ok: false, error: 'Please enter a name.' };
    const taken = reg.filter((p) => p.slug !== P.DEFAULT_SLUG).map((p) => p.slug);
    const slug = P.slugFromName(name, taken);
    reg.push({ slug, name, color, openAtLaunch });
    P.writeRegistry(APP_DATA, reg);
    rebuildMenu();
    // Once a second profile exists, the default window's title/notifications
    // gain their tag — refresh the default window if it is open.
    const defWin = windows.get(P.DEFAULT_SLUG);
    if (defWin && !defWin.isDestroyed()) {
      defWin.setTitle(windowBaseTitle(P.DEFAULT_SLUG));
      applyNotificationTag(defWin, P.DEFAULT_SLUG);
    }
    openProfileWindow(slug);
    return { ok: true, slug };
  });

  ipcMain.on('profile:close', (e) => {
    if (!editorWin || e.sender !== editorWin.webContents) return;
    if (editorWin && !editorWin.isDestroyed()) editorWin.close();
  });
}

// --- Delete profile --------------------------------------------------------
function deleteProfileFlow(slug) {
  const reg = readRegistry();
  const p = P.findProfile(reg, slug);
  if (!p || slug === P.DEFAULT_SLUG) return;

  const choice = dialog.showMessageBoxSync(frontWindow() || undefined, {
    type: 'warning',
    buttons: ['Delete', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: `Delete the profile “${p.name}”?`,
    detail: `This removes its data on this ${IS_WIN ? 'PC' : 'Mac'} and signs that account out here. You can add the account again later. This can’t be undone.`,
  });
  if (choice !== 0) return;

  // Close its window (on Windows close() would only hide it).
  const win = windows.get(slug);
  if (win && !win.isDestroyed()) {
    if (IS_WIN) win.destroy();
    else win.close();
  }
  windows.delete(slug);

  // Clear its partition storage, then its on-disk oauth dir.
  const partition = P.partitionFor(slug);
  const finish = () => {
    // Remove the profile's oauth dir and drop its in-memory OAuth flow.
    try {
      const dir = oauth.oauthDirFor(slug, BASE_USER_DATA);
      if (dir && dir !== BASE_USER_DATA && dir.startsWith(path.join(BASE_USER_DATA, 'oauth') + path.sep)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {}
    if (oauthCtl && oauthCtl.clearProfile) oauthCtl.clearProfile(slug);
    const next = reg.filter((x) => x.slug !== slug);
    P.writeRegistry(APP_DATA, next);
    rebuildMenu();
  };
  if (partition) {
    const ses = session.fromPartition(partition);
    Promise.resolve(ses.clearStorageData()).catch(() => {}).then(finish);
  } else {
    finish();
  }
}

// --- Menu ------------------------------------------------------------------
function aboutCredits() {
  return 'iCinny: the Cinny web client (cinny.in) in an Electron shell';
}
function updateAboutPanel() {
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: `${updater.BUILD.version} (build ${updater.BUILD.build})`,
    credits: aboutCredits(),
  });
}

// One checkbox per profile (click shows/focuses its window). isChecked(slug)
// decides the tick: open (macOS Profiles menu) or visible (Windows).
function profileWindowItems(isChecked) {
  const reg = readRegistry();
  const items = [];
  for (const p of reg) {
    const label = p.slug === P.DEFAULT_SLUG ? (p.name || APP_NAME) : p.name;
    items.push({
      label,
      type: 'checkbox',
      checked: isChecked(p.slug),
      click: () => openProfileWindow(p.slug),
    });
  }
  return items;
}

function isProfileOpen(slug) {
  return windows.has(slug) && !windows.get(slug).isDestroyed();
}

function editFrontProfile() {
  const w = frontWindow();
  const slug = w ? slugForWebContents(w.webContents) : P.DEFAULT_SLUG;
  openProfileEditor('edit', slug || P.DEFAULT_SLUG);
}

function deleteProfileItem() {
  const deletable = readRegistry().filter((p) => p.slug !== P.DEFAULT_SLUG);
  if (!deletable.length) return null;
  return {
    label: 'Delete Profile',
    submenu: deletable.map((p) => ({ label: `${p.name}…`, click: () => deleteProfileFlow(p.slug) })),
  };
}

function profilesMenu() {
  const items = profileWindowItems(isProfileOpen);
  items.push({ type: 'separator' });
  items.push({ label: 'New Profile…', click: () => openProfileEditor('new') });
  items.push({
    label: 'Edit This Profile…',
    click: () => editFrontProfile(),
  });

  const del = deleteProfileItem();
  if (del) items.push(del);
  return { label: 'Profiles', submenu: items };
}

// Windows has no app-wide About panel; a plain dialog instead.
function showAboutDialog() {
  dialog.showMessageBox(frontWindow() || undefined, {
    type: 'info',
    title: `About ${APP_NAME}`,
    message: `${APP_NAME} ${updater.BUILD.version} (build ${updater.BUILD.build})`,
    detail: `${aboutCredits()}\nElectron ${process.versions.electron}`,
  });
}

function buildMenuTemplate() {
  return W.menuTemplate(process.platform, {
    appName: app.name,
    checkForUpdates: () => updater.check({ manual: true }),
    profilesMenu,
    // Windows only:
    about: showAboutDialog,
    newProfile: () => openProfileEditor('new'),
    editProfile: editFrontProfile,
    deleteProfileItem,
    closeWindow: hideFocusedWindow,
    quit: () => app.quit(),
    cycleWindows,
    navigate: navigateFocused,
    profileWindowItems: () => profileWindowItems(isProfileVisible),
  });
}

function rebuildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate()));
  if (IS_WIN) updateTray();
}

// --- Which profile windows to open on launch -------------------------------
// Open the default profile, every profile marked openAtLaunch, AND (for an
// update relaunch) whatever windows were open when we quit — the union, so a
// relaunch restores the previous windows in addition to the open-automatically
// ones. The persisted list is cleared implicitly: it is overwritten on the
// next quit with whatever is actually open then.
function slugsToOpenAtLaunch() {
  const reg = readRegistry();
  const valid = new Set(reg.map((p) => p.slug));
  const persisted = P.readOpenSlugs(APP_DATA).filter((s) => valid.has(s));
  const autoOpen = reg.filter((p) => p.slug !== P.DEFAULT_SLUG && p.openAtLaunch).map((p) => p.slug);
  // Union, default first, de-duplicated, order stable.
  const set = new Set([P.DEFAULT_SLUG, ...persisted, ...autoOpen]);
  return Array.from(set);
}

// Persist the set of currently-open profile windows (for an update relaunch).
function persistOpenWindows() {
  const open = [];
  for (const [slug, w] of windows.entries()) if (w && !w.isDestroyed()) open.push(slug);
  P.writeOpenSlugs(APP_DATA, open);
}

async function selfTest() {
  // Headless check: app loads, secure context, SW registers & controls the page.
  const win = windows.get(P.DEFAULT_SLUG);
  const out = { profile: P.DEFAULT_SLUG };
  try {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    await new Promise((r) => setTimeout(r, 4000));
    const js = `(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await navigator.serviceWorker.ready;
      await new Promise(r => setTimeout(r, 1500));
      return {
        href: location.href,
        title: document.title,
        secure: window.isSecureContext,
        subtle: !!(crypto && crypto.subtle),
        swRegistered: !!reg,
        swScope: reg && reg.scope,
        swControlling: !!navigator.serviceWorker.controller,
        hasRoot: !!document.getElementById('root') && document.getElementById('root').children.length > 0,
        indexedDB: !!window.indexedDB,
        badgeBridge: typeof (window.cinnyShell && window.cinnyShell.setBadge) === 'function',
        ua: navigator.userAgent
      };
    })()`;
    Object.assign(out, await win.webContents.executeJavaScript(js, true));
    if (!out.swControlling) {
      win.webContents.reload();
      await new Promise((r) => win.webContents.once('did-finish-load', r));
      await new Promise((r) => setTimeout(r, 2500));
      out.swControllingAfterReload = await win.webContents.executeJavaScript('!!navigator.serviceWorker.controller', true);
    }
    out.homeserver = await win.webContents.executeJavaScript(
      `fetch('https://matrix-client.matrix.org/_matrix/client/versions').then(r => r.status).catch(e => 'ERR ' + e.message)`, true);
    out.config = await win.webContents.executeJavaScript(
      `fetch('/config.json').then(r => r.json()).then(c => ({homeserverList: c.homeserverList, defaultHomeserver: c.defaultHomeserver})).catch(e => 'ERR ' + e.message)`, true);
  } catch (e) {
    out.error = String(e && e.stack || e);
  }
  console.log('SELFTEST_RESULT ' + JSON.stringify(out));
  app.exit(0);
}

app.whenReady().then(() => {
  // Configure the default session before the first window loads.
  setupSession(session.defaultSession);
  setupBadge();
  setupProfileIpc();
  setupOAuth();
  setupNavigationIpc();
  rebuildMenu();
  updateAboutPanel();
  if (IS_WIN) {
    setupWindowsIpc();
    powerMonitor.on('shutdown', () => markQuitting('shutdown'));
  }

  if (SELFTEST) {
    openProfileWindow(P.DEFAULT_SLUG);
    selfTest();
    return;
  }

  for (const slug of slugsToOpenAtLaunch()) openProfileWindow(slug);
  if (IS_WIN) createTray();
  // Single updater for the one process.
  updater.start(() => frontWindow(), { appData: APP_DATA });
});

app.on('second-instance', () => {
  const w = frontWindow();
  if (IS_WIN) {
    // Windows: bring back the window even if it is hidden in the tray.
    if (w) showWindow(w);
    else openProfileWindow(P.DEFAULT_SLUG);
    return;
  }
  if (w) { w.show(); w.focus(); }
});

app.on('activate', () => {
  const w = frontWindow();
  if (w) { w.show(); w.focus(); }
  else openProfileWindow(P.DEFAULT_SLUG);
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (IS_WIN) markQuitting('before-quit');
  // Remember which profile windows were open so an update relaunch restores them.
  persistOpenWindows();
  updater.installOnQuit({ appData: APP_DATA });
});

app.on('window-all-closed', () => {
  // macOS convention: the app stays alive in the Dock when all windows close;
  // clicking the Dock icon (activate) reopens the default profile window.
  // Windows: the app stays in the tray (X only hides), unless it is quitting.
  // Other platforms quit.
  if (W.quitWhenAllClosed(process.platform) || (IS_WIN && quitState.quitting)) app.quit();
});
