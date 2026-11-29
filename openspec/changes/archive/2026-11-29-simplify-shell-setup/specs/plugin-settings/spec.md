## MODIFIED Requirements

### Requirement: Settings page in Tabby's Settings
The system SHALL add a **Drop & Paste** entry to the sidebar of Tabby's Settings tab. Selecting it SHALL show a page titled **Drop & Paste** with these settings, in this order: **Upload folder on the server**, **Pasted files go to**, **Dropped files go to**, and **Delete uploads after** a number of days. Every label SHALL say "server", not "host". Each setting SHALL be saved as soon as it changes, SHALL survive a restart, and SHALL apply to the next paste, drag or drop in every tab, including tabs that are already open, with no restart.

#### Scenario: Opening the page
- **WHEN** the user opens Tabby's Settings and selects **Drop & Paste** in the sidebar
- **THEN** the page shows, from top to bottom, an **Upload folder on the server** text field, a **Pasted files go to** dropdown, a **Dropped files go to** dropdown and a **Delete uploads after** number field followed by the word **days**

#### Scenario: Explanations under the fields
- **WHEN** the user opens the page
- **THEN** the upload folder field is explained as the folder where each paste or drop gets its own subfolder, with `~` meaning the home folder on the server and other relative paths starting from the login folder
- **AND** the cleanup field is explained as deleting only the subfolders the plugin made in the upload folder, never files copied into a terminal's current folder

## ADDED Requirements

### Requirement: Shell setup hint shows Tabby's wiki lines
While either dropdown is set to **Terminal's current folder**, the page SHALL show a hint under the dropdowns. It SHALL say that the shell on the server must report its folder, give Tabby's wiki lines and files for bash and zsh verbatim, then say **Already have it? Nothing to do.**, and end with a link to Tabby's wiki page. It SHALL NOT mention tmux or tomux, and SHALL be hidden while neither dropdown is set to **Terminal's current folder**.

#### Scenario: Hint appears
- **WHEN** both dropdowns show **Upload folder** and the user sets **Dropped files go to** to **Terminal's current folder**
- **THEN** the hint appears, with the bash line for `~/.bash_profile`, `export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'`, the zsh line for `~/.zshrc`, `precmd () { echo -n "\x1b]1337;CurrentDir=$(pwd)\x07" }` and the sentence **Already have it? Nothing to do.**
- **AND** the hint does not contain the words "tmux" or "tomux"

#### Scenario: Opening Tabby's wiki page
- **WHEN** the hint is shown and the user clicks its link
- **THEN** `https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting` opens in the system's default browser, not inside Tabby

#### Scenario: Hint hidden
- **WHEN** **Pasted files go to** shows **Upload folder** and **Dropped files go to** shows **Off**
- **THEN** no hint is shown


### Requirement: Upload folder field shows long paths
The **Upload folder on the server** text field SHALL be on its own line below its title and explanation, and SHALL span the full width of the settings page, so a path as long as the page is wide is shown whole rather than cut off.

#### Scenario: Long upload folder
- **WHEN** the user types `/srv/projects/shared/team-uploads/tabby-drop-n-paste` into the field
- **THEN** the whole path is visible in the field, with no part of it scrolled out of view

#### Scenario: Default shown in full
- **WHEN** the field is empty
- **THEN** the placeholder `~/.cache/tabby-drop-n-paste` is shown whole

## REMOVED Requirements

### Requirement: Shell setup hint
**Reason**: Replaced by "Shell setup hint shows Tabby's wiki lines": the hint gives Tabby's own lines instead of the `_tabby_cwd` function, so the function's tmux and tomux behaviour is no longer part of the hint.
**Migration**: Servers set up with the function keep working (its reports are still read). The guide's **tmux users** section tells those users to replace it with Tabby's line.

### Requirement: Shell setup hint links to the setup guide
**Reason**: The hint now gives Tabby's own wiki lines, so it links to Tabby's wiki page, which explains them. The plugin's guide is still reachable from the README.
**Migration**: None needed. The guide stays at `docs/terminal-folder-setup.md` and the README links to it.
