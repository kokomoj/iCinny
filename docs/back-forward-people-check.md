# Back/forward navigation + People section in Home — check results

Measured results for the back/forward and "People" (DMs in Home) features.
Shell code: `nav-history.js` (rules), `main.js` (wiring), `profile-bar.js`
(arrows), `preload.js` (`cinnyShell.nav`), `win-shell.js` (View menu).

## 1. Back / forward (shell feature, no Cinny patch)

### How it works
- Cinny v4.12.8 uses a browser router, so every room, DM, settings or explore
  page opened is an entry in the window's own `webContents` history. Each
  profile window has its own history.
- `main.js` reads `webContents.navigationHistory` (entries + active index) and
  moves with `goToIndex()` — history-only, no reload. `nav-history.js`
  `targetIndex()` only allows a step onto a `cinny://app/...` entry, so it can
  never go back to `about:blank` or out of the app.
- After `did-navigate`, `did-navigate-in-page` and on `dom-ready`, main sends
  `nav:state` `{back, forward}` to that window. The preload keeps the last
  state, so the header bar (injected after `dom-ready`) gets it at once.

### Inputs (one handler per input per platform, so nothing fires twice)
| Input | macOS | Windows / Linux |
|---|---|---|
| Header bar ← → | right of the traffic lights (left 76px) | right of ☰ (left 40px) |
| Keys | Cmd+[ / Cmd+] — View-menu accelerators | Alt+Left / Alt+Right — `before-input-event` (menu accelerators are display-only, `registerAccelerator: false`) |
| Keys while typing | Cmd+[ has no text meaning: navigates | Alt+Left/Right ignored while focus is in a contenteditable/input/textarea/select (the page reports focus via `nav:editable`) |
| BrowserBack/BrowserForward keys | — | navigate |
| Mouse buttons 4/5 (DOM 3/4) | page `mouseup` listener → `cinnyShell.nav.go` | BrowserWindow `app-command` (`browser-backward`/`browser-forward`); no page listener |
| Trackpad | BrowserWindow `swipe` (`left` = Back, `right` = Forward) | — |
| Menu | View → Back / Forward | View → Back / Forward (☰ menu) |

macOS only delivers the `swipe` event when System Settings → Trackpad → More
Gestures → "Swipe between pages" is set to a three-finger option ("Swipe with
three fingers" or "Swipe with two or three fingers"). The default two-finger
scroll swipe is not delivered to Electron apps; no custom wheel-gesture
detection was built.

### Unit tests
- `node --test scripts/test-navigation.js` — 11 pass (entry rules, enabled
  state, key mapping incl. the typing rule, mouse/app-command/swipe mapping,
  per-platform input sources, menu items, page script on both platforms).
- `scripts/test-windows.js` — bar arrows on both platforms (disabled until
  state arrives, click → `nav.go`, re-apply adds nothing, no-drag, position),
  View menu Back/Forward on both platforms.
- Real-window check is not possible from a background (non-GUI) session
  (Electron hangs without a window server); see the hand-check list below.

### Measured
- Header bar rendered from the real `barScript` in a test page (Mac + Windows,
  light + dark, disabled + enabled). Mac: arrows at x=76–130 px, traffic
  lights end at 64 px. Windows: ☰ at 4–36 px, arrows at 40–94 px. Buttons have
  `-webkit-app-region: no-drag`, `title` and `aria-label` "Back"/"Forward",
  `disabled` + `aria-disabled` until the shell reports state; disabled arrows
  are drawn at 30% opacity, enabled at 80% (100% on hover).
- History in the patched web build (browser preview, app navigation only):
  Example Room → Bob's DM (from People) → Message Search → Explore, then
  `history.back()` ×3 and `history.forward()` ×2. Every step restored the
  route, the selected row in the Home list and the composer; the Home
  sections list stayed in place. `main.js` drives the same history with
  `navigationHistory.goToIndex()`.
- Cinny 4.12.8's Settings is a modal over the current page, not a route, so
  it adds no history entry (the URL stays on the page underneath). Explore,
  search, rooms and DMs are routes and are covered.

## 2. People section (DMs in Home)

### Element's rule (implemented exactly)
Source: element-web `develop`,
`apps/web/src/stores/room-list-v3/skip-list/filters/SectionFilter.ts`,
`SectionFilter.keyFor()`, with the display order from
`apps/web/src/stores/room-list-v3/section.ts` `getOrderedSectionTags()` /
`getOrderedReorderableSections()`:
1. A pending invite → Invites (not listed by Cinny's Home).
2. Otherwise the **first section in display order whose tag the room carries**
   wins — display order is Favourites, then People / custom sections / Chats
   in `RoomList.OrderedCustomSections` order, then Low Priority. A tag the user
   applied beats being a DM: a favourited DM is in **Favourites**, a
   low-priority DM in **Low Priority**, a DM in a custom section in that
   section.
3. Otherwise a DM (`m.direct`) goes to **People** when People is displayed.
4. Everything else goes to **Chats**.

People is displayed unless Element's account setting
`RoomList.showPeopleSection` (in `im.vector.web.settings`, default `true`) is
`false`; then DMs fall into Chats, as in Element. People's position is kept in
`RoomList.OrderedCustomSections` either way (Element's
`getOrderedReorderableSections` prepends `im.vector.fake.direct` when missing).
In our code: `sectionsLogic.ts` `getDisplaySections()` / `sectionOfRoom()` /
`assignRooms()`. A room appears in exactly one section (unit-tested).

### Behaviour
- Home lists Cinny's Home rooms plus the joined DMs (`homeListRooms()`); People
  is hidden when it holds no DM. Spaces are unchanged (`sectionsForList()`
  drops People there); the Direct tab is unchanged.
- People's header has a ⋮ menu with Move Up / Move Down only (no rename or
  delete). Moves step over sections not shown in the current list, so one
  click always passes a visible section. People is not a "Move to Section"
  target (it has no tag); dragging a DM onto People clears its section tags
  (it then lands in People); non-DMs can't be dropped there.
- Sorting inside People is the same as Chats and every other section: A–Z when
  open; when collapsed only unread/selected rows, by activity. (Cinny 4.12.8
  has no Home sort setting; the Direct tab sorts by activity.)
- DM rows render as DMs (avatar, `direct`), with Cinny's unread badge and the
  shell's unread styling.
- **Route:** a DM clicked in People opens at **`/home/<room id>`**. Cinny's
  Direct tab uses `/direct/<room id>`, which switches the sidebar to the
  Direct list; the Home route keeps the Home list visible. Cinny's
  `HomeRouteRoomProvider` only accepted Home rooms (a DM showed the "Join"
  page), so the patch lets it also accept joined DMs and render them as DMs
  (`IsDirectRoomProvider value={homeDirect}`).
- Home no longer shows its "no rooms" placeholder when the user has DMs but no
  other Home rooms (otherwise People could never appear for them).

### New anchors (all fatal when missing — exit 1, nothing written)
`Home.tsx`: `noRoomToDisplay` line (+ the existing import edit extended).
`home/RoomProvider.tsx`: import, the route check, `IsDirectRoomProvider`.
16 edits total (was 12). Checked by removing each new anchor from a fresh
v4.12.8 copy: exit 1 with `MISSING ANCHOR …` and no files written; clean tree
exit 0.

### Unread badges (reported, not changed)
Cinny's Home sidebar icon sums unreads over `useHomeRooms()` (rooms in no
space, **DMs excluded**); DM unreads are counted on the Direct icon. With
People in Home, an unread DM shows its badge in the People row and on the
Direct icon, but not on the Home icon. Changing `useHomeRooms` would also
change Home search and the route check and double-count DMs on two icons, so
it was left alone. Likewise Home's "Mark as Read" still covers non-DM rooms
only.

### Measured (patched v4.12.8 build, local test homeserver)
- Data: alice with 3 rooms (Example Room, Project Room, Garden Club), a DM with
  Bob (unread) and a DM with Carol (favourited); a "Work" section created
  through the UI (Home ⋮ → New Section) with Project Room moved in through
  Move to Section.
- Home showed: Favourites (carol), People (bob, badge 1, unread styling),
  Work (Project Room), Chats (Example Room, Garden Club) — the favourited DM in
  Favourites per Element's rule.
- People ⋮ → Move Down ×2 in the UI: order became Favourites / Work / Chats /
  People. The account data then read
  `RoomList.OrderedCustomSections = [<work tag>, "chats", "im.vector.fake.direct"]`
  with `RoomList.CustomSectionData`, `RoomList.showPeopleSection` and a
  foreign test key unchanged.
- Writing `["chats", "im.vector.fake.direct", <work tag>]` directly to the
  account data (as Element does) re-ordered the open UI live to
  Favourites / Chats / People / Work. Writing `RoomList.showPeopleSection:
  false` removed People live and put Bob's DM in Chats; `true` brought it back.
- `npx tsc --noEmit` (TS 4.9 vs matrix-js-sdk d.ts): unpatched 790 errors,
  all patches 794. The 4 patched-only lines are TS2614 on the existing
  `matrix-js-sdk` imports of the sections files (the same class as 452 of the
  baseline errors); **0 new errors** from this change.
- `scripts/test-sections.js`: 34 pass (People order, Element membership incl.
  favourite/low-priority/custom DMs, one section per room, People hidden when
  empty or turned off, spaces without People, Home list merge, moves with
  foreign keys preserved, moves stepping over hidden sections).

## Hand-check list (real app)

Mac:
1. Each profile window shows ← → right of the traffic lights; both greyed in a
   fresh window. Open a room, then a DM: ← lights up; ← goes back, → lights
   up; → goes forward. Hover shows "Back"/"Forward".
2. Cmd+[ / Cmd+] do the same, also with the cursor in the message composer.
   View menu shows Back (⌘[) and Forward (⌘]).
3. Mouse back/forward side buttons navigate exactly one step per click.
4. Trackpad: with System Settings → Trackpad → More Gestures → Swipe between
   pages set to a three-finger option, a swipe goes back/forward (check the
   direction feels right: the Safari "back" swipe should go back).
5. Two profile windows: each has its own history and arrow state; Cmd+[ acts
   only on the focused window.
6. The bar is still draggable everywhere except on the arrows; the arrows
   never move the window.
7. Back never leaves the app (first page: ← stays greyed).

Windows:
1. ← → next to ☰; greyed when there is nowhere to go; tooltips.
2. Alt+← / Alt+→ navigate when focus is in the room list or timeline.
3. Alt+← / Alt+→ inside the composer and in a text field (e.g. search) do NOT
   navigate.
4. Mouse side buttons navigate exactly one step (no double step).
5. ☰ → View shows Back (Alt+Left) / Forward (Alt+Right) and they work.
6. Two profile windows keep separate histories.

People section (both platforms):
1. Home shows People with your DMs; favourited DMs stay in Favourites.
2. Clicking a DM in People opens it with the Home list still visible.
3. People ⋮ → Move Up / Move Down; the same order appears in Element.
4. Spaces and the Direct tab look as before.

