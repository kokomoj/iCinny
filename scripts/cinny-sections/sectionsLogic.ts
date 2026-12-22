// Room-list Sections: pure logic (no React, no matrix-js-sdk).
//
// Storage is exactly Element Web's, so sections are shared between the apps:
//  - A room is in a section by carrying that section's tag in its `m.tag`
//    account data: `m.favourite`, `m.lowpriority`, or a custom
//    `element.io.section.<uuid>` tag.
//  - Section names and order live in the account-level settings event
//    `im.vector.web.settings`, keys `RoomList.CustomSectionData` and
//    `RoomList.OrderedCustomSections`. Every other key in that event belongs to
//    Element and is preserved on write.
//
// Written as erasable-syntax TypeScript (no enums/namespaces) so it can be
// loaded directly by Node's type stripping for unit tests.

export const SETTINGS_EVENT_TYPE = 'im.vector.web.settings';
export const SECTION_DATA_KEY = 'RoomList.CustomSectionData';
export const SECTION_ORDER_KEY = 'RoomList.OrderedCustomSections';

export const CUSTOM_SECTION_TAG_PREFIX = 'element.io.section.';
export const CHATS_TAG = 'chats';
export const FAVOURITE_TAG = 'm.favourite';
export const LOW_PRIORITY_TAG = 'm.lowpriority';
export const PEOPLE_TAG = 'im.vector.fake.direct';
/** Element's MetaSpace.Home key, stored as the spaceId of sections made in Home. */
export const HOME_SPACE_ID = 'home-space';

export type SettingsContent = Record<string, unknown>;

export type CustomSection = {
  tag: string;
  name: string;
  spaceId?: string;
};

export type CustomSectionData = Record<string, CustomSection>;

export const isCustomSectionTag = (tag: unknown): tag is string =>
  typeof tag === 'string' && tag.startsWith(CUSTOM_SECTION_TAG_PREFIX);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Valid custom sections from the settings content; malformed entries are dropped. */
export function parseSectionData(settings: SettingsContent | undefined): CustomSectionData {
  const raw = settings?.[SECTION_DATA_KEY];
  if (!isRecord(raw)) return {};
  const out: CustomSectionData = {};
  Object.entries(raw).forEach(([key, value]) => {
    if (!isRecord(value)) return;
    if (!isCustomSectionTag(value.tag) || value.tag !== key) return;
    if (typeof value.name !== 'string') return;
    const section: CustomSection = { tag: value.tag, name: value.name };
    if (typeof value.spaceId === 'string') section.spaceId = value.spaceId;
    out[key] = section;
  });
  return out;
}

export type SectionKind = 'favourite' | 'people' | 'custom' | 'chats' | 'lowpriority';

/** Element's account setting (default true) that shows the People section. */
export const SHOW_PEOPLE_KEY = 'RoomList.showPeopleSection';
export const showPeopleSection = (settings: SettingsContent | undefined): boolean =>
  settings?.[SHOW_PEOPLE_KEY] !== false;

export type DisplaySection = {
  tag: string;
  name: string;
  kind: SectionKind;
  /** Custom sections only: the space it was created in, as stored (may be absent or stale). */
  spaceId?: string;
};

const rawOrder = (settings: SettingsContent | undefined): string[] => {
  const raw = settings?.[SECTION_ORDER_KEY];
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter((t): t is string => {
    if (typeof t !== 'string' || seen.has(t)) return false;
    seen.add(t);
    return true;
  });
};

/**
 * The reorderable list as it should be stored: the stored order with deleted
 * custom sections removed, every existing custom section present (missing ones
 * go just above Chats), `chats` appended and People (`im.vector.fake.direct`)
 * prepended when absent — the same shape Element writes. Unknown entries keep
 * their place.
 */
export function getReorderable(settings: SettingsContent | undefined): string[] {
  const data = parseSectionData(settings);
  const order = rawOrder(settings).filter((t) => !isCustomSectionTag(t) || t in data);
  if (!order.includes(CHATS_TAG)) order.push(CHATS_TAG);
  if (!order.includes(PEOPLE_TAG)) order.unshift(PEOPLE_TAG);
  Object.keys(data).forEach((tag) => {
    if (!order.includes(tag)) order.splice(order.indexOf(CHATS_TAG), 0, tag);
  });
  return order;
}

/**
 * Sections in display order, as Element's getOrderedSectionTags: Favourites,
 * then People / custom sections / Chats in stored order, then Low Priority.
 * People is left out when Element's `RoomList.showPeopleSection` is false.
 */
export function getDisplaySections(settings: SettingsContent | undefined): DisplaySection[] {
  const data = parseSectionData(settings);
  const people = showPeopleSection(settings);
  const middle: DisplaySection[] = [];
  getReorderable(settings).forEach((tag) => {
    if (tag === CHATS_TAG) middle.push({ tag, name: 'Chats', kind: 'chats' });
    else if (tag === PEOPLE_TAG) {
      if (people) middle.push({ tag, name: 'People', kind: 'people' });
    } else if (isCustomSectionTag(tag) && data[tag]) {
      const section: DisplaySection = { tag, name: data[tag].name, kind: 'custom' };
      if (data[tag].spaceId !== undefined) section.spaceId = data[tag].spaceId;
      middle.push(section);
    }
  });
  return [
    { tag: FAVOURITE_TAG, name: 'Favourites', kind: 'favourite' },
    ...middle,
    { tag: LOW_PRIORITY_TAG, name: 'Low Priority', kind: 'lowpriority' },
  ];
}

/**
 * The section a room is shown in — Element's SectionFilter.keyFor
 * (apps/web/src/stores/room-list-v3/skip-list/filters/SectionFilter.ts):
 * the first displayed section whose tag the room carries wins (a tag the user
 * applied beats being a DM); otherwise a DM goes to People when People is
 * displayed; everything else goes to Chats. (Invites are not in Cinny's lists.)
 */
export function sectionOfRoom(roomTags: string[], sections: DisplaySection[], isDirect = false): string {
  const found = sections.find((s) => s.kind !== 'chats' && roomTags.includes(s.tag));
  if (found) return found.tag;
  if (isDirect && sections.some((s) => s.kind === 'people')) return PEOPLE_TAG;
  return CHATS_TAG;
}

/** Room ids grouped by section tag (every displayed section gets an entry, in display order). */
export function assignRooms(
  roomIds: string[],
  getRoomTags: (roomId: string) => string[],
  sections: DisplaySection[],
  isDirect: (roomId: string) => boolean = () => false
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  sections.forEach((s) => out.set(s.tag, []));
  roomIds.forEach((roomId) => {
    out.get(sectionOfRoom(getRoomTags(roomId), sections, isDirect(roomId)))?.push(roomId);
  });
  return out;
}

/** The sections a room list can use: People only in Home (space lists are unchanged). */
export function sectionsForList(sections: DisplaySection[], spaceKey: string): DisplaySection[] {
  if (spaceKey === HOME_SPACE_ID) return sections;
  return sections.filter((s) => s.kind !== 'people');
}

/**
 * Home's room list: Cinny's Home rooms (rooms in no space, DMs excluded) plus
 * the joined DMs (`joinedRooms` ∩ `directs`), each once, Home rooms first.
 */
export function homeListRooms(homeRooms: string[], joinedRooms: string[], directs: Set<string>): string[] {
  const seen = new Set(homeRooms);
  const out = [...homeRooms];
  joinedRooms.forEach((id) => {
    if (directs.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  });
  return out;
}

/** A fresh custom section tag, as Element makes them. */
export const newSectionTag = (): string => `${CUSTOM_SECTION_TAG_PREFIX}${uuidV4()}`;

// crypto.randomUUID only exists in secure contexts; getRandomValues works everywhere.
function uuidV4(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** New settings content with the sections data/order replaced; every other key is kept. */
const withSections = (
  settings: SettingsContent | undefined,
  data: CustomSectionData,
  order: string[]
): SettingsContent => ({
  ...(settings ?? {}),
  [SECTION_DATA_KEY]: data,
  [SECTION_ORDER_KEY]: order,
});

/**
 * Where a section "lives" for empty-section visibility: its stored spaceId when
 * that is Home or a space the user is still in, else Home (legacy sections
 * without a spaceId, or a space since left) — as Element does.
 */
export function sectionSpaceKey(
  spaceId: string | undefined,
  spaceExists: (spaceId: string) => boolean
): string {
  if (typeof spaceId !== 'string' || spaceId === HOME_SPACE_ID) return HOME_SPACE_ID;
  return spaceExists(spaceId) ? spaceId : HOME_SPACE_ID;
}

/**
 * The sections to show in one room list (`spaceKey` = HOME_SPACE_ID or a space
 * room id), given its rooms already grouped by `assignRooms`: Favourites and Low
 * Priority only when they hold a room; Chats always; a custom section when it
 * holds one of this list's rooms, or, when empty, only in the space it was
 * created in.
 */
export function visibleSections(
  sections: DisplaySection[],
  byTag: Map<string, string[]>,
  spaceKey: string,
  spaceExists: (spaceId: string) => boolean
): DisplaySection[] {
  return sections.filter((s) => {
    const count = byTag.get(s.tag)?.length ?? 0;
    if (s.kind === 'chats') return true;
    if (count > 0) return true;
    if (s.kind === 'custom') return sectionSpaceKey(s.spaceId, spaceExists) === spaceKey;
    return false;
  });
}

/**
 * Rooms (not spaces) under `spaceId`, including those of nested sub-spaces,
 * in `roomIds` order. `roomToParents` maps a child to the spaces listing it.
 */
export function roomsInSpace(
  spaceId: string,
  roomIds: string[],
  roomToParents: Map<string, Set<string>>,
  isSpace: (roomId: string) => boolean
): string[] {
  const hasAncestor = (roomId: string): boolean => {
    const seen = new Set<string>([roomId]);
    const stack = [...(roomToParents.get(roomId) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (id === spaceId) return true;
      if (!seen.has(id)) {
        seen.add(id);
        stack.push(...(roomToParents.get(id) ?? []));
      }
    }
    return false;
  };
  return roomIds.filter((id) => !isSpace(id) && hasAncestor(id));
}

/**
 * Id of a section's collapsed state in Cinny's closed-categories set, per room
 * list and per section. Home's Chats keeps Cinny's original Home category id
 * ('home|room', as makeNavCategoryId builds it) so its state carries over.
 */
export function sectionCategoryId(spaceKey: string, tag: string): string {
  if (spaceKey === HOME_SPACE_ID) return tag === CHATS_TAG ? 'home|room' : `home|section|${tag}`;
  return `${spaceKey}|section|${tag}`;
}

export function createSection(
  settings: SettingsContent | undefined,
  name: string,
  tag: string,
  spaceId: string = HOME_SPACE_ID
): SettingsContent {
  if (!isCustomSectionTag(tag)) throw new Error(`not a section tag: ${tag}`);
  const data: CustomSectionData = {
    ...parseSectionData(settings),
    [tag]: { tag, name, spaceId },
  };
  const order = getReorderable(settings).filter((t) => t !== tag);
  order.splice(order.indexOf(CHATS_TAG), 0, tag);
  return withSections(settings, data, order);
}

export function renameSection(
  settings: SettingsContent | undefined,
  tag: string,
  name: string
): SettingsContent {
  const data = parseSectionData(settings);
  if (!data[tag]) return { ...(settings ?? {}) };
  return withSections(
    settings,
    { ...data, [tag]: { ...data[tag], name } },
    getReorderable(settings)
  );
}

/** Removes the section's name/order entry. The caller untags its rooms (they go back to Chats). */
export function deleteSection(settings: SettingsContent | undefined, tag: string): SettingsContent {
  const data = parseSectionData(settings);
  delete data[tag];
  const order = getReorderable(settings).filter((t) => t !== tag);
  return withSections(settings, data, order);
}

/** Reorderable sections that are displayed: Chats, existing custom sections, People unless Element hides it. */
const isVisibleReorderable = (tag: string, data: CustomSectionData, people: boolean) =>
  tag === CHATS_TAG || (tag === PEOPLE_TAG && people) || (isCustomSectionTag(tag) && tag in data);

/**
 * The section a section would swap with (-1 = up, 1 = down), if any.
 * `isVisible` limits it to the sections shown in the current list (People is
 * not shown in spaces or without DMs; empty custom sections only in their own
 * space), so one click always moves past a section the user can see.
 */
const moveNeighbour = (
  settings: SettingsContent | undefined,
  tag: string,
  direction: -1 | 1,
  isVisible: (tag: string) => boolean = () => true
): string | undefined => {
  const data = parseSectionData(settings);
  const people = showPeopleSection(settings);
  const visible = getReorderable(settings).filter(
    (t) => t === tag || (isVisibleReorderable(t, data, people) && isVisible(t))
  );
  const i = visible.indexOf(tag);
  if (i === -1) return undefined;
  return visible[i + direction];
};

export const canMoveSection = (
  settings: SettingsContent | undefined,
  tag: string,
  direction: -1 | 1,
  isVisible?: (tag: string) => boolean
): boolean => moveNeighbour(settings, tag, direction, isVisible) !== undefined;

/** Moves a section one place up (-1) or down (1) among the displayed sections. */
export function moveSection(
  settings: SettingsContent | undefined,
  tag: string,
  direction: -1 | 1,
  isVisible?: (tag: string) => boolean
): SettingsContent {
  const data = parseSectionData(settings);
  const order = getReorderable(settings);
  const neighbour = moveNeighbour(settings, tag, direction, isVisible);
  if (neighbour === undefined) return withSections(settings, data, order);
  const without = order.filter((t) => t !== tag);
  const at = without.indexOf(neighbour);
  without.splice(direction === -1 ? at : at + 1, 0, tag);
  return withSections(settings, data, without);
}

export const MAX_SECTION_NAME = 40;

/** Trimmed name when valid (1-40 chars), else null. */
export function validateSectionName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_SECTION_NAME) return null;
  return trimmed;
}

const isSectionTag = (tag: string) =>
  tag === FAVOURITE_TAG || tag === LOW_PRIORITY_TAG || isCustomSectionTag(tag);

/**
 * Tag edits to put a room in `target`: every other section tag (Favourite, Low
 * Priority, custom) comes off; the target tag goes on (nothing for Chats).
 */
export function tagChangesForMove(
  roomTags: string[],
  target: string
): { remove: string[]; add: string | null } {
  const remove = roomTags.filter((t) => isSectionTag(t) && t !== target);
  const add = target === CHATS_TAG || roomTags.includes(target) ? null : target;
  return { remove, add };
}
