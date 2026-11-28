# Proposal

## Why

The plugin only uploads images: copying a PDF, a source file or a folder and pasting it into a remote AI session falls back to a normal paste, which types a local file name the remote host cannot open. Giving remote agents (Claude Code, Codex, ...) any file is the same problem as giving them a screenshot, and the upload, delivery and paste-interception machinery already exists.

## What Changes

- Any copied file or folder, not just images, is uploaded to the host when pasted into a tab connected over SSH (Tabby SSH tabs and local tabs running `ssh`), and its absolute remote path is pasted at the cursor. **BREAKING** (behaviour): pasting copied non-image files in an SSH tab no longer types the local file name; there is no opt-out.
- Copied folders are uploaded with their contents and the folder's remote path is pasted.
- Each paste is transferred as a single tar stream and unpacked on the host into its own folder, `~/.cache/tabby-drop-n-paste/YYYYMMDD-HHMMSS-<pid>/`, keeping the original file and folder names. **BREAKING** (host layout): the flat `shot-<time>-<pid>-<name>.<ext>` files are replaced by per-paste folders.
- Clipboard pixels (screenshots, copied images) go through the same path as a file named `clipboard.png`.
- Limits change from 50 MB per image to 100 MB and 1,000 files per paste; above either, the paste is refused with an error notification and a normal paste.
- The host now needs `tar` (in addition to POSIX `sh`). Without it the paste fails with a clear "tar not found on host" message, detected before the upload is sent, followed by a normal paste.
- Uploads stay private to the user (folders 700, files 600, also when logged in as root) and paste folders older than 2 days are removed, judged by the paste folder's own age.
- Notification wording no longer assumes images.
- Unchanged: the paste entry points (Ctrl+V, `tab.paste()`, macOS DOM paste), clipboard file detection per OS, bracketed-paste delivery, keystroke queueing during upload, fallback to a normal paste on any failure, the upload directory override (now named `DROP_N_PASTE_DIR`).
- Later rename (not part of this change's behaviour): the plugin became `tabby-drop-n-paste`, so the override variable `PASTE_PLUS_DIR` became `DROP_N_PASTE_DIR` and the default upload directory `~/.cache/tabby-paste-plus` became `~/.cache/tabby-drop-n-paste`. The old names are no longer read.

## Capabilities

### New Capabilities
- `remote-paste`: pasting clipboard content (copied files, folders and image pixels) into a terminal tab connected to an SSH host by uploading it to the host and typing the uploaded path(s) at the cursor, including limits, privacy, cleanup and failure behaviour.

### Modified Capabilities
<!-- none: no specs exist yet -->

## Impact

- Code: `src/clipboard.ts` (collecting items: drop the image allowlist and name sanitising, add folder walking and limits), `src/upload.ts` (tar stream instead of raw bytes, new host script), `src/paste.ts` and `src/terminalDecorator.ts` / `src/middleware.ts` (wording only), `src/types.ts`.
- Dependencies: adds `tar` (node-tar) as a runtime dependency bundled into `dist/index.js`; its licence notice must ship with the bundle.
- Host requirement: `tar` must be present on the SSH host.
- Tests: `collect-items`, `remote-sh`, `upload-builtin`, `upload-system-ssh` and `paste-items` suites change; the ext/base guard test is replaced by a test that names never reach the remote command line.
- Docs: README (feature description, host requirements, layout, limits).
