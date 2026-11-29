# terminal-folder-setup-guide Specification

## Purpose
Explains, in a guide in the repository, how to set up the shell on the server so that it reports its folder, how to check that it works, and what to do when files fall back to the upload folder.

## Requirements

### Requirement: Setup guide in the repository
The repository SHALL contain a guide at `docs/terminal-folder-setup.md` that explains how to set up the shell on the server so that files can go to the terminal's current folder. Its sections SHALL come in this order: **Rationale**, **Bash**, **Zsh**, **Fish**, **Check that it works**, **tmux**, **Tabby's wiki line**, **Troubleshooting**, **Limits**. The **Rationale** SHALL say that the plugin cannot see the folder of the shell on the server by itself, name the two reports it reads (`OSC 1337;CurrentDir=`, preceded by `OSC 1337;RemoteHost=` naming the server, and `OSC 7`), list what the setup enables (**Terminal's current folder** for **Pasted files go to** and **Dropped files go to**), and tell the user to add the line for their shell to its startup file on the server and then open a new shell or log in again. Each shell section SHALL name the startup file to edit and give exactly one code block.

#### Scenario: Reading the guide
- **WHEN** a user opens `docs/terminal-folder-setup.md`
- **THEN** they see the sections Rationale, Bash, Zsh, Fish, Check that it works, tmux, Tabby's wiki line, Troubleshooting and Limits, in that order
- **AND** the Bash section names `~/.bashrc`, the Zsh section names `~/.zshrc` and the Fish section names `~/.config/fish/config.fish`, each followed by one code block

### Requirement: Bash and zsh lines match the settings hint
The code block in the guide's **Bash** section SHALL be exactly the bash line that the settings hint shows, and the code block in its **Zsh** section SHALL be exactly the hint's zsh line, character for character.

#### Scenario: Copying from either place
- **WHEN** a user copies the bash line from the guide and another user copies it from the settings hint
- **THEN** both get the same text
- **AND** the same holds for the zsh line

### Requirement: Fish line reports the folder like the bash and zsh lines
The fish line in the guide SHALL, once in `~/.config/fish/config.fish`, report the server and the shell's folder before every prompt as `ESC ] 1337;RemoteHost=<user>@<host> BEL ESC ] 1337;CurrentDir=<folder> BEL` written to the terminal, `<host>` being the machine's own name. Inside tmux it SHALL report only from the pane on screen (the active pane of the active window of an attached session, whose terminal is not in tmux's control mode), writing the report straight to the terminal tmux draws on, and SHALL report nothing from any other pane. In tmux's control mode (tomux), and with a tmux too old to tell, it SHALL write nothing. It SHALL keep the exit status of the last command for the prompt, SHALL print no error, and reading the startup file again SHALL NOT make it report twice per prompt.

#### Scenario: Prompt after cd
- **WHEN** the fish line is in the startup file and the user runs `cd /home/u/proj` outside tmux
- **THEN** the next prompt writes `ESC ] 1337;RemoteHost=u@myserver BEL ESC ] 1337;CurrentDir=/home/u/proj BEL` to the terminal, for user `u` on the machine `myserver`

#### Scenario: Pane on screen inside tmux
- **WHEN** fish runs in the pane on screen of an attached tmux session and a prompt is drawn
- **THEN** the report is written to the terminal tmux draws on, and the prompt still sees the last command's exit status

#### Scenario: Pane not on screen inside tmux
- **WHEN** fish runs in a tmux pane that is not on screen (another pane or window is active, or no terminal is attached) and a prompt is drawn
- **THEN** nothing is reported and no error is printed

#### Scenario: tomux tab
- **WHEN** fish runs in a pane of a tmux session driven by tomux (control mode) and a prompt is drawn
- **THEN** nothing is written, and tomux keeps working

#### Scenario: Startup file read twice
- **WHEN** the fish line is run twice in the same shell and a prompt is drawn
- **THEN** the folder is reported once

### Requirement: Troubleshooting covers every fallback notice
The guide's **Troubleshooting** section SHALL quote each reason the success notification can give for a fallback to the upload folder (*The terminal's current folder is unknown: see Settings > Drop & Paste.*, *&lt;folder&gt; does not exist on the server.* and *&lt;folder&gt; cannot be written on the server.*) and, for each, say what causes it and what to do. For the unknown folder it SHALL cover a bash login shell that does not read `~/.bashrc`, a tab that has not shown a prompt since it connected, and a local tab running `ssh` whose server sends reports that name no machine (Tabby's wiki line).

#### Scenario: Files went to the upload folder
- **WHEN** a paste falls back with *The terminal's current folder is unknown: see Settings > Drop & Paste.* and the user looks the notice up in the guide
- **THEN** the guide lists the causes, including a login shell that reads `~/.bash_profile` but not `~/.bashrc`, with what to do for each

### Requirement: README links to the guide
The README section on the terminal's current folder SHALL link to `docs/terminal-folder-setup.md` and SHALL keep its bash and zsh lines.

#### Scenario: Reading the README
- **WHEN** a user reads the README section on the terminal's current folder
- **THEN** it shows the bash and zsh lines and a link to the setup guide for other shells, tmux and troubleshooting
