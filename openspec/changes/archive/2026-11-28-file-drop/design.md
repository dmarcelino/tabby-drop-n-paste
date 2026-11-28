# Design

## Context

See proposal.md (Why) and `specs/file-drop/spec.md` for the required behaviour.

How Tabby 1.0.238 handles a drop today:

```
  app-root (tabby-core)        'dragover' listener returns false -> drops are allowed anywhere
        |
  terminal host element        addEventListener('drop', ...)            bubble phase
        |                      addEventListener('dragOver', ...)        (wrong case: never fires)
        v
  frontend.drop$  -------->  PathDropDecorator (tabby-electron)
                               for each file in dataTransfer.files:
                                 path = webUtils.getPathForFile(file)
                                 quote for the profile's shell type, add ' '
                                 wrap in bracketed paste if enabled and supported
                                 tab.sendInput(...)
```

The plugin already has everything after "we have a list of items": `takeOver` in `src/terminalDecorator.ts` (`busyTabs`, transport lookup, fallback), `preparePaste` in `src/archive.ts` (names, limits, private temp folder for pixels) and `pasteItems` in `src/paste.ts` (upload, notifications, typed paths). It also already catches a DOM event before Tabby does: `hookDomPaste` listens for `paste` on `document` in the capture phase. The test fakes (`FakeDocument`, `FakeTab`) model that.

Constraints:
- A drop must be claimed (`preventDefault` + `stopImmediatePropagation`) synchronously, inside the event handler. But finding the transport is asynchronous for local tabs running `ssh` (`getChildProcesses`).
- `dataTransfer` becomes empty once the drop handler returns, so the `File` objects must be read synchronously.
- `File.path` no longer exists in current Electron. `webUtils.getPathForFile(file)` returns the local path, or `''` when the file has no local path.

## Goals / Non-Goals

**Goals:**
- Reuse the paste pipeline unchanged from the item list onwards: one code path for limits, names, upload, notifications and typed paths.
- When the plugin does not upload, Tabby's own drop handling decides what happens. The plugin does not copy it.
- Keep drop handling per tab, cleaned up when the tab is destroyed, like `hookDomPaste`.

**Non-Goals:**
- Downloading URLs that are dragged without file content (links only).
- Drops onto anything other than a terminal tab's content (tab headers, the SFTP panel, settings).
- A setting to turn drag-and-drop off.
- Changing Tabby's `dragOver` bug or its `PathDropDecorator`.

## Decisions

### 1. Catch the drop on `document` in the capture phase, per tab

Each tab adds `dragenter`, `dragover`, `dragleave` and `drop` listeners on `document`, in the capture phase, and acts only when the event target is inside that tab's terminal host element. That element is `tab.content.nativeElement`, the element Tabby attaches the frontend to and puts its own `drop` listener on. The listeners are removed on `tab.destroyed$`.

- In the capture phase on `document`, the plugin runs before the host's bubble-phase listener. `stopImmediatePropagation()` then means Tabby's `PathDropDecorator` never sees a drop the plugin claimed.
- The host test (target inside this tab's host) chooses the pane under the cursor in split tabs, and leaves other drop zones (SFTP panel, tab bar) alone.
- The plugin calls `preventDefault()` on `dragover` itself inside the host and sets `dropEffect = 'copy'`. Today only `app-root` does this, and the plugin should not depend on it.

Alternatives: subscribing to `frontend.drop$` puts the plugin beside `PathDropDecorator` instead of before it, so both would act and the order is not guaranteed. A listener on the host element would depend on the order in which listeners were added.

### 2. Claim first, decide later, hand back to Tabby on failure

```
  drop on this tab's host (capture, document)
     |
     +-- marked as handed back by us? ------------------> let it through
     +-- no Files in dataTransfer.types? ---------------> let it through
     +-- this drag's lookup already says "no transport"? -> let it through (Tabby's drop, no delay)
     +-- tab busy (paste or drop uploading)? -----------> claim and swallow (spec: ignored)
     |
     v
  claim: preventDefault + stopImmediatePropagation
  files = [...dataTransfer.files]                       (read now: dataTransfer empties later)
     |
     v
  transport = await the lookup (started on dragenter, or now)
     |
     +-- none --------------------------------------------> hand back (no notification)
     v
  items -> takeOver-like flow -> preparePaste -> pasteItems
     |
     +-- ok ----> paths typed
     +-- fail --> pasteItems already notified -> hand back
```

To hand back, the plugin builds a new `DataTransfer`, adds the same `File` objects (`items.add(file)`), and dispatches `new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })` on the same target element. The event is recorded in a `WeakSet` so the plugin's own listener lets it through. Tabby's host listener then feeds `drop$`, and `PathDropDecorator` types the local paths with its own quoting and settings. All the original files are handed back, including ones without a local path, because the spec asks for exactly what Tabby would have done.

The busy check comes before the claim, so a drop during an upload is swallowed and not handed back. This matches a paste during an upload, which `tab.paste()` swallows.

Alternatives: typing local paths in the plugin would copy `PathDropDecorator`'s quoting (PowerShell, cmd, unix) and its setting checks, and could drift from them as Tabby changes. Deciding at drop time from the dragenter lookup alone would miss quick drops, and would still need a fallback for failed uploads. Both were rejected in favour of handing back.

### 3. One transport lookup per drag, started on `dragenter`

On the first `dragenter` of a drag carrying `Files` into a tab, the plugin starts `resolveTransport(tab)` and keeps the promise and its result for that drag. The record is cleared on `drop`, on `dragleave` out of the tab and on `dragend`. The overlay uses the result (decision 5), and so does the drop: a known "no transport" lets the drop through untouched, and a pending or positive lookup means claim and await. A drop that arrives without a `dragenter` (not expected, but possible) starts the lookup at drop time.

### 4. A new item kind for dropped content without a path

`ClipItem` gains `{ kind: 'blob', name: string, size: number, read: () => Promise<Uint8Array> }`, built from a `File` whose `webUtils.getPathForFile` returns `''`. A file with a path becomes the existing `{ kind: 'path' }`, so folders, symlinks and the walk work as they do for paste.

`preparePaste` generalises its pixels branch. It creates one private temp folder (mode 700) for the paste and writes each pixels or blob item into it under its name, mode 600. Pixels are still named `clipboard.png`. A blob is checked against `MAX_PASTE_BYTES` using `size` before `read()` is called, so an oversized file is never loaded into memory. Its name goes through the same `typeableName` / `uniqueNames` rules as every other top-level name. Blobs whose names clash are written to separate subfolders of the temp folder, so the files on disk never overwrite each other before the archive renames them. An empty name becomes `dropped` plus an extension from a small media-type map (`image/png` → `.png`, `image/jpeg` → `.jpg`, `image/gif` → `.gif`, `image/webp` → `.webp`). Other types get no extension.

Alternative: streaming the blob into the tar archive without a temp file. That would need a second packing path beside node-tar's file-based one, and the temp folder is already there for pixels.

### 5. Overlay

An absolutely positioned `div` covering the tab's terminal host, with `pointer-events: none` so it never becomes the drag target. Without that, `dragleave` and `dragenter` would fire as the cursor crosses it. The plugin counts `dragenter` and `dragleave` events on the host to know when the drag has really left, because child elements fire their own pairs. It shows the overlay when the drag's lookup finds a transport, or immediately with "Upload in progress" when the tab is busy. It hides on `drop`, on the count reaching zero and on `dragend` (Escape, or a drop elsewhere). A cancelled drag can end with neither `dragleave` nor `dragend` reaching the page (seen in Tabby 1.0.238 when a drag is cancelled through CDP). Browsers keep firing `dragover` while the pointer is over the tab, even when it doesn't move. So the drag also ends when no `dragover` has arrived for 1 s, and a later `dragover` over the tab starts it again.

Text: "Drop to upload to <host>" when the host is known (`tab.profile.options.host` for built-in SSH tabs, `target.dest` for local tabs running `ssh`), otherwise "Drop to upload to the SSH host". Styling is inline and theme-neutral (translucent dark background, light text, dashed border), so the plugin ships no CSS file.

Alternative: reusing Tabby's `DropZoneDirective` hint. It is a directive on other components, is not reachable from a decorator, and its wording is about SFTP.

### 6. Where the code lives

A new `src/drop.ts` holds the per-tab drag state, the claim and hand-back logic, the conversion from `File` to item, and the overlay. `DropNPasteDecorator.attach` calls a `hookDrop(tab)` method next to `hookPaste` and `hookDomPaste`. The upload step reuses `takeOver`'s flow: it is generalised to take an `onFallback` callback, `original()` for pastes and the hand-back for drops, so `busyTabs` and the error handling stay in one place.

## Risks / Trade-offs

- [Chromium may refuse a synthetic `drop` built with a re-created `DataTransfer`, or `webUtils.getPathForFile` may return `''` for a `File` added to it] → A spike task checks both in Tabby's DevTools before any other work. If the hand-back fails, the fallback is decision 2's rejected alternative (typing local paths in the plugin, copying `PathDropDecorator`), and design and spec are revisited.
- [Different sources put different things in a drop (Chrome, Safari and Firefox images; mail attachments; macOS file promises): some may arrive with no `File` at all] → A spike task records what arrives on macOS, Windows and Linux. A drop with no `File` is not claimed (spec: drops without files are left to Tabby), so the worst case is today's behaviour.
- [Plain local tabs: the first file drop may arrive while the `getChildProcesses` lookup is still running, so the drop is claimed and handed back a moment later] → The lookup starts on `dragenter`, which usually finishes long before the drop. A brief delay before Tabby types local paths is acceptable.
- [Tabby fixes its `dragOver` case bug or adds its own `dragover` handling] → The plugin calls `preventDefault` on `dragover` itself, so drops keep working either way.
- [The hand-back event is synthetic (`isTrusted` is false)] → Tabby's drop handling does not check `isTrusted` today. A Tabby update that does would turn the fallback into "nothing typed", and the manual check task covers this.
- [Drops in tabs that do not use the standard terminal host element (other plugins' tabs)] → Only tabs this decorator attaches to are hooked. If the host element is missing, the plugin does not hook drops for that tab and Tabby's drop is unchanged.

## Migration Plan

None: there is no stored state or setting. The behaviour change in SSH tabs is described in the proposal and README. Rollback is uninstalling or downgrading the plugin.
