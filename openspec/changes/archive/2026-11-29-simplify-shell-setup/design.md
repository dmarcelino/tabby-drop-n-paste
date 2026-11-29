# Design

## Context

See proposal.md (Why). Current state, as left by the in-progress changes `paste-to-terminal-folder` and `add-terminal-folder-setup-guide`:

- `src/terminalFolder.ts`: `FolderReportParser` is a byte-level state machine (`text` / `esc` / `osc` / `osc-esc`) fed by `DropNPasteMiddleware` before Tabby's own OSC processor. `TerminalFolderTracker.report()` takes every report in SSH tabs. In local tabs it drops any report that names no machine or names this computer, and tags the others with the running `ssh` (`cachedSshLookup`, one lookup at a time, `seq` discards stale results). `folderFor()` uses the report, and for `tabby-ssh` uploads with no report it falls back to `tabWorkingDirectory()` (tomux).
- `src/settingsTab.ts`: the hint is built from `reportFolder()`. The upload folder row is the third `.form-line`, and its input already has `flex: 1 1 auto`, but the row is a horizontal flex line where the long description takes most of the width.
- `uploadViaBuiltinSsh` (`src/upload.ts`) shows how to run a command over the tab's connection: `openSessionChannel()` + `activateChannel()` + `requestExec()`, collect `data$`, parse a token-delimited reply. `remoteCommand()` wraps the script so it runs under `sh` whatever the login shell is.
- The drag overlay resolves the destination once per drag (`startLookup` in `src/drop.ts`). A paste resolves it once.

Tabby's wiki page gives these lines, verbatim:
- bash (wiki says `~/.bash_profile`): `export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'`
- zsh (`~/.zshrc`): `precmd () { echo -n "\x1b]1337;CurrentDir=$(pwd)\x07" }`
- fish (`~/.config/fish/config.fish`): a three-line `function __tabby_working_directory_reporting --on-event fish_prompt … end`

## Goals / Non-Goals

**Goals:**
- The settings hint shows two lines a non-expert can read, both copied from Tabby's wiki.
- No folder is ever taken from before a full-screen program or tmux started.
- tmux in a built-in SSH tab works with no setup at all.

**Non-Goals:**
- tmux behind a local tab running `ssh`. The upload goes over a second `ssh` connection, so the tab's tmux client cannot be found. The folder stays unknown.
- Reading a plain shell's folder from `/proc` with no line at all. That's a possible follow-up, using the same connection-matching method as the tmux query.
- Nested tmux, `tmux -L/-S` sockets, tmux run as another user.
- Changing how reports are parsed. `RemoteHost` and OSC 7 stay supported, so servers set up with the old function or iTerm2's integration keep working.

## Decisions

### D1. Tabby's lines and files, verbatim
The hint and the guide copy Tabby's wiki: the lines character for character, and the startup files it names (bash: `~/.bash_profile`, zsh: `~/.zshrc`, fish: `~/.config/fish/config.fish`). "Already have it? Nothing to do." is then literally true for anyone who followed the wiki.
- *Alternative*: `PS1="$PS1"'\[\e]1337;CurrentDir=$PWD\a\]'` (no subshell per prompt). Rejected: not the wiki line, so users can't tell whether they already have it.
- *Alternative*: `~/.bashrc` for bash. Rejected by the user: the hint follows the wiki.
- Consequence handled in the guide (not the hint): on Debian/Ubuntu, creating a new `~/.bash_profile` stops bash from reading `~/.profile`, and with it `~/.bashrc`. The guide's Bash section says to start a new `~/.bash_profile` with `. ~/.profile`. Placing the line at the end keeps it after anything `~/.bashrc` does to `PS1`. `PS1` is exported, so non-login shells inherit it unless their own `~/.bashrc` sets it again (troubleshooting).

### D2. Local tabs: only reports that name this computer are refused
In `report()`, a host-less report in a local tab is handled like one that names another machine: queue it, look up the running `ssh`, and keep the folder with that destination (or with `dest: null` when no `ssh` runs, so it is never used). A report naming this computer still clears the folder.
- Why it's safe: the local shell draws its prompt only after it has reaped the foreground `ssh`, and the lookup starts after the report arrives. So a local report finds no `ssh`. The previous design assumed "the exiting `ssh` can still be a child process" without measuring it. Task 2.3 measures it.
- *Fallback if the race is real*: delay the lookup for host-less reports by 250 ms. Reports naming another machine keep the immediate lookup.
- Cost: with Tabby's line in the local shell, every local prompt now triggers one `getChildProcesses()` while the feature is on, versus none before. Lookups already run one at a time, and the feature-off case still skips them (`inUse()`).

### D3. The alternate screen is detected in the same parser
`FolderReportParser` gets a CSI branch: after `ESC [`, collect parameter bytes. When a sequence ends in `h` and starts with `?`, check whether any `;`-separated parameter is `47`, `1047` or `1049`. If so, call a new `onAltScreen` callback. Bytes are still passed on unchanged. The tracker clears the folder:
- in SSH tabs: `folder = null`;
- in local tabs: `folder = dest = queued = null`, plus `seq++`, so a lookup in flight cannot restore it.

Sequences are processed in output order, so a report and an alternate-screen switch in the same chunk are applied in order. Splits across chunks are handled by the state machine, as for OSC. The CSI buffer is capped like the OSC one (a few dozen bytes) and dropped beyond that.
- *Alternative*: read xterm's `buffer.active.type` at paste time. The folder would come back after `vim` exits even with no new prompt. Rejected: it depends on each frontend exposing xterm (tomux uses its own), it can't be unit-tested on byte streams, and the next prompt reports again anyway.
- *Alternative*: detect tmux specifically. Rejected: nothing in the byte stream reliably tells tmux apart from other full-screen programs, and forgetting the folder for `vim` or `less` does no harm.

### D4. Order of sources for `tabby-ssh` uploads: report, then session, then tmux
`folderFor()` for `tabby-ssh`: the tracked report, else `tabWorkingDirectory()` (tomux, unchanged), else the new `tmuxFolder(tab)`. Plain-shell users pay nothing extra, because the report is known and no exec runs. tomux keeps its own faster path. Inside tmux, D3 has cleared the stale report, so the query runs.
- *Alternative*: ask tmux first whenever a tmux client of the connection exists. This would also cover tmux setups with the alternate screen disabled (`terminal-overrides … smcup@`). Rejected: it adds an exec channel to every paste and drag in every SSH tab. Listed under Risks instead.

### D5. Finding the tab's own tmux client
`src/tmuxFolder.ts` opens an exec channel on the tab's connection (the same calls as `uploadViaBuiltinSsh`, with a 2-second timeout) and runs a fixed POSIX `sh` script, wrapped as `remoteCommand()` does. The script contains no user data. It:
1. Walks up from `$$` with `ps -o ppid= -p` and `ps -o comm= -p` to the nearest ancestor whose `comm` is `sshd`, `sshd-session` or `dropbear`: the process serving this SSH connection. All channels of one connection, the interactive shell's and this exec's, are children of that process (task 1.1 verifies this).
2. Counts the terminals on that connection: the distinct ttys of its direct children, ignoring children with no tty (exec and SFTP channels: `?`, `??` or `-`). Each shell channel with a terminal is one child on its own tty. Unless there is exactly one, it stops: Tabby uses one connection for all tabs to the same server and user (task 1.2), so a tmux client under the connection may be another tab's, and this tab may run none. It lists processes with `ps -A -o ppid= -o tty=`, so a `ps` without `-A` also stops it. The `case` patterns start with `(`, because bash 3.2 (macOS's `sh`) otherwise ends `$(` at their `)`.
3. Runs `tmux list-clients -F '#{client_control_mode} #{client_pid} #{client_tty}'` on the default socket, and keeps the clients that have `client_control_mode` `0` and that process among their ancestors.
4. With exactly one such client, prints `pane <token> #{pane_current_command} <token> #{pane_current_path}` from `tmux display -p -c <tty>`. The token is the separator, because a tmux format cannot contain a literal tab, and the script avoids backslashes and single quotes for login shells such as fish. It always ends with `end <token>` and then waits 1 second, the same workaround `REMOTE_SH` uses for Tabby dropping data when a channel closes early. The plugin stops reading at the end line, so an unknown folder costs no extra second. A tmux too old to report `client_control_mode` leaves it empty, so its clients don't match.

The plugin treats the folder as unknown when there is no output, a timeout, `pane_current_command` = `ssh`, or a folder that fails `usableFolder()`. tmux reads `pane_current_path` from the pane's foreground process (`/proc` on Linux, and the equivalents on macOS and the BSDs), so the shell needs no setup.
- *Alternative*: `tmux display -p` with no `-c`, which uses the most recently active client. Rejected: it picks another tab's tmux, or a tmux the user isn't looking at, while this tab runs none.
- *Alternative*: `allow-passthrough on` plus a wrapped shell line. Rejected: it needs two files, the guide already advises against it for security reasons, and it reports from every visible split pane.
- *Alternative*: keep the `_tabby_cwd` function for tmux. Rejected as the end state: that complexity is what this change removes. It stays only as the fallback in the tmux users section until task 6 lands, or for good if task 1.1 fails (see Migration).

### D6. Settings layout
The upload folder `.form-line` moves above the two dropdowns. It gets a modifier class that stacks it as a column: header first, then the input at `width: 100%` with no left margin. The other rows keep Tabby's layout.
- *Alternative*: keep the row horizontal and give the input `min-width: 50%`. Rejected: the description and the input still compete for space, and the default placeholder alone is 27 characters.

### D7. Hint markup
The hint becomes: one sentence, the two lines with the wiki's files (bash in `~/.bash_profile`, zsh in `~/.zshrc`) (in `<code>`, `user-select: all`, wrapping as now), **Already have it? Nothing to do.**, and a link labelled *Tabby wiki: Shell working directory reporting* that opens `https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting` through `platform.openExternal`. `bashLine` and `zshLine` become constants, and `reportFolder()` and `SETUP_GUIDE_URL` are removed. The guide test still compares the guide's code blocks with these constants.

## Risks / Trade-offs

- [The exec channel and the interactive shell may not share one sshd process on some servers (OpenSSH ≥ 9.8 `sshd-session`, Dropbear, Teleport, etc.)] → Task 1.1 checks OpenSSH before and after 9.8. On servers where they don't, no client matches and the folder is unknown, which is safe.
- [Tabby shares one SSH connection between all tabs to the same server and user (task 1.2)] → A tmux client under the connection can be another tab's, while this tab runs none or has `vim` open. "Exactly one client" is not enough: it gave another tab's folder in task 8.1. So the script asks tmux only while the connection carries one terminal (D5 step 2). Cost: with another tab open to the same server as the same user, tmux gives no folder, in any of those tabs. The folder is unknown, never wrong. Matching each tab to its client by screen contents would lift this, at the cost of much more code; it is left for a later change if users ask.
- [tmux configured without the alternate screen (`smcup@`)] → The pre-tmux report is never cleared, and pastes go to that folder. Documented under Limits in the guide. The mitigation is D4's alternative, if users report it.
- [Prompt frameworks (starship, oh-my-posh, powerlevel10k) rebuild `PS1` after `~/.bashrc` runs, or replace zsh's `precmd`] → Tabby's line is silently lost. The guide's troubleshooting gets an entry for it. The overlay always names the folder or says it's unknown, so the user can tell.
- [Tabby's line inside tomux: tmux control mode forwards the raw pane output, so Tabby itself may read the report and set `reportedCWD`. That disables the tomux fallback if the plugin missed the report] → Task 2.5 checks it in a tomux tab. If it bites, make `tabWorkingDirectory()` ignore `reportedCWD` for tomux sessions.
- [Local-tab exit race (D2)] → Measured in task 2.3, with the 250 ms delay as the fallback.
- [The old function's reports take precedence over tmux's answer, so the folder stays stale after a pane switch] → The guide tells those users to replace it with Tabby's line.
- [One extra exec channel per paste or drag when no folder is known in an SSH tab] → Only when the feature is in use and the report is unknown, and bounded by the 2-second timeout. The drag overlay already waits on the destination lookup.

## Migration Plan

- No settings migration. Servers with the old function keep working: `RemoteHost` and `CurrentDir` are still parsed, and inside tmux its reports still arrive.
- Order of work: the guide moves the function into **tmux users** first (task 5), so tmux users are never left without instructions. The tmux query follows (task 6), then that section is cut back to "nothing to set up" (task 7).
- If task 1.1 shows the tab's client cannot be identified reliably: drop tasks 6 and 7 and the two tmux-query requirements from `specs/terminal-folder/spec.md`, revert the D4 order change, and rewrite the tmux users requirements in `specs/terminal-folder-setup-guide/spec.md` to keep the function, all within this change, before archive.
- This change must be archived after `paste-to-terminal-folder` and `add-terminal-folder-setup-guide`, because its deltas modify the specs those changes create.

## Open Questions

- Answered by task 1.2: Tabby reuses one SSH connection for all tabs to the same server and user, duplicated tabs and other profiles alike. The "exactly one client" rule did not cover it (another tab's client could be the only one), so D5 step 2 was added.
