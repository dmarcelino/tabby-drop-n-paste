## ADDED Requirements

### Requirement: The folder reported by the shell is tracked per tab
For each terminal tab, the system SHALL keep the folder most recently reported by the program running in it, from either of these sequences in the terminal output, ended by BEL or by ESC `\`:
- `ESC ] 1337 ; CurrentDir=<folder>`, the folder taken as written;
- `ESC ] 7 ; file://<hostname>/<path>`, the folder being `/<path>` with `%XX` escapes decoded, and the hostname ignored.

A later report SHALL replace an earlier one. A sequence split across several chunks of output SHALL be recognised. Each tab SHALL have its own folder.

#### Scenario: Prompt hook reports the folder
- **WHEN** the shell in an SSH tab prints `ESC]1337;CurrentDir=/home/u/proj BEL` as part of its prompt
- **THEN** the terminal's current folder of that tab is `/home/u/proj`

#### Scenario: OSC 7 with escapes
- **WHEN** the shell prints `ESC]7;file://myhost/home/u/my%20proj ESC\`
- **THEN** the terminal's current folder is `/home/u/my proj`

#### Scenario: The user changes folder
- **WHEN** the shell reports `/home/u/proj`, the user runs `cd src`, and the next prompt reports `/home/u/proj/src`
- **THEN** the terminal's current folder is `/home/u/proj/src`

#### Scenario: Report split across output chunks
- **WHEN** a report arrives as `ESC]1337;Curr` in one chunk of output and `entDir=/srv/app BEL` in the next
- **THEN** the terminal's current folder is `/srv/app`

#### Scenario: Two tabs
- **WHEN** one tab reports `/a` and another tab reports `/b`
- **THEN** pastes in the first tab use `/a` and pastes in the second use `/b`

### Requirement: A folder under the home directory is resolved on the server
A reported folder of `~` or starting with `~/` SHALL be kept as reported and resolved against the home directory of the user on the server, never against the local home directory.

#### Scenario: Shell reports a folder with a tilde
- **WHEN** the shell reports `CurrentDir=~/proj` and the user's home directory on the server is `/home/u`
- **THEN** a paste to the terminal's current folder goes into `/home/u/proj`

### Requirement: Unusable reports are ignored
A report SHALL be ignored, leaving the previously known folder unchanged, when the folder is empty, is neither absolute nor `~` nor starting with `~/`, contains a control character (U+0000-U+001F, U+007F-U+009F) or a backslash, or is longer than 4,096 characters.

#### Scenario: Relative folder
- **WHEN** the terminal's current folder is `/home/u` and the shell reports `CurrentDir=proj`
- **THEN** the terminal's current folder stays `/home/u`

#### Scenario: Control character in the folder
- **WHEN** a report's folder contains a carriage return
- **THEN** the report is ignored

### Requirement: Reports are passed on unchanged
The system SHALL NOT remove or alter reports in the terminal output: Tabby and the terminal SHALL receive them as if the plugin were not installed.

#### Scenario: Tabby still gets the report
- **WHEN** the shell reports its folder with `ESC]1337;CurrentDir=/home/u/proj BEL`
- **THEN** Tabby receives the same bytes

### Requirement: The folder is unknown until the server reports it
The terminal's current folder SHALL be unknown until a report arrives, and SHALL be forgotten when the tab's session is replaced (a reconnect or a restarted shell). The system SHALL NOT use Tabby's own working directory of the tab, nor any folder taken from the local computer. In a local tab, a folder reported while the shell was not running `ssh`, or while it was running `ssh` to another destination, belongs to that other machine and SHALL NOT be used for uploads over the current `ssh`.

#### Scenario: Shell that does not report
- **WHEN** an SSH tab is open and its shell never reports a folder
- **THEN** the terminal's current folder is unknown

#### Scenario: Local tab running ssh to a host that does not report
- **WHEN** a local tab's shell is in `/home/me/work` on the local computer, reports it, and then runs `ssh myhost`, whose shell does not report its folder
- **THEN** the terminal's current folder is unknown for uploads to `myhost`

#### Scenario: Local tab running ssh to a host that reports
- **WHEN** a local tab runs `ssh myhost` and the shell on `myhost` reports `/srv/app`
- **THEN** the terminal's current folder for uploads to `myhost` is `/srv/app`

#### Scenario: Reconnect
- **WHEN** an SSH tab reported `/srv/app`, the connection drops, and Tabby reconnects the tab
- **THEN** the terminal's current folder is unknown until the new shell reports one
