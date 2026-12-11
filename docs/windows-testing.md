# Testing iCinny on Windows

These checks need a real Windows 10 or 11 PC. They can't be run from a Mac build
machine. Use the x64 installer on a normal PC and the arm64 installer on an ARM PC
(for example a Snapdragon laptop). Tick each box and note anything odd.

Installers: `iCinny-win-x64-setup.exe` and `iCinny-win-arm64-setup.exe` from the release
page (test builds are named `iCinny-<version>-b<build>-test-win-<arch>-setup.exe`).
Sample profile names below ("Work", "Home") are just examples.

## 1. Install

- [ ] Double-click the installer. If the build is not code-signed, Windows SmartScreen
      warns: choose **More info → Run anyway**. A signed build shows the publisher name
      instead (right-click the .exe → Properties → Digital Signatures lists it).
- [ ] No administrator (UAC) prompt appears; the install finishes on its own.
- [ ] iCinny is installed under your user's `AppData\Local\Programs\iCinny`.
- [ ] A Start-menu shortcut called **iCinny** exists and opens the app.
- [ ] The app, taskbar and Start-menu icon is the blue chat bubble.
- [ ] **Settings → Apps** lists iCinny (with an Uninstall button).

## 2. Sign in

- [ ] Sign in to an account on matrix.org (password login).
- [ ] Sign in to an OAuth-only server (one that shows "Continue with <server>"): the system
      browser opens, you approve, and iCinny finishes signing in.
- [ ] Quit (tray → Quit iCinny) and start again: you are still signed in.
- [ ] Wait more than 10 minutes on the OAuth account: you stay signed in (token refresh).

## 3. Window and header bar

- [ ] The window has a thin coloured header bar instead of a normal title bar.
- [ ] Minimise, maximise and close buttons are at the right end of the bar and work.
- [ ] Their background matches the bar colour, and the symbols are readable (light on a
      dark theme, dark on a light theme). Switch Cinny's theme light/dark and check again.
- [ ] Dragging the bar moves the window; double-clicking it maximises/restores.
- [ ] The profile name in the bar is not hidden under the caption buttons.
- [ ] The **☰** button at the left of the bar opens the app menu (File, Edit, View,
      Window, Help) and each item works.

## 4. Notifications

- [ ] Allow notifications when asked. A message from another account shows a Windows toast
      with the sender, room and a preview.
- [ ] Clicking the toast brings iCinny to the front and opens that room.
- [ ] Close the window with X (it hides to the tray), get a new message, click the toast:
      the window comes back and opens the room.
- [ ] Toasts also show in the Windows notification centre, under the name iCinny.

## 5. Unread count

- [ ] With unread messages, the taskbar button shows a red badge with the count (1–9,
      then "9+").
- [ ] Reading everything removes the badge.
- [ ] When a new message arrives while iCinny is not the active window, its taskbar
      button flashes; it stops when you switch to iCinny.
- [ ] The tray icon gets a red dot when anything is unread, and hovering it shows
      "iCinny — N unread".

## 6. Tray, close and quit

- [ ] An iCinny icon is in the system tray (it may be under the ^ overflow arrow).
- [ ] Clicking the X hides the window; iCinny keeps running in the tray and messages
      still arrive.
- [ ] Clicking the tray icon brings back the last window you used.
- [ ] Right-click the tray icon: the menu lists each profile (ticked when its window is
      showing), **Profiles…**, **Check for Updates…**, **Start iCinny when Windows starts**,
      and **Quit iCinny**.
- [ ] **Check for Updates…** answers with a plain dialog: "iCinny is up to date", or
      "No updates available … no newer release yet" while no release with Windows
      installers has been promoted (see section 12 for the real update test).
- [ ] **Quit iCinny** (tray), **File → Quit iCinny** and **Ctrl+Q** each really quit (the
      tray icon disappears, and Task Manager shows no iCinny left).
- [ ] **Ctrl+W** hides the current window, like X.
- [ ] Starting iCinny again from the Start menu while it is hidden in the tray brings the
      window back (no second copy starts).
- [ ] With iCinny running (window hidden), restart or sign out of Windows: Windows does
      not wait on iCinny or say it is preventing shutdown.

## 7. Start at login

- [ ] **Start iCinny when Windows starts** is off after a fresh install.
- [ ] Turn it on, sign out and back in: iCinny starts.
- [ ] Turn it off, sign out and back in: iCinny does not start.
- [ ] Task Manager → Startup apps shows iCinny with the matching state.

## 8. Profiles

- [ ] **File → New Profile…** creates a profile ("Work", red): a second window opens
      with a red header bar, and it asks you to sign in (separate account).
- [ ] There is still only one iCinny in the taskbar group and one tray icon.
- [ ] **Ctrl+`** switches between the profile windows; the **Window** menu lists them.
- [ ] Once two profiles exist, toasts start with the profile's coloured dot and name and
      show the profile's coloured icon.
- [ ] Each profile window has its own taskbar badge for its own unread count.
- [ ] **File → Edit This Profile…** renames/recolours: the bar and caption-button colours
      update straight away.
- [ ] Hide a profile window with X, then quit and restart: it opens again.
- [ ] **File → Delete Profile → Work…** removes it and closes its window for good.
- [ ] The editor opens from the tray (**Profiles…**) even when every window is hidden.

## 9. Everyday features

- [ ] Room list Sections (Favourites, custom sections) work and match Element.
- [ ] Downloading a file shows a Save As dialog and saves where you choose.
- [ ] Links open in the default browser.
- [ ] Voice/video call: Windows asks for the microphone/camera, and it works.
- [ ] View → Zoom In/Out/Reset and Toggle Full Screen work.

## 10. Uninstall

- [ ] Uninstall from **Settings → Apps**: no admin prompt; the Start-menu shortcut and the
      program folder are gone.
- [ ] Reinstall: you are still signed in and your profiles are still there (uninstall
      keeps the data in `AppData\Roaming`).

## 11. ARM64

- [ ] On an ARM PC, install the **arm64** installer and repeat sections 1, 3, 4, 5 and 6.
- [ ] Task Manager → Details, column "Architecture" (or "Platform"): iCinny.exe shows
      ARM64, not x64 emulation.

## 12. Updates

Installed copies follow `releases/latest/download/latest-win-<x64|arm64>.json`, which
GitHub serves from the newest **non-pre-release** only. So a build published as a
pre-release is never seen by the updater until it is promoted to the latest release.

1. Install build N from a promoted release (or from its pre-release page, then promote
   it), and note **About iCinny** shows build N.
2. Publish build N+1 with `release.sh --win --prerelease`.
   - [ ] **Check for Updates…** still says there's nothing newer (pre-releases are
         invisible to the updater). This is expected.
3. Promote N+1 (mark it as the latest release on GitHub).
   - [ ] **Check for Updates…** now downloads it (allow a minute for ~125 MB) and shows
         "iCinny update ready (… build N+1)" with **Restart Now** / **Later**.
   - [ ] **Restart Now**: all iCinny windows close, the installer runs silently (no
         wizard, no admin prompt) and iCinny starts again by itself with the profile
         windows that were open. **About** shows build N+1; you're still signed in.
4. Repeat with build N+2 and choose **Later**, then **Quit iCinny** from the tray.
   - [ ] The update installs in the background and iCinny stays closed; starting it
         from the Start menu shows build N+2.
5. Background check: leave build N+2 running when N+3 is promoted.
   - [ ] Within ~15 seconds of the next start (or within 4 hours while running) the
         "update ready" dialog appears without using the menu.
6. Signed builds only (both N and N+1 signed by the same publisher):
   - [ ] The update installs as above. In `%APPDATA%\iCinny\updates` the downloaded
         installer is cleaned up on the next start.
   - [ ] (Optional, needs a second build signed by a different certificate or unsigned,
         published to a test repository) The update is refused: the dialog says
         "Couldn't check for updates" and nothing is installed.
7. ARM64: repeat step 3 on an ARM PC; the arm64 install downloads
   `iCinny-win-arm64-setup.exe`, not the x64 one.
