## MODIFIED Requirements

### Requirement: The folder is unknown until the server reports it
The terminal's current folder SHALL be unknown until a report arrives, and SHALL be forgotten when the tab's session is replaced (a reconnect or a restarted shell). The system SHALL NOT use any folder taken from the local computer. In a local tab, a report that names this computer (its first label, ignoring case, is the same as that of the local hostname, or is `localhost`) SHALL make the folder unknown. Any other report, naming another machine or naming no machine, SHALL be used only for uploads over the `ssh` the tab's shell was running when the report arrived. A report that arrived while no `ssh` was running, or while an `ssh` to another destination was running, SHALL NOT be used for uploads over the current `ssh`.

#### Scenario: Shell that does not report
- **WHEN** an SSH tab is open and its shell never reports a folder
- **THEN** the terminal's current folder is unknown

#### Scenario: Local tab running ssh to a host that does not report
- **WHEN** a local tab's shell is in `/home/me/work` on the local computer, reports it, and then runs `ssh myhost`, whose shell does not report its folder
- **THEN** the terminal's current folder is unknown for uploads to `myhost`

#### Scenario: Local tab running ssh to a host that reports
- **WHEN** a local tab runs `ssh myhost` and the shell on `myhost` reports `RemoteHost=u@myserver` and `CurrentDir=/srv/app`
- **THEN** the terminal's current folder for uploads to `myhost` is `/srv/app`

#### Scenario: Local prompt right after exit
- **WHEN** a local tab ran `ssh myhost`, which reported `/srv/app`, the user runs `exit`, and the local shell reports this computer's name and `/Users/me/work` while the exiting `ssh` still shows as a child process
- **THEN** the terminal's current folder is unknown for uploads to `myhost`

#### Scenario: Local tab with a report naming no machine
- **WHEN** a local tab runs `ssh myhost` and the shell on `myhost` reports only `CurrentDir=/srv/app` (Tabby's wiki line)
- **THEN** the terminal's current folder for uploads to `myhost` is `/srv/app`

#### Scenario: Local shell with Tabby's wiki line
- **WHEN** a local tab's own shell has Tabby's wiki line, reports `CurrentDir=/Users/me/work` while it runs no `ssh`, and the user then runs `ssh myhost`, whose shell does not report its folder
- **THEN** the terminal's current folder is unknown for uploads to `myhost`

#### Scenario: Reconnect
- **WHEN** an SSH tab reported `/srv/app`, the connection drops, and Tabby reconnects the tab
- **THEN** the terminal's current folder is unknown until the new shell reports one

### Requirement: With no report, a tab with its own SSH connection asks its session
When an upload goes over the tab's own SSH connection and no report has arrived since the session started (or since the folder was last made unknown), the system SHALL use the folder the tab's session gives through Tabby's `getWorkingDirectory()`, provided the session says it can answer (`supportsWorkingDirectory()`), Tabby has not read a report itself (its value expands `~` with the local home folder), it answers within 2 seconds, and the answer passes the checks of "Unusable reports are ignored". Otherwise the system SHALL ask tmux on the server (see "With no report, a built-in SSH tab asks its own tmux client"). A report from the shell SHALL take precedence. The session SHALL NOT be asked in a local tab.

#### Scenario: tomux tab with no line on the server
- **WHEN** a tomux tab's pane is in `/home/u/proj` on the server and its shell does not report its folder
- **THEN** the terminal's current folder is `/home/u/proj`

#### Scenario: Shell report and session answer
- **WHEN** the shell in a tab with its own SSH connection reported `/srv/app` and the tab's session would answer `/home/u`
- **THEN** the terminal's current folder is `/srv/app`

#### Scenario: Session that does not answer in time
- **WHEN** a tomux tab's shell does not report its folder, tomux does not answer within 2 seconds, and no tmux client of the tab's connection is found
- **THEN** the terminal's current folder is unknown

#### Scenario: Local tab
- **WHEN** a local tab runs `ssh myhost`, no report has arrived, and Tabby's session would answer the local shell's folder
- **THEN** the terminal's current folder is unknown for uploads to `myhost`

#### Scenario: Tabby's own SSH session
- **WHEN** a built-in SSH tab's first prompt reported `~/proj` before the plugin was attached, Tabby's session would answer `/Users/me/proj`, and the tab runs no tmux
- **THEN** the terminal's current folder is unknown

## ADDED Requirements

### Requirement: The alternate screen makes the folder unknown
In every tab, when the terminal output switches to the alternate screen (`CSI ? 1049 h`, `CSI ? 1047 h` or `CSI ? 47 h`, also among other parameters), the terminal's current folder SHALL become unknown. A report that arrives later, whether or not the alternate screen is still on, SHALL be used as usual. Leaving the alternate screen SHALL NOT bring back the earlier folder.

#### Scenario: tmux started after a report
- **WHEN** an SSH tab's shell with Tabby's wiki line reported `/home/u/proj`, the user starts `tmux`, which switches to the alternate screen, and runs `cd /var/log` inside it
- **THEN** the terminal's current folder is not `/home/u/proj`

#### Scenario: Full-screen program
- **WHEN** the shell reported `/home/u/proj` and the user opens `vim`, which switches to the alternate screen
- **THEN** the terminal's current folder is unknown until the next report, such as the prompt drawn after `vim` exits

#### Scenario: Report while the alternate screen is on
- **WHEN** the terminal is on the alternate screen and a report of `/srv/app` arrives
- **THEN** the terminal's current folder is `/srv/app`

#### Scenario: Sequence split across output chunks
- **WHEN** the shell reported `/home/u/proj` and `ESC[?10` arrives in one chunk of output and `49h` in the next
- **THEN** the terminal's current folder is unknown

### Requirement: With no report, a built-in SSH tab asks its own tmux client
When an upload goes over a built-in SSH tab's own connection, no folder is known, and the tab's session gives none, the system SHALL ask tmux on the server, over that connection, for the folder of the pane on screen in the tab's own tmux client: a tmux client that runs under the same SSH connection and is not in control mode. tmux SHALL be asked only while that connection carries no terminal other than the tab's. tmux SHALL NOT be asked in a local tab.

#### Scenario: Plain tmux, no setup
- **WHEN** a built-in SSH tab runs `tmux`, the shell on the server has no line in its startup file, and the pane on screen is in `/home/u/proj`
- **THEN** the terminal's current folder is `/home/u/proj`

#### Scenario: Switching panes
- **WHEN** a built-in SSH tab runs `tmux` with two panes, in `/a` and `/b`, and the user switches from the pane in `/a` to the pane in `/b` without pressing Enter
- **THEN** the terminal's current folder is `/b`

#### Scenario: tmux in another tab
- **WHEN** one built-in SSH tab to a server runs `tmux` in `/srv/app`, and another tab to the same server as the same user, which shares its connection, runs no tmux and has `vim` open
- **THEN** the terminal's current folder of the second tab is unknown, not `/srv/app`

#### Scenario: SFTP on the same connection
- **WHEN** a built-in SSH tab runs `tmux` with the pane on screen in `/home/u/proj`, and Tabby's SFTP panel is open on the same connection
- **THEN** the terminal's current folder is `/home/u/proj`

#### Scenario: tomux client
- **WHEN** the only tmux client under the tab's SSH connection is in control mode (tomux)
- **THEN** tmux is not asked for that client's folder, and the folder comes from the tab's session

### Requirement: The tmux answer is used only when it is unambiguous
The folder tmux gives SHALL be used only when the tab's connection carries no other terminal, exactly one tmux client of the tab's own is found, its pane on screen is not running `ssh`, tmux answers within 2 seconds, and the folder passes the checks of "Unusable reports are ignored". Otherwise the terminal's current folder SHALL be unknown, and no error SHALL be shown.

#### Scenario: Nested ssh in the pane
- **WHEN** a built-in SSH tab runs `tmux`, and the pane on screen runs `ssh otherhost`
- **THEN** the terminal's current folder is unknown

#### Scenario: Another tab on the same connection
- **WHEN** a built-in SSH tab runs `tmux`, and another tab is open to the same server as the same user
- **THEN** the terminal's current folder of both tabs is unknown inside tmux

#### Scenario: Several clients on the same connection
- **WHEN** two tmux clients that are not in control mode run under the tab's SSH connection
- **THEN** the terminal's current folder is unknown

#### Scenario: No tmux on the server
- **WHEN** a built-in SSH tab reports no folder and the server has no `tmux` command
- **THEN** the terminal's current folder is unknown, and no error is shown

#### Scenario: tmux that does not answer in time
- **WHEN** the tab's tmux client is found but tmux does not answer within 2 seconds
- **THEN** the terminal's current folder is unknown
