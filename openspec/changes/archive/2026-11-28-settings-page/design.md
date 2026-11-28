# Design

## Context

- The plugin registers one Angular provider today: a `TerminalDecorator` built by `useFactory: () => new DropNPasteDecorator()` (`src/index.ts`). It has no config and no UI.
- The upload directory is decided on the host by `REMOTE_SH` (`src/upload.ts`): `d="${DROP_N_PASTE_DIR:-$HOME/.cache/tabby-drop-n-paste}"`. The script runs as `sh -c '<script>'` with no arguments, through the user's login shell on the host, for both transports (`uploadViaBuiltinSsh`, `uploadViaSystemSsh`).
- Drops are claimed in `hookDrop` (`src/drop.ts`) by capture-phase listeners on `document`, registered once per tab when the tab attaches. They stay in place for the tab's lifetime.
- Tabby offers `ConfigProvider` (defaults merged into `config.store`) and `ConfigService` (`store`, `save()`) in `tabby-core`, and `SettingsTabProvider` in `tabby-settings`. Settings pages are Angular components compiled JIT by Tabby at runtime. The build uses `ts-loader` only (no template loader), and all `@angular/*` and `tabby-*` modules are webpack externals.
- Tests load `dist/index.js` with `@angular/core`, `tabby-terminal` and `electron` replaced by stubs (`test/helpers/load-plugin.mts`), and assert which host modules are required at load.

## Goals / Non-Goals

**Goals:**
- Settings take effect on the next paste, drag or drop without re-hooking tabs or restarting Tabby.
- The upload path reaches the host as data, with the same guarantee file names have today: no shell on the host interprets it.
- Code that is not Angular (decorator, drop, upload) reads settings through one small accessor, so it stays testable without Angular.

**Non-Goals:**
- Per-profile or per-host upload paths. One global value.
- Different absolute upload folders per host. A `~/…` or relative path already follows each host's home directory. If folders outside home per host are ever needed, the answer is a per-profile setting in Tabby, not a host environment variable.
- Checking from Tabby that the upload path exists or is writable on the host. The host's error reaches the user through the existing upload error notification.
- A download path or any other setting.

## Decisions

### Config shape and defaults
`config.store.dropNPaste = { uploadPath: '', dragAndDrop: true }`, registered through a `ConfigProvider` (multi provider). Clearing the field stores `''`, which is the same as the default, so "back to the default" needs no special case and Tabby writes no stale value.
- *Alternative*: delete the key when empty. Tabby re-merges defaults anyway, and `ngModel` writes `''` itself, so deleting adds code for no visible difference.

### One accessor for the current settings (`src/settings.ts`)
`currentSettings()` returns `{ uploadPath, dragAndDrop }` read from `config.store.dropNPaste` on each call: `uploadPath` trimmed (non-strings become `''`), and `dragAndDrop` false only when it is exactly `false`. With no config (tests, or before Angular set it), it returns the defaults. The config is handed over by the decorator's provider factory: `useFactory: (config: ConfigService) => { useConfig(config); return new DropNPasteDecorator() }, deps: [ConfigService]`. Tabby builds terminal decorators before the first terminal tab attaches, so the config is set before any paste or drop.
- *Alternative*: inject `ConfigService` into the decorator and pass it down to `drop.ts` and `upload.ts`. This threads a parameter through every call path and the existing tests' `useFactory()` calls, for the same result.
- *Alternative*: set it in the `NgModule` constructor. That depends on Angular emitting constructor metadata for the module class. An explicit `deps` list does not.
- Reading on every call (not subscribing to `config.changed$`) is what makes changes apply to open tabs. A read is a few property lookups.

### Upload path travels as `$1` of the host script
`remoteCommand(uploadPath)` builds `sh -c '<REMOTE_SH>' sh <quoted path>` when the path is set, and the current `sh -c '<REMOTE_SH>'` when it is empty. The path is single-quoted with the existing `shellQuote` (moved from `src/paste.ts` to a module both files can import, so `upload.ts` does not import `paste.ts`, which already imports the transport). `REMOTE_SH` changes its first lines to:

```sh
d="${1:-$HOME/.cache/tabby-drop-n-paste}"
{ case "$d" in "~") d="$HOME" ;; "~/"*) d="$HOME/${d#??}" ;; /*) ;; *) d="./$d" ;; esac; }
mkdir -p "$d"
```

The login shell removes the single quotes. `sh` then gets the path as `$1`, and the script only ever uses it inside double quotes. `~` is expanded by the script, not the login shell (a quoted `~` is not expanded), so `~/x` works the same through every login shell. Any other relative path gets a `./` prefix: `mkdir` and `cd` then never read a leading `-` as an option, and `cd` never looks the path up through a `CDPATH` the host exports (where it would also print the folder, so `pwd` gave two lines and `tar -C` failed). A relative path is relative to the login directory, the working directory of an exec'd command. `p="$(cd "$p" && pwd)"` keeps the reply absolute.
- *Alternative*: prefix an environment assignment, `VAR=<quoted> sh -c ...`. That only works when the login shell is POSIX (fish and csh reject `VAR=value cmd`).
- *Alternative*: send the path on stdin before the tar stream. It needs framing in a script that today just pipes stdin to `tar`.

### `DROP_N_PASTE_DIR` is removed
The script no longer reads `DROP_N_PASTE_DIR`. The setting covers the same need from one place, and the variable only worked when set where non-interactive shells read it, which users rarely get right. Keeping it as a fallback would also make the field's placeholder wrong on hosts that set it. The plugin has no released users, so nothing needs migrating.
- *Alternative*: keep it between the setting and the default. It is the only way to get a different absolute folder per host, but that case is rare (see Non-Goals) and costs an extra precedence rule, tests and README text.

### Cleanup removes only folders the plugin marked
The 2-day cleanup used to recognise paste folders by their `YYYYMMDD-HHMMSS-<pid>` names alone. That was safe only while the upload directory was the plugin's own. Now the user can choose any folder, even `~`, where a backup tool or camera import may keep folders with the same shape. So the script writes an empty `.tabby-drop-n-paste` file (`PASTE_MARKER`) into each new paste folder, before `tar` runs, and cleanup deletes a date-named folder only when it holds that file. `uniqueNames` counts the marker's name as taken, so a pasted item with that name becomes `.tabby-drop-n-paste (2)` and never replaces the marker. Paste folders made before this change have no marker and are never removed automatically. The plugin has no released users, so only test folders are affected.
- *Alternative*: a distinctive prefix in paste folder names (`tdnp-20261128-…`). No extra file, but every typed path gets longer, and recognition by name alone stays only unlikely to collide, not impossible.
- *Alternative*: clean up only in the default directory. Safe, but a chosen directory then grows forever.

### Control characters and backslashes are refused locally
Each upload function checks the path before opening a channel or spawning `ssh`. A path with characters below U+0020 or U+007F throws `Error('upload path in Settings contains a control character')`, and a path with a backslash throws `Error('upload path in Settings contains a backslash')`, because fish reads `\\` and `\'` as escapes even inside single quotes (a trailing backslash would leave the quote open). `pasteItems` already turns both into `Paste failed: …` / `Drop failed: …`. A drop then falls back to Tabby's drop, as the file-drop spec requires for every failed upload. Newlines inside single quotes are valid POSIX, but csh and some `ssh` setups mangle them, and nobody needs them in a directory name.

### Transports read the setting at upload time
`uploadViaBuiltinSsh(ssh, archive, uploadPath = currentSettings().uploadPath)` and the same for `uploadViaSystemSsh`. The default parameter keeps existing call sites and tests unchanged and lets tests pass a path directly. A transport resolved when a drag started still picks up a setting changed before the drop.

### Drag-and-drop toggle gates the listeners, not the hook
`hookDrop` keeps registering its listeners. Each handler first checks `currentSettings().dragAndDrop`. When it is off, `dragenter` and `dragover` return without `preventDefault()` or an overlay (any overlay already showing is removed with `endDrag()`), and `drop` calls `endDrag()` and returns without claiming the event, so Tabby's own drop handler gets it unchanged. No transport lookup starts, so no `ssh` process is probed while it is off.
- *Alternative*: register or unregister listeners when the setting changes. That needs a config subscription per tab and state for tabs that attach while it is off, and still has to handle a change in the middle of a drag.

### Settings page
- `DropNPasteSettingsTabProvider extends SettingsTabProvider`: `id = 'drop-n-paste'`, `title = 'Drop & Paste'`, `icon = 'upload'` (a Font Awesome name in both v5 and v6), `getComponentType()` returns the component.
- `DropNPasteSettingsComponent` with an inline `template` (no template loader needed) built from Tabby's own settings markup: an `<h3>` title, then `.form-line` rows with `.header > .title` labels. The text input uses `[(ngModel)]="config.store.dropNPaste.uploadPath"`, `placeholder="~/.cache/tabby-drop-n-paste"` and `(ngModelChange)="config.save()"`. The toggle is Tabby's `<toggle>` bound the same way to `dragAndDrop`. Bootstrap's `::placeholder` color, which Tabby's themes use, gives the subdued look (checked in Tabby 1.0.238: grey 122 against 202 for typed text). Tabby's `.form-line` keeps a text input at its own narrow width, which cut the default path off in the placeholder, so the component style `.upload-path { flex: 1 1 auto; min-width: 0; margin-left: 1rem }` lets the field fill its row.
- The default directory string is one exported constant, used by the placeholder and kept equal to the `REMOTE_SH` default by a test.
- The plugin's `NgModule` imports `CommonModule`, `FormsModule` and `TabbyCoreModule` (the default export of `tabby-core`, which declares `<toggle>`), and declares the component.

### Test stubs
New stubs for `tabby-core` (`ConfigProvider`, `ConfigService`, default module), `tabby-settings` (`SettingsTabProvider`), `@angular/common` and `@angular/forms`. The `@angular/core` stub gains `Component` and `Injectable` as no-op decorators. The module test looks providers up by `provide` instead of by index, and its list of modules required at load gains the new externals. `electron` must still load only on first use.

## Risks / Trade-offs

- [Settings page markup depends on Tabby's internal CSS classes and `<toggle>`, which are not a public API] → Same pattern as Tabby's bundled plugins and community plugins. A rename breaks only the page's look, not uploads. Check by hand in Tabby before release.
- [`config.save()` on every keystroke writes Tabby's config file each time] → This is what Tabby's own text settings do. The file is small.
- [Tabby builds `TerminalDecorator`s lazily. If some path ran `currentSettings()` before the factory, it would see the defaults] → Every caller is reached from a decorated tab, which only exists after the factory ran. Defaults are also the safe fallback.
- [Someone who set `DROP_N_PASTE_DIR` on a host silently gets the default folder after upgrading] → No released users. The README drops the variable and points to the setting.
- [The login shell must handle `'…'` quoting with `'\''` escapes] → It already must, for the existing `sh -c '…'` wrapper. POSIX shells, fish and csh all do. fish also treats backslashes inside single quotes as escapes, so upload paths with a backslash are refused (the script itself has no `\\` or `\'`).

## Migration Plan

No data migration. Anyone who set `DROP_N_PASTE_DIR` on a host fills in the upload path instead. Rollback is reverting the change. The `dropNPaste` key left in Tabby's config is ignored by older versions.
