# Tasks

## 1. Dependencies and test stubs

- [x] 1.1 Add `tabby-settings` (same nightly as `tabby-core`), `@angular/common` and `@angular/forms` (`^15.2.10`, matching `@angular/core`) to `devDependencies`. Verify `npm install` succeeds and `npm run build` still produces `dist/index.js` with no new bundled packages (`dist/THIRD-PARTY-LICENSES.txt` unchanged).
- [x] 1.2 Add test stubs `test/helpers/stubs/tabby-core.cts` (`ConfigProvider`, `ConfigService`, default module class), `tabby-settings.cts` (`SettingsTabProvider`), `angular-common.cts` (`CommonModule`) and `angular-forms.cts` (`FormsModule`). Give the `@angular/core` stub no-op `Component` and `Injectable` decorators, and map the new modules in `load-plugin.mts`'s `STUBS`. Verify `npm test` still passes before any source change.

## 2. Settings accessor

- [x] 2.1 Create `src/settings.ts` with `DEFAULT_UPLOAD_DIR = '~/.cache/tabby-drop-n-paste'`, the `ConfigProvider` subclass (defaults `dropNPaste: { uploadPath: '', dragAndDrop: true }`), `useConfig(config)` and `currentSettings()`: trimmed `uploadPath` (non-strings become `''`), and `dragAndDrop` false only for exactly `false`. With no config it returns the defaults.
- [x] 2.2 Add `test/settings.test.mts` (through the exported API) covering: no config gives the defaults, `'  /x  '` gives `/x`, whitespace only gives `''`, a missing `dropNPaste` key gives the defaults, a non-string `uploadPath` gives `''`, and `dragAndDrop: false` vs a missing or `true` value. Verify with `npm test`.

## 3. Upload path reaches the host

- [x] 3.1 Move `shellQuote` from `src/paste.ts` to a small shared module (for example `src/quote.ts`) imported by `paste.ts` and `upload.ts`. Verify the existing typed-path tests still pass.
- [x] 3.2 Change `REMOTE_SH` in `src/upload.ts` to read `"${1:-$HOME/.cache/tabby-drop-n-paste}"` (no longer `DROP_N_PASTE_DIR`), expand `~` and `~/…`, prefix `./` to any other relative path (so a leading `-` is never an option and `cd` never uses `CDPATH`), and keep it free of single quotes. Add `remoteCommand(uploadPath)`: `sh -c '<REMOTE_SH>' sh <shellQuote(path)>` when the path is set, the current command when it is empty. Update the comment above `REMOTE_SH`.
- [x] 3.3 Make `uploadViaBuiltinSsh` and `uploadViaSystemSsh` take `uploadPath = currentSettings().uploadPath`, refuse a path with control characters (below U+0020, or U+007F) or a backslash before opening a channel or spawning `ssh` (`upload path in Settings contains a control character` / `… a backslash`), and send `remoteCommand(uploadPath)`.
- [x] 3.4 In `test/remote-sh.test.mts` (running the script with the local `sh`), point existing tests at their temporary folders through `$1` (`sh -c REMOTE_SH sh <dir>`) instead of `DROP_N_PASTE_DIR`, then add: `$1` absolute, empty `$1` gives `$HOME/.cache/tabby-drop-n-paste`, `DROP_N_PASTE_DIR` set in the environment is ignored, `~` and `~/uploads` resolve under `$HOME`, relative `uploads` resolves under the working directory, a path starting with `-` works, and a missing directory is created. Add one test that runs the full `remoteCommand('/tmp/…/a b;$(touch pwned)')` string through `sh -c`, as a login shell would, and checks the folder has exactly that name and `pwned` was not created. Verify with `npm test`.
- [x] 3.5 Extend `test/upload-builtin.test.mts` and `test/upload-system-ssh.test.mts`: the exec'd command carries the quoted path when set and is unchanged when empty; a path with `\n` or `\t` rejects before any channel or `ssh` process is opened. Add a `paste-items` test that the control-character error shows `Paste failed: …`, and that the path from `currentSettings()` (set through a fake config) is the one sent. Verify with `npm test`.
- [x] 3.6 Update the README's configuration section: the upload directory is the upload path in Settings, else `~/.cache/tabby-drop-n-paste`; `~` means the home directory on the host. Remove the `DROP_N_PASTE_DIR` text and the `PASTE_PLUS_DIR` rename note, and check `grep -rn DROP_N_PASTE_DIR src test README.md` finds nothing but the 3.4 test that proves it is ignored. Mention the settings page next to the paste and drop descriptions.
- [x] 3.7 Mark each paste folder with an empty `.tabby-drop-n-paste` file before `tar` runs, and make cleanup remove only marked date-named folders. Count the marker's name as taken in `uniqueNames`. Verify with `test/remote-sh.test.mts` (an old unmarked date-named folder is kept, the marker is empty and private) and `test/archive.test.mts` (an item named like the marker is renamed).

## 4. Drag-and-drop toggle

- [x] 4.1 In `src/drop.ts`, check `currentSettings().dragAndDrop` at the start of the `dragenter`, `dragover` and `drop` handlers. When it is off: no `preventDefault()`, no transport lookup, no overlay (`endDrag()` if one is showing), and the drop is not claimed or stopped.
- [x] 4.2 Extend `test/drop.test.mts` with a fake config: with the toggle off, a drop on an SSH tab reaches the next listener unchanged, nothing is uploaded, no notification is shown, no overlay appears during `dragenter` / `dragover`, and the transport is never resolved. Turning it back on with the same tab and listeners uploads again. Turning it off mid-drag removes the overlay on the next `dragover`. Pastes still upload while it is off (`decorator` or `paste-items` test). Verify with `npm test`.
- [x] 4.3 Document the toggle in the README's drag-and-drop section (off: Tabby's own drop types local paths, pastes unaffected).

## 5. Settings page and module wiring

- [x] 5.1 Create the settings component (for example `src/settingsTab.ts`): `DropNPasteSettingsComponent` with an inline template (an `<h3>Drop & Paste</h3>`, then `.form-line` rows: **Upload path on host** text input bound with `ngModel` to `config.store.dropNPaste.uploadPath`, placeholder `DEFAULT_UPLOAD_DIR`, saving on change; **Enable drag and drop files and folders to upload** `<toggle>` bound to `dragAndDrop`, saving on change), and `DropNPasteSettingsTabProvider` (`id 'drop-n-paste'`, `title 'Drop & Paste'`, `icon 'upload'`).
- [x] 5.2 In `src/index.ts`, import `CommonModule`, `FormsModule` and `TabbyCoreModule`, declare the component, and register `ConfigProvider` and `SettingsTabProvider` as multi providers. Change the decorator provider to `useFactory: (config) => { useConfig(config); return new DropNPasteDecorator() }, deps: [ConfigService]`. Export what tests need (for example `currentSettings`, `remoteCommand`, `DEFAULT_UPLOAD_DIR`). Verify `npm run typecheck` passes.
- [x] 5.3 Update `test/module.test.mts`: providers looked up by `provide` (one each for `TerminalDecorator`, `ConfigProvider`, `SettingsTabProvider`, all multi), the factory calls `useConfig` with its `deps` argument, the config defaults match the spec, the tab provider's `id` / `title` / `getComponentType()` are right, the stable exports list, and the modules required at load (the new externals added, `electron` still lazy). Add a test that `DEFAULT_UPLOAD_DIR` equals the default inside `REMOTE_SH`. Verify with `npm test`.
- [x] 5.4 Add a component test against a fake `ConfigService`: the placeholder is `~/.cache/tabby-drop-n-paste`, and the template binds both controls to `config.store.dropNPaste` and calls `save()` on change (check the template string and the class directly; no Angular runtime in tests). Verify with `npm test`.
- [x] 5.5 Add a README section "Settings" describing the **Drop & Paste** page and both settings, with their defaults.

## 6. Manual check in Tabby

- [x] 6.1 Build, install into Tabby and check by hand: the **Drop & Paste** entry appears in the Settings sidebar; on a fresh config the field shows `~/.cache/tabby-drop-n-paste` in a subdued color (add `input::placeholder { opacity: .5 }` to the component if it is not clearly subdued) and the toggle is on; typing `~/uploads` then pasting in an already open SSH tab uploads under `$HOME/uploads`; clearing the field shows the placeholder again and the next paste goes to the default; the toggle off makes a drop on an SSH tab type the local path with no overlay; both settings survive a Tabby restart. Record the result in the commit message.

## Manual check notes

2026-11-28, Tabby 1.0.238 on macOS arm64, host: the Debian 12 test container (GNU tar, bash) over SSH on localhost:2233. The plugin was installed from `dist/` as `tabby-drop-n-paste`, and the old `tabby-paste-plus` copy was moved out of the plugin folder. Tabby was driven over the Chrome DevTools Protocol: real `Input.insertText`, key and mouse events on the settings page, `tab.paste()` with a copied file on the clipboard, and `Input.dispatchDragEvent` drops with a real local path. Both kinds of SSH tab were used: a built-in SSH tab logged in with a key, and a local tab running `ssh -i … -p 2233 tester@127.0.0.1`. Both were opened before any setting changed.

- **Page**: **Drop & Paste** is in the Settings sidebar (upload icon). The page shows the title, **Upload path on host** and **Enable drag and drop files and folders to upload**. On a fresh config the field is empty with the placeholder `~/.cache/tabby-drop-n-paste`, in `rgb(122,122,122)` against `rgb(202,202,202)` for typed text, so no extra placeholder style was needed. The toggle is on.
- **Field too narrow**: Tabby's `.form-line` kept the input at about 178 px in an 820 px window, so the placeholder was cut off at `~/.cache/tabby-drop-n-pa`. **Fixed**: the field grows to fill its row (`.upload-path` style in `src/settingsTab.ts`, test in `test/settings-tab.test.mts`).
- **Typing `~/uploads`**: saved at once (`uploadPath: ~/uploads` in `config.yaml`). A paste in the open built-in SSH tab landed in `/home/tester/uploads/20261128-234802-523/` and its path was typed. The paste folder held the empty `.tabby-drop-n-paste` marker, the folder was 700 and the files 600. A paste in the local tab running `ssh` uploaded through system ssh into `~/uploads` as well.
- **Clearing the field** (select all, Backspace): the placeholder came back, the config became `dropNPaste: {}`, and the next paste went to `/home/tester/.cache/tabby-drop-n-paste/…`.
- **Toggle off** (mouse click): saved as `dragAndDrop: false`. Dragging a file over the built-in SSH tab showed no overlay. The drop typed the local path (Tabby's own drop), nothing was uploaded and the plugin logged nothing. A paste in the same tab still uploaded.
- **Toggle back on**: the same open tab showed *Drop to upload to 127.0.0.1* during the drag and uploaded the drop.
- **Restart**: with `~/uploads` and the toggle off saved, Tabby was restarted. The page showed both values. The settings were then put back to their defaults.

## Workflow follow-up

- Archive `paste-any-file` and `file-drop` before this change: its `remote-paste` MODIFIED delta and `file-drop` ADDED delta need those main specs to exist (`openspec validate` reports this today as info).
