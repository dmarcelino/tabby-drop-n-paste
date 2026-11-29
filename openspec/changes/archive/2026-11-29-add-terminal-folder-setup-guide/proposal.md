## Why

The `paste-to-terminal-folder` change lets pastes and drops land in the folder the shell on the server is in, but only once that shell reports its folder. The settings hint and the README give one line for bash and one for zsh. Nothing explains the setup in full: what the line does, where it goes, how to check that it works, why tmux needs special handling, fish, or what to do when files still go to the upload folder. Tabby's own wiki page [Shell working directory reporting](https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting) covers the same need for Tabby's SFTP panel and is the model for this page.

## What Changes

- **New guide in the repo: `docs/terminal-folder-setup.md`.** Its structure follows Tabby's page: a short rationale (why the plugin cannot see the folder by itself, what the setup enables, the one instruction "add the line for your shell to its startup file **on the server**, then open a new shell"), then one section per shell, each with the file to edit and one code block:
  - **Bash** (`~/.bashrc`) and **Zsh** (`~/.zshrc`): exactly the lines the settings hint shows.
  - **Fish** (`~/.config/fish/config.fish`): a new line with the same behaviour (tmux handling, exit status kept, added only once). The hint and the README do not show it.
- The guide also covers what Tabby's page does not:
  - **Check that it works**: drag a file over the tab and read the overlay.
  - **tmux**: why the lines work there with no tmux setting, and why `allow-passthrough` is not recommended.
  - **tomux**: why the lines write nothing in tomux tabs, and why none is needed there.
  - **Already using Tabby's wiki line**: it works in Tabby's SSH tabs outside tmux, but not inside tmux or in a local tab running `ssh`.
  - **Troubleshooting**: the three fallback notices and what to do about each, including a bash login shell that does not read `~/.bashrc`.
  - **Limits**: nested `ssh`, `su` and containers, and a `!` in the folder with csh or tcsh.
- **The settings hint links to the guide.** It keeps its bash and zsh lines and gains a *Setup guide: other shells, tmux and troubleshooting* link, which opens the guide on GitHub in the system browser.
- **The README links to the guide** from its section on the terminal's current folder, and keeps its lines.
- The guide is not published as a GitHub wiki page (the repo's wiki is turned off) and is not part of the npm package. Links point to the file on GitHub.

**Depends on `paste-to-terminal-folder`.** That change adds the feature, the hint, the bash and zsh lines and the README section this change documents and links from. This change is implemented on the `paste-to-terminal-folder` branch, on top of its commits up to d560150. The guide follows that work as of d560150: the lines name the server (`RemoteHost`) and write nothing in tmux control mode, tomux tabs get the folder from tomux, local tabs use only reports that name another machine (so Tabby's wiki line does not work there), and a `!` in the folder fails with a csh or tcsh login shell.

## Capabilities

### New Capabilities
- `terminal-folder-setup-guide`: the server-setup guide for the terminal's current folder: where it lives, the sections it has, and its shell lines, which must stay identical to the hint's and do what the hint's lines do.

### Modified Capabilities
- `plugin-settings`: the shell-setup hint gains a link to the guide. This is added as a new requirement so it does not depend on the hint requirement from `paste-to-terminal-folder` having been synced into the main spec first.

## Impact

- New `docs/terminal-folder-setup.md`.
- `src/settingsTab.ts`: a link in the hint template, a `setupGuideUrl` field and an `openSetupGuide()` method that calls Tabby's `PlatformService.openExternal`, and a `PlatformService` constructor parameter.
- `README.md`: one link in the terminal's current folder section.
- Tests: `test/settings-tab.test.mts` (the link and the method), a new `test/setup-guide.test.mts` (the guide's sections, its bash and zsh lines equal to the hint's, the fish line run in fish when it is installed, the README link). The `tabby-core` test stub gains `PlatformService`.
- No new dependencies. `package.json` `files` is unchanged.
