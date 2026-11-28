# Spec Delta

## MODIFIED Requirements

### Requirement: Upload directory
The upload directory SHALL be the upload path set in the plugin's settings when it is not empty, and `~/.cache/tabby-drop-n-paste` on the host otherwise. No environment variable on the host SHALL change it. An upload path of `~` or starting with `~/` SHALL be relative to the home directory on the host, and a relative upload path SHALL be relative to the login directory on the host. Missing directories SHALL be created. The upload path SHALL reach the host as data and SHALL NOT be interpreted by any shell there. An upload path holding control characters or a backslash SHALL be refused: nothing is uploaded and an error notification says why.

#### Scenario: Default directory
- **WHEN** no upload path is set in the settings
- **THEN** paste folders are created under `~/.cache/tabby-drop-n-paste`

#### Scenario: Upload path from the settings
- **WHEN** the upload path in the settings is `/data/uploads`
- **THEN** paste folders are created under `/data/uploads`, which is created if missing

#### Scenario: Host environment is ignored
- **WHEN** no upload path is set in the settings and the host's non-interactive shells set `DROP_N_PASTE_DIR=/scratch/me/pastes`
- **THEN** paste folders are still created under `~/.cache/tabby-drop-n-paste`

#### Scenario: Upload path in the home directory
- **WHEN** the upload path in the settings is `~/uploads` and the user's home directory on the host is `/home/u`
- **THEN** paste folders are created under `/home/u/uploads` and the typed paths start with `/home/u/uploads/`

#### Scenario: Relative upload path
- **WHEN** the upload path in the settings is `uploads` and the login directory on the host is `/home/u`
- **THEN** paste folders are created under `/home/u/uploads`

#### Scenario: Upload path with shell syntax
- **WHEN** the upload path in the settings is `/tmp/a b;$(touch pwned)`
- **THEN** paste folders are created under the directory with exactly that name and no command runs on the host

#### Scenario: Upload path with a control character
- **WHEN** the upload path in the settings holds a newline or a tab character
- **THEN** nothing is uploaded and an error notification says the upload path is not valid

#### Scenario: Upload path with a backslash
- **WHEN** the upload path in the settings is `uploads\`
- **THEN** nothing is uploaded and an error notification says the upload path contains a backslash

### Requirement: Each paste gets its own folder with original names
Each paste SHALL be stored in a new folder named `YYYYMMDD-HHMMSS-<pid>` (local time of the host, `<pid>` of the receiving process) inside the upload directory, and every file and folder SHALL keep its original name, including spaces, several dots, no extension or a leading dot. The only exception is described in "Top-level names are safe to type". Each paste folder SHALL also hold an empty, hidden marker file `.tabby-drop-n-paste`, which marks it as created by the plugin. A pasted item with that name, ignoring case, SHALL be renamed like a duplicate, so it never replaces the marker.

#### Scenario: Original names kept
- **WHEN** the user pastes `quarterly report.v2.pdf`, `Makefile` and `.env`
- **THEN** the host contains exactly those three names inside one new paste folder, plus the marker file `.tabby-drop-n-paste`

#### Scenario: Two pastes
- **WHEN** the user pastes twice
- **THEN** each paste is stored in a different folder and neither overwrites the other

#### Scenario: Item named like the marker
- **WHEN** the user pastes a file named `.tabby-drop-n-paste`
- **THEN** it arrives as `.tabby-drop-n-paste (2)` and the paste folder's marker stays in place

### Requirement: Old pastes are cleaned up
Paste folders older than 2 days SHALL be removed from the upload directory, judged by when the paste folder was created and not by the modification times of the files inside it. Only folders named like a paste folder that hold the marker file SHALL be removed. Other entries of the upload directory SHALL be left alone, including date-named folders without the marker, which the plugin did not create.

#### Scenario: Old file pasted today
- **WHEN** the user pastes a file last modified a year ago
- **THEN** it is not removed by the cleanup during the next 2 days

#### Scenario: Old paste folder
- **WHEN** a paste folder was created more than 2 days ago
- **THEN** it is removed the next time anything is pasted to that host

#### Scenario: Date-named folder the plugin did not create
- **WHEN** the upload path is `~/backups`, which holds a 1-year-old folder `20250101-120000-1` made by a backup tool, and the user pastes a file
- **THEN** `20250101-120000-1` and its contents are left alone
