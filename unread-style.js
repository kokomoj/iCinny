// Room-list styling that makes unread rooms stand out (injected by main.js
// with webContents.insertCSS on every profile window's dom-ready; Mac and
// Windows alike). Pure CSS, no Cinny source patch, so it survives upstream
// bumps.
//
// Hooks: Cinny's room rows are NavItems carrying data-highlight="true" when
// the room has unread messages and data-highlight="false" otherwise, plus
// aria-selected / data-hover. Only those attributes and plain element
// structure are used. Never select on Cinny's class names: vanilla-extract
// hashes them per build.
//
// Colours come from the folds theme contract (folds 2.7.x, pinned by Cinny's
// lockfile), so they follow light and dark themes. Those custom-property
// names are fixed per folds release, not per build; every read has a
// fallback, so a folds rename only loses the exact theme tint.
//
//   A  thin rounded accent bar on the left edge of unread rows
//   B  unread room names bold (700) at full strength
//   C  read rows dimmed a little more, except selected / hovered / focused
//   D  (optional) the grey unread-count badge in the accent colour; mention
//      badges stay green
'use strict';

// Flip to true for variant D (accent-coloured unread badge on top of A+B+C).
const ACCENT_BADGE = false;

const ACCENT = 'var(--oq6d07f, #4a7ce8)'; // folds color.Primary.Main
const ON_ACCENT = 'var(--oq6d07j, #ffffff)'; // folds color.Primary.OnMain
// folds color.Secondary.Main / OnMain: the grey badge's colours (D only).
const SECONDARY_MAIN = '--oq6d07p';
const SECONDARY_ON_MAIN = '--oq6d07t';

const UNREAD = '[data-highlight="true"]';
const READ = '[data-highlight="false"]';
// Row content: NavItem > NavLink (a) > NavItemContent (p).
const CONTENT = '> a > p';

const BASE = `
/* iCinny: unread rooms stand out (unread-style.js) */
${UNREAD} {
  position: relative;
}
${UNREAD}::before {
  content: "";
  position: absolute;
  left: 3px;
  top: 9px;
  bottom: 9px;
  width: 3px;
  border-radius: 3px;
  background: ${ACCENT};
  pointer-events: none;
}
${UNREAD} ${CONTENT} {
  font-weight: 700 !important;
}
${UNREAD} ${CONTENT} span {
  opacity: 1 !important;
}
${READ} > a {
  transition: opacity 0.15s ease;
}
${READ}:not([aria-selected="true"]):not(:hover):not([data-hover="true"]):not(:focus-within) > a {
  opacity: 0.8;
}
`;

// The unread badge sits in the row's content box; overriding the folds
// Secondary colours there recolours only Secondary (grey) badges.
const ACCENT_BADGE_CSS = `
/* iCinny variant D: accent-coloured unread badge */
${UNREAD} ${CONTENT} > span > span {
  ${SECONDARY_MAIN}: ${ACCENT};
  ${SECONDARY_ON_MAIN}: ${ON_ACCENT};
}
`;

function buildCss({ accentBadge = false } = {}) {
  return accentBadge ? BASE + ACCENT_BADGE_CSS : BASE;
}

const CSS = buildCss({ accentBadge: ACCENT_BADGE });

module.exports = { ACCENT_BADGE, CSS, buildCss };
