# terminal-folder-setup-guide Specification

## Purpose
Explains, in a guide in the repository, how to set up the shell on the server so that it reports its folder, how to check that it works, and what to do when files fall back to the upload folder.

## Requirements

### Requirement: Setup guide in the repository
The repository SHALL contain a guide at `docs/terminal-folder-setup.md` that explains how to set up the shell on the server so that files can go to the terminal's current folder. Its sections SHALL come in this order: **Rationale**, **Bash**, **Zsh**, **Fish**, **Check that it works**, **tmux users**, **Troubleshooting**, **Limits**. The **Rationale** SHALL say that the plugin cannot see the folder of the shell on the server by itself, name the reports it reads (`OSC 1337;CurrentDir=` and `OSC 7`), say that the lines below are those of Tabby's wiki page [Shell working directory reporting](https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting) and that a server already set up from that page needs nothing more, list what the setup enables (**Terminal's current folder** for **Pasted files go to** and **Dropped files go to**), and tell the user to add the line for their shell at the end of its startup file on the server and then open a new shell or log in again. Each shell section SHALL name the startup file Tabby's wiki names and give exactly one code block. The **Bash** section SHALL warn that creating `~/.bash_profile` where it does not exist makes bash stop reading `~/.profile` (and the `~/.bashrc` it loads), and SHALL say to keep `. ~/.profile` as its first line in that case.

#### Scenario: Reading the guide
- **WHEN** a user opens `docs/terminal-folder-setup.md`
- **THEN** they see the sections Rationale, Bash, Zsh, Fish, Check that it works, tmux users, Troubleshooting and Limits, in that order
- **AND** the Bash section names `~/.bash_profile`, the Zsh section names `~/.zshrc` and the Fish section names `~/.config/fish/config.fish`, each followed by one code block

#### Scenario: No ~/.bash_profile yet
- **WHEN** a user on a server that has `~/.profile` but no `~/.bash_profile` reads the Bash section
- **THEN** it tells them to start the new `~/.bash_profile` with `. ~/.profile`, so their existing setup keeps loading

#### Scenario: Server set up from Tabby's wiki
- **WHEN** a user who added Tabby's wiki line to their server reads the Rationale
- **THEN** it tells them they need nothing more

### Requirement: Bash and zsh lines match the settings hint
The code block in the guide's **Bash** section SHALL be exactly the bash line that the settings hint shows, and the code block in its **Zsh** section SHALL be exactly the hint's zsh line, character for character.

#### Scenario: Copying from either place
- **WHEN** a user copies the bash line from the guide and another user copies it from the settings hint
- **THEN** both get the same text
- **AND** the same holds for the zsh line

### Requirement: Troubleshooting covers every fallback notice
The guide's **Troubleshooting** section SHALL quote each reason the success notification can give for a fallback to the upload folder (*The terminal's current folder is unknown: see Settings > Drop & Paste.*, *&lt;folder&gt; does not exist on the server.* and *&lt;folder&gt; cannot be written on the server.*) and, for each, say what causes it and what to do. For the unknown folder it SHALL cover: something that sets `PS1` (bash) or `precmd` (zsh) again after the line, such as a startup file read after it or a prompt framework; a tab that has not shown a prompt since it connected; a full-screen program that was opened since the last prompt; inside tmux, another tab open to the same server as the same user, a pane running `ssh`, or a tmux the plugin cannot reach; and, in a local tab running `ssh`, a report that has not arrived since `ssh` connected. It SHALL NOT say that Tabby's wiki line does not work in local tabs.

#### Scenario: Files went to the upload folder
- **WHEN** a paste falls back with *The terminal's current folder is unknown: see Settings > Drop & Paste.* and the user looks the notice up in the guide
- **THEN** the guide lists the causes, including a `PS1` set again after the line, with what to do for each

#### Scenario: After closing vim
- **WHEN** a user pasted while `vim` was open, got the unknown folder notice, and looks it up in the guide
- **THEN** the guide says that opening a full-screen program makes the folder unknown until the next prompt, and to paste again from the prompt

### Requirement: README links to the guide
The README section on the terminal's current folder SHALL give Tabby's wiki lines for bash and zsh, the same as the settings hint, and SHALL link to `docs/terminal-folder-setup.md` and to Tabby's wiki page.

#### Scenario: Reading the README
- **WHEN** a user reads the README section on the terminal's current folder
- **THEN** it shows Tabby's bash and zsh lines, a link to Tabby's wiki page, and a link to the setup guide for fish, tmux and troubleshooting

### Requirement: Fish line is Tabby's wiki line
The code block in the guide's **Fish** section SHALL be Tabby's wiki fish line, which, once in `~/.config/fish/config.fish`, writes `ESC ] 1337;CurrentDir=<folder> BEL` to the terminal before every prompt.

#### Scenario: Prompt after cd
- **WHEN** the fish line is in the startup file and the user runs `cd /home/u/proj`
- **THEN** the next prompt writes `ESC ] 1337;CurrentDir=/home/u/proj BEL` to the terminal

#### Scenario: Same as Tabby's wiki
- **WHEN** a user compares the guide's fish code block with the fish code on Tabby's wiki page
- **THEN** they are the same

### Requirement: tmux users section
The guide's **tmux users** section SHALL say that tmux on the server needs no setup in a built-in SSH tab, because the plugin asks tmux for the folder of the pane on screen in the tab's own tmux client, and that tomux tabs need no setup either.

#### Scenario: tmux user reading the guide
- **WHEN** a user who runs tmux on the server in a built-in SSH tab reads the **tmux users** section
- **THEN** it tells them there is nothing to set up

### Requirement: tmux users section states its limits
The **tmux users** section SHALL say when the folder stays unknown with tmux: a local tab running `ssh` into tmux, another tab open to the same server as the same user (Tabby shares one connection between them), a pane running `ssh`, a tmux started with its own socket (`-L` or `-S`), and a server without `ps`.

#### Scenario: Folder unknown inside tmux
- **WHEN** a user whose paste inside tmux fell back to the upload folder reads the **tmux users** section
- **THEN** it lists the cases in which the folder stays unknown

### Requirement: tmux users section retires the old function
The **tmux users** section SHALL tell users who added the older `_tabby_cwd` function to replace it with Tabby's line, and why: its reports take precedence over tmux's answer, so after a pane switch the folder of the pane shown before is used until Enter is pressed. The guide SHALL NOT give that function anywhere else.

#### Scenario: User with the old function
- **WHEN** a user who added the older `_tabby_cwd` function reads the **tmux users** section
- **THEN** it tells them to replace it with Tabby's line, and why
