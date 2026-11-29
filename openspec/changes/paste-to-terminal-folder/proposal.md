# Proposal

## Why

Pasted and dropped files always land in a dated subfolder of the upload folder, which is cleaned up after 2 days. That suits screenshots handed to an AI agent, but not files the user wants to keep next to their work: they have to find the upload folder and move the files by hand before the cleanup removes them. The 2-day cleanup is also fixed, and the settings page uses terms ("host", "Enable drag and drop files and folders to upload") that do not say clearly where files go.

## What Changes

- **Second destination: the terminal's current folder.** Pastes and drops can copy files straight into the folder the shell on the server is in, instead of a new subfolder of the upload folder. Files copied there are never removed by the cleanup.
- **The plugin tracks the shell's folder itself** for each tab, from the terminal output: `OSC 1337;CurrentDir=` (what Tabby's wiki recommends adding to `PS1`, and what the plugin's own shell lines send, also from inside tmux) and `OSC 7` (`file://host/path`, sent by fish and other shells by default). It never uses Tabby's local working directory, which is a local path in a local tab running `ssh`.
- **Fallback with a warning.** When the terminal's current folder is chosen but unknown (the shell does not report it) or no longer exists on the server, the files go to the upload folder as before, and the success notification says so, with the reason.
- **Name clashes in the current folder keep both files**: a new `report.pdf` next to an existing one arrives as `report_2.pdf`. Folders are never merged (`assets_2`).
- **BREAKING (names): duplicate suffix `_N` replaces ` (N)` everywhere**, also for duplicates within one paste and for an item named like the marker. ` (2)` brought back a space and parentheses after top-level names had been made safe to type, so a bracketed-paste path such as `/…/notes (2).txt` broke at a shell prompt.
- **Permissions in the current folder follow the user's umask** (like `scp`). Files are written in a private staging folder first, so a half-written file is never readable by others. The upload folder stays private (700/600).
- **Settings page revamp**, top to bottom:
  - **Pasted files go to**: Upload folder | Terminal's current folder. Default: Upload folder.
  - **Dropped files go to**: Upload folder | Terminal's current folder | Off. Default: Upload folder. **BREAKING**: replaces the drag-and-drop toggle; Off is what the toggle's off state did.
  - A hint, shown only while either dropdown is set to Terminal's current folder, explains that the shell on the server must report its folder, with the lines to add for bash and zsh.
  - **Upload folder on the server**: the existing upload path field, renamed, with a short explanation of `~` and relative paths.
  - **Delete uploads after N days**: new, default **7** (today a fixed 2 days), `0` means never. Only plugin-made subfolders of the upload folder are deleted.
  - All labels in plain language; the UI says "server" (code and specs keep "host").
- The overlay and the success notification name the destination folder.
- README: settings section rewritten, new section on the terminal's current folder and the shell setup.
- No migration of saved settings: the plugin is unpublished (0.1.0, not on npm). A leftover `dragAndDrop` key in a developer's config is ignored.

## Capabilities

### New Capabilities
- `terminal-folder`: tracking, per terminal tab, the folder the shell on the server last reported (OSC 1337 `CurrentDir`, OSC 7), when it counts as known, and when it is forgotten.

### Modified Capabilities
- `plugin-settings`: page layout and wording; two destination dropdowns replace the drag-and-drop toggle; cleanup days field; the shell-setup hint.
- `remote-paste`: destination choice for pastes (upload folder or terminal's current folder), fallback and its notice, name clashes in the current folder, `_N` duplicate suffix, umask in the current folder, configurable cleanup age.
- `file-drop`: destination choice for drops, Off replaces the toggle, overlay names the destination, `_N` suffix in the duplicate scenario.

## Impact

- `src/settings.ts`: settings become `{ uploadPath, pasteTarget, dropTarget, cleanupDays }`; `dragAndDrop` is removed.
- `src/settingsTab.ts`: new template (two `<select>`s, number field, conditional hint) and styles.
- New `src/terminalFolder.ts` (OSC parser and per-tab state), fed from `DropNPasteMiddleware.feedFromSession` (`src/middleware.ts`), which already runs before Tabby's own OSC processor.
- `src/upload.ts`: the host script gains the cleanup age and a second mode that copies into a given folder, resolves clashes and replies with the final names; `remoteCommand` and both transports pass the new arguments.
- `src/archive.ts`: `uniqueNames` uses `_N`.
- `src/paste.ts`, `src/drop.ts`, `src/terminalDecorator.ts`, `src/transport.ts`: choose the destination per gesture, build typed paths from the host's reply, word the notices and the overlay.
- Tests: settings, settings tab, archive, remote script, upload transports, drop, paste items, module; new tests for the folder tracker.
- No new dependencies.
