// "Move to Section" entry for the room options menu (shared by every room list).
import React, { MouseEventHandler, useMemo, useState } from 'react';
import { Room } from 'matrix-js-sdk';
import FocusTrap from 'focus-trap-react';
import { Box, config, Icon, Icons, Line, Menu, MenuItem, PopOut, RectCords, Text } from 'folds';
import { useMatrixClient } from '../../hooks/useMatrixClient';
import { stopPropagation } from '../../utils/keyboard';
import { DisplaySection, sectionOfRoom } from './sectionsLogic';
import {
  createSection,
  getRoomTags,
  moveRoomToSection,
  useDisplaySections,
  useRoomTagsVersion,
  useSectionSpace,
} from './sectionsState';
import { SectionNameDialog } from './SectionDialogs';

export const sectionIcon = (section: DisplaySection) => {
  if (section.kind === 'favourite') return Icons.Star;
  if (section.kind === 'lowpriority') return Icons.ArrowBottom;
  if (section.kind === 'chats') return Icons.Hash;
  return Icons.Category;
};

type MoveToSectionMenuItemProps = {
  room: Room;
  requestClose: () => void;
};
export function MoveToSectionMenuItem({ room, requestClose }: MoveToSectionMenuItemProps) {
  const mx = useMatrixClient();
  const sections = useDisplaySections();
  const tagsVersion = useRoomTagsVersion();
  const spaceKey = useSectionSpace();
  const [cords, setCords] = useState<RectCords>();
  const [naming, setNaming] = useState(false);

  const current = useMemo(
    () => sectionOfRoom(getRoomTags(room), sections),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [room, sections, tagsVersion]
  );

  // Menu order: Favourites, custom sections, Low Priority, then "No section" (Chats).
  const items = useMemo(() => {
    const custom = sections.filter((s) => s.kind === 'custom');
    const fav = sections.filter((s) => s.kind === 'favourite');
    const low = sections.filter((s) => s.kind === 'lowpriority');
    const chats = sections.filter((s) => s.kind === 'chats');
    return [...fav, ...custom, ...low, ...chats];
  }, [sections]);

  const handleOpen: MouseEventHandler<HTMLButtonElement> = (evt) => {
    setCords(evt.currentTarget.getBoundingClientRect());
  };

  const handleSelect = (tag: string) => {
    setCords(undefined);
    requestClose();
    if (tag === current) return;
    moveRoomToSection(mx, room.roomId, tag).catch(() => undefined);
  };

  return (
    <>
      <PopOut
        anchor={cords}
        offset={5}
        position="Right"
        align="Start"
        content={
          <FocusTrap
            focusTrapOptions={{
              initialFocus: false,
              onDeactivate: () => setCords(undefined),
              clickOutsideDeactivates: true,
              isKeyForward: (evt: KeyboardEvent) =>
                evt.key === 'ArrowDown' || evt.key === 'ArrowRight',
              isKeyBackward: (evt: KeyboardEvent) =>
                evt.key === 'ArrowUp' || evt.key === 'ArrowLeft',
              escapeDeactivates: stopPropagation,
            }}
          >
            <Menu style={{ maxWidth: '16rem' }} data-room-sections-menu="">
              <Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
                {items.map((section) => {
                  const selected = section.tag === current;
                  const label = section.kind === 'chats' ? 'No section' : section.name;
                  return (
                    <MenuItem
                      key={section.tag}
                      size="300"
                      variant="Surface"
                      radii="300"
                      aria-pressed={selected}
                      onClick={() => handleSelect(section.tag)}
                      before={<Icon size="100" src={sectionIcon(section)} filled={selected} />}
                      after={selected ? <Icon size="100" src={Icons.Check} /> : undefined}
                    >
                      <Text size="T300" truncate>
                        {selected ? <b>{label}</b> : label}
                      </Text>
                    </MenuItem>
                  );
                })}
              </Box>
              <Line variant="Surface" size="300" />
              <Box direction="Column" gap="100" style={{ padding: config.space.S100 }}>
                <MenuItem
                  size="300"
                  variant="Surface"
                  radii="300"
                  onClick={() => {
                    setCords(undefined);
                    setNaming(true);
                  }}
                  before={<Icon size="100" src={Icons.Plus} />}
                >
                  <Text size="T300" truncate>
                    New Section…
                  </Text>
                </MenuItem>
              </Box>
            </Menu>
          </FocusTrap>
        }
      >
        <MenuItem
          size="300"
          radii="300"
          aria-pressed={!!cords}
          onClick={handleOpen}
          after={<Icon size="100" src={Icons.Category} />}
        >
          <Text style={{ flexGrow: 1 }} as="span" size="T300" truncate>
            Move to Section
          </Text>
        </MenuItem>
      </PopOut>
      {naming && (
        <SectionNameDialog
          title="New Section"
          submitLabel="Create and Move"
          onSubmit={(name) => createSection(mx, name, room.roomId, spaceKey)}
          onCancel={() => {
            setNaming(false);
            requestClose();
          }}
        />
      )}
    </>
  );
}
