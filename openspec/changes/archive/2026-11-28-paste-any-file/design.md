# Design

## Context

See proposal.md for motivation and specs/remote-paste/spec.md for the required behaviour.

Today (`src/`): `collectItems` (clipboard.ts) turns the clipboard into image items `{ base, ext, load() }`, filtering copied files through `IMAGE_EXTS` and sanitising names with `safeBase`. Each item is uploaded separately (upload.ts): one SSH exec channel, or one system `ssh` process, per file, running `REMOTE_SH`, which writes stdin to `shot-<time>-<pid>-<base>.<ext>`. `base` and `ext` are interpolated unquoted into the `sh -c` command line; the image allowlist is what makes that safe. `pasteItems` (paste.ts) types one path per item. The paste interception (terminalDecorator.ts, middleware.ts), clipboard file detection (`clipboardFilePaths`) and local-ssh discovery (localSsh.ts) are format-agnostic and stay as they are.

Constraints: nothing may be installed on the host beyond what it already has (`sh`, `tar`); the plugin bundle may only take Tabby, Angular and Electron from the host; tests run against the built `dist/index.js` with stubbed host modules and a local `sh` standing in for the host.

## Goals / Non-Goals

**Goals:**
- One upload per paste, one code path for files, folders and clipboard pixels.
- Names never pass through a shell; no per-name sanitising left in the code.
- Fail fast (before sending the payload) when the host cannot unpack.

**Non-Goals:**
- Progress reporting, cancellation or resumable uploads.
- Compression (most pasted payloads are small or already compressed; gzip would add CPU time and a `-z` dependency on the host `tar`).
- Downloading from the host, or pasting into local tabs that are not running `ssh`.
- Migrating files left by the previous `shot-*` layout (0.1.0 was never released).

## Decisions

### 1. A paste is a tar stream, unpacked by the host's `tar`
Every paste, including a single file or `clipboard.png`, is sent as one uncompressed ustar/pax stream on the existing upload channel, and unpacked with `tar -xf - -C "$p"`.
- Names, empty files, folders and nested folders travel as archive data, so the host command line contains only fixed text. This removes `safeBase`, the extension allowlist and the injection surface (spec: "File names never reach the host shell").
- One exec channel / `ssh` process per paste instead of per file, so `$$` identifies the paste.
- Alternatives: keep raw single-file upload plus tar for folders (two paths, name sanitising stays); per-file upload with base64-encoded names (no folders, more round trips); POSIX `pax` instead of `tar` (rarely installed where `tar` is missing). Rejected.

### 2. node-tar builds the archive, streamed
`tar` (node-tar 7.x, BlueOak-1.0.0) is added as a dependency and bundled into `dist/index.js` (it is not provided by Tabby, so it is not external). Archives are created with `portable: true` (no local uid/gid/user names) and streamed into the transport with back-pressure, so memory use does not grow with the 100 MB limit.
- Clipboard pixels are written to a private local temp folder (`fs.mkdtemp`, mode 700) as `clipboard.png`, packed from there, and the folder is removed afterwards. This keeps a single packing path; the cost is one small local write.
- Items copied from different parent folders are stored under their top-level name only. node-tar packs relative to one `cwd`, so the mechanism is either rewriting entry paths while packing or writing one sequence of entries per parent folder into the same archive; the first implementation task is a short spike to pick one, both produce the same archive layout.
- Duplicate top-level names get ` (2)`, ` (3)`, ... before the extension (spec: "Duplicate names within one paste"). Names are compared ignoring case (and Unicode normalisation: NFC, then lower case), because on a case-insensitive host file system (macOS) `Notes.txt` and `notes.txt` would extract to the same file; each keeps its own spelling. Names inside pasted folders are not compared.
- Control characters (C0, DEL, C1) in top-level names are replaced with `_` before naming duplicates: those names are typed into the terminal, where ESC or CR could end a bracketed paste early and inject keystrokes. Names inside folders are never typed and stay exact. (Found in review; chosen over refusing the paste, so such files can still be pasted.)
- For the same reason shell metacharacters in top-level names (`$` `` ` `` `;` `|` `&` `<` `>` `(` `)` `'` `"` `\` `!`) become `_`: bash, zsh and fish enable bracketed paste at the prompt, so the path arrives unquoted there, and pressing Enter would run `$(...)`, backticks, pipes, history expansion (`!`) or a zsh glob qualifier such as `(e:cmd:)`. Spaces are kept (they only split arguments). Alternative still open: backslash-escaping in bracketed mode, which would keep names exact but is untested with Claude Code and Codex; to be tried during the manual check. Cost: common names such as `Photo (1).png` become `Photo _1_.png`.
- Alternatives: hand-written ustar writer (long and non-ASCII names need pax headers; easy to get subtly wrong); spawning the local `tar` binary (client OS dependency, Windows edge cases). Rejected.
- Licence: BlueOak requires recipients to get the licence text or a link. The build writes the licence texts of bundled third-party packages to `dist/THIRD-PARTY-LICENSES.txt`, which ships in the npm package.

### 3. Host script
Fixed text, arguments none:
```
umask 077
command -v tar >/dev/null 2>&1 || { echo "tar not found on host" >&2; exit 127; }
d="${DROP_N_PASTE_DIR:-$HOME/.cache/tabby-drop-n-paste}"
mkdir -p "$d"
p="$d/$(date +%Y%m%d-%H%M%S)-$$"
mkdir "$p"
p="$(cd "$p" && pwd)"
tar -xof - -C "$p"
chmod -R go-rwx "$p"
find "$d" -mindepth 1 -maxdepth 1 -type d -name "[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9]*" -mtime +1 -exec rm -rf {} + 2>/dev/null || true
echo "ok $p"
```
(joined with `&&` as today, except the cleanup which must not fail the paste).
- The `tar` check runs before stdin is read, so the plugin learns of a missing `tar` before sending the payload.
- `mkdir "$p"` (no `-p`) refuses an existing folder, so a pid/second collision fails instead of mixing pastes.
- `-o` stops `tar` restoring the archive's owner when run as root; `chmod -R go-rwx` covers root, which ignores the umask for restored permissions. Folders end up 700 because of the umask plus the chmod.
- Cleanup matches only names of the exact paste-folder shape (so a user folder such as `2023-05-01` is never touched when `DROP_N_PASTE_DIR` points at an existing directory) and uses the paste folder's own mtime: `tar` restores file mtimes inside it, but the folder itself is created at paste time and not modified afterwards. `-mtime +1` means at least 2 whole days (`+2` would keep folders until they are 3 days old).
- `p="$(cd "$p" && pwd)"` makes the reply absolute even when `DROP_N_PASTE_DIR` is relative (to the login directory).
- The script contains no single quotes, because the plugin wraps it in them (`sh -c '<script>'`).
- The reply is `ok <paste folder>`; the plugin appends each top-level name to build the typed paths (the host does not echo names back, so they never need parsing).

### 4. Collecting and limiting items before upload
`collectItems` returns the list of top-level local paths (plus the clipboard-pixels case) instead of image items. Before anything is sent, the selection is walked with `lstat` (symlinks inside folders are not followed and are archived as symlinks; a copied top-level symlink is resolved to its target), counting regular files and summing their sizes. The walk stops as soon as 1,000 files or 100 MB is exceeded and the paste is refused with an error notification and a normal paste. Sockets, devices and FIFOs are skipped. The byte total also feeds the existing timeout formula (`base + bytes / 50` ms).

### 5. Typing the paths
Unchanged for bracketed paste: one `ESC[200~<path> ESC[201~` per top-level item, raw. For plain typing, each path is single-quoted for POSIX `sh` when it contains anything outside `[A-Za-z0-9_./@%+=:,-]`, so names with spaces stay one argument at a shell prompt. Paths built from `$p` and names are absolute.

### 6. Streaming into the two transports
- Tabby SSH tab: the archive stream is read chunk by chunk and written to the exec channel with `await ch.write(...)`, then `eof()`. Writes race against `closed$`, so an early host exit (missing `tar`, `mkdir` failure) stops the upload and the host's stderr becomes the error message instead of a write error.
- Local tab running `ssh`: the archive stream is piped into the child's stdin; an `EPIPE` after the child exits is ignored and the exit output is reported as today.

## Risks / Trade-offs

- [Host without `tar`] -> Clear error before sending the payload, then normal paste (spec). Real-world exposure is low: hosts with `sh` almost always have `tar`.
- [`tar -o` / `find -mindepth` portability (GNU, BSD, BusyBox)] -> All three support these; the host-script tests run against the local `sh` and `tar` (macOS bsdtar in development); add a CI-free manual check on a Linux host before release.
- [Exec channel write never settling after the host closes early] -> Race every write against `closed$` and the timeout; covered by a test with a scripted host that exits before reading.
- [Typing blocked for up to ~10 s at 100 MB on 100 Mbit/s while the Ctrl+V middleware queues keystrokes] -> Accepted (user chose 100 MB); limits are constants.
- [Bundle size grows with node-tar and minipass] -> Acceptable for a desktop plugin; check `dist/index.js` size in the packaging test rather than optimising up front.
- [Raw bracketed paste of a path containing spaces may not be recognised as an image path by some AI tools] -> Only affects copied images whose names contain spaces; screenshots are always `clipboard.png`.
- [BlueOak/ISC licence obligations for bundled code] -> `THIRD-PARTY-LICENSES.txt` generated at build time and asserted by the packaging test.

## Migration Plan

No released users. Ship as part of 0.1.0 (or bump to 0.2.0 if 0.1.0 is published first). Rollback is reverting the change; files created on hosts stay under the upload directory and are pruned by age by either version only if they match that version's naming.
