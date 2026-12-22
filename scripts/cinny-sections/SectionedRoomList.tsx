// Home room list split into Element-compatible sections. Replaces Cinny's single
// "Rooms" category. Sections are virtual rows inside one virtualizer, like the
// space categories in Space.tsx.
import React, { MouseEventHandler, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { useVirtualizer } from '@tanstack/react-virtual';
import FocusTrap from 'focus-trap-react';
import {
  dropTargetForElements,
  draggable,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import {
  Box,
  color,
  config,
  Icon,
  IconButton,
  Icons,
  Line,
  Menu,
  MenuItem,
  PopOut,
  RectCords,
  Text,
} from 'folds';
import { useMatrixClient } from '../../hooks/useMatrixClient';
import { NavCategory, NavCategoryHeader } from '../../components/nav';
import { RoomNavCategoryButton, RoomNavItem } from '../room-nav';
import { VirtualTile } from '../../components/virtualizer';
import { useSelectedRoom } from '../../hooks/router/useSelectedRoom';
import { roomToUnreadAtom } from '../../state/room/roomToUnread';
import { useCategoryHandler } from '../../hooks/useCategoryHandler';
import {
  getRoomNotificationMode,
  useRoomsNotificationPreferencesContext,
} from '../../hooks/useRoomsNotificationPreferences';
import { factoryRoomIdByActivity, factoryRoomIdByAtoZ } from '../../utils/sort';
import { getHomeRoomPath, getSpaceRoomPath } from '../../pages/pathUtils';
import { getCanonicalAliasOrRoomId } from '../../utils/matrix';
import { stopPropagation } from '../../utils/keyboard';
import { mDirectAtom } from '../../state/mDirectList';
import { allRoomsAtom } from '../../state/room-list/roomList';
import { roomToParentsAtom } from '../../state/room/roomToParents';
import {
  CHATS_TAG,
  DisplaySection,
  HOME_SPACE_ID,
  assignRooms,
  canMoveSection,
  homeListRooms,
  roomsInSpace,
  sectionCategoryId,
  sectionsForList,
  SettingsContent,
  visibleSections,
} from './sectionsLogic';
import {
  createSection,
  deleteSection,
  getRoomTags,
  moveRoomToSection,
  moveSection,
  renameSection,
  SectionSpaceContext,
  useDisplaySections,
  useRoomTagsVersion,
  useSectionSettings,
  useSpaceExists,
} from './sectionsState';
import { DeleteSectionDialog, SectionNameDialog } from './SectionDialogs';

const ROOM_DRAG_KEY = 'roomSectionsRoomId';

type Row =
  | {
      type: 'header';
      key: string;
      section: DisplaySection;
      categoryId: string;
      first: boolean;
      visibleTags: string[];
    }
  | { type: 'room'; key: string; roomId: string };

function DraggableRoom({ roomId, children }: { roomId: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    // Links are natively draggable (as URLs); let the row itself be dragged instead.
    el.querySelectorAll('a').forEach((a) => a.setAttribute('draggable', 'false'));
    return draggable({
      element: el,
      getInitialData: () => ({ [ROOM_DRAG_KEY]: roomId }),
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    });
  });

  return (
    <div ref={ref} data-room-sections-room={roomId} style={{ opacity: dragging ? 0.4 : undefined }}>
      {children}
    </div>
  );
}

type SectionMenuProps = {
  section: DisplaySection;
  settings: SettingsContent | undefined;
  /** Section tags shown in this list; Move Up/Down step over the others. */
  visibleTags: string[];
  requestClose: () => void;
  onRename: () => void;
  onDelete: () => void;
};
const SectionMenu = React.forwardRef<HTMLDivElement, SectionMenuProps>(
  ({ section, settings, visibleTags, requestClose, onRename, onDelete }, ref) => {
    const mx = useMatrixClient();
    const move = (direction: -1 | 1) => {
      requestClose();
      moveSection(mx, section.tag, direction, visibleTags).catch(() => undefined);
    };
    const isVisible = (t: string) => visibleTags.includes(t);
    const canUp = canMoveSection(settings, section.tag, -1, isVisible);
    const canDown = canMoveSection(settings, section.tag, 1, isVisible);
    // People (Element's DM section) can only be moved; it has no name or tag to edit.
    const custom = section.kind === 'custom';
    return (
      <Menu ref={ref} style={{ maxWidth: '12rem', width: '100vw' }} data-room-sections-menu="">
        <Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
          {custom && (
            <MenuItem
              size="300"
              radii="300"
              onClick={onRename}
              after={<Icon size="100" src={Icons.Pencil} />}
            >
              <Text style={{ flexGrow: 1 }} as="span" size="T300" truncate>
                Rename
              </Text>
            </MenuItem>
          )}
          <MenuItem
            size="300"
            radii="300"
            disabled={!canUp}
            onClick={() => move(-1)}
            after={<Icon size="100" src={Icons.ArrowTop} />}
          >
            <Text style={{ flexGrow: 1 }} as="span" size="T300" truncate>
              Move Up
            </Text>
          </MenuItem>
          <MenuItem
            size="300"
            radii="300"
            disabled={!canDown}
            onClick={() => move(1)}
            after={<Icon size="100" src={Icons.ArrowBottom} />}
          >
            <Text style={{ flexGrow: 1 }} as="span" size="T300" truncate>
              Move Down
            </Text>
          </MenuItem>
        </Box>
        {custom && <Line variant="Surface" size="300" />}
        {custom && (
          <Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
            <MenuItem
              size="300"
              radii="300"
              variant="Critical"
              fill="None"
              onClick={onDelete}
              after={<Icon size="100" src={Icons.Delete} />}
            >
              <Text style={{ flexGrow: 1 }} as="span" size="T300" truncate>
                Delete Section
              </Text>
            </MenuItem>
          </Box>
        )}
      </Menu>
    );
  }
);

type SectionHeaderProps = {
  section: DisplaySection;
  categoryId: string;
  closed: boolean;
  first: boolean;
  settings: SettingsContent | undefined;
  visibleTags: string[];
  onToggle: MouseEventHandler<HTMLButtonElement>;
};
function SectionHeader({
  section,
  categoryId,
  closed,
  first,
  settings,
  visibleTags,
  onToggle,
}: SectionHeaderProps) {
  const mx = useMatrixClient();
  const mDirects = useAtomValue(mDirectAtom);
  const dropRef = useRef<HTMLDivElement>(null);
  const [dropOver, setDropOver] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<RectCords>();
  const [dialog, setDialog] = useState<'rename' | 'delete'>();
  const people = section.kind === 'people';

  useEffect(() => {
    const el = dropRef.current;
    if (!el) return undefined;
    // People has no tag of its own: dropping a DM there clears its section tags
    // (it then shows in People, as Element decides); other rooms can't go there.
    const accepts = (roomId: unknown) =>
      typeof roomId === 'string' && (!people || mDirects.has(roomId));
    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => accepts(source.data[ROOM_DRAG_KEY]),
      onDragEnter: () => setDropOver(true),
      onDragLeave: () => setDropOver(false),
      onDrop: ({ source }) => {
        setDropOver(false);
        const roomId = source.data[ROOM_DRAG_KEY] as string;
        moveRoomToSection(mx, roomId, people ? CHATS_TAG : section.tag).catch(() => undefined);
      },
    });
  }, [mx, section.tag, people, mDirects]);

  const custom = section.kind === 'custom';
  const hasMenu = custom || people;

  return (
    <div style={{ paddingTop: first ? undefined : config.space.S400 }}>
      <NavCategoryHeader
        ref={dropRef}
        data-room-sections-header={section.tag}
        style={{
          borderRadius: config.radii.R400,
          outline: dropOver ? `2px solid ${color.Primary.Main}` : undefined,
          backgroundColor: dropOver ? color.Primary.Container : undefined,
        }}
      >
        <Box grow="Yes" style={{ minWidth: 0 }}>
          <RoomNavCategoryButton closed={closed} data-category-id={categoryId} onClick={onToggle}>
            {section.name}
          </RoomNavCategoryButton>
        </Box>
        {hasMenu && (
          <IconButton
            size="300"
            radii="300"
            variant="Background"
            aria-label={`${section.name} section options`}
            aria-pressed={!!menuAnchor}
            onClick={(evt: React.MouseEvent<HTMLButtonElement>) =>
              setMenuAnchor(evt.currentTarget.getBoundingClientRect())
            }
          >
            <Icon size="50" src={Icons.VerticalDots} />
          </IconButton>
        )}
      </NavCategoryHeader>
      {hasMenu && (
        <PopOut
          anchor={menuAnchor}
          position="Bottom"
          align="End"
          offset={4}
          content={
            <FocusTrap
              focusTrapOptions={{
                initialFocus: false,
                returnFocusOnDeactivate: false,
                onDeactivate: () => setMenuAnchor(undefined),
                clickOutsideDeactivates: true,
                isKeyForward: (evt: KeyboardEvent) => evt.key === 'ArrowDown',
                isKeyBackward: (evt: KeyboardEvent) => evt.key === 'ArrowUp',
                escapeDeactivates: stopPropagation,
              }}
            >
              <SectionMenu
                section={section}
                settings={settings}
                visibleTags={visibleTags}
                requestClose={() => setMenuAnchor(undefined)}
                onRename={() => {
                  setMenuAnchor(undefined);
                  setDialog('rename');
                }}
                onDelete={() => {
                  setMenuAnchor(undefined);
                  setDialog('delete');
                }}
              />
            </FocusTrap>
          }
        />
      )}
      {dialog === 'rename' && (
        <SectionNameDialog
          title="Rename Section"
          submitLabel="Rename"
          initialName={section.name}
          onSubmit={(name) => renameSection(mx, section.tag, name)}
          onCancel={() => setDialog(undefined)}
        />
      )}
      {dialog === 'delete' && (
        <DeleteSectionDialog
          name={section.name}
          onConfirm={() => deleteSection(mx, section.tag)}
          onCancel={() => setDialog(undefined)}
        />
      )}
    </div>
  );
}

type CategoryAction = { type: 'PUT' | 'DELETE'; categoryId: string };
type SectionedRoomListProps = {
  rooms: string[];
  scrollRef: RefObject<HTMLDivElement>;
  /** Cinny's collapsed-category set (device-local, persisted by Cinny) and its setter. */
  closedCategories: Set<string>;
  setClosedCategories: (action: CategoryAction) => void;
  /** HOME_SPACE_ID for Home, else the room id of the space whose list this is. */
  spaceKey?: string;
};
export function SectionedRoomList({
  rooms,
  scrollRef,
  closedCategories,
  setClosedCategories,
  spaceKey = HOME_SPACE_ID,
}: SectionedRoomListProps) {
  const mx = useMatrixClient();
  const settings = useSectionSettings();
  const displaySections = useDisplaySections();
  const sections = useMemo(
    () => sectionsForList(displaySections, spaceKey),
    [displaySections, spaceKey]
  );
  const tagsVersion = useRoomTagsVersion();
  const spaceExists = useSpaceExists();
  const mDirects = useAtomValue(mDirectAtom);
  const allRooms = useAtomValue(allRoomsAtom);
  // Home also lists the joined DMs (Element's People section); spaces don't.
  const listRooms = useMemo(
    () => (spaceKey === HOME_SPACE_ID ? homeListRooms(rooms, allRooms, mDirects) : rooms),
    [rooms, allRooms, mDirects, spaceKey]
  );
  const selectedRoomId = useSelectedRoom();
  const roomToUnread = useAtomValue(roomToUnreadAtom);
  const notificationPreferences = useRoomsNotificationPreferencesContext();

  const handleCategoryClick = useCategoryHandler(setClosedCategories, (categoryId) =>
    closedCategories.has(categoryId)
  );

  const linkPath = (roomId: string) => {
    const roomIdOrAlias = getCanonicalAliasOrRoomId(mx, roomId);
    if (spaceKey === HOME_SPACE_ID) return getHomeRoomPath(roomIdOrAlias);
    return getSpaceRoomPath(getCanonicalAliasOrRoomId(mx, spaceKey), roomIdOrAlias);
  };

  const rows = useMemo(() => {
    const byTag = assignRooms(
      listRooms,
      (id) => getRoomTags(mx.getRoom(id)),
      sections,
      (id) => mDirects.has(id)
    );
    const out: Row[] = [];
    const visible = visibleSections(sections, byTag, spaceKey, spaceExists);
    const visibleTags = visible.map((s) => s.tag);
    visible.forEach((section) => {
      const all = byTag.get(section.tag) ?? [];
      const categoryId = sectionCategoryId(spaceKey, section.tag);
      const closed = closedCategories.has(categoryId);
      // Same as Cinny's Rooms category: A-Z when open; when closed, only unread
      // or selected rooms, by activity. People sorts the same way as Chats.
      let list = [...all].sort(closed ? factoryRoomIdByActivity(mx) : factoryRoomIdByAtoZ(mx));
      if (closed) list = list.filter((id) => roomToUnread.has(id) || id === selectedRoomId);
      out.push({
        type: 'header',
        key: `h:${section.tag}`,
        section,
        categoryId,
        first: out.length === 0,
        visibleTags,
      });
      list.forEach((roomId) => out.push({ type: 'room', key: `r:${roomId}`, roomId }));
    });
    return out;
    // tagsVersion: room.tags is mutated in place by the SDK.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mx,
    listRooms,
    mDirects,
    sections,
    spaceKey,
    spaceExists,
    closedCategories,
    roomToUnread,
    selectedRoomId,
    tagsVersion,
  ]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.type === 'header' ? 44 : 38),
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 10,
  });

  // The scroll container is an ancestor owned by Home / Space, and its ref is
  // attached after this component's layout effects ran, so the virtualizer saw
  // no scroll element on mount (in a space even one re-render after mount can
  // be too early). Re-render each frame until the virtualizer has it.
  // Use a timer, not requestAnimationFrame: rAF is paused while the window is
  // hidden or in the background, which left the list blank until it was shown.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (scrollRef.current && virtualizer.scrollElement === scrollRef.current) return undefined;
    const id = window.setTimeout(() => setTick((t) => t + 1), 16);
    return () => window.clearTimeout(id);
  });

  return (
    <SectionSpaceContext.Provider value={spaceKey}>
      <NavCategory
        data-room-sections-list={spaceKey}
        style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
      >
        {virtualizer.getVirtualItems().map((vItem) => {
          const row = rows[vItem.index];
          if (!row) return null;
          if (row.type === 'header') {
            return (
              <VirtualTile virtualItem={vItem} key={vItem.key} ref={virtualizer.measureElement}>
                <SectionHeader
                  section={row.section}
                  categoryId={row.categoryId}
                  closed={closedCategories.has(row.categoryId)}
                  first={row.first}
                  settings={settings}
                  visibleTags={row.visibleTags}
                  onToggle={handleCategoryClick}
                />
              </VirtualTile>
            );
          }
          const room = mx.getRoom(row.roomId);
          if (!room) return null;
          const direct = mDirects.has(row.roomId);
          return (
            <VirtualTile virtualItem={vItem} key={vItem.key} ref={virtualizer.measureElement}>
              <DraggableRoom roomId={row.roomId}>
                <RoomNavItem
                  room={room}
                  selected={selectedRoomId === row.roomId}
                  showAvatar={direct}
                  direct={direct}
                  linkPath={linkPath(row.roomId)}
                  notificationMode={getRoomNotificationMode(notificationPreferences, room.roomId)}
                />
              </DraggableRoom>
            </VirtualTile>
          );
        })}
      </NavCategory>
    </SectionSpaceContext.Provider>
  );
}

/**
 * Whether the user has a joined DM. Home lists DMs (People), so it is not
 * empty when there are DMs but no other Home rooms.
 */
export function useHasHomeDirects(): boolean {
  const mDirects = useAtomValue(mDirectAtom);
  const allRooms = useAtomValue(allRoomsAtom);
  return useMemo(() => allRooms.some((id) => mDirects.has(id)), [allRooms, mDirects]);
}

/**
 * A space's room list as sections: the space's rooms including those of its
 * nested sub-spaces (the sub-spaces themselves are not listed), as Element does.
 */
export function SpaceSectionedRoomList({
  spaceId,
  ...rest
}: Omit<SectionedRoomListProps, 'rooms' | 'spaceKey'> & { spaceId: string }) {
  const mx = useMatrixClient();
  const allRooms = useAtomValue(allRoomsAtom);
  const roomToParents = useAtomValue(roomToParentsAtom);
  const rooms = useMemo(
    () => roomsInSpace(spaceId, allRooms, roomToParents, (id) => !!mx.getRoom(id)?.isSpaceRoom()),
    [mx, spaceId, allRooms, roomToParents]
  );
  return <SectionedRoomList {...rest} rooms={rooms} spaceKey={spaceId} />;
}

/** "New Section" entry for the Home / space options menu (`spaceId` = the space it is made in). */
export function NewSectionMenuItem({
  requestClose,
  spaceId,
}: {
  requestClose: () => void;
  spaceId?: string;
}) {
  const mx = useMatrixClient();
  const [naming, setNaming] = useState(false);
  return (
    <>
      <MenuItem
        onClick={() => setNaming(true)}
        size="300"
        radii="300"
        after={<Icon size="100" src={Icons.Plus} />}
      >
        <Text style={{ flexGrow: 1 }} as="span" size="T300" truncate>
          New Section
        </Text>
      </MenuItem>
      {naming && (
        <SectionNameDialog
          title="New Section"
          submitLabel="Create"
          onSubmit={(name) => createSection(mx, name, undefined, spaceId)}
          onCancel={() => {
            setNaming(false);
            requestClose();
          }}
        />
      )}
    </>
  );
}
