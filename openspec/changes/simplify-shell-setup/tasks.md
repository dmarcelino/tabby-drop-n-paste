# Tasks

This change builds on `paste-to-terminal-folder` and `add-terminal-folder-setup-guide` (both unarchived; see Workflow follow-up). Group 1 decides whether the tmux query (groups 6 and 7) goes ahead. If it fails, follow design.md, Migration Plan.

## 1. Check the tmux query's assumptions

- [x] 1.1 On a server with OpenSSH below 9.8 and on one with 9.8 or later (`sshd-session`): open an interactive session with `ssh -o ControlMaster=yes -o ControlPath=<sock>` and start `tmux` in it. From a second terminal, run the D5 script through `ssh -o ControlPath=<sock> host 'sh -c …'`, which uses the same connection. Check that the nearest `sshd`/`sshd-session` ancestor of the exec is also an ancestor of the tmux client, and that a tmux client attached over another connection is not matched. Record the process trees and the result under "Manual check notes" in this file. Done when both servers have a recorded pass or fail.
- [x] 1.2 In Tabby, open two built-in SSH tabs to the same server (a new tab and a duplicated tab). Check on the server whether they are served by one sshd process or two (`ps -ef --forest`), and record the answer under "Manual check notes". This answers design.md's Open Question.

## 2. Local tabs accept reports that name no machine

- [x] 2.1 In `TerminalFolderTracker.report()` (`src/terminalFolder.ts`), handle host-less reports in local tabs like reports naming another machine (queue, look up the `ssh`, tag), and keep clearing the folder for reports naming this computer (design D2). Update the file's header comment. Verify with `npm test`: `test/terminal-folder.test.mts` covers the spec scenarios "Local tab with a report naming no machine" (expectation flipped to `/srv/app`), "Local shell with Tabby's wiki line" and "Local prompt right after exit".
- [ ] 2.2 Measure the exit race (design D2) in Tabby on macOS and Linux, and on Windows if available. Use a local tab whose own shell has Tabby's line and run `ssh` to a server that also has it. Repeat `exit` and log back in 20 times, and after each `exit` check that a paste in that local tab is not sent to the server's folder. If any check fails, add the 250 ms delay for host-less reports with a test that a report arriving while a just-exited `ssh` still shows as a child is not used. Record the counts under "Manual check notes".

## 3. The alternate screen makes the folder unknown

- [x] 3.1 Add a CSI branch to `FolderReportParser` that calls a new alternate-screen callback on `CSI ? … h` containing parameter `47`, `1047` or `1049`, with a capped buffer, and passes all bytes on unchanged (design D3). Verify with new tests in `test/terminal-folder.test.mts`: each of the three modes, a combined `ESC[?1;1049h`, a sequence split across chunks, and no callback for `ESC[?1049l`, `ESC[?25h` or `ESC[1049h`.
- [x] 3.2 Make the tracker clear the folder on the callback: SSH tabs `folder = null`; local tabs `folder`, `dest`, `queued` cleared and `seq` incremented. Verify with tests for the spec scenarios "tmux started after a report", "Full-screen program" and "Report while the alternate screen is on", plus a local-tab test where a lookup in flight when the switch arrives does not restore the folder.

## 4. Settings page

- [x] 4.1 In `src/settingsTab.ts`, move the **Upload folder on the server** row above the dropdowns, and stack it as a column with the input at full width (design D6). Update the header comment and the README's Settings list order. Verify with `test/settings-tab.test.mts` (the template's row order is Upload folder, Pasted, Dropped, Delete uploads after, and the row has the stacking class). Check by hand in task 8.1 that `/srv/projects/shared/team-uploads/tabby-drop-n-paste` is fully visible.
- [x] 4.2 Replace the hint with design D7: Tabby's bash and zsh lines as constants with the wiki's files (bash in `~/.bash_profile`, zsh in `~/.zshrc`), **Already have it? Nothing to do.**, and the link *Tabby wiki: Shell working directory reporting* opening `https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting` through `openExternal`. Remove `reportFolder()` and `SETUP_GUIDE_URL`. Verify with `test/settings-tab.test.mts`: the lines match the wiki character for character, the hint contains the sentence, contains neither "tmux" nor "tomux", the link opens the wiki URL, and the show/hide behaviour is unchanged.

## 5. Guide and README, interim tmux section

- [x] 5.1 Rewrite `docs/terminal-folder-setup.md` to the new section order: Rationale (Tabby's wiki, "already set up from the wiki: nothing more"), Bash (`~/.bash_profile`, with the warning to start a new one with `. ~/.profile`), Zsh, Fish (Tabby's three lines), Check that it works, **tmux users**, Troubleshooting, Limits. Drop the "Tabby's wiki line" section. **tmux users** temporarily keeps the current bash, zsh and fish `_tabby_cwd` functions as the way to get the folder inside tmux. Troubleshooting replaces the "login shell does not read `~/.bashrc`" entry with "`PS1` set again after the line", and adds a full-screen program opened since the last prompt, and prompt frameworks (starship, oh-my-posh, powerlevel10k) that rebuild `PS1` or replace `precmd`. It also drops the claims that the wiki line doesn't work in local tabs or needs `RemoteHost`. Verify with `test/setup-guide.test.mts`: the section order, and the Bash/Zsh code blocks equal the hint's constants.
- [x] 5.2 Update the README's "The terminal's current folder" section: Tabby's bash and zsh lines, links to Tabby's wiki and the guide, the local-tab bullet without the `RemoteHost` requirement, and the tmux bullet pointing to the guide's **tmux users** section. Verify by reading the rendered README, and that `test/setup-guide.test.mts` README checks pass.

## 6. tmux query

- [x] 6.1 Add `src/tmuxFolder.ts`: a fixed POSIX `sh` script (design D5: nearest `sshd`/`sshd-session`/`dropbear` ancestor, then `tmux list-clients`, keep non-control clients under it, exactly one, then `display -p -c` of `pane_current_command` and `pane_current_path` between token markers), wrapped like `remoteCommand()`. Verify by running the script locally with `sh` in a new test (like `test/remote-sh.test.mts`), with stub `tmux` and `ps` on `PATH` simulating: one matching client, a client under another connection, two matching clients, a control-mode client, `pane_current_command` = `ssh`, and no `tmux`.
- [x] 6.2 Add the plugin side: open an exec channel on the tab's connection, as `uploadViaBuiltinSsh` does, with a 2-second timeout. Parse the reply and apply `usableFolder()`, returning null on no output, an error, `ssh`, or a timeout. Verify with tests on a fake connection: the folder is returned, null for each failure case, the channel is closed in every case, and no error is logged as a notification.
- [x] 6.3 Wire it into `folderFor()` for `tabby-ssh` after the report and `tabWorkingDirectory()` (design D4), never for local tabs. Update the header comment of `src/terminalFolder.ts`. Verify with tests for the spec scenarios "Plain tmux, no setup", "Shell report and session answer", "tomux client", "Local tab", and that no exec runs when a report is known.

## 7. Guide: tmux needs no setup

- [x] 7.1 Replace the interim content of **tmux users** with the end state: nothing to set up in built-in SSH tabs or tomux tabs; the limits (local tab running `ssh`, several clients on one connection, a pane running `ssh`, `-L`/`-S` sockets, no `ps`, tmux with the alternate screen disabled, and task 1.2's answer); and the advice to replace an old `_tabby_cwd` function with Tabby's line, with the reason. Remove the function from the guide and the README. Verify with `test/setup-guide.test.mts`: the guide and README contain no `_tabby_cwd() {` definition, and **tmux users** names `-L` and `-S`.

## 8. Integration check in Tabby

- [ ] 8.1 Build (`npm run build`), install into Tabby and check by hand, recording the results under "Manual check notes":
  - **Settings page:** the row order; the long upload path fully visible; the hint shows only the two lines, the sentence and the link, and the link opens the wiki in the default browser.
  - **Built-in SSH tab with Tabby's bash line:** a paste lands in the folder.
  - **tmux in that tab:** after `tmux` and `cd /tmp`, a paste lands in `/tmp`. After switching to a pane in another folder without pressing Enter, a paste lands there. With the pane running `ssh`, the paste falls back with the unknown notice.
  - **Full-screen program:** with `vim` open, the drop overlay says the folder is unknown. After `vim` exits, the folder is back.
  - **Local tab running `ssh`** to a server with Tabby's line: the paste lands in the server's folder.
  - **tomux tab**, without a line and with Tabby's line: the paste lands in the pane's folder. If it doesn't with Tabby's line, apply design.md's tomux `reportedCWD` mitigation and test it.
- [x] 8.2 Run `npm run typecheck && npm test` and verify that both pass with no skipped suites except the existing Windows skips.

## Manual check notes

(to be filled in by tasks 1.1, 1.2, 2.2 and 8.1)

- 1.1 (2026-11-29, this Mac, Docker servers): PASS on Debian bookworm (OpenSSH 9.2p1, tmux 3.3a) and trixie (OpenSSH 10.0p2 with `sshd-session`, tmux 3.5a), as root and as an ordinary user (privsep: `sshd: u [priv]` → `sshd: u@pts/N` / `sshd-session: u [priv]` → `sshd-session: u@pts/N`). Over an OpenSSH ControlMaster connection the script found its own connection's client (`pane … bash … /tmp/A`, `/home/u/proj`); over a fresh connection it printed only the end line, ignoring the other connection's client. In Tabby: plain tmux after `cd /var/log` → `/var/log`; pane switch done from outside with no prompt → `/etc`, then `/var/log`; pane running `ssh` → unknown, back after it exits; trixie: `/etc`, also with vim open in the pane.
- 1.2: Tabby shares ONE SSH connection among all tabs to the same server and user: a duplicated tab and a tab opened from a different profile to the same host/port/user were all served by one `sshd: u@pts/6,pts/10,pts/9`. Consequences found: (a) two tabs running tmux on one server → both unknown ("exactly one client" rule); (b) BUG: a tab without tmux whose folder is unknown (vim open in `~/two`) got the other tab's tmux pane folder (`/var/log`). The design's assumption that a connection serves one tab is false; groups 6/7 need a fix before archive (see the summary in the conversation).
- 2.2 macOS (local shell bash with Tabby's line typed in, `ssh` to bookworm with Tabby's line): 20/20 `exit` + log-in cycles, 0 leaks (after each `exit` the folder for `u@127.0.0.1` was unknown; after each log-in it was `/home/u`). Linux and Windows: not run (no Tabby there). No delay added.
- 8.1 (this Mac): settings rows in the new order, upload folder field full width, `/srv/projects/shared/team-uploads/tabby-drop-n-paste` fully visible (scrollWidth = clientWidth = 598), hint text as specified, link clicked (opens via openExternal; browser not observed). Cosmetic: no space between "in ~/.bash_profile:" and the line. Built-in SSH tab with Tabby's bash line: real Cmd+V paste → `/home/u/two/pasted note.txt`, escaped path typed. tmux: after `cd /tmp` paste → `/tmp/pasted note.txt`; after switching to a pane in `~/proj` without Enter → `~/proj/pasted note.txt`. vim open → folder unknown, back after exit (overlay text inferred from the folder, no real drag). Local tab running `ssh` with Tabby's line on the server → folder `/home/u/proj`, real paste → `pasted note_2.txt` (name clash handled). tomux without a line → folder from tomux, also with vim open. tomux WITH Tabby's line → folder tracked, but with vim open it is unknown, because Tabby sets `reportedCWD` and the tomux fallback is skipped (design risk confirmed; mitigation not applied: it changes the spec's condition).
- 8.2: typecheck passes; `npm test` 530 tests, 529 pass, 0 fail, 1 skipped (the fish runtime test: fish is not installed on the machine that ran it).

## Workflow follow-up

- Archive `paste-to-terminal-folder` and `add-terminal-folder-setup-guide` first, then this change, since its deltas modify the specs they create.
- After archiving, run `openspec validate --specs --strict` to check the merged `terminal-folder`, `plugin-settings` and `terminal-folder-setup-guide` specs.
