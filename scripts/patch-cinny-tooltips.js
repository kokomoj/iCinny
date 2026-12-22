// Build-time patch to Cinny's web source: tooltips + aria-labels on the
// message hover bar (Add Reaction, Reply, Reply in Thread, Edit, More Options)
// and on the state-event bar's More Options button. Cinny 4.12.x shows these
// as bare icons, and people confuse Reply with Reply in Thread.
//
// STOPGAP: Cinny v5 has these tooltips upstream (OptionButton `tooltip=`), and
// the labels here reuse its wording. Drop this patch on the v5 port.
//
// Policy: tooltips are not worth blocking a release. A missing anchor prints a
// WARN, skips that button and the script still exits 0. Idempotent.
'use strict';

const fs = require('fs');
const path = require('path');

const cinnyDir = process.argv[2] || path.join(__dirname, '..', '..', 'cinny-web');
const file = path.join(cinnyDir, 'src/app/features/room/message/Message.tsx');

const BUTTONS = [
  { component: 'Message', icon: 'SmilePlus', label: 'Add Reaction' },
  { component: 'Message', icon: 'ReplyArrow', label: 'Reply' },
  { component: 'Message', icon: 'ThreadPlus', label: 'Reply in Thread' },
  { component: 'Message', icon: 'Pencil', label: 'Edit' },
  { component: 'Message', icon: 'VerticalDots', label: 'More Options' },
  { component: 'Event', icon: 'VerticalDots', label: 'More Options' },
];
const TOTAL = BUTTONS.length;

const warn = (msg) => console.warn(`tooltips patch: WARN ${msg}`);
const summary = (n) => console.log(`tooltips: applied ${n}/${TOTAL}`);

if (!fs.existsSync(file)) {
  warn(`${path.relative(cinnyDir, file)} not found — skipping all tooltips`);
  summary(0);
  process.exit(0);
}

let src = fs.readFileSync(file, 'utf8');

// 1. folds import must carry TooltipProvider + Tooltip.
const importEnd = "} from 'folds';";
const importStart = src.lastIndexOf('import {', src.indexOf(importEnd));
if (src.indexOf(importEnd) === -1 || importStart === -1) {
  warn("folds import not found — skipping all tooltips");
  summary(0);
  process.exit(0);
}

// [start, end) of one exported component.
function componentRange(text, name) {
  const start = text.indexOf(`export const ${name} = as<`);
  if (start === -1) return null;
  const next = text.indexOf('\nexport ', start + 1);
  return [start, next === -1 ? text.length : next];
}

// Option-bar IconButton blocks in [from, to) that show `Icons.<icon>`.
function findButtons(text, from, to, icon) {
  const re = /^( *)<IconButton\n([\s\S]*?)^\1<\/IconButton>\n/gm;
  re.lastIndex = from;
  const hits = [];
  let m;
  while ((m = re.exec(text)) && m.index < to) {
    if (m.index + m[0].length > to) break;
    const body = m[2];
    if (body.includes(`<Icon src={Icons.${icon}} size="100" />`) && body.includes('variant="SurfaceVariant"')) {
      hits.push({ index: m.index, text: m[0], indent: m[1], body });
    }
  }
  return hits;
}

function wrap(hit, label) {
  const ind = hit.indent;
  const inner = hit.body
    .split('\n')
    .map((line) => (line ? `    ${line}` : line))
    .join('\n');
  return (
    `${ind}<TooltipProvider\n` +
    `${ind}  tooltip={\n` +
    `${ind}    <Tooltip>\n` +
    `${ind}      <Text>${label}</Text>\n` +
    `${ind}    </Tooltip>\n` +
    `${ind}  }\n` +
    `${ind}  position="Top"\n` +
    `${ind}>\n` +
    `${ind}  {(triggerRef) => (\n` +
    `${ind}    <IconButton\n` +
    `${ind}      ref={triggerRef}\n` +
    `${ind}      aria-label="${label}"\n` +
    inner +
    `${ind}    </IconButton>\n` +
    `${ind}  )}\n` +
    `${ind}</TooltipProvider>\n`
  );
}

let applied = 0;
let changed = false;
for (const { component, icon, label } of BUTTONS) {
  const range = componentRange(src, component);
  if (!range) {
    warn(`${component} component not found — skipping "${label}"`);
    continue;
  }
  const hits = findButtons(src, range[0], range[1], icon);
  if (hits.length !== 1) {
    warn(`${component}: expected 1 Icons.${icon} button, found ${hits.length} — skipping "${label}"`);
    continue;
  }
  const hit = hits[0];
  if (hit.body.includes('ref={triggerRef}') && hit.body.includes(`aria-label="${label}"`)) {
    applied += 1; // already patched
    continue;
  }
  if (/\bref=|aria-label=/.test(hit.body)) {
    warn(`${component}: Icons.${icon} button already has a ref/aria-label — skipping "${label}"`);
    continue;
  }
  src = src.slice(0, hit.index) + wrap(hit, label) + src.slice(hit.index + hit.text.length);
  applied += 1;
  changed = true;
}

if (changed) {
  const end = src.indexOf(importEnd);
  const start = src.lastIndexOf('import {', end);
  let names = src.slice(start, end);
  for (const name of ['TooltipProvider', 'Tooltip']) {
    if (!new RegExp(`^\\s*${name},$`, 'm').test(names)) names += `  ${name},\n`;
  }
  src = src.slice(0, start) + names + src.slice(end);
  fs.writeFileSync(file, src);
}
summary(applied);
