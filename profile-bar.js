'use strict';
// A thin header bar in the profile's colour, so side-by-side copies are easy to
// tell apart. The native title bar is hidden (traffic lights stay); this bar
// takes its place as the window's drag area and shows the profile name.
// The colour is muted: a light tint on light themes, a deep tint on dark ones.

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

// Extra page code for Windows, spliced into the script. Empty strings on macOS
// so the Mac script stays exactly as it was.
function platformParts(opts) {
  if (!opts || opts.platform !== 'win32') {
    return { css: '', create: '', setLabel: 'bar.textContent = cfg.label;', paint: '' };
  }
  const css =
    "'#icinny-profile-bar{padding-left:40px;padding-right:" + WIN_CAPTION_WIDTH + "px}' +\n" +
    "        '#icinny-profile-label{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}' +\n" +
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
      bar.appendChild(menuBtn);
      const labelEl = document.createElement('span');
      labelEl.id = 'icinny-profile-label';
      bar.appendChild(labelEl);`;
  const setLabel = "{ const l = document.getElementById('icinny-profile-label'); if (l) l.textContent = cfg.label; }";
  // Tell the shell the bar colour so the caption buttons match it.
  const paint = `
      const tint = rgb(mix(bg, c, dark ? 0.32 : 0.2));
      if (window.__icinnyOverlayTint !== tint && window.cinnyShell && window.cinnyShell.setTitleBarColors) {
        window.__icinnyOverlayTint = tint;
        window.cinnyShell.setTitleBarColors(tint);
      }`;
  return { css, create, setLabel, paint };
}

// Returns JS (run in the page) that creates or updates the bar.
// opts.platform === 'win32' adds the Windows parts (☰ button, caption-button
// padding, overlay colour reports); without it the script is the Mac one.
function barScript(color, label, opts) {
  const w = platformParts(opts);
  const cfg = JSON.stringify({ hex: hexFor(color), label: String(label || ''), h: BAR_HEIGHT });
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
    let bar = document.getElementById('icinny-profile-bar');
    if (!bar) {
      const st = document.createElement('style');
      st.id = 'icinny-profile-bar-style';
      st.textContent =
        '#icinny-profile-bar{position:fixed;top:0;left:0;right:0;height:' + cfg.h + 'px;z-index:2147483647;' +
        '-webkit-app-region:drag;-webkit-user-select:none;user-select:none;display:flex;align-items:center;' +
        'justify-content:center;font:600 12px/1 -apple-system,system-ui,sans-serif;letter-spacing:.02em;box-sizing:border-box;' +
        'transition:background-color .3s ease}' +
        ${w.css}'html,body{height:100%}' +
        'body{box-sizing:border-box;padding-top:' + cfg.h + 'px !important}' +
        '#root{height:100% !important}';
      document.head.appendChild(st);
      bar = document.createElement('div');
      bar.id = 'icinny-profile-bar';
      document.body.appendChild(bar);${w.create}
      // Follow Cinny theme changes (light/dark/system).
      const mo = new MutationObserver(() => requestAnimationFrame(paint));
      mo.observe(document.documentElement, { attributes: true, subtree: false });
      mo.observe(document.body, { attributes: true, subtree: false });
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);
      setInterval(paint, 3000);
    }
    ${w.setLabel}
    paint();
  })();`;
}

module.exports = { BAR_HEIGHT, COLOR_HEX, WIN_CAPTION_WIDTH, hexFor, barScript };
