# Tasks

## 1. Dependency and packaging

- [x] 1.1 Add `tar` (node-tar 7.x) as a runtime dependency and confirm it is bundled into `dist/index.js` rather than left external: `npm run build` succeeds and the bundle contains no `require("tar")`
- [x] 1.2 Generate `dist/THIRD-PARTY-LICENSES.txt` at build time with the licence texts of every bundled third-party package (node-tar, minipass, ...); verify with a packaging test in `test/module.test.mts` that the file exists, names `tar` and `BlueOak-1.0.0`, and that `npm pack --dry-run` lists it
- [x] 1.3 Spike: pack items from two different parent folders into one archive with each stored under its top-level name only (rewrite entry paths vs one entry sequence per parent folder); keep the chosen approach in a small helper and verify with a unit test that lists the archive and sees `notes.txt` and `src/a.ts` at the root

## 2. Host script

- [x] 2.1 Replace `REMOTE_SH` in `src/upload.ts` with the tar-based script from design.md (tar check, per-paste folder `YYYYMMDD-HHMMSS-$$`, `tar -xof -`, `chmod -R go-rwx`, paste-folder cleanup, `ok <folder>`); verify by rewriting `test/remote-sh.test.mts` to feed real tar streams to the local `sh`: names with spaces/dots/no extension/leading dot and shell syntax arrive exactly, empty files survive, folders nest, two runs make two folders
- [x] 2.2 Verify privacy in `test/remote-sh.test.mts`: paste folder and subfolders 700, no group/other bits on any file (including a file archived as 0755), file not readable by others while still being written, `DROP_N_PASTE_DIR` honoured, default `~/.cache/tabby-drop-n-paste`
- [x] 2.3 Verify cleanup in `test/remote-sh.test.mts`: a paste folder dated 4 days back is removed, one dated 1 day back stays, a just-pasted file with a year-old mtime stays, non-paste entries in the upload directory stay
- [x] 2.4 Verify missing `tar` in `test/remote-sh.test.mts`: with a `PATH` that has `sh` but no `tar`, the script exits non-zero with `tar not found on host` on stderr before reading stdin and creates nothing

## 3. Collecting items and limits

- [x] 3.1 Rework `collectItems` in `src/clipboard.ts` to return top-level local paths for copied files and folders of any type (image allowlist and `safeBase` removed), and the clipboard-pixels case as `clipboard.png`; keep `clipboardFilePaths` unchanged; update `test/collect-items.test.mts` (non-image files, folders, empty files, mixed selections, text-with-image stays a normal paste)
- [x] 3.2 Add the pre-upload walk: `lstat`-based, symlinks inside folders kept as links, top-level symlinks resolved, sockets/devices/FIFOs skipped, stops at 1,000 files or 100 MB with an error naming the limit; verify in `test/collect-items.test.mts` with sparse files for exactly 100 MB (accepted) and 100 MB + 1 byte (refused), and a folder of 1,001 files (refused)
- [x] 3.3 Add duplicate top-level name handling (` (2)`, ` (3)` before the extension); verify with a unit test for `notes.txt` x3 and for names without an extension
- [x] 3.4 Replace the old ext/base guard test with one asserting that no file or folder name can appear in the remote command line (both transports), and update the README section on what gets uploaded and the limits

## 4. Transports and delivery

- [x] 4.1 Change `uploadViaBuiltinSsh` to stream the archive with back-pressure and race each write against channel close and the timeout; verify in `test/upload-builtin.test.mts` against the real local `sh` (files and folders arrive, chunking still 32 KB) and with a scripted host that exits before reading (error is the host's message, upload stops early)
- [x] 4.2 Change `uploadViaSystemSsh` to pipe the archive into the child's stdin and report early exits with the host's message; verify in `test/upload-system-ssh.test.mts` via `fake-ssh.cts` (argv unchanged apart from the script, folder upload, missing `tar` reported, `EPIPE` not surfaced)
- [x] 4.3 Clipboard pixels: write `clipboard.png` to a private local temp folder, pack, and remove the temp folder afterwards (also on failure); verify the temp folder is gone after success and after a failed upload
- [x] 4.4 Update `pasteItems` in `src/paste.ts` to type `<paste folder>/<name>` per top-level item: raw inside bracketed paste, POSIX single-quoted when needed in plain mode; generalise notifications ("Saved on host: <path>", "<n> items saved on host", errors without "Image"); verify in `test/paste-items.test.mts` (spaces quoted only in plain mode, exact bracketed bytes unchanged for `clipboard.png`)
- [x] 4.5 Update wording in `src/terminalDecorator.ts` and `src/middleware.ts` (log lines, info notices, announce text) and their tests; `git grep -n -i "image paste\|image(s)"` in `src/` returns nothing

## 5. Integration

- [x] 5.1 End-to-end through `tab.paste()` and Ctrl+V with the real local `sh` as host: a copied folder plus a PDF lands in one paste folder and both paths are typed; a screenshot becomes `<folder>/clipboard.png` and is sent as a bracketed paste; keystrokes typed during the upload arrive after the paths
- [x] 5.2 `npm run typecheck`, `npm test` (3 consecutive runs) and `npm run test:coverage` pass; README updated (feature description, host needs `tar`, layout `~/.cache/tabby-drop-n-paste/<YYYYMMDD-HHMMSS-pid>/`, limits, privacy, cleanup) and `openspec validate paste-any-file --strict` passes
- [ ] 5.3 Manual check on a real Linux host over SSH from Tabby (built-in SSH tab and a local tab running `ssh`): paste a screenshot into Claude Code (shows `[Image #1]`), a PDF, and a folder; also paste an image file with a space in its name into Claude Code and Codex, raw and backslash-escaped (`my\ shot.png`), to decide whether bracketed mode can escape paths instead of renaming (design.md, decision 2); note the results in the change before archiving

## Workflow follow-up

- Archive the change once implementation and the manual check are done.

## Manual check notes

2026-11-27, Tabby 1.0.238 on macOS (arm64), host: Debian 12 container (GNU tar 1.34, bash 5.2) over SSH on localhost, plugin installed from `dist/`, driven through Chrome DevTools Protocol (real key presses, real macOS pasteboard):

- Built-in SSH tab, Cmd+V, folder + PDF at the bash prompt: one upload, one paste folder, both paths typed raw (bash enables bracketed paste; `spec sheet.pdf` splits into two words, the known limitation).
- Built-in SSH tab inside `cat` (no bracketed paste): paths single-quoted; `x;$(touch pwned).txt` arrived as `x___touch pwned_.txt`; no `pwned` file anywhere on the host; files 600, folders 700.
- Screenshot pixels into a program with bracketed paste on: received `ESC[200~<folder>/clipboard.png ESC[201~`; PNG intact on the host; no local temp folder left.
- Ctrl+V (session middleware) with a 60 MB file while typing `ab`: path first, then `ab`; SHA-256 identical on the host.
- Local tab running `ssh -i <key> -p 2233 …`: upload via a second non-interactive ssh reusing those options; both paths typed.
- Host without tar (both transports): error "Paste failed: tar not found on host" within ~0.1 s, nothing created, normal paste. Found and fixed: on Tabby's russh channels stderr arrives as `[type, bytes]`, so built-in SSH tabs showed a blank error message (also true of the original plugin).
- 100 MB + 1 byte: refused before anything was sent.
- Not done yet: Claude Code / Codex on the host (`[Image #1]`, and raw vs backslash-escaped paths with spaces). The test host has neither.
