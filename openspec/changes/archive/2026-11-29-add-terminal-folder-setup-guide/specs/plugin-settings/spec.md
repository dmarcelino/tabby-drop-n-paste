## ADDED Requirements

### Requirement: Shell setup hint links to the setup guide
While the shell setup hint is shown, it SHALL keep its bash and zsh lines and SHALL also show a link labelled **Setup guide: other shells, tmux and troubleshooting**. Clicking the link SHALL open `https://github.com/dmarcelino/tabby-drop-n-paste/blob/main/docs/terminal-folder-setup.md` in the system's default browser, not inside Tabby.

#### Scenario: Opening the guide from Settings
- **WHEN** **Pasted files go to** is set to **Terminal's current folder** and the user clicks **Setup guide: other shells, tmux and troubleshooting** in the hint
- **THEN** the guide opens in the default browser
- **AND** the hint still shows the bash line and the zsh line
