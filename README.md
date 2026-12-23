# iCinny

A macOS app for [Matrix](https://matrix.org) chat: the [Cinny](https://github.com/cinnyapp/cinny) web client in an Electron (Chromium) shell, with a Dock unread badge, rich notifications, real file downloads, and signed automatic updates.

## Install

1. Download **[iCinny-mac-arm64.zip](https://github.com/kokomoj/iCinny/releases/latest/download/iCinny-mac-arm64.zip)** (Apple Silicon Macs).
2. Unzip it and drag **iCinny.app** into **Applications**.
3. Open it and sign in. The sign-in screen defaults to `matrix.org`; type your own homeserver there if your account lives elsewhere.

The app is signed with a Developer ID and notarized by Apple. It checks for updates shortly after launch and every 4 hours, and installs them when you choose **Restart Now** (or the next time you quit). You can also use **iCinny → Check for Updates…**.

## Copying and pasting

- **Right-click** text, links, images and the message box for Copy, Paste, Copy Link, Copy Image and spelling suggestions. (A plain right-click on a message still opens Cinny's message menu; select text first to copy it.)
- **Long pastes** (over 2,000 characters or 40 lines) are attached as **Pasted text.txt** next to any screenshots or files, instead of filling the message box. To paste long text into the message itself, use **Cmd+Shift+V** (Ctrl+Shift+V on Windows) or right-click → **Paste and Match Style**.

## Profiles

iCinny can run several copies side by side, each signed into a different account or homeserver and told apart by its Dock icon colour. Use the **Profiles** menu to:

- **New Profile…** — pick a name, an icon colour, and whether it opens automatically when iCinny starts. It launches as its own window right away.
- Switch to another profile — click its name in the menu; it opens (or comes to the front) as a separate copy.
- **Edit This Profile…** — rename it or change its colour (the Dock icon updates immediately).
- **Delete Profile…** — remove a profile and sign that account out on this Mac.

The original "iCinny" is the default profile and keeps its existing login. Named profiles store their data separately. Updates are handled by the default profile and apply to all of them together.

## Windows

1. Download the installer for your PC (Windows is in testing, so these come from the current pre-release, [build 37](https://github.com/kokomoj/iCinny/releases/tag/v4.12.8-b37)):
   - **[iCinny-win-x64-setup.exe](https://github.com/kokomoj/iCinny/releases/download/v4.12.8-b37/iCinny-win-x64-setup.exe)** for most PCs (Intel or AMD).
   - **[iCinny-win-arm64-setup.exe](https://github.com/kokomoj/iCinny/releases/download/v4.12.8-b37/iCinny-win-arm64-setup.exe)** for ARM PCs (for example Snapdragon laptops).
2. Run it. It installs for your user only, with no administrator prompt, and adds an **iCinny** Start-menu shortcut.

If a build is not code-signed, Windows SmartScreen shows "Windows protected your PC" on the first run: click **More info → Run anyway**. Signed builds don't show this warning (a brand-new signing certificate can still trigger it for a while until it builds up reputation).

On Windows, iCinny lives in the system tray: closing a window hides it, and **Quit** in the tray menu (or Ctrl+Q) exits. It checks for updates shortly after launch and every 4 hours, and **Check for Updates…** is in the tray menu and the ☰ menu. **Restart Now** installs the update and reopens your windows; **Later** installs it the next time you quit.

Where things are:
- The program: `%LOCALAPPDATA%\Programs\iCinny`
- Your data (sign-in, settings, cache): `%APPDATA%\iCinny`, and named profiles in `%APPDATA%\iCinny Profiles`

To uninstall, use **Settings → Apps → Installed apps → iCinny → Uninstall**. Your data is kept, so reinstalling brings back your sign-ins; delete the two `%APPDATA%` folders above to remove it too.

## How updates are protected

Each release publishes a `latest.json` feed. An update is only installed if:
- its SHA-256 matches the feed,
- the feed carries a valid Ed25519 signature from the release key (the public key ships inside the app), and
- the downloaded app passes a strict code-signature check and is signed by the same Apple Developer team.

Windows installs use their own feeds, `latest-win-x64.json` and `latest-win-arm64.json`, signed with the same release key. The signed text names the platform and architecture, so a Mac feed signature can't be reused for Windows (or x64 for ARM). A Windows update runs only if the installer's SHA-256 matches the feed and the feed signature is valid; and when the installed app is code-signed, the new installer must carry a valid Authenticode signature from the same publisher.

## Building

`scripts/release.sh` builds the Cinny web client at its latest stable tag, applies the shell patches in `scripts/`, packages with electron-builder, signs and notarizes, and publishes a GitHub release. With `--win` it also builds both Windows installers (`scripts/release-win.sh`) into the same release. Windows signing uses `scripts/sign-win.js` (jsign with Azure Trusted Signing), configured through an env file named by `ICINNY_WIN_SIGN_ENV`; `scripts/test-sign-win.sh` proves the hook with a throwaway self-signed certificate. Signing keys, certificates and Apple credentials are not in this repository.

## License

Cinny is licensed under the GNU AGPL-3.0, and so is this shell; see [LICENSE](LICENSE). The source for every published build is this repository plus the Cinny release tag named in the release notes.
