# Tasks

## 1. Spikes (in Tabby's DevTools, before any code)

- [x] 1.1 Hand-back spike: in Tabby 1.0.238, add a capture-phase `drop` listener on `document` that stops a file drop on an SSH tab's `tab.content.nativeElement`. Copy its `File`s into `new DataTransfer()` and dispatch a synthetic `drop` on the same target. Confirm that Tabby then types the local path, that `webUtils.getPathForFile` resolves the re-added `File`s (files and a folder), and that no second path is typed. Record the result under "Spike notes" below. If it fails, stop and revisit design.md decision 2 before continuing.
- [ ] 1.2 Drop sources spike: log `dataTransfer.types`, each `File`'s `name`, `type`, `size` and `webUtils.getPathForFile` result for drops from the file manager, Chrome, Safari and Firefox (an image and a link), and a mail app attachment, at least on macOS (Windows and Linux if available). Record the results under "Spike notes" and confirm that a browser image arrives as a `File` without a path.

## 2. Dropped content as items

- [x] 2.1 Add the `blob` item kind (`name`, `size`, `read()`) to `src/types.ts`. Generalise `preparePaste` in `src/archive.ts` so pixels and blobs are written to one private temp folder (700/600), and blobs whose names clash go into separate subfolders. Verify in `test/archive.test.mts`: a blob arrives under its name with exact bytes; two blobs both named `image.png` become `image.png` and `image (2).png`; a blob next to a path item lands in the same archive; the temp folder is gone after success and after failure.
- [x] 2.2 Check limits for blobs before reading. Verify in `test/archive.test.mts` that a blob with `size` exactly 100 MB passes and 100 MB + 1 byte throws a `LimitError` without `read()` being called, and that blob sizes count with path items towards the 100 MB total.
- [x] 2.3 Name blobs that have no name. Verify in a unit test that an empty name with type `image/png` becomes `dropped.png`, that `image/jpeg` becomes `dropped.jpg`, and that an unknown type becomes `dropped`; and that names with shell syntax are made typeable like other top-level names.
- [x] 2.4 Convert dropped `File`s to items (`src/drop.ts`): a `File` that `webUtils.getPathForFile` resolves becomes a `path` item (only if the path still exists), and one it does not resolve becomes a `blob`. Add `webUtils` to `test/helpers/stubs/electron.cts`. Verify with unit tests: file, folder, pathless image, mixed drop in drop order, and a vanished local path skipped.

## 3. Catching the drop, upload and hand-back

- [x] 3.1 Extend the test fakes: drag events with a `dataTransfer` (`types`, `files`), elements with `contains()`, `FakeTab.content.nativeElement`, a `DataTransfer` / `DragEvent` stand-in that records synthetic dispatches, and drop handling in `FakeDocument.dispatch` that stops at `stopImmediatePropagation`. Verify that the existing `test/dom-paste.test.mts` still passes.
- [x] 3.2 Generalise `takeOver` in `src/terminalDecorator.ts` to take a fallback callback, keeping `busyTabs` and the error handling in one place. Verify that the existing paste tests (`decorator`, `dom-paste`, `end-to-end`) pass unchanged.
- [x] 3.3 Implement `hookDrop(tab)`: per-tab capture listeners on `document` for `dragenter`, `dragover`, `dragleave` and `drop`, filtered to `tab.content.nativeElement`; `dragover` calls `preventDefault` with `dropEffect = 'copy'`; listeners are removed on `destroyed$`; tabs without a host element are not hooked. Call it from `attach`. Verify in a new `test/drop.test.mts`: a drop on the host of a built-in SSH tab is claimed and `/remote/p/<name>` is typed; a drop outside the host is not touched; in two tabs, the drop goes to the tab under the cursor; listeners are gone after `destroyed$`.
- [x] 3.4 Implement the per-drag transport lookup and the claim rules from design.md decision 2: start the lookup on `dragenter`, and clear it on `drop`, on `dragleave` out of the tab and on `dragend`; let through drops without `Files`, the plugin's own hand-back events, and drops where the lookup already found no transport. Verify in `test/drop.test.mts`: a text-only drop is untouched; a drop on a local tab whose lookup resolved to null is not claimed; a drop with no prior `dragenter` still works; a local tab running `ssh` uploads through the system ssh transport (fake ssh).
- [x] 3.5 Implement the hand-back: dispatch a synthetic `drop` with the original `File`s on the original target, marked so the plugin lets it through. Verify in `test/drop.test.mts`: a local tab without `ssh` whose lookup was still pending gets a hand-back and no notification; a host without `tar` shows "tar not found on host" and then hands back; a limit error notifies and hands back; the hand-back event is not claimed again.
- [x] 3.6 Swallow drops while busy. Verify in `test/drop.test.mts`: a drop during a paste upload and a drop during a drop upload are claimed, nothing is uploaded or typed for them, and there is no hand-back.
- [x] 3.7 README: add a drag-and-drop section (which tabs, the per-drop folder, files without a local path, the fallback to Tabby's normal drop, a drop during an upload) and update the opening summary. Verify that the README's statements match the spec scenarios.

## 4. Overlay

- [x] 4.1 Implement the overlay from design.md decision 5: a `pointer-events: none` element over the host, shown when the drag's lookup finds a transport, with the text "Drop to upload to <host>" (`tab.profile.options.host`, the system-ssh `target.dest`, or "the SSH host"); a counter of `dragenter`/`dragleave` events decides when the drag has left; it hides on `drop`, on leaving and on `dragend`. Verify in `test/drop.test.mts`: shown with the host name for a built-in SSH tab and for a local tab running `ssh`; not shown for a plain local tab or a text drag; still shown after an enter/leave pair from a child element; hidden after the final leave, after `drop` and after `dragend`; removed when the tab is destroyed.
- [x] 4.2 Show "Upload in progress" when the tab is busy. Verify in `test/drop.test.mts` that dragging over a tab with a paste uploading shows that text immediately, without waiting for the lookup.
- [x] 4.3 README: describe the overlay in the drag-and-drop section. Verify that the wording matches the implementation.

## 5. Integration

- [x] 5.1 End-to-end drop through the decorator with the real local `sh` as host (`test/end-to-end.test.mts`): a dropped folder, a file and a pathless image land in one drop folder and all three paths are typed (bracketed when supported); a second drop makes a second folder.
- [x] 5.2 `npm run typecheck`, `npm test` (3 consecutive runs) and `npm run test:coverage` pass, and `openspec validate file-drop --strict` passes.
- [ ] 5.3 Manual check in Tabby on a real host over SSH, in a built-in SSH tab and in a local tab running `ssh`. Drop a file, a folder, several items, and an image from a browser, at a shell prompt and into Claude Code (shows `[Image #1]`). Check: the overlay with the host name, and its absence on a plain local tab; Tabby's normal drop on a plain local tab and on a host without `tar`; a drop during an upload is ignored; a drop on an unfocused split pane. Record the results under "Manual check notes".

## Workflow follow-up

- Archive the change once implementation and the manual check are done.

## Spike notes

2026-11-28, Tabby 1.0.238 (Electron 43) on macOS arm64, driven through the Chrome DevTools Protocol. Real drops come from `Input.dispatchDragEvent`, so the browser treats them as trusted, OS-level drags.

**1.1 Hand-back works.** In a local terminal tab, a capture-phase `drop` listener on `document` claimed a drop of a file, a folder (`folder one`) and `my shot.png`. `dataTransfer.types` was `["Files"]`, and `webUtils.getPathForFile` returned all three local paths (the folder too, with `size` 96 and an empty `type`). The listener then copied the same `File`s into `new DataTransfer()` and dispatched `new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })` on the original target after 300 ms. In the copied `DataTransfer`, `getPathForFile` still resolved all three paths. Tabby typed each local path exactly once (three `sendInput` calls, single-quoted, each followed by a space), and nothing was typed for the claimed original. The listener saw its own hand-back event (`isTrusted` false) and let it through via the `WeakSet` mark.

**1.2 (partial).** A link drag (`text/uri-list`, `text/plain`, `text/html`, no file) reaches the terminal with `files.length === 0` and `types` without `Files`. Tabby types nothing for it, so the plugin must leave it alone, which matches the spec. Drops from real browsers and mail apps can only come from a person dragging. Those results are pending below.

## Manual check notes

2026-11-28, Tabby 1.0.238 on macOS arm64, host: Debian 12 container (GNU tar, bash) over SSH on localhost. The plugin was installed from `dist/`. Drops came from CDP `Input.dispatchDragEvent` (trusted, with real local paths), except files without a local path, which can only be built as a synthetic `DragEvent` holding `new File(...)`.

Done:
- **Built-in SSH tab** (password login): a file, a folder and `my shot.png` in one drop. The overlay read *Drop to upload to 127.0.0.1*. One upload, one drop folder, three bracketed paths typed. The PNG's SHA-1 matched on the host; folders were 700 and files 600.
- **Local tab running `ssh -i … -p 2233 tester@127.0.0.1`**: the same drop uploaded through system ssh, with the overlay *Drop to upload to tester@127.0.0.1*.
- **Files without a local path** (synthetic drop): `cat.webp` arrived with exact bytes, and an unnamed PNG became `dropped.png`.
- **Plain local tab**: no overlay, and Tabby typed the local paths once (the lookup finished before the drop, so the plugin did not claim it). The hand-back path itself was checked in spike 1.1.
- **Host without `tar`** (built-in SSH tab): notification *Drop failed: tar not found on host*, then Tabby's normal drop typed the local path. Nothing was created on the host.
- **Drop during an upload** (60 MB file): the overlay read *Upload in progress* and the second drop was ignored. Only `big.bin` was typed.
- **Unfocused split pane**: the overlay appeared in the right pane while the left had focus, and the path was typed in the right pane only.
- **Cancelled drag**: a CDP `dragCancel` sends the page neither `dragleave` nor `dragend`, so the overlay stayed. **Fixed** with an idle timeout: no `dragover` for 1 s ends the drag, and a later `dragover` starts it again (design.md decision 5, test in `test/drop.test.mts`). After the fix, the overlay is gone 1.3 s after a cancel.
- **Overlay legibility**: at 60 % opacity, the terminal text behind it competed with the label. The backdrop is now 78 % with a 3 px blur.
- **tmux on the host** (tmux 3.3a), drop and Cmd+V paste:
  - Built-in SSH tab: a drop (file, folder, image), a paste of two copied files and a paste of image pixels all uploaded, and the bracketed paths reached bash inside tmux. A program inside tmux that turned on bracketed paste (`cat -v`) received `ESC[200~<path> ESC[201~` intact.
  - Local tab running `ssh -t … tmux new -A -s t`: drop and paste both uploaded through system ssh, and the overlay read *Drop to upload to tester@127.0.0.1*.
- **tmux on the client, `ssh` inside it**: no overlay; the drop typed the local path (Tabby's normal drop), and a paste of a copied file got Tabby's normal paste. `ssh` is not a child of the tab's shell there, as the README already says.

Not done yet (needs a person, or software the test host lacks):
- Real drags from Chrome, Safari and Firefox (a browser image and a link) and from a mail app (also task 1.2).
- Claude Code on the host (`[Image #1]` for a dropped image).
- Windows and Linux clients.
