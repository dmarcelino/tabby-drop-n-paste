# Design

## Context

- Settings live in `config.store.dropNPaste = { uploadPath, dragAndDrop }` (`src/settings.ts`). Code outside Angular reads them through `currentSettings()` on every use, so changes apply to open tabs. The page (`src/settingsTab.ts`) is an inline Angular template, tested as a string plus the class (no Angular runtime in tests).
- Every upload runs one host script, `REMOTE_SH` (`src/upload.ts`), as `sh -c '<script>' sh <token> [<upload path>]` through the login shell. It checks `tar`, prints `start <token>`, unpacks stdin into a new marked paste folder, runs the cleanup (`-mtime +1`, hard-coded), and prints `ok <token> <folder>`. The plugin completes on that line and types `<folder>/<name>` for each top-level name it computed locally (`preparePaste().names`).
- Top-level names are made typeable (`typeableName`) and then unique (`uniqueNames`, ` (N)` suffix) before packing.
- `DropNPasteMiddleware` (`src/middleware.ts`) is `unshift`ed onto each session's middleware stack by `DropNPasteDecorator.attachToSession`, which runs again on every `sessionChanged$`. Tabby's `SessionMiddlewareStack.feedFromSession` hands output to `stack[0]` first, so the plugin sees raw output **before** Tabby's `OSCProcessor`, which consumes `OSC 1337`.
- Tabby's own `session.getWorkingDirectory()` is unsuitable as the main source: in a local tab it falls back to the local shell's working directory, and its OSC handler expands `~` with the local `os.homedir()`. Sessions made by other plugins answer it in their own way: tomux (`TomuxPaneSession`) asks tmux for `#{pane_current_path}`, with a timeout, while its tmux connection is live (`supportsWorkingDirectory()`).
- tomux drives tmux in control mode (`tmux -CC`): pane output reaches Tabby through `%output` lines, and the control client's tty carries tmux's own protocol. Anything written to that tty corrupts tomux's control channel.
- The plugin is unpublished (0.1.0, not on npm).

## Goals / Non-Goals

**Goals:**
- One transfer per paste or drop, as today, whatever the destination and including the fallback.
- No file in the terminal's current folder is ever overwritten, and no half-written file is ever visible there under its final name.
- The plugin decides the destination from data it trusts: folders reported by the server's shell, never by the local computer.
- Settings keep applying on the next paste, drag or drop with no restart.

**Non-Goals:**
- Per-profile or per-host destinations.
- Detecting the folder of a nested `ssh`, `su`, `sudo -s`, `docker exec` or a remote tmux pane beyond what their shells report. Such reports can be stale or belong to another machine; the overlay and notification show the folder so the user notices.
- An "Off" choice for pastes.
- Converting saved settings (`dragAndDrop`).
- Fixing Tabby's own `~` expansion of `CurrentDir`.

## Decisions

### Settings shape
`config.store.dropNPaste = { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null }`. `currentSettings()` returns `{ uploadPath, pasteTarget, dropTarget, cleanupDays }`, normalising on read: an unknown target becomes `'upload-folder'`; `pasteTarget` cannot be `'off'`; `cleanupDays` is the stored number (a numeric string from the input counts) rounded up to a whole day and held between 0 and 365, so uploads are never deleted sooner than asked; anything that is not a number gives 7. `dragAndDrop` is removed from the defaults and never read.
- `cleanupDays: null` by default keeps the field empty so the theme shows the `7` placeholder subdued, exactly like the upload path field. Clearing the field goes back to the default with no special case.
- *Alternative*: store `7`. The field would then show a typed-looking `7`, and "back to the default" would need a reset button.
- *Alternative*: migrate `dragAndDrop: false` to `dropTarget: 'off'`. No released user has the old key, so per the team baseline no migration is written.

### Tracking the terminal folder in the plugin's own middleware
New `src/terminalFolder.ts` holds a small byte-level parser and the per-tab state. `DropNPasteMiddleware.feedFromSession(data)` feeds the parser and then passes `data` on unchanged. The parser:
- scans for `ESC ]`, collects until BEL or `ESC \`, keeping an unfinished sequence across chunks (capped: a sequence longer than 4,096 + prefix bytes is dropped);
- accepts `1337;CurrentDir=<folder>` as is, and `7;file://<host>/<path>` as `/<path>` percent-decoded (bytes decoded as UTF-8; an invalid escape rejects the report);
- reads `1337;RemoteHost=<user>@<host>` (the part after the last `@`; empty, over 255 characters, or with whitespace, a control character, `/` or `\` counts as none) and attaches it to the next `CurrentDir` only; the host of an OSC 7 report is the one in its URL;
- rejects empty, relative, control-character, backslash and over-long folders (spec "Unusable reports are ignored").

State is kept in a `WeakMap<PluginTab, FolderState>` set by the middleware instance. Because `attachToSession` builds a new middleware for every session, the state is replaced on reconnect, which gives "forgotten when the session is replaced" for free (the new middleware starts with an empty state).
- *Alternative*: `tab.session.getWorkingDirectory()` as the source. Rejected: local cwd fallback and local `~` expansion (see Context). It is used only as a fallback, below.
- *Alternative*: ask the server at upload time. The upload runs in a separate exec channel or `ssh` process and cannot see the interactive shell's folder without platform-specific process digging.
- Accepting OSC 7 lets shells that already emit it (VTE-based setups, some fish configurations) work without a `PS1` change.

### Reports in local tabs must name another machine
In a local tab, a `CurrentDir` report alone cannot tell whether it came from the local shell or from the remote one behind `ssh`, and the process lookup below cannot either: when the local prompt follows `exit` quickly, the exiting `ssh` can still be a child process, and the local folder would be tagged as the server's. So in a tab without `sshSession` a report counts only when it names a machine (`RemoteHost` just before it, or the host in OSC 7) and that machine is not this computer: its first label, ignoring case, differs from that of `os.hostname()` and from `localhost`. Any other report makes the folder unknown, like a report while the feature is off. The settings page's line sends `RemoteHost` with the shell's own `$HOSTNAME` (bash) or `$HOST` (zsh), which come from the same `gethostname()` as `os.hostname()`, so the local shell's reports are recognised even when it has the same line.
- A server whose name shares its first label with this computer's counts as this computer; its folder is unknown in local tabs. Safe: files go to the upload folder and the notification says why.
- Tabby's wiki line sends no `RemoteHost`, so it no longer works in local tabs. It still works in SSH tabs, where all output comes from the server.
- `RemoteHost=<user>@<host>` is iTerm2's form, so a server set up with iTerm2's shell integration works too.
- *Alternative*: only shrink the window (re-check the process list at upload time). The race stays; rejected.
- *Alternative*: also have the host script compare the name with `uname -n`, which would catch a nested `ssh`. Deferred: it changes the upload protocol and adds a fallback reason.

### Reports in local tabs are tied to the `ssh` they came through
A report kept in a local tab is also tied to the `ssh` it came through: when a report is accepted in a tab without `sshSession`, the tracker starts `findLocalSsh(tab)` and stores the report together with the resulting `ssh` destination (`target.dest`, or `null` when no `ssh` runs). A later report replaces a pending one (only the latest lookup's result is kept). When an upload asks for the folder, it is returned only if its stored destination equals the destination of the transport being used; otherwise the folder counts as unknown. Built-in SSH tabs need no tag: their output always comes from the server.
- A prompt reaches the terminal only after `ssh` has connected, so `ssh` is already a child process when the remote shell's report arrives.
- Cost: one child-process lookup per prompt in local tabs whose shell reports its folder; lookups never overlap per tab.
- *Alternative*: ignore reports in local tabs entirely. Simpler, but local tabs running `ssh` are a supported transport and would never get the feature.

### With no report, a tab with its own SSH connection asks its session
When the upload goes over the tab's own SSH connection (`tabby-ssh`) and no report has come since the session started, `folderFor` calls `tab.session.getWorkingDirectory()` if `supportsWorkingDirectory()` is true, waits at most 2 s, and keeps the answer only if it passes the same checks as a report. In tomux tabs this is tmux's `#{pane_current_path}` on the server the upload goes to, and needs no line on the server. In built-in SSH tabs Tabby's answer comes from the same output the plugin already reads, so nothing changes. A report from the shell, when there is one, comes first. Local tabs never ask, whatever the transport.
- tomux needs no change: `getWorkingDirectory()` is Tabby's standard session method, and tomux already implements it.
- *Alternative*: prefer tomux's answer over a shell report in tomux tabs, as it is always current for the pane on screen. Rejected for now: it would need telling tomux sessions apart from SSH sessions, and the shell report is just as current after each prompt.

### One host script, two modes, one round trip
The command becomes `sh -c '<REMOTE_SH>' sh <token> <days> <target> <upload path>`, always with four arguments: `<days>` is the normalised cleanup age (digits only), `<target>` is the reported folder or `''` for the upload folder, `<upload path>` is the setting or `''`. Each is passed through `shellQuote` (which yields `''` for an empty string, valid in sh, bash, zsh, fish and csh). The script re-checks `<days>` (`case $2 in ''|*[!0-9]*) days=7`) so it never puts non-digits into `find`.

Flow:
```
tar check, "start <token>"
d = upload dir ($4 or default), resolved as today (~, ./relative)    -- not created yet
if $3 set:
    t = $3 with "~" / "~/" resolved against $HOME
    [ -d "$t" ] || fallback=missing       [ -w "$t" ] && [ -x "$t" ] || fallback=unwritable
if $3 set and no fallback:                                  # terminal-folder mode
    s="$t/.tabby-drop-n-paste-$1"; mkdir -m 700 "$s"; trap 'rm -rf "$s"' EXIT
    umask <user's umask, saved at start>; tar -xof - -C "$s"
    for each top-level entry n of "$s": f = first free name (n, stem_2.ext, ...);
        mv "$s/$n" "$t/$f"; echo "item $1 $n/$f"
    p = absolute "$t"
else:                                                        # upload-folder mode, as today
    [ fallback ] && echo "fallback $1 <reason>"
    umask 077; mkdir -p "$d"; new marked paste folder p; tar; chmod -R go-rwx
cleanup in "$d" when it exists and days > 0: find ... -mtime +$((days-1)) ... (marked folders only)
echo "ok $1 $p"; sleep 1
```
- The plugin parses, in order, the `fallback` line (if any), the `item` lines and finally the `ok` line, all carrying the token. Completion still triggers on `ok`, which comes last. `item <token> <original>/<final>` uses `/` as the separator because it can never appear in a file name, and top-level names never contain a newline (`typeableName`), so one line per item is safe. The plugin maps each of its names to the final one and types `<folder>/<final>`.
- The fallback is decided on the server for missing and unwritable folders (only it knows), and locally for an unknown folder (the plugin then sends `''` and knows the reason itself). Either way the same transfer goes to the upload folder: no second round trip.
- Staging inside the target folder keeps `mv` a rename on the same file system (instant, nothing half-written becomes visible) and the private `700` staging folder hides files while `tar` writes them with the user's umask. The staging name carries the 32-hex token, so it cannot clash with a pasted item.
- *Alternative*: a second script for terminal-folder mode. Duplicates the `tar` check, start line, reply and cleanup logic that the tests already cover.
- *Alternative*: let the plugin pick final names. It cannot see the folder; it would need a listing round trip and would still race.
- *Alternative*: number the archive's top-level entries (`0/…`, `1/…`) so the reply can be an ordered list. Changes the archive per mode; the `original/final` mapping keeps the archive identical in both modes.

### Permissions in the terminal folder
The script saves the login umask first (`u=$(umask)`), uses `077` only for the staging folder, and restores `u` before `tar`, so a non-root user gets the archived (local) modes masked by their own umask. Root's `tar` keeps archived modes, so for root the script also removes group and other write (`chmod -R go-w "$s"`), which matches root's usual umask 022 and never leaves a world-writable file (Windows sources are archived as 666/777).
- *Alternative*: keep the private 700/600 rule in the terminal folder too. Rejected in exploration: files placed in a project would surprise teammates and tools running as other users.

### `_N` duplicate suffix
`uniqueNames` builds `${stem}_${i}${ext}` instead of `${stem} (${i})${ext}`, with the same extension rule (`path.posix.extname`) and the same case- and normalisation-insensitive comparison. The server uses the same rule for clashes with existing entries: the stem and extension are split with parameter expansion (`${n%.*}`, `${n##*.}`; no split when the only dot is the leading one or there is none), and a name is free when neither `[ -e ]` nor `[ -L ]` is true (broken links count as taken).

### Typed paths are escaped in a bracketed paste
Until now a bracketed paste carried the path raw, which was safe because only the upload folder and sanitised names went into it. The terminal's current folder can be any name (`My Project (old)`, `x$(touch pwned)` in an unpacked archive), and bash 5.1+ enables bracketed paste at its prompt, so a raw path could split into words or run a command when the user presses Enter. `shellEscape` (in `src/quote.ts`) puts a backslash before every space, tab and shell character, as terminals do for a dropped file, which TUIs reading drops already understand; plain-text typing keeps `shellQuote`. Folders holding a backslash never get this far (the upload refuses them).

### Destination per gesture
A helper (for example `destinationFor(tab, transport, gesture)` in `src/terminalFolder.ts`) returns `{ kind: 'upload-folder' }`, `{ kind: 'terminal-folder', folder }` or `{ kind: 'upload-folder', fallback: 'unknown' }` from `currentSettings()` and the tracker. `pasteItems` gets the destination, passes `target` to `transport.upload(archive, options)` (the `Transport.upload` signature gains an options object with `target` and `cleanupDays`), builds the typed paths from the reply, and words the notification. The decorator (paste and drop) and the Ctrl+V middleware compute it the same way. The drop overlay calls the same helper once the transport lookup is done.

### Notification and overlay texts
- Upload folder: `Saved on server: <path>` / `<n> items saved on server`.
- Terminal folder: `Copied to <path>` / `<n> items copied to <folder>`.
- Fallback: `Saved in the upload folder: <path>` (or `<n> items saved in the upload folder`), then on a new line the reason from the spec.
- Overlay: `Drop to upload to <host>`, `Drop to copy into <folder> on <host>`, `Drop to upload to <host> (terminal's current folder unknown)`.

### Settings page
`.form-line` rows as today, with Tabby's `<select class="form-control">` bound by `ngModel` and `(ngModelChange)="config.save()"`. The hint is an `*ngIf` block (`CommonModule` is already imported) under the dropdowns. Shell lines are component fields rendered with interpolation, so no template escaping is needed. Both define the same function, run before every prompt:
- `_tabby_cwd() { local s=$? t=/dev/tty; if [ -n "${TMUX-}" ]; then t=$(tmux display -p -t "${TMUX_PANE-}" '#{pane_active}#{window_active}#{client_control_mode}#{client_tty}' 2>/dev/null); t=${t#110}; fi; case $t in /dev/*) { printf '\e]1337;RemoteHost=%s@%s\a\e]1337;CurrentDir=%s\a' "${USER-}" "$HOSTNAME" "$PWD" > "$t"; } 2>/dev/null;; esac; return $s; }` (zsh: `$HOST` in place of `$HOSTNAME`)
- bash (`~/.bashrc`): the function, then `[[ ";${PROMPT_COMMAND-};" == *";_tabby_cwd;"* ]] || PROMPT_COMMAND="_tabby_cwd${PROMPT_COMMAND:+; $PROMPT_COMMAND}"` (added once, however often the file is read; a nested bash inherits an exported PROMPT_COMMAND)
- zsh (`~/.zshrc`): the function, then `autoload -Uz add-zsh-hook; add-zsh-hook precmd _tabby_cwd` (add-zsh-hook never adds a hook twice)

tmux drops OSC 1337 and OSC 7 from panes (checked with tmux 3.8). `allow-passthrough on` would let them through, but also lets any program in any pane (a `cat` of an untrusted file, a server reached by a nested `ssh`) send raw sequences to Tabby. Instead, inside tmux the function asks tmux for its own pane's flags, the client's control-mode flag and the client's tty, and writes the report to that tty directly, only when the pane is the active pane of the active window, a client is attached and that client is not in control mode (`110/dev/…`): tmux keeps filtering everything else. In control mode (tomux, iTerm2's `tmux -CC`) the tty carries tmux's protocol, so nothing is written, and tomux gives the folder instead. A tmux without those formats prints something that does not start with `110/dev/`, and nothing is written. Each call costs about 6 ms (measured on macOS). Variables are read as `${TMUX-}`, so `set -u` shells print no error, and a failed write is silenced in zsh too (`{ …; } 2>/dev/null`: zsh reports a failed redirection outside the command's own `2>`). Checked on macOS with tmux 3.8, bash 5.3, bash 3.2 and zsh 5.9: reports from the pane on screen arrive; a background pane, a background window and a detached session send nothing; `$?` is kept.

The cleanup row is `Delete uploads after [ number input, min 0, max 365, step 1, placeholder 7 ] days`. Short explanations sit in Tabby's `.description` element under each row's title.

## Risks / Trade-offs

- [Stale or foreign folder: nested `ssh`, `su`, switching tmux panes] → files go to the wrong folder on the transport's host, or the fallback says the folder does not exist. Mitigation: the overlay and notification always show the folder; documented in the README.
- [Check-then-`mv` race: a name taken between the `[ -e ]` check and `mv`] → `mv` of a folder onto an existing folder would move it inside. Window is microseconds within one script run; accepted and documented in the script comment.
- [Script killed with SIGKILL] → the `EXIT` trap does not run and a hidden `.tabby-drop-n-paste-<token>` stays in the user's folder. Accepted: rare, visible with `ls -a`, and safe to delete.
- [tmux pane switch with no new prompt] → the folder stays the one of the pane that last drew a prompt until the newly shown pane draws one. Mitigation: the overlay and notification show the folder; pressing Enter updates it.
- [Report written to the tmux client's tty while tmux draws] → two writers share the terminal; a report landing inside one of tmux's own sequences could garble the screen briefly. Accepted: the report is one short write per prompt; not seen in tests.
- [Several terminals attached to one tmux session] → `client_tty` names the most recently active client, so the report may go to the other terminal. Accepted.
- [A move that fails partway, or a connection lost during the moves] → the items already moved stay in the folder and the others are removed with the staging folder. Mitigation: the error names the items already moved, from the script's `item` lines. No rollback: the script never deletes files in the user's folder.
- [`!` in a folder, with a csh or tcsh login shell] → csh does history expansion even inside single quotes, and the paste fails with "Event not found". Accepted and documented in the README: it needs both a csh login shell and a `!` in the folder.
- [Tabby read a report the plugin missed] → Tabby's own SSH session answers `getWorkingDirectory()` with that report, a leading `~` expanded with the local home folder. The fallback is skipped once the session has `reportedCWD`, so files go to the upload folder.
- [Root's modes are approximated with `go-w`] → a root with a stricter umask gets 644 instead of 600. Accepted.
- [A remote report tagged with no `ssh`] → when `ssh` exits within the milliseconds between the server's last prompt and its process lookup, the report is tagged with no destination and the folder counts as unknown. Safe: files go to the upload folder.
- [Wiki line in local tabs] → reports without `RemoteHost` are not used there; the README says so and points to the settings page's line.
- [Nested `ssh` names the inner server] → in a local tab, `ssh A` then `ssh B` gives B's reports, tagged with A, and the files go to that path on A. As before; the overlay and notification name the folder.
- [Child-process lookup per prompt in local tabs] → while either target is the terminal's current folder, each report in a local tab asks Tabby for the shell's child processes. The command line of an `ssh` process, which on macOS and Windows takes a `ps` or PowerShell run, is read once per process and kept while it runs (`cachedSshLookup`); its agent socket is not looked up. Lookups never overlap per tab.
- [Script grows] → more single-quote-free sh to keep correct. Mitigation: every branch is covered by `test/remote-sh.test.mts` against the local `sh`.

## Migration Plan

None. The plugin is unpublished; a developer with `dragAndDrop: false` in their config sets **Dropped files go to** to **Off** once. Rollback is reverting the change.

## Open Questions

- Does fish, as installed on common servers, emit OSC 7 inside Tabby without configuration? The hint does not promise it; the manual check in tasks records the answer, and if it does not, a fish line is added to the hint and README.
