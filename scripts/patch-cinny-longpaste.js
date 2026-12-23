// Build-time patch to Cinny's web source: a long plain-text paste into the
// message box becomes a "Pasted text.txt" attachment in the upload tray
// (like Claude does), instead of a wall of text in the message. It sits next
// to any screenshots/files and goes out with the message. Short pastes are
// unchanged. Cmd+Shift+V (Ctrl+Shift+V on Windows/Linux) pastes inline anyway.
//
// Patches src/app/hooks/useFilePasteHandler.ts (used only by RoomInput).
// Policy: like tooltips, not worth blocking a release — if the hook doesn't
// look like upstream 4.12.x, WARN and skip (exit 0). Idempotent.
'use strict';

const fs = require('fs');
const path = require('path');

const cinnyDir = process.argv[2] || path.join(__dirname, '..', '..', 'cinny-web');
const REL = 'src/app/hooks/useFilePasteHandler.ts';
const file = path.join(cinnyDir, REL);
const MARK = 'iCinny long-paste';

// Thresholds: whichever is hit first.
const MAX_CHARS = 2000;
const MAX_LINES = 40;

const warn = (msg) => console.warn(`longpaste patch: WARN ${msg}`);

const UPSTREAM = `import { useCallback, ClipboardEventHandler } from 'react';
import { getDataTransferFiles } from '../utils/dom';

export const useFilePasteHandler = (onPaste: (file: File[]) => void): ClipboardEventHandler =>
  useCallback(
    (evt) => {
      const files = getDataTransferFiles(evt.clipboardData);
      if (files) onPaste(files);
    },
    [onPaste]
  );
`;

const PATCHED = `import { useCallback, ClipboardEventHandler } from 'react';
import { getDataTransferFiles } from '../utils/dom';

// ${MARK}: long plain-text pastes become a "Pasted text.txt" attachment.
// Cmd/Ctrl+Shift+V pastes inline. Thresholds: ${MAX_CHARS} chars or ${MAX_LINES} lines.
export const LONG_PASTE_MAX_CHARS = ${MAX_CHARS};
export const LONG_PASTE_MAX_LINES = ${MAX_LINES};

// Paste inline (skip the attachment) when the paste comes within 1s of
// Cmd/Ctrl+Shift+V or the shell's "Paste and Match Style". The iCinny shell
// stamps window.icinnyPasteInlineAt itself (context-menu.js) because it
// handles those keys before the page; the keydown listener covers the web build.
// A timestamp, not a flag: macOS sends no keyup for V while Cmd is held.
type PasteInlineWindow = Window & { icinnyPasteInlineAt?: number };
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      const isInline = e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v';
      (window as PasteInlineWindow).icinnyPasteInlineAt = isInline ? Date.now() : 0;
    },
    true
  );
}

export const isLongPaste = (text: string): boolean =>
  text.length > LONG_PASTE_MAX_CHARS || text.split(/\\r\\n|\\r|\\n/).length > LONG_PASTE_MAX_LINES;

export const useFilePasteHandler = (onPaste: (file: File[]) => void): ClipboardEventHandler =>
  useCallback(
    (evt) => {
      const files = getDataTransferFiles(evt.clipboardData);
      if (files) {
        onPaste(files);
        return;
      }
      const w = window as PasteInlineWindow;
      const inline = Date.now() - (w.icinnyPasteInlineAt ?? 0) < 1000;
      w.icinnyPasteInlineAt = 0;
      if (inline) return;
      const text = evt.clipboardData?.getData('text/plain') ?? '';
      if (!isLongPaste(text)) return;
      evt.preventDefault();
      onPaste([new File([text], 'Pasted text.txt', { type: 'text/plain' })]);
    },
    [onPaste]
  );
`;

if (!fs.existsSync(file)) {
  warn(`${REL} not found — skipping`);
  console.log('longpaste: skipped');
  process.exit(0);
}
const src = fs.readFileSync(file, 'utf8');
if (src.includes(MARK)) {
  console.log('longpaste: applied (already)');
  process.exit(0);
}
if (src.replace(/\r\n/g, '\n') !== UPSTREAM) {
  warn(`${REL} differs from the 4.12.x hook — skipping (re-check on Cinny upgrade)`);
  console.log('longpaste: skipped');
  process.exit(0);
}
fs.writeFileSync(file, PATCHED);
console.log('longpaste: applied');
