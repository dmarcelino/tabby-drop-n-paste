# tabby-drop-n-paste

Paste or drag and drop **files, folders and screenshots** into remote TUIs (Claude Code, Codex, …) running over SSH in Tabby.

In an SSH tab, paste with any of `Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click or middle-click. If the clipboard holds

| Clipboard | Result |
|---|---|
| a screenshot / copied image (pixels) | uploaded as `clipboard.png` |
| **files or folders** copied in the file manager, of any type | uploaded **unchanged** with their original names; folders with everything inside; several items at once (Windows lists them via the built-in PowerShell) |
| text | normal paste |

everything is packed into one tar stream, sent over the tab's **existing SSH connection** (built-in SSH tabs: new exec channel, no extra login) and unpacked into a new folder per paste, `~/.cache/tabby-drop-n-paste/<YYYYMMDD-HHMMSS-pid>/`, on the host (the folder can be changed in [Settings](#settings)). The absolute path of each pasted item is then typed at the cursor, followed by a space.

**Nothing to install on the host**: it only needs POSIX `sh` and `tar` (plus `mkdir`, `date`, `chmod`, `find`). If `tar` is missing, the paste stops with *tar not found on host* before anything is sent, and the normal paste happens instead. No X11/Wayland needed.

Client side: Linux (X11/Wayland), macOS, Windows — local tabs and text pastes are untouched.

## What gets uploaded

- **Names are kept exactly**, including spaces, several dots, no extension or a leading dot. They travel inside the archive and never pass through a shell on the host. When two pasted items have the same name (copied from different folders; names are compared ignoring case, as a macOS host would), the later one becomes `notes (2).txt`, `notes (3).txt`, … The one exception to exact names: in the name of a pasted item itself, control characters (ESC, CR, …) and shell syntax (`$` `` ` `` `;` `|` `&` `<` `>` `(` `)` `'` `"` `\` `!`) become `_`, because that name is typed into the terminal, unquoted when the app or shell enabled bracketed paste (so `Photo (1).png` arrives as `Photo _1_.png`). Spaces are kept. Names inside pasted folders are untouched.
- **Folders** are uploaded with all their files and subfolders; the path typed is the folder's. Symlinks inside a folder stay symlinks; a copied symlink is replaced by what it points to. Sockets, devices and FIFOs are skipped.
- **Limits**: at most **100 MB** and **1,000 files** per paste, counting files inside folders. Above either, nothing is uploaded: an error notification names the limit and the normal paste happens.
- **Typed paths**: when the app enabled bracketed paste (Claude Code, Codex, …) each path is sent as its own paste, exactly like drag-and-drop, so the TUI shows `[Image #1]` for images; at a shell prompt the paths are typed as text, single-quoted when they contain spaces or other shell characters.

## Drag and drop

Dropping files or folders onto an SSH tab (a built-in SSH tab, or a local tab running `ssh`, see below) uploads them the same way as a paste: one upload per drop, into a new folder `~/.cache/tabby-drop-n-paste/<YYYYMMDD-HHMMSS-pid>/` on the host (or under the upload path set in [Settings](#settings)), with the same names, limits, privacy and cleanup. The remote path of each dropped item is then typed in the tab you dropped on, even when it is not the focused pane of a split tab.

- **Overlay**: while you drag files over a tab that can upload them, the tab shows *Drop to upload to &lt;host&gt;* (the profile's host for built-in SSH tabs, the `ssh` destination for local tabs). If the tab is still uploading an earlier paste or drop, it shows *Upload in progress* instead. Tabs that cannot upload show nothing.
- **Files without a local path**, such as an image dragged from a web browser, are uploaded under the name they come with. If they have no name, they become `dropped` plus an extension for common image types (`dropped.png`).
- **Normal drop otherwise**: on a tab that is not connected over SSH, and whenever an upload fails or is refused (no `tar` on the host, over a limit, connection error), Tabby's normal drop happens, typing the local paths. Failures also show an error notification (*Drop failed: …* or, over a limit, *Drop refused: …*).
- **One at a time**: a drop onto a tab that is still uploading is ignored.
- Dragged text and links are not uploaded; they reach Tabby unchanged.
- **Turning it off**: with *Enable drag and drop files and folders to upload* off in [Settings](#settings), the plugin leaves every drop to Tabby, which types the local paths, and shows no overlay. Pasting still uploads.

## Install

Manual (from source): build first with `npm install && npm run build`, then either run `npm pack` and, in Tabby's plugin dir, `npm install --no-save /path/to/tabby-drop-n-paste-<version>.tgz`, or copy `package.json` and `dist/` to `node_modules/tabby-drop-n-paste` inside Tabby's plugin dir — Windows `%APPDATA%\tabby\plugins`, macOS `~/Library/Application Support/tabby/plugins`, Linux `~/.config/tabby/plugins` — then quit and restart Tabby. Works in Tabby's built-in **SSH tabs** and in **local tabs where you run `ssh`** (see below).

Upgrading from `tabby-paste-plus` (the earlier name): first delete `node_modules/tabby-paste-plus` from Tabby's plugin dir, or both plugins load and every paste is handled twice. You can also delete its old log files, `~/.tabby-paste-plus.log` and `~/.tabby-paste-plus.log.old`.

Plugin manager (once published to npm):

Tabby → Settings → Plugins → search `drop-n-paste` → Install → restart Tabby.

## Local tabs running `ssh`

If you connect with the system `ssh` from a Tabby local shell (`ssh myhost`, aliases from `~/.ssh/config`, jump hosts, keys in `ssh-agent`), the plugin finds the `ssh` process that the tab's shell is running, reuses its options and starts a **second, non-interactive** `ssh` (`-T -o BatchMode=yes`) to upload the paste. Therefore:

- the host must be reachable without a prompt: key/agent auth, or `ControlMaster`/`ControlPersist` in `~/.ssh/config` (password-only hosts fail with an error toast);
- `ssh` must be started directly from the tab's shell (not inside a *local* tmux/screen). `tmux` on the **remote** host is fine;
- if nothing is running `ssh` in the tab, pasting behaves exactly as before.

## Settings

Tabby → Settings → **Drop & Paste**:

- **Upload path on host**: the folder on the host that each paste or drop gets its own folder in. Empty (the default, shown greyed out as `~/.cache/tabby-drop-n-paste`) means `~/.cache/tabby-drop-n-paste`; clearing the field goes back to it. `~` and `~/…` mean your home directory on the host, and a relative path is relative to the directory you log in to. The same path is used for every host, and missing folders are created. A path with control characters (a newline, a tab) or a backslash is refused with an error notification.
- **Enable drag and drop files and folders to upload**: on by default. Off, drops are left to Tabby (it types the local paths) and no overlay is shown; pasting still uploads.

Changes are saved at once and apply to the next paste or drop, in tabs that are already open too.

## Configuration

These are constants in the source; rebuild (`npm run build`) after changing them.

- Path prefix: `PATH_PREFIX` in `src/paste.ts` (default `''`). `'@'` only works as a file mention in Claude Code.
- Limits per paste: `MAX_PASTE_BYTES` (default 100 MB) and `MAX_PASTE_FILES` (default 1,000) in `src/archive.ts`.
- Cleanup: paste folders older than 2 days are removed from the upload directory on the next paste (`-mtime +1`, i.e. at least 2 whole days, in `REMOTE_SH`, `src/upload.ts`).

## Development

TypeScript in `src/`, bundled by webpack into `dist/index.js` (Tabby, Angular and Electron stay external; [node-tar](https://github.com/isaacs/node-tar) is bundled, and the build writes the licences of bundled packages to `dist/THIRD-PARTY-LICENSES.txt`). Tests need Node ≥ 22.18 (they run as TypeScript without a build step of their own).

- `npm run build` / `npm run watch` — bundle into `dist/`
- `npm test` — build, then run the tests in `test/` against `dist/index.js`
- `npm run typecheck` — type-check `src/` and `test/`
- `npm run test:coverage` — tests plus coverage of the bundle

`src/index.ts` is the Angular module Tabby loads; `src/settings.ts` holds the config defaults and `currentSettings()`, `src/settingsTab.ts` the Settings page; `src/terminalDecorator.ts` hooks each terminal's paste entry points, `src/drop.ts` handles drag-and-drop (claiming drops, handing them back to Tabby, the overlay), `src/middleware.ts` catches Ctrl+V in the session, `src/clipboard.ts` reads the clipboard, `src/archive.ts` names, checks and packs the items, `src/upload.ts` and `src/transport.ts` send the archive and hold the host-side script, `src/paste.ts` types the resulting paths.

## Notes

- Uploads are private to your user on the host: the script runs with `umask 077`, so folders are mode 700 and files have no group or other permissions, even while still being written. `tar -o` and a final `chmod -R go-rwx` keep it that way when you log in as root.
- Cleanup judges a paste by its folder's age, not by the dates of the files inside (tar restores those), so a year-old file pasted today stays for 2 days. Only folders named exactly like a paste (`YYYYMMDD-HHMMSS-pid`) that hold the plugin's empty `.tabby-drop-n-paste` marker file are removed. Anything else in the upload directory is left alone, including date-named folders the plugin did not create, so choosing `~` or another folder of your own is safe.
- After unpacking, the host-side script replies with the paste folder and then waits 1 second before exiting, so the reply reaches Tabby well before the channel closes (Tabby's SSH layer can otherwise deliver the close first and lose the reply). It also waits 1 second after an error, so its message is not lost either. The plugin types the path as soon as the reply arrives, so you never wait for that second. If the reply is lost anyway, the error says *the host's reply was lost; the upload may have reached the host*: paste again.
- Only triggers when the clipboard has copied files, or an image and no text; on failure a notification is shown and the normal paste/`Ctrl+V` is passed through.
- File-copy detection reads OS clipboard formats (`text/uri-list` / `x-special/gnome-copied-files` on Linux, `NSFilenamesPboardType` / `public.file-url` on macOS, `FileNameW` on Windows).

## Troubleshooting (copied files not detected)

Open Tabby's DevTools (`Ctrl+Shift+I` / `Cmd+Option+I`), Console, copy a file in the file manager, then run:

```js
require('electron').clipboard.availableFormats()
```

then check what the plugin itself would upload for the current clipboard (empty array = it would paste normally):

```js
require('electron').clipboard && require(require('path').join(require('os').homedir(), '.config/tabby/plugins/node_modules/tabby-drop-n-paste')).collectItems(require('electron').clipboard).map(i => i.kind === 'path' ? i.path : 'clipboard.png')
```

(on Windows use `%APPDATA%\\tabby\\plugins\\node_modules\\tabby-drop-n-paste`, on macOS `~/Library/Application Support/tabby/plugins/node_modules/tabby-drop-n-paste`), and open an issue with the output and your OS. Expected: `text/uri-list` (Linux), `NSFilenamesPboardType`/`public.file-url` (macOS), `FileNameW` (Windows).

## Verification status

- Covered by automated tests (`npm test`): simulated clipboards for Linux, macOS and Windows, Tabby stubbed, and the host-side script run for real with the local `sh` and `tar` (so far run on macOS, with bsdtar).
- Not yet verified in a real Tabby install.

## License

MIT, see [LICENSE](LICENSE). The published package also bundles third-party code under its own licences (node-tar and its dependencies: BlueOak-1.0.0, ISC, MIT), listed with their full texts in `dist/THIRD-PARTY-LICENSES.txt`.
