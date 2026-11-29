# Proposal

## Why

The settings hint asks users to paste a long one-line shell function into `~/.bashrc` or `~/.zshrc`. Anyone who isn't a shell expert finds it intimidating. Tabby's own wiki line (`export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'`) already covers built-in SSH tabs and tomux tabs. The function exists only to cover two other cases: tmux, which throws the report away, and local tabs running `ssh`, where the plugin refuses reports that don't name a host. The plugin can handle both itself. With Tabby's line alone, tmux also has a hidden problem: the folder reported before `tmux` started is kept, so files go to the wrong folder without any warning.

## What Changes

- **Settings hint**: shows only Tabby's wiki lines for bash and zsh, the sentence "Already have it? Nothing to do.", and a link to Tabby's wiki page [Shell working directory reporting](https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting). It no longer mentions tmux or tomux and no longer links to the plugin's setup guide. **BREAKING** for anyone set up with the old function: it keeps working, but the page no longer shows it.
- **Settings page order and field width**: **Upload folder on the server** moves to the top, and its text field spans the full width of the page, so a long path is no longer cut off.
- **Local tabs running `ssh`**: a report that names no machine (Tabby's line) counts when it arrives while the tab's shell is running `ssh`, and is tagged with that destination as named reports already are. Only a report that names this computer is still refused.
- **Alternate screen**: in every tab, entering the alternate screen (tmux, vim, less, …) makes the folder unknown until the next report. This fixes the stale folder inside tmux.
- **tmux on the server**: in a built-in SSH tab where no folder is known, the plugin asks tmux over the tab's own SSH connection for the folder of the pane on screen in the tab's own tmux client. No shell or tmux setup is needed.
- **Setup guide** (`docs/terminal-folder-setup.md`): the bash, zsh and fish sections give Tabby's wiki lines. The old function moves to a "tmux users" section as the interim fix. Once the plugin's tmux query is in, that section is reduced to "nothing to set up" and the function is removed. The README follows the guide.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `terminal-folder`: local tabs accept reports that name no machine while `ssh` runs; the alternate screen makes the folder unknown; a new tmux query in built-in SSH tabs.
- `plugin-settings`: setting order (upload folder first), the upload folder field's width, and the shell setup hint's content and link.
- `terminal-folder-setup-guide`: the shell sections use Tabby's wiki lines, a "tmux users" section, the hint no longer links to the guide, and the troubleshooting text follows the new rules.

`terminal-folder` and `terminal-folder-setup-guide` exist only in the in-progress changes `paste-to-terminal-folder` and `add-terminal-folder-setup-guide`, and both of those also modify `plugin-settings`. This change builds on them, so they must be archived before this one. The deltas here are written against the specs as those changes leave them.

## Impact

- `src/settingsTab.ts`: template order, styles, hint text, the shell lines (the `reportFolder` builder goes), the link URL.
- `src/terminalFolder.ts`: the local-tab rule, alternate-screen detection in `FolderReportParser`, a tmux lookup in `folderFor`.
- New code for the tmux query: an exec channel on the tab's connection, like `uploadViaBuiltinSsh` in `src/upload.ts`.
- `docs/terminal-folder-setup.md`, `README.md`.
- Tests: `test/settings-tab.test.mts`, `test/setup-guide.test.mts`, `test/terminal-folder.test.mts`, and new tests for the tmux query.
- No new dependencies. The tmux query needs `tmux`, `ps` and a POSIX `sh` on the server. Without them the folder stays unknown, as it does today.
