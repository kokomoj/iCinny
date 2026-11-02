// Small dialogs for room-list Sections: name a section, confirm deleting one.
import React, { FormEventHandler, useState } from 'react';
import FocusTrap from 'focus-trap-react';
import {
  Dialog,
  Overlay,
  OverlayCenter,
  OverlayBackdrop,
  Header,
  config,
  Box,
  Text,
  IconButton,
  Icon,
  Icons,
  Button,
  Input,
  color,
  Spinner,
} from 'folds';
import { stopPropagation } from '../../utils/keyboard';
import { MAX_SECTION_NAME, validateSectionName } from './sectionsLogic';

type DialogFrameProps = {
  title: string;
  onCancel: () => void;
  children: React.ReactNode;
};
function DialogFrame({ title, onCancel, children }: DialogFrameProps) {
  return (
    <Overlay open backdrop={<OverlayBackdrop />}>
      <OverlayCenter>
        <FocusTrap
          focusTrapOptions={{
            initialFocus: false,
            onDeactivate: onCancel,
            clickOutsideDeactivates: true,
            escapeDeactivates: stopPropagation,
          }}
        >
          <Dialog variant="Surface" data-room-sections-dialog="">
            <Header
              style={{ padding: `0 ${config.space.S200} 0 ${config.space.S400}` }}
              variant="Surface"
              size="500"
            >
              <Box grow="Yes">
                <Text size="H4">{title}</Text>
              </Box>
              <IconButton size="300" onClick={onCancel} radii="300" aria-label="Close">
                <Icon src={Icons.Cross} />
              </IconButton>
            </Header>
            {children}
          </Dialog>
        </FocusTrap>
      </OverlayCenter>
    </Overlay>
  );
}

type SectionNameDialogProps = {
  title: string;
  submitLabel: string;
  initialName?: string;
  onSubmit: (name: string) => Promise<unknown>;
  onCancel: () => void;
};
export function SectionNameDialog({
  title,
  submitLabel,
  initialName,
  onSubmit,
  onCancel,
}: SectionNameDialogProps) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const handleSubmit: FormEventHandler<HTMLFormElement> = (evt) => {
    evt.preventDefault();
    if (busy) return;
    const input = (evt.target as HTMLFormElement).sectionNameInput as HTMLInputElement | undefined;
    const name = validateSectionName(input?.value ?? '');
    if (!name) {
      setError(`Enter a name of 1 to ${MAX_SECTION_NAME} characters.`);
      return;
    }
    setBusy(true);
    setError(undefined);
    onSubmit(name).then(
      () => onCancel(),
      (err) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : 'Failed to save the section.');
      }
    );
  };

  return (
    <DialogFrame title={title} onCancel={onCancel}>
      <Box
        as="form"
        onSubmit={handleSubmit}
        style={{ padding: config.space.S400, paddingTop: 0 }}
        direction="Column"
        gap="400"
      >
        <Box direction="Column" gap="100">
          <Text size="L400">Section name</Text>
          <Input
            size="500"
            autoFocus
            name="sectionNameInput"
            variant="Background"
            defaultValue={initialName}
            maxLength={MAX_SECTION_NAME + 20}
            placeholder="e.g. Work"
            autoComplete="off"
          />
          {error && (
            <Text size="T200" style={{ color: color.Critical.Main }}>
              <b>{error}</b>
            </Text>
          )}
        </Box>
        <Button
          type="submit"
          variant="Primary"
          disabled={busy}
          before={busy ? <Spinner size="100" variant="Primary" fill="Solid" /> : undefined}
        >
          <Text size="B400">{submitLabel}</Text>
        </Button>
      </Box>
    </DialogFrame>
  );
}

type DeleteSectionDialogProps = {
  name: string;
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
};
export function DeleteSectionDialog({ name, onConfirm, onCancel }: DeleteSectionDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const handleDelete = () => {
    if (busy) return;
    setBusy(true);
    onConfirm().then(
      () => onCancel(),
      (err) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : 'Failed to delete the section.');
      }
    );
  };
  return (
    <DialogFrame title="Delete Section" onCancel={onCancel}>
      <Box style={{ padding: config.space.S400, paddingTop: 0 }} direction="Column" gap="400">
        <Text priority="400" size="T300">
          Delete <b>{name}</b>? Its rooms move back to Chats; you stay in them.
        </Text>
        {error && (
          <Text size="T200" style={{ color: color.Critical.Main }}>
            <b>{error}</b>
          </Text>
        )}
        <Button
          variant="Critical"
          onClick={handleDelete}
          disabled={busy}
          before={busy ? <Spinner size="100" variant="Critical" fill="Solid" /> : undefined}
        >
          <Text size="B400">Delete</Text>
        </Button>
      </Box>
    </DialogFrame>
  );
}
