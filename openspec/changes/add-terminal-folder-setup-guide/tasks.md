## 1. Prerequisite

- [x] 1.1 Confirm the branch this change is implemented on contains the `paste-to-terminal-folder` work (now implemented on the `paste-to-terminal-folder` branch itself, on top of d560150): `src/settingsTab.ts` has `bashLine`, `zshLine` and `showShellHint`, and the README has the section on the terminal's current folder. If it does not, stop and ask the user how to bring that work in. Do not rebase, reset or stash on your own.

## 2. Guide

- [x] 2.1 Write `docs/terminal-folder-setup.md` with the `##` sections Rationale, Bash, Zsh, Fish, Check that it works, tmux, Tabby's wiki line, Troubleshooting and Limits, in that order, following Tabby's page for the Rationale and the shell sections (file path in backticks, one code block, no other text). Copy the bash and zsh lines from `bashLine`/`zshLine` and use the fish line from design.md. Base the prose on the README section from `paste-to-terminal-folder`. Troubleshooting quotes the three fallback reasons with causes and fixes, including a login shell that reads `~/.bash_profile` but not `~/.bashrc` (fix: source `~/.bashrc` from it) and a tab that has not shown a prompt since it connected (press Enter).
- [x] 2.2 Add `test/setup-guide.test.mts`, one test per requirement of the `terminal-folder-setup-guide` spec: (a) the sections exist in order and each shell section names its file and has exactly one code block, (b) the Bash and Zsh code blocks equal `page.bashLine` and `page.zshLine`, (c) the fish line, run in `fish --no-config` with a fake `tmux` and fd 3 as the terminal in the same way as the bash and zsh tests in `test/settings-tab.test.mts` (move the shared fake-tmux helper to `test/helpers/` rather than copying it), reports the folder outside tmux, reports to the client tty from the pane on screen, reports nothing for the replies `010…`, `100…`, `000…`, `110` and empty, and nothing in control mode (`111…`) or with an old tmux (`11/dev/…`), keeps the exit status, prints nothing on stderr and reports once after being run twice. Skip it when fish is not installed. (d) Troubleshooting quotes all three fallback reasons and mentions `~/.bash_profile`. (e) is the README test in 4.2. Verify with `npm test`.

## 3. Settings hint link

- [x] 3.1 In `test/helpers/stubs/`, add `PlatformService` to the `tabby-core` stub. In `test/settings-tab.test.mts`, add the test for "Shell setup hint links to the setup guide": the hint block contains the link label and still contains `bashLine` and `zshLine`, and `openSetupGuide()` calls `openExternal` with `SETUP_GUIDE_URL`. Run it and see it fail.
- [x] 3.2 In `src/settingsTab.ts`, export `SETUP_GUIDE_URL`, inject `PlatformService`, and add `setupGuideUrl`, `openSetupGuide()` and the link at the end of the hint. Update the file's header comment. Update any other place that builds the component (for example `test/module.test.mts`). Verify with `npm test` and `npm run typecheck`.

## 4. README

- [x] 4.1 In the README section on the terminal's current folder, add a sentence after the bash and zsh lines linking to `docs/terminal-folder-setup.md` for fish, checking the setup, tmux and troubleshooting. Keep the lines.
- [x] 4.2 In `test/setup-guide.test.mts`, add the README test: that section contains the link and both lines. Verify with `npm test`.

## 5. Follow paste-to-terminal-folder up to d560150

- [x] 5.0 Update the guide for the later `paste-to-terminal-folder` commits: the new bash and zsh lines (`RemoteHost`, control mode), the fish line to match, tomux in the tmux section, Tabby's wiki line not working in a local tab running `ssh`, the local-tab cause in Troubleshooting, and csh/tcsh `!` in Limits. Update the fish tests (`110` replies, `RemoteHost` in the report, control mode and old tmux), and move the shared fake-tmux runner to `test/helpers/fakes.mts` on top of the new settings-tab tests. Verify with `npm test` and `npm run typecheck`.

## 6. Manual checks

- [ ] 6.1 On a machine with fish, and inside and outside tmux on a server reached from Tabby: put the fish line in `~/.config/fish/config.fish`, open a new shell, `cd` somewhere, and check that the drop overlay names that folder. Check that switching tmux panes and pressing Enter updates it, that the screen shows no garbage, and that a failed write (detached session) prints nothing. Record the result, including the answers to design.md's Open Questions, under "Manual check notes" in this file, and fix the line in the guide if needed.
- [ ] 6.2 In Tabby, set **Pasted files go to** to **Terminal's current folder**, click the hint's link and check that the guide opens in the default browser, not in Tabby. Read the guide on GitHub (rendering, code blocks copy as one line) and compare its prose with the README section.
