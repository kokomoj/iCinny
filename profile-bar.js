'use strict';
// A thin header bar in the profile's colour, so side-by-side copies are easy to
// tell apart. The native title bar is hidden (traffic lights stay); this bar
// takes its place as the window's drag area and shows the profile name.
// The colour is muted: a light tint on light themes, a deep tint on dark ones.
// It also carries the ← → (back/forward) buttons; their enabled state comes
// from the shell per window (main.js → preload cinnyShell.nav.onState).

const BAR_HEIGHT = 28;

// Strong colour per profile colour (matches the Dock icons in build/profile-icons).
const COLOR_HEX = {
  blue: '#1F6FF0',
  red: '#E0303C',
  green: '#1FA85A',
  purple: '#7A3AD8',
  orange: '#F07A1F',
  graphite: '#5A6372',
};

function hexFor(color) {
  return COLOR_HEX[color] || COLOR_HEX.blue;
}

// Windows: the caption buttons (minimise/maximise/close, drawn by the OS via
// titleBarOverlay) sit over the bar's right end, so the bar keeps clear of them.
const WIN_CAPTION_WIDTH = 140;

// Left edge of the ← → group. macOS: right of the traffic lights (x=12, three
// 14px buttons 6px apart → they end at 64px). Windows: right of the ☰ button
// (4px + 32px).
const NAV_LEFT = { darwin: 76, win32: 40 };
const NAV_BUTTON_WIDTH = 26;

// Chevrons drawn in the text colour, so they follow the bar's light/dark tint.
const chevron = (d) =>
  `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}" fill="none" ` +
  'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_BACK = chevron('M10 3.5 5.5 8l4.5 4.5');
const ICON_FORWARD = chevron('M6 3.5 10.5 8 6 12.5');

// Extra page code for Windows, spliced into the script. Empty strings on macOS.
function platformParts(opts) {
  if (!opts || opts.platform !== 'win32') {
    return { css: '', create: '', paint: '', navLeft: NAV_LEFT.darwin };
  }
  const padLeft = NAV_LEFT.win32 + 2 * NAV_BUTTON_WIDTH + 8;
  const css =
    "'#icinny-profile-bar{padding-left:" + padLeft + 'px;padding-right:' + WIN_CAPTION_WIDTH + "px}' +\n" +
    "        '#icinny-menu-button{position:absolute;left:4px;top:2px;width:32px;height:24px;padding:0;border:0;border-radius:4px;' +\n" +
    "        'background:transparent;color:inherit;font:16px/24px system-ui,sans-serif;cursor:default;-webkit-app-region:no-drag}' +\n" +
    "        '#icinny-menu-button:hover{background:rgba(127,127,127,.22)}' +\n        ";
  // ☰ opens the app menu (frameless windows have no menu bar on Windows).
  const create = `
      const menuBtn = document.createElement('button');
      menuBtn.id = 'icinny-menu-button';
      menuBtn.type = 'button';
      menuBtn.title = 'Menu';
      menuBtn.setAttribute('aria-label', 'Menu');
      menuBtn.textContent = '\\u2630';
      menuBtn.addEventListener('click', () => {
        const r = menuBtn.getBoundingClientRect();
        if (window.cinnyShell && window.cinnyShell.popupMenu) window.cinnyShell.popupMenu(Math.round(r.left), Math.round(r.bottom));
      });
      bar.appendChild(menuBtn);`;
  // Tell the shell the bar colour so the caption buttons match it.
  const paint = `
      const tint = rgb(mix(bg, c, dark ? 0.32 : 0.2));
      if (window.__icinnyOverlayTint !== tint && window.cinnyShell && window.cinnyShell.setTitleBarColors) {
        window.__icinnyOverlayTint = tint;
        window.cinnyShell.setTitleBarColors(tint);
      }`;
  return { css, create, paint, navLeft: NAV_LEFT.win32 };
}

// Returns JS (run in the page) that creates or updates the bar.
// opts.platform === 'win32' adds the Windows parts (☰ button, caption-button
// padding, overlay colour reports); without it the script is the Mac one.
function barScript(color, label, opts) {
  const w = platformParts(opts);
  const cfg = JSON.stringify({
    hex: hexFor(color),
    label: String(label || ''),
    h: BAR_HEIGHT,
    iconBack: ICON_BACK,
    iconForward: ICON_FORWARD,
  });
  return `(() => {
    const cfg = ${cfg};
    const parse = (c) => { const m = String(c).match(/[\\d.]+/g); return m ? m.slice(0, 3).map(Number) : [26, 26, 26]; };
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const mix = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));
    const rgb = (a) => 'rgb(' + a.join(',') + ')';
    // The colour Cinny actually paints just under the bar (themes set it on an
    // inner element, not on body), found by walking up from that point.
    function pageBg() {
      const opaque = (c) => c && c !== 'transparent' && !/rgba\\([^)]*,\\s*0\\)$/.test(c);
      let el = document.elementFromPoint(8, cfg.h + 8);
      while (el && el !== document.documentElement) {
        if (el.id !== 'icinny-profile-bar') {
          const c = getComputedStyle(el).backgroundColor;
          if (opaque(c)) return parse(c);
        }
        el = el.parentElement;
      }
      const c = getComputedStyle(document.body).backgroundColor;
      if (opaque(c)) return parse(c);
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? [26, 26, 26] : [255, 255, 255];
    }
    function paint() {
      const bar = document.getElementById('icinny-profile-bar');
      if (!bar) return;
      const bg = pageBg();
      const dark = (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]) < 128;
      const c = hex(cfg.hex);
      bar.style.background = rgb(mix(bg, c, dark ? 0.32 : 0.2));
      bar.style.borderBottom = '1px solid ' + rgb(mix(bg, c, dark ? 0.55 : 0.4));
      bar.style.color = dark ? 'rgba(255,255,255,0.88)' : 'rgba(0,0,0,0.75)';${w.paint}
    }
    // Back/forward: greyed out until the shell reports where this window can go.
    function setNav(s) {
      const st = s || {};
      [['icinny-nav-back', !!st.back], ['icinny-nav-forward', !!st.forward]].forEach(([id, on]) => {
        const b = document.getElementById(id);
        if (!b) return;
        b.disabled = !on;
        b.setAttribute('aria-disabled', on ? 'false' : 'true');
      });
    }
    let bar = document.getElementById('icinny-profile-bar');
    if (!bar) {
      const st = document.createElement('style');
      st.id = 'icinny-profile-bar-style';
      st.textContent =
        '#icinny-profile-bar{position:fixed;top:0;left:0;right:0;height:' + cfg.h + 'px;z-index:2147483647;' +
        '-webkit-app-region:drag;-webkit-user-select:none;user-select:none;display:flex;align-items:center;' +
        'justify-content:center;font:600 12px/1 -apple-system,system-ui,sans-serif;letter-spacing:.02em;box-sizing:border-box;' +
        'transition:background-color .3s ease}' +
        '#icinny-profile-label{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}' +
        '#icinny-nav{position:absolute;left:${w.navLeft}px;top:3px;display:flex;gap:2px}' +
        '#icinny-nav button{width:${NAV_BUTTON_WIDTH}px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;' +
        'color:inherit;display:flex;align-items:center;justify-content:center;opacity:.8;cursor:default;-webkit-app-region:no-drag}' +
        '#icinny-nav button:hover:not(:disabled){background:rgba(127,127,127,.22);opacity:1}' +
        '#icinny-nav button:active:not(:disabled){background:rgba(127,127,127,.34)}' +
        '#icinny-nav button:disabled{opacity:.3}' +
        ${w.css}'html,body{height:100%}' +
        'body{box-sizing:border-box;padding-top:' + cfg.h + 'px !important}' +
        '#root{height:100% !important}';
      document.head.appendChild(st);
      bar = document.createElement('div');
      bar.id = 'icinny-profile-bar';
      document.body.appendChild(bar);${w.create}
      const navEl = document.createElement('div');
      navEl.id = 'icinny-nav';
      [['icinny-nav-back', 'Back', 'back', cfg.iconBack], ['icinny-nav-forward', 'Forward', 'forward', cfg.iconForward]].forEach(([id, name, dir, icon]) => {
        const b = document.createElement('button');
        b.id = id;
        b.type = 'button';
        b.title = name;
        b.setAttribute('aria-label', name);
        b.innerHTML = icon;
        b.disabled = true;
        b.setAttribute('aria-disabled', 'true');
        b.addEventListener('click', () => {
          if (window.cinnyShell && window.cinnyShell.nav) window.cinnyShell.nav.go(dir);
        });
        navEl.appendChild(b);
      });
      bar.appendChild(navEl);
      const labelEl = document.createElement('span');
      labelEl.id = 'icinny-profile-label';
      bar.appendChild(labelEl);
      // Follow Cinny theme changes (light/dark/system).
      const mo = new MutationObserver(() => requestAnimationFrame(paint));
      mo.observe(document.documentElement, { attributes: true, subtree: false });
      mo.observe(document.body, { attributes: true, subtree: false });
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);
      setInterval(paint, 3000);
    }
    if (!window.__icinnyNavHooked && window.cinnyShell && window.cinnyShell.nav) {
      window.__icinnyNavHooked = true;
      window.cinnyShell.nav.onState(setNav);
    }
    { const l = document.getElementById('icinny-profile-label'); if (l) l.textContent = cfg.label; }
    paint();
  })();`;
}

module.exports = { BAR_HEIGHT, COLOR_HEX, WIN_CAPTION_WIDTH, NAV_LEFT, hexFor, barScript };
