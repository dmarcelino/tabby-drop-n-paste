## Context

- The feature this guide documents comes from the `paste-to-terminal-folder` change (commits dcbe845, c7e8909, d560150), on whose branch this change is implemented. That change adds a shell hint to `src/settingsTab.ts`: the component fields `bashLine` and `zshLine`, both built from one `reportFolder(hostVar)` function string (`$HOSTNAME` in bash, `$HOST` in zsh), are rendered in an `*ngIf="showShellHint"` block. Each report names the server first (`RemoteHost=${USER}@<host>`), then the folder. Inside tmux the lines ask for `#{pane_active}#{window_active}#{client_control_mode}#{client_tty}` and write only when the reply starts with `110`, so they write nothing in control mode (tomux) or with a tmux too old to know the flag. In local tabs the plugin uses only reports that name a machine other than this computer, and tomux tabs fall back to the session's `getWorkingDirectory()`. It also adds a README section on the terminal's current folder with the same two lines. `test/settings-tab.test.mts` runs both lines in real bash and zsh with a fake `tmux` on `PATH`, and the zsh tests skip when zsh is not installed.
- Tabby's page [Shell working directory reporting](https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting) is the model. It has one **Rationale** section (the problem, a protocol link, a bulleted list of what the setup enables, one bolded instruction), then flat sections for Bash, ZSH and Fish, each with a file path in backticks and one code block and no other text. Its lines do not handle tmux.
- The GitHub wiki is turned off for `dmarcelino/tabby-drop-n-paste`, and the user chose to keep the guide as a Markdown file in the repo. `package.json` `files` publishes only `dist`, `README.md` and `LICENSE`.
- Tabby's `PlatformService` (`tabby-core`) has `openExternal(url: string): void`. The plugin does not use it yet.
- fish, and on this machine zsh too, are not installed.

## Goals / Non-Goals

**Goals:**
- One page a user can follow to set up any of bash, zsh or fish, check that the setup works, and fix it when files still go to the upload folder.
- The bash and zsh lines in the guide never drift from the hint's: a test fails if they differ.
- The fish line is held to the same behaviour as the bash and zsh lines, tested the same way when fish is available.

**Non-Goals:**
- Publishing to the GitHub wiki, or including the guide in the npm package.
- Shells other than bash, zsh and fish (PowerShell on a server, csh, tcsh, ksh).
- Showing the fish line in the settings hint. The hint stays short and the link leads to it.
- Changing what the plugin parses, or how it falls back.

## Decisions

### Guide layout mirrors Tabby's, then adds sections
Use `##` headings named exactly as in the spec, in the spec's order. The three shell sections keep Tabby's shape: the file path, one code block and nothing else, so a user can copy and paste without reading. Everything that needs explaining goes after them: **Check that it works**, **tmux**, **Tabby's wiki line**, **Troubleshooting** and **Limits**. The text is adapted from the README section that `paste-to-terminal-folder` adds and the design behind it, so both say the same thing. The README keeps the summary and the guide holds the full detail.
- *Alternative*: put the explanations inside each shell section. Rejected: a fish user would have to read the tmux text in two places, and it moves away from the model page.

### The test reads the guide; the code does not
The hint's fields stay the single source. `test/setup-guide.test.mts` parses the guide: it splits on `## ` headings and takes the first fenced code block of a section. It then asserts that the Bash block equals `page.bashLine` and the Zsh block equals `page.zshLine`, with `page` built the way `test/settings-tab.test.mts` builds it (the component class from the bundle).
- *Alternative*: generate the guide's code blocks from the source at build time. Rejected: the guide is not built, and a generator would be more code than the three lines it copies.
- *Alternative*: have the hint read the lines from the guide. Rejected: the guide is not shipped in the package.

### Fish line
The line mirrors `REPORT_FOLDER`, using fish syntax, as one line:

```fish
function _tabby_cwd --on-event fish_prompt; set -l s $status; set -l t /dev/tty; if set -q TMUX; set t (tmux display -p -t "$TMUX_PANE" '#{pane_active}#{window_active}#{client_control_mode}#{client_tty}' 2>/dev/null); set t (string replace -r '^110' '' -- "$t"); end; if string match -q '/dev/*' -- "$t"; begin; printf '\e]1337;RemoteHost=%s@%s\a\e]1337;CurrentDir=%s\a' "$USER" "$hostname" "$PWD" > $t; end 2>/dev/null; end; return $s; end
```

- `--on-event fish_prompt` is the hook Tabby's page uses. Defining the function again replaces it, so reading `config.fish` twice still reports once per prompt, with no guard needed.
- The tmux logic is the same as in bash and zsh: report only when the reply starts with `110` (active pane, active window, not control mode) and the rest is a `/dev/` path, which means a client is attached. When nothing matches, `string replace` prints its input unchanged, and `string match` then fails.
- The server's name is fish's `$hostname` (the machine's name, as `$HOSTNAME` in bash and `$HOST` in zsh). `$USER` is empty when unset; the plugin uses only the part after the last `@`. **`$hostname` needs fish 3.0 or later**: the fish test or the manual check confirms it.
- fish does not fail on an unset `$TMUX_PANE`, and an empty command substitution leaves `$t` empty. `"$t"` keeps the empty string, so `string match` fails quietly.
- `begin; …; end 2>/dev/null` silences a failed redirection, as `{ …; } 2>/dev/null` does in zsh. **Whether fish sends that error to the block's stderr is not verified**: the automated test or the manual check settles it, and the line changes if it does not.
- fish already restores `$status` after event handlers. The explicit `return $s` costs nothing and keeps the line safe if that changes.
- The test drives it like the bash and zsh tests: `fish --no-config -c '<line>; cd $DIR; false; emit fish_prompt; echo $status'` with the fake `tmux` on `PATH` and fd 3 as the "terminal". It skips when fish is not installed. Because fish is not installed here, a manual check on a machine with fish is a task.
- *Alternative*: tell fish users to rely on OSC 7. Rejected: whether fish sends OSC 7 in Tabby without setup is an open question in `paste-to-terminal-folder`, and tmux drops OSC 7 from panes anyway.

### Link in the hint opens the system browser
Add `<a href (click)="openSetupGuide(); $event.preventDefault()">Setup guide: other shells, tmux and troubleshooting</a>` at the end of the hint. Also add `readonly setupGuideUrl = SETUP_GUIDE_URL` (an exported constant, `https://github.com/dmarcelino/tabby-drop-n-paste/blob/main/docs/terminal-folder-setup.md`) and `openSetupGuide () { this.platform.openExternal(this.setupGuideUrl) }`. `PlatformService` is injected as a second constructor parameter.
- *Alternative*: `<a href="…" target="_blank">`. Rejected: how Tabby's Electron window handles new windows is not something the plugin controls, and it could open the page inside an Electron window. `openExternal` is the documented API.
- The `tabby-core` test stub gains a `PlatformService` class, and the test passes a fake that records the URL.

### README link
Add one sentence with a relative link (`[setup guide](docs/terminal-folder-setup.md)`) after the bash and zsh lines in the README section on the terminal's current folder. A relative link works on GitHub. On npm, relative links resolve only when `repository` is set in `package.json`, and today it is not. That is acceptable while the plugin is unpublished. Setting `repository` belongs to the publishing work.

## Risks / Trade-offs

- [The URL points at `main` and returns 404 until this change is merged there] → Accepted. The plugin is unpublished, and the link only has to work in builds made from `main`.
- [The fish line is unverified here: fish is not installed] → The automated test runs wherever fish is installed. A manual task runs it on a machine with fish, inside and outside tmux, before the change is archived.
- [The guide's prose (tmux, limits, troubleshooting) drifts from the README] → The lines themselves are tested. The prose is checked by hand in the review task. The README links to the guide instead of growing.
- [Built on uncommitted work] → Implementation starts only once `paste-to-terminal-folder` is on the branch this change is built on. Task 1.1 checks for it first.

## Open Questions

- Does `begin; …; end 2>/dev/null` silence a failed redirection in fish? The fish test or the manual check answers it.
- Is `$hostname` set in the fish versions found on common servers (fish 3.0 or later)? Same check.
