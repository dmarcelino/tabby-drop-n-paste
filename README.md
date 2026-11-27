# tabby-paste-plus

Paste **images** into remote TUIs (Claude Code, Codex, …) running over SSH in Tabby.

In an SSH tab, paste with any of `Ctrl+V`, `Cmd+V`, `Ctrl+Shift+V`, `Shift+Insert`, right-click or middle-click. If the clipboard holds

| Clipboard | Result |
|---|---|
| a screenshot / copied image (pixels) | uploaded as `.png` |
| image **file(s)** copied in the file manager (png, jpg, gif, webp, bmp, tif, heic/heif, avif, svg, ico) | uploaded **unchanged**, original format kept, multiple files supported (Windows lists them via the built-in PowerShell) |
| text, or non-image files | normal paste |

the bytes go over the tab's **existing SSH connection** (built-in SSH tabs: new exec channel, no extra login) into `~/.cache/tabby-paste-plus/shot-<time>-<pid>-<name>.<ext>` on the host, and the absolute path is pasted at the cursor.

**Nothing to install on the host**: it only uses POSIX `sh`, `mkdir`, `date`, `cat`, `chmod`, `find`. No X11/Wayland needed.

Client side: Linux (X11/Wayland), macOS, Windows — local tabs and text pastes are untouched.

## Install

Manual (from source): build first with `npm install && npm run build`, then either run `npm pack` and, in Tabby's plugin dir, `npm install --no-save /path/to/tabby-paste-plus-<version>.tgz`, or copy `package.json` and `dist/` to `node_modules/tabby-paste-plus` inside Tabby's plugin dir — Windows `%APPDATA%\tabby\plugins`, macOS `~/Library/Application Support/tabby/plugins`, Linux `~/.config/tabby/plugins` — then quit and restart Tabby. Works in Tabby's built-in **SSH tabs** and in **local tabs where you run `ssh`** (see below).

Plugin manager (once published to npm):

Tabby → Settings → Plugins → search `paste-plus` → Install → restart Tabby.

## Local tabs running `ssh`

If you connect with the system `ssh` from a Tabby local shell (`ssh myhost`, aliases from `~/.ssh/config`, jump hosts, keys in `ssh-agent`), the plugin finds the `ssh` process that the tab's shell is running, reuses its options and starts a **second, non-interactive** `ssh` (`-T -o BatchMode=yes`) to upload the image. Therefore:

- the host must be reachable without a prompt: key/agent auth, or `ControlMaster`/`ControlPersist` in `~/.ssh/config` (password-only hosts fail with an error toast);
- `ssh` must be started directly from the tab's shell (not inside a *local* tmux/screen). `tmux` on the **remote** host is fine;
- if nothing is running `ssh` in the tab, pasting behaves exactly as before.

## Configuration

These are constants in the source; rebuild (`npm run build`) after changing them.

- Path prefix: `PATH_PREFIX` in `src/paste.ts` (default `''`). When the app enabled bracketed paste (Claude Code, Codex, …) each path is sent as a paste, exactly like drag-and-drop, so the TUI shows `[Image #1]`; otherwise (a shell prompt) the plain path is typed. `'@'` only works as a file mention in Claude Code.
- Max file size: `MAX_FILE_BYTES` in `src/clipboard.ts` (default 50 MB).
- Target directory on the host: `PASTE_PLUS_DIR` (must be visible to non-interactive `sh`). Files older than 2 days are pruned (`-mtime +2` in `REMOTE_SH`, `src/upload.ts`).

## Development

TypeScript in `src/`, bundled by webpack into `dist/index.js` (Tabby, Angular and Electron stay external). Tests need Node ≥ 22.18 (they run as TypeScript without a build step of their own).

- `npm run build` / `npm run watch` — bundle into `dist/`
- `npm test` — build, then run the tests in `test/` against `dist/index.js`
- `npm run typecheck` — type-check `src/` and `test/`
- `npm run test:coverage` — tests plus coverage of the bundle

`src/index.ts` is the Angular module Tabby loads; `src/terminalDecorator.ts` hooks each terminal's paste entry points, `src/middleware.ts` catches Ctrl+V in the session, `src/clipboard.ts` reads the clipboard, `src/upload.ts` and `src/transport.ts` move the bytes, `src/paste.ts` types the resulting paths.

## Notes

- Uploads are private to your user on the host: the script runs with `umask 077`, so files are mode 600 (even while still being written) and folders it creates are mode 700.
- Only triggers when the clipboard has an image (or image files) and no text; on failure a notification is shown and the normal paste/`Ctrl+V` is passed through.
- File-copy detection reads OS clipboard formats (`text/uri-list` / `x-special/gnome-copied-files` on Linux, `NSFilenamesPboardType` / `public.file-url` on macOS, `FileNameW` on Windows).

## Troubleshooting (copied files not detected)

Open Tabby's DevTools (`Ctrl+Shift+I` / `Cmd+Option+I`), Console, copy a file in the file manager, then run:

```js
require('electron').clipboard.availableFormats()
```

then check what the plugin itself would upload for the current clipboard (empty array = it would paste normally):

```js
require('electron').clipboard && require(require('path').join(require('os').homedir(), '.config/tabby/plugins/node_modules/tabby-paste-plus')).collectItems(require('electron').clipboard).map(i => i.error || `${i.base}.${i.ext}`)
```

(on Windows use `%APPDATA%\\tabby\\plugins\\node_modules\\tabby-paste-plus`, on macOS `~/Library/Application Support/tabby/plugins/node_modules/tabby-paste-plus`), and open an issue with the output and your OS. Expected: `text/uri-list` (Linux), `NSFilenamesPboardType`/`public.file-url` (macOS), `FileNameW` (Windows).

## Verification status

- Covered by automated tests (`npm test`): simulated clipboards for Linux, macOS and Windows, Tabby stubbed, and the host-side script run for real with a local `sh`.
- Not yet verified in a real Tabby install.

## License

MIT, see [LICENSE](LICENSE).
