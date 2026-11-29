## MODIFIED Requirements

### Requirement: Settings page in Tabby's Settings
The system SHALL add a **Drop & Paste** entry to the sidebar of Tabby's Settings tab. Selecting it SHALL show a page titled **Drop & Paste** with these settings, in this order: **Pasted files go to**, **Dropped files go to**, **Upload folder on the server**, and **Delete uploads after** a number of days. Every label SHALL say "server", not "host". Each setting SHALL be saved as soon as it changes, SHALL survive a restart, and SHALL apply to the next paste, drag or drop in every tab, including tabs that are already open, with no restart.

#### Scenario: Opening the page
- **WHEN** the user opens Tabby's Settings and selects **Drop & Paste** in the sidebar
- **THEN** the page shows, from top to bottom, a **Pasted files go to** dropdown, a **Dropped files go to** dropdown, an **Upload folder on the server** text field and a **Delete uploads after** number field followed by the word **days**

#### Scenario: Explanations under the fields
- **WHEN** the user opens the page
- **THEN** the upload folder field is explained as the folder where each paste or drop gets its own subfolder, with `~` meaning the home folder on the server and other relative paths starting from the login folder
- **AND** the cleanup field is explained as deleting only the subfolders the plugin made in the upload folder, never files copied into a terminal's current folder

## ADDED Requirements

### Requirement: Destination of pasted files
The **Pasted files go to** dropdown SHALL offer **Upload folder** and **Terminal's current folder**, and SHALL be **Upload folder** by default.

#### Scenario: Fresh install
- **WHEN** the user opens the page and has never changed the dropdown
- **THEN** **Pasted files go to** shows **Upload folder**

#### Scenario: Changed in an open tab
- **WHEN** the user sets **Pasted files go to** to **Terminal's current folder** and then pastes in an SSH tab that was already open and has reported its folder
- **THEN** the files are copied into that folder

#### Scenario: Kept after restart
- **WHEN** the user sets **Pasted files go to** to **Terminal's current folder** and restarts Tabby
- **THEN** the dropdown still shows **Terminal's current folder**

### Requirement: Destination of dropped files
The **Dropped files go to** dropdown SHALL offer **Upload folder**, **Terminal's current folder** and **Off**, and SHALL be **Upload folder** by default. **Off** SHALL turn drag-and-drop uploads off.

#### Scenario: Fresh install
- **WHEN** the user opens the page and has never changed the dropdown
- **THEN** **Dropped files go to** shows **Upload folder**

#### Scenario: Turning drops off
- **WHEN** the user sets **Dropped files go to** to **Off** and then drops a file onto an SSH tab that was already open
- **THEN** the drop is handled as with drag-and-drop uploads turned off

#### Scenario: Off after restart
- **WHEN** the user sets **Dropped files go to** to **Off** and restarts Tabby
- **THEN** the dropdown still shows **Off**

### Requirement: Shell setup hint
While either dropdown is set to **Terminal's current folder**, the page SHALL show a hint under the dropdowns explaining that the shell on the server must report its folder for this to work, with the line to add to `~/.bashrc` for bash and the line to add to `~/.zshrc` for zsh, saying that the lines work inside tmux too with no tmux setting, that in tomux tabs they write nothing and tomux gives the folder, and that files go to the upload folder while the folder is unknown. Each report from the lines SHALL name the server first (`RemoteHost=<user>@<host>`, from the shell's own hostname), then its folder. Inside tmux, the lines SHALL report the folder only from the pane on screen (the active pane of the active window of an attached session, whose terminal is not in tmux's control mode), writing it straight to the terminal tmux draws on, so tmux keeps filtering all other output. In tmux's control mode, and with a tmux too old to tell, the lines SHALL write nothing. The lines SHALL keep the exit status of the last command for the prompt, SHALL print no error in a shell with `set -u`, and reading the startup file again SHALL NOT add their hook a second time. While neither dropdown is set to **Terminal's current folder**, the hint SHALL NOT be shown.

#### Scenario: Hint appears
- **WHEN** both dropdowns show **Upload folder** and the user sets **Dropped files go to** to **Terminal's current folder**
- **THEN** the hint appears, with a bash line and a zsh line

#### Scenario: Line inside tmux, pane on screen
- **WHEN** the line is in the shell's startup file and the shell runs in the pane on screen of a tmux session on the server, and the user runs `cd /home/u/proj`
- **THEN** the next prompt reports `/home/u/proj` to the terminal

#### Scenario: Line inside tmux, pane not on screen
- **WHEN** the shell runs in a tmux pane that is not on screen (another pane or window is active, or no terminal is attached), and a prompt is drawn there
- **THEN** nothing is reported

#### Scenario: Line in a tomux tab
- **WHEN** the line is in the shell's startup file and the shell runs in a pane of a tmux session driven by tomux (control mode), and a prompt is drawn
- **THEN** nothing is written, and tomux keeps working

#### Scenario: Hint hidden
- **WHEN** **Pasted files go to** shows **Upload folder** and **Dropped files go to** shows **Off**
- **THEN** no hint is shown

### Requirement: Cleanup age setting
The **Delete uploads after** field SHALL hold the number of days after which paste and drop folders in the upload folder are deleted. While it is empty it SHALL show `7` as placeholder text in a subdued color, and 7 days SHALL apply. `0` SHALL mean that nothing is ever deleted. A value below 0 SHALL count as 0 and a value above 365 SHALL count as 365. A fraction SHALL be rounded up to the next whole day. A value that is not a number SHALL be ignored and 7 days SHALL apply.

#### Scenario: Fresh install
- **WHEN** the user opens the page and has never set the cleanup age
- **THEN** the field is empty and shows `7` in a subdued color, and paste folders older than 7 days are deleted

#### Scenario: Setting 30 days
- **WHEN** the user types `30` into the field and then pastes a file in an SSH tab that was already open
- **THEN** that paste deletes only paste folders older than 30 days

#### Scenario: Never delete
- **WHEN** the user types `0` into the field
- **THEN** no paste folder is ever deleted

#### Scenario: Value out of range
- **WHEN** the user types `-3` into the field
- **THEN** no paste folder is ever deleted, as with `0`
- **WHEN** the user types `1000` into the field
- **THEN** 365 days apply

#### Scenario: Fraction of a day
- **WHEN** the user types `2.5` into the field
- **THEN** 3 days apply

## REMOVED Requirements

### Requirement: Drag-and-drop toggle
**Reason**: Replaced by the **Off** choice of the **Dropped files go to** dropdown, so one control decides what a drop does and it can never contradict a separate toggle.
**Migration**: Set **Dropped files go to** to **Off** to get the toggle's off state. The plugin is unpublished, so saved settings are not converted: a leftover `dragAndDrop` value is ignored.
