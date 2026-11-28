# Proposal

## Why

The plugin has no settings in Tabby. To change where uploads land on the host, users have to set `DROP_N_PASTE_DIR` on every host, in a place non-interactive shells read, which is hard to get right. Users also cannot turn off drag-and-drop uploads to get Tabby's own drop back (local paths typed) without uninstalling the plugin. A settings page in Tabby's Settings fixes both, from one place, for every host.

## What Changes

- New **Drop & Paste** entry in Tabby's Settings sidebar, with a page holding two settings:
  - **Upload path on host**: a text field. While empty it shows the default upload directory (`~/.cache/tabby-drop-n-paste`) as a subdued placeholder. Text typed there overrides the upload directory for pastes and drops on every host. Clearing the field removes the override, and the default applies again.
  - **Enable drag and drop files and folders to upload**: a toggle, on by default. When off, the plugin leaves drops to Tabby (local paths are typed, as without the plugin) and shows no drop overlay. Pastes are not affected.
- Both settings are saved with Tabby's other settings. Changes apply to the next paste or drop, in tabs that are already open too, with no restart.
- The upload directory is the upload path from Settings when it is set, and `~/.cache/tabby-drop-n-paste` otherwise. A path starting with `~` is relative to the home directory on the host.
- Every paste folder gets an empty, hidden `.tabby-drop-n-paste` marker file, and the 2-day cleanup removes only date-named folders that hold it. A chosen upload directory, even `~`, can then never lose folders the plugin did not create.
- **BREAKING**: the host environment variable `DROP_N_PASTE_DIR` is no longer read. The upload path in Settings replaces it. A `~/…` or relative path already resolves against each host's own home directory.
- The README documents the settings page.

## Capabilities

### New Capabilities
- `plugin-settings`: the plugin's page in Tabby's Settings: its fields, defaults, the placeholder for the default upload path, saving, and going back to the default.

### Modified Capabilities
- `remote-paste`: the "Upload directory" requirement replaces `DROP_N_PASTE_DIR` with the upload path from Settings, and adds `~` expansion. "Each paste gets its own folder with original names" adds the marker file, and "Old pastes are cleaned up" removes only marked folders.
- `file-drop`: adds a requirement that drag-and-drop uploads can be turned off, which leaves drops to Tabby.

Both capabilities are still in in-flight changes (`paste-any-file`, `file-drop`) that are not archived yet. Archive those two first, so these deltas apply to the main specs.

## Impact

- New code: a settings module (config defaults, reading the current settings), a Settings tab provider and its Angular component. They register in the plugin's `NgModule`, next to the terminal decorator.
- `src/upload.ts`: the host script takes the upload path as a positional argument instead of reading `DROP_N_PASTE_DIR`. Both transports (built-in SSH and system `ssh`) pass it.
- `src/drop.ts`: checks the drag-and-drop setting before showing the overlay or claiming a drop.
- Dependencies: `tabby-settings`, `@angular/common` and `@angular/forms` become dev dependencies. They are external at runtime, like `tabby-core`, so the bundle does not grow.
- Tests: new stubs for `tabby-core`, `tabby-settings`, `@angular/common` and `@angular/forms`. The module test's expectations for registered providers and modules required at load change.
- README: the `DROP_N_PASTE_DIR` paragraph and the note about the older `PASTE_PLUS_DIR` name are replaced by the upload path setting.
- No migration: the plugin has no released users yet. Anyone who set `DROP_N_PASTE_DIR` on a host fills in the upload path instead.
