// Room-list Sections: React hooks + Matrix writes. Pure rules live in
// sectionsLogic.ts; this file only reads/writes account data and room tags.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { MatrixClient, Room, RoomEvent } from 'matrix-js-sdk';
import { useAtomValue } from 'jotai';
import { useMatrixClient } from '../../hooks/useMatrixClient';
import { useAccountData } from '../../hooks/useAccountData';
import { mDirectAtom } from '../../state/mDirectList';
import {
  HOME_SPACE_ID,
  SETTINGS_EVENT_TYPE,
  SettingsContent,
  DisplaySection,
  getDisplaySections,
  tagChangesForMove,
  newSectionTag,
  createSection as createSectionContent,
  renameSection as renameSectionContent,
  deleteSection as deleteSectionContent,
  moveSection as moveSectionContent,
} from './sectionsLogic';

/** Live `im.vector.web.settings` content (updates when Element or another device writes it). */
export const useSectionSettings = (): SettingsContent | undefined => {
  const evt = useAccountData(SETTINGS_EVENT_TYPE);
  return useMemo(() => evt?.getContent() as SettingsContent | undefined, [evt]);
};

export const useDisplaySections = (): DisplaySection[] => {
  const settings = useSectionSettings();
  return useMemo(() => getDisplaySections(settings), [settings]);
};

/** Bumps whenever any room's `m.tag` changes, so memoised section lists recompute. */
export const useRoomTagsVersion = (): number => {
  const mx = useMatrixClient();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const onTags = () => setVersion((v) => v + 1);
    mx.on(RoomEvent.Tags, onTags);
    return () => {
      mx.removeListener(RoomEvent.Tags, onTags);
    };
  }, [mx]);
  return version;
};

export const getRoomTags = (room: Room | null | undefined): string[] =>
  room ? Object.keys(room.tags ?? {}) : [];

// Writes are serialised so two quick edits never read the same stale settings.
let queue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
};

const readSettings = (mx: MatrixClient): SettingsContent | undefined =>
  mx.getAccountData(SETTINGS_EVENT_TYPE as never)?.getContent() as SettingsContent | undefined;

// setAccountData resolves once the change has come back over sync.
const writeSettings = (mx: MatrixClient, content: SettingsContent) =>
  mx.setAccountData(SETTINGS_EVENT_TYPE as never, content as never);

const applyRoomMove = async (mx: MatrixClient, roomId: string, target: string) => {
  const { remove, add } = tagChangesForMove(getRoomTags(mx.getRoom(roomId)), target);
  // eslint-disable-next-line no-restricted-syntax
  for (const tag of remove) {
    // eslint-disable-next-line no-await-in-loop
    await mx.deleteRoomTag(roomId, tag);
  }
  if (add) await mx.setRoomTag(roomId, add, {});
};

/** Put a room in a section (`chats` = no section). */
export const moveRoomToSection = (mx: MatrixClient, roomId: string, target: string) =>
  enqueue(() => applyRoomMove(mx, roomId, target));

/** Create a section (above Chats) in `spaceId` (Home by default); optionally move a room into it. Resolves to the new tag. */
export const createSection = (mx: MatrixClient, name: string, roomId?: string, spaceId?: string) =>
  enqueue(async () => {
    const tag = newSectionTag();
    await writeSettings(mx, createSectionContent(readSettings(mx), name, tag, spaceId));
    if (roomId) await applyRoomMove(mx, roomId, tag);
    return tag;
  });

/**
 * The room list a component is rendered in: HOME_SPACE_ID, or the space room id
 * when inside a space's list. "New Section…" from a room's menu uses it as the
 * new section's spaceId.
 */
export const SectionSpaceContext = createContext<string>(HOME_SPACE_ID);
export const useSectionSpace = () => useContext(SectionSpaceContext);

/** True for a space the user is joined to (Element: an existing space), else the section counts as Home. */
export const useSpaceExists = (): ((spaceId: string) => boolean) => {
  const mx = useMatrixClient();
  return useCallback(
    (spaceId: string) => {
      const room = mx.getRoom(spaceId);
      return !!room && room.isSpaceRoom() && room.getMyMembership() === 'join';
    },
    [mx]
  );
};

export const renameSection = (mx: MatrixClient, tag: string, name: string) =>
  enqueue(() => writeSettings(mx, renameSectionContent(readSettings(mx), tag, name)));

export const moveSection = (
  mx: MatrixClient,
  tag: string,
  direction: -1 | 1,
  /** Section tags shown in the list the move was made from (moves step over hidden ones). */
  visibleTags?: string[]
) =>
  enqueue(() =>
    writeSettings(
      mx,
      moveSectionContent(
        readSettings(mx),
        tag,
        direction,
        visibleTags ? (t: string) => visibleTags.includes(t) : undefined
      )
    )
  );

/**
 * A joined DM: shown in Home's People section (or another section it is
 * tagged into), so Home's room route must open it too.
 */
export const useIsHomeDirectRoom = (room: Room | null | undefined): boolean => {
  const mDirects = useAtomValue(mDirectAtom);
  return !!room && mDirects.has(room.roomId) && room.getMyMembership() === 'join';
};

/** Delete a section; its rooms are untagged and go back to Chats. */
export const deleteSection = (mx: MatrixClient, tag: string) =>
  enqueue(async () => {
    await writeSettings(mx, deleteSectionContent(readSettings(mx), tag));
    const tagged = mx.getRooms().filter((r: Room) => r.tags && tag in r.tags);
    await Promise.all(tagged.map((r: Room) => mx.deleteRoomTag(r.roomId, tag)));
  });
