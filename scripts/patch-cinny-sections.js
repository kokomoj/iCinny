// Build-time patch to Cinny's web source: Element-compatible room-list Sections
// on the Home page and inside spaces.
//
// Sections are stored exactly as Element Web stores them, so both apps show the
// same sections: room membership is the room's `m.tag` (m.favourite,
// m.lowpriority, element.io.section.<uuid>), names and order live in the
// `im.vector.web.settings` account data (RoomList.CustomSectionData,
// RoomList.OrderedCustomSections).
//
// Almost all code is in new files, copied from scripts/cinny-sections/ into
// src/app/features/room-sections/. The anchor edits only wire them in:
//   Home.tsx        - the sectioned list replaces the single "Rooms" category
//                     (the stock block stays in the file, never rendered, so
//                     the anchors stay small) and "New Section" joins the Home
//                     options menu. Home is not "empty" while there are DMs,
//                     because Home lists them (Element's People section).
//   home/RoomProvider.tsx - Home's room route also opens joined DMs (rendered
//                     as DMs), so a DM clicked in People keeps the Home list.
//   Space.tsx       - the same for a space: the sectioned list (the space's
//                     rooms, sub-spaces included) replaces the sub-space
//                     category list, and "New Section" joins the space menu.
//   RoomNavItem.tsx - "Move to Section" in the room options menu.
//
// Sections are a feature users would notice vanishing, so unlike the badge and
// notify patches a missing anchor is fatal: it prints
// `sections patch: MISSING ANCHOR <file>: <desc>` and exits 1, which stops
// release.sh (set -euo pipefail) before anything is built or published.
// Run on a fresh checkout only (release.sh resets the tree first).
const fs = require('fs');
const path = require('path');

const cinnyDir = process.argv[2] || path.join(__dirname, '..', '..', 'cinny-web');
const SRC_DIR = path.join(__dirname, 'cinny-sections');
const DEST_DIR = 'src/app/features/room-sections';
const MARK = '/* cinny-electron:sections */';

const f = (rel) => path.join(cinnyDir, rel);

const HOME = 'src/app/pages/client/home/Home.tsx';
const HOME_ROOM_PROVIDER = 'src/app/pages/client/home/RoomProvider.tsx';
const ROOM_NAV_ITEM = 'src/app/features/room-nav/RoomNavItem.tsx';
const SPACE = 'src/app/pages/client/space/Space.tsx';

// Each find must be present exactly once in its file.
const edits = [
  {
    file: HOME,
    name: 'import the sectioned list',
    find: `import { _RoomSearchParams } from '../../paths';\n`,
    replace: `import { _RoomSearchParams } from '../../paths';
${MARK}
import {
  SectionedRoomList,
  NewSectionMenuItem,
  useHasHomeDirects,
} from '../../../features/room-sections/SectionedRoomList';
`,
  },
  {
    file: HOME,
    name: 'Home is not empty when it has DMs (People section)',
    find: `  const noRoomToDisplay = rooms.length === 0;\n`,
    replace: `  const hasHomeDirects = useHasHomeDirects(); ${MARK}
  const noRoomToDisplay = rooms.length === 0 && !hasHomeDirects;
`,
  },
  {
    file: HOME,
    name: 'Home options menu: New Section',
    find: `<Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
        <MenuItem
          onClick={handleMarkAsRead}`,
    replace: `<Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
        <NewSectionMenuItem requestClose={requestClose} />
        <MenuItem
          onClick={handleMarkAsRead}`,
  },
  {
    file: HOME,
    name: 'stock Rooms virtualizer: no rows (the list is not rendered)',
    find: `    count: sortedRooms.length,\n`,
    replace: `    count: 0, ${MARK}\n`,
  },
  {
    file: HOME,
    name: 'Rooms category start: render sections instead',
    find: `            <NavCategory>
              <NavCategoryHeader>
                <RoomNavCategoryButton
                  closed={closedCategories.has(DEFAULT_CATEGORY_ID)}`,
    replace: `            <SectionedRoomList
              rooms={rooms}
              scrollRef={scrollRef}
              closedCategories={closedCategories}
              setClosedCategories={setClosedCategories}
            />
            {/* cinny-electron:sections - stock list below is never rendered */}
            {false && (
            <NavCategory>
              <NavCategoryHeader>
                <RoomNavCategoryButton
                  closed={closedCategories.has(DEFAULT_CATEGORY_ID)}`,
  },
  {
    file: HOME,
    name: 'Rooms category end',
    find: `            </NavCategory>
          </Box>
        </PageNavContent>`,
    replace: `            </NavCategory>
            )}
          </Box>
        </PageNavContent>`,
  },
  {
    file: HOME_ROOM_PROVIDER,
    name: 'import the Home DM check',
    find: `import { useSearchParamsViaServers } from '../../../hooks/router/useSearchParamsViaServers';\n`,
    replace: `import { useSearchParamsViaServers } from '../../../hooks/router/useSearchParamsViaServers';
${MARK}
import { useIsHomeDirectRoom } from '../../../features/room-sections/sectionsState';
`,
  },
  {
    file: HOME_ROOM_PROVIDER,
    name: 'Home route opens DMs listed in People',
    find: `  if (!room || !rooms.includes(room.roomId)) {\n`,
    replace: `  const homeDirect = useIsHomeDirectRoom(room);
  if (!room || (!rooms.includes(room.roomId) && !homeDirect)) {
`,
  },
  {
    file: HOME_ROOM_PROVIDER,
    name: 'a DM opened from Home renders as a DM',
    find: `<IsDirectRoomProvider value={false}>{children}</IsDirectRoomProvider>`,
    replace: `<IsDirectRoomProvider value={homeDirect}>{children}</IsDirectRoomProvider>`,
  },
  {
    file: ROOM_NAV_ITEM,
    name: 'import Move to Section',
    find: `import { webRTCSupported } from '../../utils/rtc';\n`,
    replace: `import { webRTCSupported } from '../../utils/rtc';
${MARK}
import { MoveToSectionMenuItem } from '../room-sections/MoveToSectionMenuItem';
`,
  },
  {
    file: ROOM_NAV_ITEM,
    name: 'room options menu: Move to Section',
    find: `          </RoomNotificationModeSwitcher>\n`,
    replace: `          </RoomNotificationModeSwitcher>
          <MoveToSectionMenuItem room={room} requestClose={requestClose} />
`,
  },
  {
    file: SPACE,
    name: 'import the sectioned list',
    find: `import { useCallEmbed } from '../../../hooks/useCallEmbed';
`,
    replace: `import { useCallEmbed } from '../../../hooks/useCallEmbed';
${MARK}
import {
  SpaceSectionedRoomList,
  NewSectionMenuItem,
} from '../../../features/room-sections/SectionedRoomList';
`,
  },
  {
    file: SPACE,
    name: 'space options menu: New Section',
    find: `      <Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
        {invitePrompt && room && (`,
    replace: `      <Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
        <NewSectionMenuItem requestClose={requestClose} spaceId={room.roomId} />
        {invitePrompt && room && (`,
  },
  {
    file: SPACE,
    name: 'stock hierarchy virtualizer: no rows (the list is not rendered)',
    find: `    count: hierarchy.length,
`,
    replace: `    count: 0, ${MARK}
`,
  },
  {
    file: SPACE,
    name: 'sub-space categories start: render sections instead',
    find: `          <NavCategory
            style={{
              height: virtualizer.getTotalSize(),`,
    replace: `          <SpaceSectionedRoomList
            spaceId={space.roomId}
            scrollRef={scrollRef}
            closedCategories={closedCategories}
            setClosedCategories={setClosedCategories}
          />
          {/* cinny-electron:sections - stock list below is never rendered */}
          {false && (
          <NavCategory
            style={{
              height: virtualizer.getTotalSize(),`,
  },
  {
    file: SPACE,
    name: 'sub-space categories end',
    find: `            })}
          </NavCategory>
        </Box>
      </PageNavContent>`,
    replace: `            })}
          </NavCategory>
          )}
        </Box>
      </PageNavContent>`,
  },
];

const NEW_FILES = [
  'sectionsLogic.ts',
  'sectionsState.ts',
  'SectionDialogs.tsx',
  'MoveToSectionMenuItem.tsx',
  'SectionedRoomList.tsx',
];

function run() {
  const cache = new Map();
  const read = (rel) => {
    if (!cache.has(rel)) cache.set(rel, fs.readFileSync(f(rel), 'utf8'));
    return cache.get(rel);
  };

  let ok = true;
  for (const e of edits) {
    let src;
    try {
      src = read(e.file);
    } catch {
      console.error(`sections patch: MISSING ANCHOR ${e.file}: file not found (${e.name})`);
      ok = false;
      continue;
    }
    if (src.includes(MARK)) {
      console.error(`sections patch: ${e.file} is already patched; run on a fresh checkout`);
      return 1;
    }
    const count = src.split(e.find).length - 1;
    if (count !== 1) {
      console.error(
        `sections patch: MISSING ANCHOR ${e.file}: ${e.name}${count > 1 ? ` (found ${count} times)` : ''}`
      );
      ok = false;
    }
  }
  for (const nf of NEW_FILES) {
    if (!fs.existsSync(path.join(SRC_DIR, nf))) {
      console.error(`sections patch: source file missing: ${nf}`);
      ok = false;
    }
    if (fs.existsSync(f(path.join(DEST_DIR, nf)))) {
      console.error(`sections patch: ${DEST_DIR}/${nf} already exists; run on a fresh checkout`);
      ok = false;
    }
  }
  if (!ok) return 1;

  for (const e of edits) cache.set(e.file, read(e.file).replace(e.find, e.replace));
  for (const [rel, src] of cache) fs.writeFileSync(f(rel), src);
  fs.mkdirSync(f(DEST_DIR), { recursive: true });
  for (const nf of NEW_FILES) fs.copyFileSync(path.join(SRC_DIR, nf), f(path.join(DEST_DIR, nf)));

  console.log(`sections patch: applied ${edits.length} edits + ${NEW_FILES.length} new file(s)`);
  return 0;
}

process.exit(run());
