// Unit tests for the room-list Sections logic that patch-cinny-sections.js adds
// to Cinny (scripts/cinny-sections/sectionsLogic.ts). Run:
//   node --test scripts/test-sections.js
// The logic file is plain, erasable-syntax TypeScript, so Node's built-in type
// stripping loads it directly (no build step).
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const LOGIC = path.join(__dirname, 'cinny-sections', 'sectionsLogic.ts');
let S;
test.before(async () => {
  S = await import(LOGIC);
});

const WORK = 'element.io.section.0b6f0b3e-1111-4a5e-9a52-2f4f3c1d0001';
const FAMILY = 'element.io.section.0b6f0b3e-2222-4a5e-9a52-2f4f3c1d0002';

// Shape Element Web writes into the `im.vector.web.settings` account data.
const elementSample = () => ({
  'RoomList.CustomSectionData': {
    [WORK]: { tag: WORK, name: 'Work', spaceId: 'home-space' },
    [FAMILY]: { tag: FAMILY, name: 'Family' },
  },
  'RoomList.OrderedCustomSections': ['im.vector.fake.direct', FAMILY, 'chats', WORK],
  'RoomList.showPeopleSection': true,
  SomeOtherElementSetting: { nested: [1, 2, 3] },
});

test('parseSectionData: reads Element sample data', () => {
  const data = S.parseSectionData(elementSample());
  assert.deepStrictEqual(Object.keys(data).sort(), [WORK, FAMILY].sort());
  assert.deepStrictEqual(data[WORK], { tag: WORK, name: 'Work', spaceId: 'home-space' });
  assert.strictEqual(data[FAMILY].name, 'Family');
});

test('parseSectionData: drops malformed entries', () => {
  const data = S.parseSectionData({
    'RoomList.CustomSectionData': {
      [WORK]: { tag: WORK, name: 'Work' },
      'element.io.section.bad-name': { tag: 'element.io.section.bad-name', name: 7 },
      'not.a.section': { tag: 'not.a.section', name: 'Nope' },
      'element.io.section.key-mismatch': { tag: FAMILY, name: 'Family' },
      'element.io.section.null': null,
    },
  });
  assert.deepStrictEqual(Object.keys(data), [WORK]);
  assert.deepStrictEqual(S.parseSectionData({ 'RoomList.CustomSectionData': [] }), {});
  assert.deepStrictEqual(S.parseSectionData(undefined), {});
});

test('getDisplaySections: Favourites, stored order (People included), Low Priority', () => {
  const sections = S.getDisplaySections(elementSample());
  assert.deepStrictEqual(
    sections.map((s) => [s.tag, s.name, s.kind]),
    [
      ['m.favourite', 'Favourites', 'favourite'],
      ['im.vector.fake.direct', 'People', 'people'],
      [FAMILY, 'Family', 'custom'],
      ['chats', 'Chats', 'chats'],
      [WORK, 'Work', 'custom'],
      ['m.lowpriority', 'Low Priority', 'lowpriority'],
    ]
  );
});

test('getDisplaySections: no settings → People + Chats between the fixed sections; stale/unknown tags skipped; chats appended', () => {
  assert.deepStrictEqual(
    S.getDisplaySections(undefined).map((s) => s.tag),
    ['m.favourite', 'im.vector.fake.direct', 'chats', 'm.lowpriority']
  );
  const settings = elementSample();
  settings['RoomList.OrderedCustomSections'] = [WORK, 'element.io.section.deleted', 'future.thing', FAMILY];
  assert.deepStrictEqual(
    S.getDisplaySections(settings).map((s) => s.tag),
    ['m.favourite', 'im.vector.fake.direct', WORK, FAMILY, 'chats', 'm.lowpriority']
  );
});

test('getDisplaySections: a section missing from the order list still shows (above Chats)', () => {
  const settings = elementSample();
  settings['RoomList.OrderedCustomSections'] = ['chats', WORK];
  assert.deepStrictEqual(
    S.getDisplaySections(settings).map((s) => s.tag),
    ['m.favourite', 'im.vector.fake.direct', FAMILY, 'chats', WORK, 'm.lowpriority']
  );
});

// --- People (DMs in Home) ----------------------------------------------------------
test('getDisplaySections: People sits where Element stored it (e.g. below Chats)', () => {
  const settings = elementSample();
  settings['RoomList.OrderedCustomSections'] = [FAMILY, 'chats', 'im.vector.fake.direct', WORK];
  assert.deepStrictEqual(
    S.getDisplaySections(settings).map((s) => s.tag),
    ['m.favourite', FAMILY, 'chats', 'im.vector.fake.direct', WORK, 'm.lowpriority']
  );
});

test("getDisplaySections: Element's RoomList.showPeopleSection=false hides People (its stored position is kept)", () => {
  const settings = elementSample();
  settings['RoomList.showPeopleSection'] = false;
  assert.deepStrictEqual(
    S.getDisplaySections(settings).map((s) => s.tag),
    ['m.favourite', FAMILY, 'chats', WORK, 'm.lowpriority']
  );
  assert.strictEqual(S.getReorderable(settings)[0], 'im.vector.fake.direct');
});

test('sectionOfRoom: Element membership — a section tag wins over being a DM; untagged DMs go to People', () => {
  const sections = S.getDisplaySections(elementSample());
  const dm = true;
  assert.strictEqual(S.sectionOfRoom([], sections, dm), 'im.vector.fake.direct');
  assert.strictEqual(S.sectionOfRoom(['u.other'], sections, dm), 'im.vector.fake.direct');
  assert.strictEqual(S.sectionOfRoom(['m.favourite'], sections, dm), 'm.favourite');
  assert.strictEqual(S.sectionOfRoom(['m.lowpriority'], sections, dm), 'm.lowpriority');
  assert.strictEqual(S.sectionOfRoom([WORK], sections, dm), WORK);
  assert.strictEqual(S.sectionOfRoom(['m.lowpriority', 'm.favourite'], sections, dm), 'm.favourite');
  // Not a DM → Chats, as before.
  assert.strictEqual(S.sectionOfRoom([], sections, false), 'chats');
  assert.strictEqual(S.sectionOfRoom([], sections), 'chats');
  // People not displayed (Element setting off, or a space's list) → DMs go to Chats.
  const noPeople = sections.filter((s) => s.kind !== 'people');
  assert.strictEqual(S.sectionOfRoom([], noPeople, dm), 'chats');
});

test('assignRooms with DMs: every room in exactly one section', () => {
  const sections = S.getDisplaySections(elementSample());
  const tags = {
    '!room': [],
    '!dm-unread': [],
    '!dm-fav': ['m.favourite'],
    '!dm-work': [WORK],
    '!dm-low': ['m.lowpriority'],
    '!room-fav': ['m.favourite'],
  };
  const directs = new Set(['!dm-unread', '!dm-fav', '!dm-work', '!dm-low']);
  const byTag = S.assignRooms(Object.keys(tags), (id) => tags[id], sections, (id) => directs.has(id));
  assert.deepStrictEqual(Object.fromEntries(byTag), {
    'm.favourite': ['!dm-fav', '!room-fav'],
    'im.vector.fake.direct': ['!dm-unread'],
    [FAMILY]: [],
    chats: ['!room'],
    [WORK]: ['!dm-work'],
    'm.lowpriority': ['!dm-low'],
  });
  const all = [...byTag.values()].flat();
  assert.strictEqual(all.length, Object.keys(tags).length);
  assert.strictEqual(new Set(all).size, all.length);
});

test('visibleSections: People only when it holds a DM', () => {
  const sections = S.getDisplaySections(elementSample());
  const empty = S.assignRooms(['!room'], () => [], sections, () => false);
  assert.ok(!S.visibleSections(sections, empty, 'home-space', () => false).some((s) => s.kind === 'people'));
  const withDm = S.assignRooms(['!dm'], () => [], sections, () => true);
  assert.ok(S.visibleSections(sections, withDm, 'home-space', () => false).some((s) => s.kind === 'people'));
});

test('sectionsForList: People in Home only; space lists are unchanged', () => {
  const sections = S.getDisplaySections(elementSample());
  assert.deepStrictEqual(S.sectionsForList(sections, 'home-space'), sections);
  assert.ok(!S.sectionsForList(sections, '!space:example.org').some((s) => s.kind === 'people'));
  assert.strictEqual(S.sectionsForList(sections, '!space:example.org').length, sections.length - 1);
});

test('homeListRooms: Home rooms plus joined DMs, each once, Home order first', () => {
  const home = ['!a', '!b'];
  const joined = ['!a', '!dm1', '!b', '!dm2', '!other', '!dm-left-is-not-here'];
  const directs = new Set(['!dm1', '!dm2', '!dm-invited']);
  assert.deepStrictEqual(S.homeListRooms(home, joined, directs), ['!a', '!b', '!dm1', '!dm2']);
  assert.deepStrictEqual(S.homeListRooms(home, joined, new Set()), home);
  // A DM that is also listed as a Home room is not duplicated.
  assert.deepStrictEqual(S.homeListRooms(['!dm1'], ['!dm1'], directs), ['!dm1']);
});

test('moveSection: People moves like the other sections; foreign keys preserved (Element order format)', () => {
  // display middle order: People, Family, Chats, Work
  const down = S.moveSection(elementSample(), 'im.vector.fake.direct', 1);
  assert.deepStrictEqual(down['RoomList.OrderedCustomSections'], [FAMILY, 'im.vector.fake.direct', 'chats', WORK]);
  const below = S.moveSection(down, 'im.vector.fake.direct', 1);
  assert.deepStrictEqual(below['RoomList.OrderedCustomSections'], [FAMILY, 'chats', 'im.vector.fake.direct', WORK]);
  assert.deepStrictEqual(below['RoomList.CustomSectionData'], elementSample()['RoomList.CustomSectionData']);
  assert.strictEqual(below['RoomList.showPeopleSection'], true);
  assert.deepStrictEqual(below.SomeOtherElementSetting, { nested: [1, 2, 3] });
  assert.strictEqual(S.canMoveSection(elementSample(), 'im.vector.fake.direct', -1), false);
  assert.strictEqual(S.canMoveSection(elementSample(), 'im.vector.fake.direct', 1), true);
});

test('moveSection/canMoveSection: only step over sections visible in this list', () => {
  // A space list (or Home without DMs) does not show People: Family is first there.
  const visible = (t) => t !== 'im.vector.fake.direct';
  assert.strictEqual(S.canMoveSection(elementSample(), FAMILY, -1, visible), false);
  assert.strictEqual(S.canMoveSection(elementSample(), FAMILY, -1), true);
  const same = S.moveSection(elementSample(), FAMILY, -1, visible);
  assert.deepStrictEqual(same['RoomList.OrderedCustomSections'], elementSample()['RoomList.OrderedCustomSections']);
  // Hidden (empty) Work section is stepped over: Chats is last visible.
  const noWork = (t) => t !== WORK;
  assert.strictEqual(S.canMoveSection(elementSample(), 'chats', 1, noWork), false);
});

test('assignRooms: rooms land in the first matching section in display order, else Chats', () => {
  const sections = S.getDisplaySections(elementSample());
  const tags = {
    '!plain': [],
    '!work': [WORK],
    '!favwork': [WORK, 'm.favourite'],
    '!famwork': [WORK, FAMILY], // Family is above Work in this order
    '!lowwork': ['m.lowpriority', WORK],
    '!low': ['m.lowpriority'],
    '!stale': ['element.io.section.deleted', 'u.other'],
  };
  const byTag = S.assignRooms(Object.keys(tags), (id) => tags[id], sections);
  assert.deepStrictEqual(Object.fromEntries(byTag), {
    'm.favourite': ['!favwork'],
    'im.vector.fake.direct': [],
    [FAMILY]: ['!famwork'],
    chats: ['!plain', '!stale'],
    [WORK]: ['!work', '!lowwork'],
    'm.lowpriority': ['!low'],
  });
});

test('sectionOfRoom: the section a room is shown in', () => {
  const sections = S.getDisplaySections(elementSample());
  assert.strictEqual(S.sectionOfRoom([WORK, 'm.favourite'], sections), 'm.favourite');
  assert.strictEqual(S.sectionOfRoom(['u.other'], sections), 'chats');
});

const PROJECTS = 'element.io.section.0b6f0b3e-3333-4a5e-9a52-2f4f3c1d0003';

test('createSection: adds data + inserts just above chats, preserving foreign keys', () => {
  const before = elementSample();
  const snapshot = JSON.stringify(before);
  const after = S.createSection(before, 'Projects', PROJECTS);
  assert.strictEqual(JSON.stringify(before), snapshot, 'input not mutated');
  assert.deepStrictEqual(after['RoomList.CustomSectionData'][PROJECTS], {
    tag: PROJECTS,
    name: 'Projects',
    spaceId: 'home-space',
  });
  assert.deepStrictEqual(after['RoomList.OrderedCustomSections'], [
    'im.vector.fake.direct',
    FAMILY,
    PROJECTS,
    'chats',
    WORK,
  ]);
  assert.strictEqual(after['RoomList.showPeopleSection'], true);
  assert.deepStrictEqual(after.SomeOtherElementSetting, { nested: [1, 2, 3] });
  assert.deepStrictEqual(after['RoomList.CustomSectionData'][WORK], before['RoomList.CustomSectionData'][WORK]);
});

test('createSection on empty settings: writes the Element shape with chats appended', () => {
  const after = S.createSection(undefined, 'Work', WORK);
  assert.deepStrictEqual(after, {
    'RoomList.CustomSectionData': { [WORK]: { tag: WORK, name: 'Work', spaceId: 'home-space' } },
    'RoomList.OrderedCustomSections': ['im.vector.fake.direct', WORK, 'chats'],
  });
});

test('createSection: rejects a tag without the Element prefix', () => {
  assert.throws(() => S.createSection(undefined, 'Work', 'u.work'));
});

test('renameSection: changes only the name', () => {
  const after = S.renameSection(elementSample(), WORK, 'Office');
  assert.deepStrictEqual(after['RoomList.CustomSectionData'][WORK], {
    tag: WORK,
    name: 'Office',
    spaceId: 'home-space',
  });
  assert.deepStrictEqual(after['RoomList.OrderedCustomSections'], elementSample()['RoomList.OrderedCustomSections']);
  assert.deepStrictEqual(after.SomeOtherElementSetting, { nested: [1, 2, 3] });
});

test('deleteSection: removes it from both data and order, keeps the rest', () => {
  const after = S.deleteSection(elementSample(), FAMILY);
  assert.deepStrictEqual(Object.keys(after['RoomList.CustomSectionData']), [WORK]);
  assert.deepStrictEqual(after['RoomList.OrderedCustomSections'], ['im.vector.fake.direct', 'chats', WORK]);
  assert.strictEqual(after['RoomList.showPeopleSection'], true);
});

test('moveSection: swaps with the visible neighbour, stepping over People when it is not shown', () => {
  // display middle order: People, Family, Chats, Work; with People not shown
  // in this list (e.g. no DMs), moves step over it.
  const noPeople = (t) => t !== 'im.vector.fake.direct';
  const up = S.moveSection(elementSample(), WORK, -1, noPeople);
  assert.deepStrictEqual(up['RoomList.OrderedCustomSections'], ['im.vector.fake.direct', FAMILY, WORK, 'chats']);
  const up2 = S.moveSection(up, WORK, -1, noPeople);
  assert.deepStrictEqual(up2['RoomList.OrderedCustomSections'], ['im.vector.fake.direct', WORK, FAMILY, 'chats']);
  // already first visible: unchanged
  const same = S.moveSection(up2, WORK, -1, noPeople);
  assert.deepStrictEqual(same['RoomList.OrderedCustomSections'], up2['RoomList.OrderedCustomSections']);
  // With People shown, the next step up goes above it.
  const top = S.moveSection(up2, WORK, -1);
  assert.deepStrictEqual(top['RoomList.OrderedCustomSections'], [WORK, 'im.vector.fake.direct', FAMILY, 'chats']);
  const down = S.moveSection(elementSample(), FAMILY, 1);
  assert.deepStrictEqual(down['RoomList.OrderedCustomSections'], ['im.vector.fake.direct', 'chats', FAMILY, WORK]);
  assert.deepStrictEqual(down.SomeOtherElementSetting, { nested: [1, 2, 3] });
});

test('canMoveSection: whether up/down is possible', () => {
  assert.strictEqual(S.canMoveSection(elementSample(), FAMILY, -1), true); // People is above
  assert.strictEqual(S.canMoveSection(elementSample(), FAMILY, 1), true);
  assert.strictEqual(S.canMoveSection(elementSample(), WORK, 1), false);
});

test('validateSectionName: trims, 1-40 chars', () => {
  assert.strictEqual(S.validateSectionName('  Work  '), 'Work');
  assert.strictEqual(S.validateSectionName('   '), null);
  assert.strictEqual(S.validateSectionName('x'.repeat(40)), 'x'.repeat(40));
  assert.strictEqual(S.validateSectionName('x'.repeat(41)), null);
});

test('tagChangesForMove: removes other section tags, adds the target (none for chats)', () => {
  assert.deepStrictEqual(S.tagChangesForMove(['u.keep', 'm.favourite', WORK], FAMILY), {
    remove: ['m.favourite', WORK],
    add: FAMILY,
  });
  assert.deepStrictEqual(S.tagChangesForMove([WORK, 'm.lowpriority'], 'chats'), {
    remove: [WORK, 'm.lowpriority'],
    add: null,
  });
  assert.deepStrictEqual(S.tagChangesForMove([WORK], WORK), { remove: [], add: null });
  assert.deepStrictEqual(S.tagChangesForMove([], 'm.favourite'), { remove: [], add: 'm.favourite' });
});

test('Element sample round-trip: rename back to the same name reproduces the same sections data', () => {
  const s = elementSample();
  const after = S.renameSection(s, FAMILY, 'Family');
  assert.deepStrictEqual(after['RoomList.CustomSectionData'], s['RoomList.CustomSectionData']);
  assert.deepStrictEqual(after['RoomList.OrderedCustomSections'], s['RoomList.OrderedCustomSections']);
});

test('newSectionTag: Element prefix + v4 uuid, even without crypto.randomUUID (plain-http pages)', () => {
  const re = /^element\.io\.section\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(S.newSectionTag(), re);
  const orig = crypto.randomUUID;
  try {
    crypto.randomUUID = undefined;
    const a = S.newSectionTag();
    assert.match(a, re);
    assert.notStrictEqual(a, S.newSectionTag());
  } finally {
    crypto.randomUUID = orig;
  }
});

// ---- Sections inside spaces (Element: room-list-v3/section.ts) ----

const CLUB = '!club:example.org';
const TEAMS = '!teams:example.org';
const OTHER = '!other:example.org';

test('roomsInSpace: rooms of the space and its nested sub-spaces, without the sub-spaces themselves', () => {
  // Club > { r1, r2, Teams > { t1, t2 } }; Other > { o1, t2 }; orphan has no parent.
  const roomToParents = new Map([
    ['!r1', new Set([CLUB])],
    ['!r2', new Set([CLUB])],
    [TEAMS, new Set([CLUB])],
    ['!t1', new Set([TEAMS])],
    ['!t2', new Set([TEAMS, OTHER])],
    ['!o1', new Set([OTHER])],
  ]);
  const spaces = new Set([CLUB, TEAMS, OTHER]);
  const all = ['!r1', '!r2', TEAMS, '!t1', '!t2', '!o1', '!orphan', CLUB, OTHER];
  const isSpace = (id) => spaces.has(id);
  assert.deepStrictEqual(S.roomsInSpace(CLUB, all, roomToParents, isSpace), ['!r1', '!r2', '!t1', '!t2']);
  assert.deepStrictEqual(S.roomsInSpace(TEAMS, all, roomToParents, isSpace), ['!t1', '!t2']);
  assert.deepStrictEqual(S.roomsInSpace(OTHER, all, roomToParents, isSpace), ['!t2', '!o1']);
});

test('roomsInSpace: survives a parent cycle', () => {
  const roomToParents = new Map([
    [CLUB, new Set([TEAMS])],
    [TEAMS, new Set([CLUB])],
    ['!r1', new Set([TEAMS])],
  ]);
  const isSpace = (id) => id === CLUB || id === TEAMS;
  assert.deepStrictEqual(S.roomsInSpace(CLUB, ['!r1', CLUB, TEAMS], roomToParents, isSpace), ['!r1']);
});

const spaceSettings = () => ({
  'RoomList.CustomSectionData': {
    [WORK]: { tag: WORK, name: 'Work', spaceId: 'home-space' },
    [FAMILY]: { tag: FAMILY, name: 'Family', spaceId: CLUB },
    [PROJECTS]: { tag: PROJECTS, name: 'Projects' }, // legacy: no spaceId
  },
  'RoomList.OrderedCustomSections': [FAMILY, WORK, PROJECTS, 'chats'],
});
const knownSpaces = (id) => id === CLUB || id === OTHER;
const visibleTags = (settings, spaceKey, byTagObj) => {
  const sections = S.getDisplaySections(settings);
  const byTag = new Map(sections.map((sec) => [sec.tag, byTagObj[sec.tag] ?? []]));
  return S.visibleSections(sections, byTag, spaceKey, knownSpaces).map((sec) => sec.tag);
};

test('visibleSections: an empty custom section shows only in the space it was created in', () => {
  const s = spaceSettings();
  assert.deepStrictEqual(visibleTags(s, CLUB, {}), [FAMILY, 'chats']);
  assert.deepStrictEqual(visibleTags(s, 'home-space', {}), [WORK, PROJECTS, 'chats']);
  assert.deepStrictEqual(visibleTags(s, OTHER, {}), ['chats']);
});

test("visibleSections: a custom section holding one of the space's rooms shows there; empty Favourites/Low Priority hidden", () => {
  const s = spaceSettings();
  assert.deepStrictEqual(visibleTags(s, OTHER, { [WORK]: ['!o1'], 'm.favourite': ['!o2'] }), [
    'm.favourite',
    WORK,
    'chats',
  ]);
  assert.deepStrictEqual(visibleTags(s, 'home-space', { 'm.lowpriority': ['!x'] }), [
    WORK,
    PROJECTS,
    'chats',
    'm.lowpriority',
  ]);
});

test('visibleSections: legacy (no spaceId) and unknown/left spaceId count as Home', () => {
  const s = spaceSettings();
  s['RoomList.CustomSectionData'][WORK].spaceId = '!left-space:example.org';
  assert.deepStrictEqual(visibleTags(s, 'home-space', {}), [WORK, PROJECTS, 'chats']);
  assert.deepStrictEqual(visibleTags(s, CLUB, {}), [FAMILY, 'chats']);
  assert.strictEqual(S.sectionSpaceKey(undefined, knownSpaces), 'home-space');
  assert.strictEqual(S.sectionSpaceKey('!left-space:example.org', knownSpaces), 'home-space');
  assert.strictEqual(S.sectionSpaceKey(CLUB, knownSpaces), CLUB);
  assert.strictEqual(S.sectionSpaceKey('home-space', knownSpaces), 'home-space');
});

test("createSection in a space stores that space's id; Home default unchanged", () => {
  const after = S.createSection(undefined, 'Club stuff', PROJECTS, CLUB);
  assert.deepStrictEqual(after['RoomList.CustomSectionData'][PROJECTS], {
    tag: PROJECTS,
    name: 'Club stuff',
    spaceId: CLUB,
  });
  const home = S.createSection(undefined, 'x', PROJECTS);
  assert.strictEqual(home['RoomList.CustomSectionData'][PROJECTS].spaceId, 'home-space');
});

test("sectionCategoryId: collapse state per space and per section; Home Chats keeps Cinny's id", () => {
  assert.strictEqual(S.sectionCategoryId('home-space', 'chats'), 'home|room');
  assert.strictEqual(S.sectionCategoryId('home-space', WORK), `home|section|${WORK}`);
  assert.strictEqual(S.sectionCategoryId(CLUB, WORK), `${CLUB}|section|${WORK}`);
  assert.strictEqual(S.sectionCategoryId(CLUB, 'chats'), `${CLUB}|section|chats`);
  assert.notStrictEqual(S.sectionCategoryId(CLUB, WORK), S.sectionCategoryId(OTHER, WORK));
});
