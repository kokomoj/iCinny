// Right-click menu for text, links, images and the message box.
//
// Electron shows no menu of its own on right-click. Cinny opens its own
// message menu on a plain right-click on a message, but steps aside (no
// preventDefault) when text is selected, Alt is held, or the target is a
// link, image or input. Those right-clicks reach 'context-menu' here, and we
// show a native Cut/Copy/Paste menu like a browser would.
//
// buildTemplate() is pure (no Electron) so scripts/test-context-menu.js can
// check it; attach() wires it to a webContents.
'use strict';

const IS_MAC = process.platform === 'darwin';
const MAX_SUGGESTIONS = 5;

function isWebLink(url) {
  return /^(https?|mailto):/i.test(String(url || ''));
}

function shortText(s, n = 24) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/**
 * @param {object} params  Electron context-menu params
 * @param {object} act     actions: copy, cut, paste, pasteAndMatchStyle,
 *                         selectAll, undo, redo, replaceMisspelling(word),
 *                         addToDictionary(word), copyText(text),
 *                         openExternal(url), copyImage(x, y),
 *                         saveImage(url), lookUp()
 * @returns {Array} Menu template (empty = show nothing)
 */
function buildTemplate(params, act, { isMac = IS_MAC } = {}) {
  const p = params || {};
  const flags = p.editFlags || {};
  const selection = String(p.selectionText || '');
  const hasSelection = selection.trim().length > 0;
  const groups = [];

  // Spelling suggestions (message box only).
  if (p.isEditable && p.misspelledWord) {
    const g = (p.dictionarySuggestions || []).slice(0, MAX_SUGGESTIONS).map((word) => ({
      label: word,
      click: () => act.replaceMisspelling(word),
    }));
    if (!g.length) g.push({ label: 'No Guesses Found', enabled: false });
    g.push({ label: 'Add to Dictionary', click: () => act.addToDictionary(p.misspelledWord) });
    groups.push(g);
  }

  // Links.
  if (p.linkURL && isWebLink(p.linkURL)) {
    const mail = /^mailto:/i.test(p.linkURL);
    groups.push([
      { label: mail ? 'Send Email' : 'Open Link in Browser', click: () => act.openExternal(p.linkURL) },
      {
        label: mail ? 'Copy Email Address' : 'Copy Link',
        click: () => act.copyText(mail ? p.linkURL.replace(/^mailto:/i, '') : p.linkURL),
      },
    ]);
  }

  // Images.
  if (p.mediaType === 'image' && p.srcURL) {
    groups.push([
      { label: 'Copy Image', click: () => act.copyImage(p.x, p.y) },
      { label: 'Save Image As…', click: () => act.saveImage(p.srcURL) },
    ]);
  }

  // Text editing / copying.
  if (p.isEditable) {
    groups.push([
      { label: 'Undo', enabled: !!flags.canUndo, click: () => act.undo() },
      { label: 'Redo', enabled: !!flags.canRedo, click: () => act.redo() },
    ]);
    groups.push([
      { label: 'Cut', enabled: !!flags.canCut, click: () => act.cut() },
      { label: 'Copy', enabled: !!flags.canCopy, click: () => act.copy() },
      { label: 'Paste', enabled: !!flags.canPaste, click: () => act.paste() },
      { label: 'Paste and Match Style', enabled: !!flags.canPaste, click: () => act.pasteAndMatchStyle() },
      { label: 'Select All', enabled: flags.canSelectAll !== false, click: () => act.selectAll() },
    ]);
  } else if (hasSelection) {
    const g = [{ label: 'Copy', click: () => act.copy() }];
    if (isMac) g.push({ label: `Look Up “${shortText(selection)}”`, click: () => act.lookUp() });
    groups.push(g);
  }

  const template = [];
  groups.forEach((g, i) => {
    if (i) template.push({ type: 'separator' });
    template.push(...g);
  });
  return template;
}

// Paste as plain text, inline in the message box even when it's long (the
// Cinny long-paste patch otherwise turns long text into "Pasted text.txt").
// Stamp the page first, then paste, so the order is guaranteed.
function pasteInline(wc) {
  wc.executeJavaScript('window.icinnyPasteInlineAt = Date.now()', false)
    .catch(() => {})
    .then(() => { if (!wc.isDestroyed()) wc.pasteAndMatchStyle(); });
}

// Cmd+Shift+V (Mac) / Ctrl+Shift+V (Windows/Linux), no Alt.
function isPasteInlineKey(input, isMac = IS_MAC) {
  if (!input || input.type !== 'keyDown') return false;
  if (String(input.key).toLowerCase() !== 'v' || !input.shift || input.alt) return false;
  return isMac ? !!input.meta && !input.control : !!input.control && !input.meta;
}

function attach(wc, { Menu, clipboard, shell, BrowserWindow }) {
  wc.on('before-input-event', (event, input) => {
    if (!isPasteInlineKey(input)) return;
    event.preventDefault();
    pasteInline(wc);
  });
  wc.on('context-menu', (_event, params) => {
    const act = {
      copy: () => wc.copy(),
      cut: () => wc.cut(),
      paste: () => wc.paste(),
      pasteAndMatchStyle: () => pasteInline(wc),
      selectAll: () => wc.selectAll(),
      undo: () => wc.undo(),
      redo: () => wc.redo(),
      replaceMisspelling: (w) => wc.replaceMisspelling(w),
      addToDictionary: (w) => wc.session.addWordToSpellCheckerDictionary(w),
      copyText: (t) => clipboard.writeText(t),
      openExternal: (url) => { if (isWebLink(url)) shell.openExternal(url); },
      copyImage: (x, y) => wc.copyImageAt(x, y),
      saveImage: (url) => wc.downloadURL(url),
      lookUp: () => wc.showDefinitionForSelection(),
    };
    const template = buildTemplate(params, act);
    if (!template.length) return;
    Menu.buildFromTemplate(template).popup({ window: BrowserWindow.fromWebContents(wc) || undefined });
  });
}

module.exports = { buildTemplate, attach, isWebLink, isPasteInlineKey };
