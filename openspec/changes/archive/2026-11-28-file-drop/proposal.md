# Proposal

## Why

Dragging a file onto a Tabby tab types its local path. When the tab is connected to an SSH host, that path means nothing to the host, so a remote AI session (Claude Code, Codex, ...) cannot open the file. Pasting a copied file already uploads it and types the remote path, but dragging is the more natural gesture and the one most users try first.

## What Changes

- Dropping files or folders onto a tab connected over SSH (Tabby SSH tabs and local tabs running `ssh`) uploads them to the host, into a new per-drop folder under the same upload directory that pasting uses (`~/.cache/tabby-drop-n-paste/<YYYYMMDD-HHMMSS-pid>/`, or `DROP_N_PASTE_DIR`). The absolute remote path of each dropped item is then typed in that tab. **BREAKING** (behaviour): in such tabs, a drop no longer types local paths. There is no opt-out.
- Dropped files that have no local path (for example an image dragged from a web browser) are uploaded under their own name.
- Drops follow the same rules as pastes: the same limits (100 MB and 1,000 files), names, privacy, cleanup and typed-path format (bracketed paste when the app enabled it, quoted otherwise).
- Whenever a drop cannot be uploaded (the tab is not connected over SSH, `tar` is missing on the host, a limit is exceeded, the upload fails), Tabby's normal drop happens with the same files. Failures also show an error notification, as pastes do.
- While files are dragged over a tab that can upload, an overlay shows that dropping will upload to the host. Tabs that cannot upload show no overlay.
- A drop that holds no files (dragged text or links only) is not handled by the plugin.
- Unchanged: every paste entry point and its behaviour, the host script, the transports.

## Capabilities

### New Capabilities
- `file-drop`: dropping files and folders onto a terminal tab connected to an SSH host. It covers uploading them to the host, typing the remote paths, the fallback to Tabby's normal drop, and the drop overlay.

### Modified Capabilities
<!-- none: no specs exist yet in openspec/specs/ -->

## Impact

- Code: `src/terminalDecorator.ts` (drag and drop listeners per tab, fallback, overlay), `src/archive.ts` and `src/types.ts` (an item made of bytes and a name, alongside paths and pixels), possibly a new `src/drop.ts` for the drop handling and overlay; `src/paste.ts` is reused unchanged.
- Electron API: `webUtils.getPathForFile` to get the local path of a dropped file.
- Dependencies: none added.
- Tests: new drop tests (DOM drag events, fallback, overlay), additions to the archive tests, an end-to-end drop test; the test fakes gain drag events, `DataTransfer` and `webUtils`.
- Docs: README (drag-and-drop, the overlay, the fallback).
- Relation to `paste-any-file`: independent; this change relies on its upload pipeline, which is already implemented.
