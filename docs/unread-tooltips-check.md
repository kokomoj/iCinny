# Unread rooms + message-button tooltips: check results

Cinny v4.12.8 with all build-time patches (badge, notify, oauth, sections,
tooltips), built and served as a web preview against a throwaway local Synapse
(users Alice and Bob; rooms Example Room and Design Chat unread, Design Chat
with a mention; Book Club and Weekend Plans read, Weekend Plans selected).
The shell CSS was injected into the preview from `unread-style.js` to stand in
for `webContents.insertCSS`.

## 1. Unread rooms (`unread-style.js`, injected by `main.js` on every profile window's `dom-ready`)

Hooks used: `[data-highlight="true"|"false"]`, `[aria-selected]`, `[data-hover]`
on Cinny's `NavItem`, plus plain element structure (`> a > p`). No class names.
Colours: folds theme contract `color.Primary.Main` / `OnMain` (folds 2.7.2,
pinned by Cinny's lockfile), each with a fixed fallback colour.

Measured computed styles (A+B+C):

| Row | data-highlight | selected | row content opacity | name opacity | name weight | left bar |
|---|---|---|---|---|---|---|
| Book Club | false | no | 0.8 (was 1) | 0.75 | 500 | none |
| Design Chat | true | no | 1 | 1 | 700 (was 600) | 3px × 18px, radius 3px |
| Example Room | true | no | 1 | 1 | 700 (was 600) | 3px × 18px, radius 3px |
| Weekend Plans | false | yes | 1 (not dimmed) | 0.75 | 500 | none |

- Read row under forced `:hover`: content opacity back to 1 (C never dims a
  hovered, selected or focused row).
- Bar colour follows the theme: light `#1858D5`, dark `#BDB6EC`.
- Variant D (`ACCENT_BADGE = true`): the grey count badge on unread rows turns
  the accent colour (dark: lavender with dark count text; light: blue with
  white text). The mention badge stays green, because D only overrides the
  folds Secondary colours inside unread rows.
- Scope: `data-highlight` is set only by Cinny's `NavItem`, used by room rows
  in Home, Direct messages (DM rows with avatars) and spaces. The space
  sidebar and the Home/Direct/space tab badges use `UnreadBadge` without
  `data-highlight`, so they are unchanged.
- Not reaching the self-hosted web copy: this is shell CSS, so it only
  applies inside the desktop app.

## 2. Tooltips (`scripts/patch-cinny-tooltips.js`)

- `tooltips: applied 6/6`: Message bar Add Reaction, Reply, Reply in Thread,
  Edit, More Options; state-event bar More Options. Each IconButton is wrapped
  in folds `TooltipProvider` (position Top) and gets an `aria-label`.
- Live: hovering a message shows the bar with aria-labels
  `Add Reaction | Reply | Reply in Thread | More Options` (Bob's message) and
  `... | Edit | ...` on Alice's own message; the state event bar shows
  `More Options`. Reply and Reply in Thread tooltips render above their
  buttons. All bar buttons keep a single parent (TooltipProvider adds no DOM
  wrapper), so the More Options menu still anchors to the bar.
- Idempotent (second run changes nothing); a mangled anchor prints a WARN,
  skips that button and exits 0 (`applied 5/6`).
- `npx tsc --noEmit` (TS 4.9 baseline of 794 errors): patched vs unpatched,
  line-number-stripped error lists are identical: **0 new errors**.

## Tests

| Test | Result |
|---|---|
| `node --test scripts/test-sections.js` | 25 pass |
| `node --test scripts/test-oauth.js` | 24 pass |
| `node --test scripts/test-profiles.js` | 22 pass |
| `node --test scripts/test-windows.js` | 21 pass |
| `node --test scripts/test-unread-style.js` | 9 pass |
| `node --test scripts/test-tooltips.js` | 5 pass |

`test-tooltips.js` reads the pinned tag's `Message.tsx` with `git show` from a
cinny-web clone (`../cinny-web` or `CINNY_WEB_REPO`).

## Needs a hand-check in the app

- The CSS inside real profile windows (multiple profiles, after reload and
  after editing a profile), on Mac and Windows.
- Real-mouse hover: the preview harness fires synthetic pointer events, and a
  tooltip can linger there because no real `pointerleave` arrives.
