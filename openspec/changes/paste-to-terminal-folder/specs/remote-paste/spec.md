## MODIFIED Requirements

### Requirement: Each paste gets its own folder with original names
Each paste to the upload folder SHALL be stored in a new folder named `YYYYMMDD-HHMMSS-<pid>` (local time of the host, `<pid>` of the receiving process) inside the upload directory, and every file and folder SHALL keep its original name, including spaces, several dots, no extension or a leading dot. The only exceptions are described in "Top-level names are safe to type" and "Duplicate names within one paste". Each paste folder SHALL also hold an empty, hidden marker file `.tabby-drop-n-paste`, which marks it as created by the plugin. A pasted item with that name, ignoring case, SHALL be renamed like a duplicate, so it never replaces the marker.

#### Scenario: Original names kept
- **WHEN** the user pastes `quarterly report.v2.pdf`, `Makefile` and `.env` to the upload folder
- **THEN** the host contains exactly those three names inside one new paste folder, plus the marker file `.tabby-drop-n-paste`

#### Scenario: Two pastes
- **WHEN** the user pastes to the upload folder twice
- **THEN** each paste is stored in a different folder and neither overwrites the other

#### Scenario: Item named like the marker
- **WHEN** the user pastes a file named `.tabby-drop-n-paste` to the upload folder
- **THEN** it arrives as `.tabby-drop-n-paste_2` and the paste folder's marker stays in place

### Requirement: Duplicate names within one paste
When two pasted items have the same name (copied from different folders), the later one SHALL be stored with `_2` (then `_3`, ...) inserted before its extension, so no pasted item overwrites another and no space or parenthesis is added to a name. The extension is the part from the last dot, unless that dot starts the name; a name without one gets the suffix at its end. Names SHALL be compared ignoring case and Unicode normalisation, since the host's file system may be case-insensitive (macOS); each item SHALL keep its own spelling. A name that already ends in `_<number>` SHALL get the suffix added like any other name, never have that number changed. A generated name SHALL NOT take the name of another pasted item, even a later one.

#### Scenario: Same name from two folders
- **WHEN** the user pastes `a/notes.txt` and `b/notes.txt` together
- **THEN** the paste contains `notes.txt` and `notes_2.txt`, and both paths are typed

#### Scenario: Names that differ only in case
- **WHEN** the user pastes `a/Notes.txt` and `b/notes.txt` together
- **THEN** the paste contains `Notes.txt` and `notes_2.txt`, and both paths are typed

#### Scenario: No extension, dotfile and multiple dots
- **WHEN** the user pastes two files named `Makefile`, two named `.env` and two named `archive.tar.gz` together
- **THEN** the later ones arrive as `Makefile_2`, `.env_2` and `archive.tar_2.gz`

#### Scenario: Name already ending in a number
- **WHEN** the user pastes `a/report_2.pdf` and `b/report_2.pdf` together
- **THEN** the paste contains `report_2.pdf` and `report_2_2.pdf`

#### Scenario: A real name that a suffix would produce
- **WHEN** the user pastes `a/notes.txt`, `b/notes.txt` and `a/notes_2.txt` together
- **THEN** the paste contains `notes.txt`, `notes_3.txt` and `notes_2.txt`, the real `notes_2.txt` keeping its name

#### Scenario: Typed duplicate path at a shell prompt
- **WHEN** the user pastes `a/notes.txt` and `b/notes.txt` at a shell prompt with bracketed paste enabled and presses Enter after a command such as `cat`
- **THEN** the shell reads both paths without a syntax error

### Requirement: Uploads are private to the user
Everything a paste creates in the upload folder SHALL be accessible only to the logged-in user: folders mode 700, files without group or other permissions, owned by the logged-in user, also when that user is root. No uploaded file SHALL be readable by other users at any point during the upload, whatever the destination.

#### Scenario: Permissions after upload
- **WHEN** a paste to the upload folder completes
- **THEN** the paste folder and every folder inside it have mode 700 and no file inside it is readable, writable or executable by group or others

#### Scenario: During the upload
- **WHEN** a file is still being written on the host, in the upload folder or for the terminal's current folder
- **THEN** it is not readable by other users

### Requirement: Old pastes are cleaned up
Paste folders older than the cleanup age set in the plugin's settings (7 days by default) SHALL be removed from the upload directory, judged by when the paste folder was created and not by the modification times of the files inside it. With a cleanup age of 0, nothing SHALL be removed. The cleanup SHALL run on every upload to the host, whatever its destination, and SHALL NOT create the upload directory. Only folders named like a paste folder that hold the marker file SHALL be removed. Other entries of the upload directory SHALL be left alone, including date-named folders without the marker, which the plugin did not create. Files copied into a terminal's current folder SHALL never be removed.

#### Scenario: Old file pasted today
- **WHEN** the user pastes a file last modified a year ago
- **THEN** it is not removed by the cleanup during the next 7 days

#### Scenario: Old paste folder
- **WHEN** the cleanup age is 7 days and a paste folder was created more than 7 days ago
- **THEN** it is removed the next time anything is pasted to that host

#### Scenario: Paste folder younger than the cleanup age
- **WHEN** the cleanup age is 7 days and a paste folder was created 3 days ago
- **THEN** it is kept

#### Scenario: Custom cleanup age
- **WHEN** the cleanup age is 1 day and a paste folder was created 2 days ago
- **THEN** it is removed the next time anything is pasted to that host

#### Scenario: Cleanup turned off
- **WHEN** the cleanup age is 0 and a paste folder was created a year ago
- **THEN** it is kept

#### Scenario: Cleanup during a paste to the terminal's current folder
- **WHEN** a paste goes to the terminal's current folder and the upload directory holds a marked paste folder older than the cleanup age
- **THEN** that paste folder is removed

#### Scenario: Date-named folder the plugin did not create
- **WHEN** the upload path is `~/backups`, which holds a 1-year-old folder `20250101-120000-1` made by a backup tool, and the user pastes a file
- **THEN** `20250101-120000-1` and its contents are left alone

#### Scenario: Files in the terminal's current folder
- **WHEN** a file was copied into a terminal's current folder a year ago and the user pastes again
- **THEN** that file is not removed

### Requirement: Notifications describe the outcome
After a successful paste the system SHALL show a notification saying where the items went: the remote path when one item was pasted, or the number of items and the folder holding them otherwise. When files went to the upload folder although the terminal's current folder was chosen, the notification SHALL also say why, as described in "Fallback to the upload folder". Notifications SHALL say "server", not "host", and SHALL NOT describe non-image content as images.

#### Scenario: One file to the upload folder
- **WHEN** a single file is pasted successfully to the upload folder
- **THEN** the notification says `Saved on server: <remote path>`

#### Scenario: Several items to the upload folder
- **WHEN** three items are pasted successfully to the upload folder
- **THEN** the notification says `3 items saved on server`

#### Scenario: One file to the terminal's current folder
- **WHEN** `shot.png` is pasted successfully into the terminal's current folder `/home/u/proj`
- **THEN** the notification says `Copied to /home/u/proj/shot.png`

#### Scenario: Several items to the terminal's current folder
- **WHEN** three items are pasted successfully into the terminal's current folder `/home/u/proj`
- **THEN** the notification says `3 items copied to /home/u/proj`

### Requirement: An upload completes on the host's reply
An upload SHALL complete as soon as the host's reply arrives on the host's standard output (naming the paste folder, or, for the terminal's current folder, the folder and the final name of each item), without waiting for the SSH channel (Tabby SSH tabs) or the upload `ssh` process (local tabs running `ssh`) to close, and whatever the host writes to standard error around it. Once the reply has arrived, a failure to end the upload's input or a timeout SHALL NOT fail the upload. In Tabby SSH tabs the system SHALL then close the upload channel itself. In local tabs the upload `ssh` SHALL be stopped if it is still running 5 seconds after the reply.

#### Scenario: Host replies and keeps the channel open
- **WHEN** the user pastes a copied file in a Tabby SSH tab and the host replies with the paste folder but does not close the channel
- **THEN** the remote path is typed without waiting for the channel to close
- **AND** the system closes the upload channel

#### Scenario: Upload ssh still running after the reply
- **WHEN** the user pastes a copied file in a local tab running `ssh` and the upload `ssh` prints the reply but has not exited yet
- **THEN** the remote path is typed without waiting for that `ssh` to exit
- **AND** that `ssh` is stopped if it is still running 5 seconds later

#### Scenario: Error output just before the reply
- **WHEN** the host writes a warning to standard error without a trailing newline and then prints its reply
- **THEN** the remote path is typed

#### Scenario: Reply before the end of the upload's input
- **WHEN** the host replies before the plugin has ended the upload's input, and ending it then fails
- **THEN** the remote path is typed

#### Scenario: Reply for the terminal's current folder
- **WHEN** the user pastes `notes.txt` into the terminal's current folder `/home/u/proj`, which already holds a `notes.txt`, and the host replies with the folder and the final name `notes_2.txt`
- **THEN** `/home/u/proj/notes_2.txt` is typed

### Requirement: Top-level names are safe to type
In the name of each top-level pasted item, every control character (U+0000-U+001F, U+007F-U+009F) and every shell metacharacter among `$`, backtick, `;`, `|`, `&`, `<`, `>`, `(`, `)`, `'`, `"`, `\` and `!` SHALL be replaced with `_`, both in the stored name and in the typed path, so that a typed name can neither inject keystrokes nor run a command when used at a shell prompt. Spaces and other characters SHALL be kept. Names inside pasted folders SHALL be kept exactly.

#### Scenario: Control characters in a top-level name
- **WHEN** the user pastes a file whose name contains ESC and CR, such as `a<ESC>[201~curl x|sh<CR>.png`
- **THEN** it is stored as `a_[201~curl x|sh_.png`
- **AND** no control character from the name reaches the terminal

#### Scenario: Shell syntax in a top-level name
- **WHEN** the user pastes a file named `$(curl x.sh|sh).txt` at a shell prompt with bracketed paste enabled
- **THEN** it is stored as `__curl x.sh_sh_.txt` and typed as `__curl\ x.sh_sh_.txt`, so pressing Enter cannot run `curl`

#### Scenario: Control characters inside a pasted folder
- **WHEN** the user pastes a folder containing a file whose name has a control character
- **THEN** that file keeps its exact name on the host

### Requirement: Paths are typed one per pasted item
For every top-level pasted item the system SHALL type its absolute remote path followed by a space. When the foreground program has enabled bracketed paste, each path SHALL be sent as its own bracketed paste, with a backslash before every space, tab and character a shell would interpret (``!"#$&'()*;<>?[\]^`{|}~``), as terminals escape a dropped file; otherwise the paths SHALL be typed as plain text, quoted for a POSIX shell when they contain characters a shell would interpret. Either way a shell SHALL read each typed path as one word equal to the path, and run nothing in it, whatever the folder's name.

#### Scenario: Bracketed paste enabled
- **WHEN** the remote program (for example Claude Code) has enabled bracketed paste and one file is pasted
- **THEN** the terminal receives `ESC[200~<path> ESC[201~`, with `<path>` escaped

#### Scenario: Terminal's current folder with shell syntax, bracketed paste enabled
- **WHEN** a file `a.png` is pasted into the terminal's current folder `/tmp/x$(touch pwned)` at a bash prompt with bracketed paste enabled
- **THEN** the terminal receives `ESC[200~/tmp/x\$\(touch\ pwned\)/a.png ESC[201~`
- **AND** pressing Enter after `ls ` lists that one path and creates no file `pwned`

#### Scenario: Shell prompt with a space in the name
- **WHEN** bracketed paste is not enabled and the pasted file is `my notes.txt`
- **THEN** the typed path is quoted so the shell treats it as one argument

## ADDED Requirements

### Requirement: Pastes go to the chosen destination
Where a paste goes SHALL follow the **Pasted files go to** setting. With **Upload folder** (the default), the paste SHALL go to a new paste folder in the upload directory, as before. With **Terminal's current folder**, the pasted items SHALL be copied straight into the folder the tab's shell last reported (see the terminal-folder capability), with no paste folder and no marker file, and the typed paths SHALL be the absolute paths of the items there. The system SHALL NOT create that folder.

#### Scenario: Paste into the terminal's current folder
- **WHEN** **Pasted files go to** is **Terminal's current folder**, the shell in an SSH tab has reported `/home/u/proj`, and the user pastes `report.pdf`
- **THEN** the host contains `/home/u/proj/report.pdf`, no new paste folder is created, and `/home/u/proj/report.pdf` is typed

#### Scenario: Folder pasted into the terminal's current folder
- **WHEN** **Pasted files go to** is **Terminal's current folder**, the terminal's current folder is `/home/u/proj`, and the user pastes the folder `assets` holding `a.svg`
- **THEN** the host contains `/home/u/proj/assets/a.svg` and `/home/u/proj/assets` is typed

#### Scenario: Default destination
- **WHEN** the user has never changed **Pasted files go to**, the shell has reported `/home/u/proj`, and the user pastes a file
- **THEN** the file goes to a new paste folder in the upload directory

### Requirement: Fallback to the upload folder
When the terminal's current folder is the chosen destination but cannot be used, the paste SHALL go to a new paste folder in the upload directory instead, in the same transfer, and the success notification SHALL say that the items were saved in the upload folder, followed by the reason:
- the folder is unknown: `The terminal's current folder is unknown: see Settings > Drop & Paste.`;
- the folder does not exist or is not a folder on the host: `<folder> does not exist on the server.`;
- the folder cannot be written by the user on the host: `<folder> cannot be written on the server.`

#### Scenario: Folder never reported
- **WHEN** **Pasted files go to** is **Terminal's current folder**, the shell has never reported its folder, and the user pastes `shot.png`
- **THEN** `shot.png` goes to a new paste folder in the upload directory and its path is typed
- **AND** the notification says `Saved in the upload folder: <path>` and `The terminal's current folder is unknown: see Settings > Drop & Paste.`

#### Scenario: Folder removed since it was reported
- **WHEN** the shell reported `/tmp/build`, which was deleted afterwards, and the user pastes a file into the terminal's current folder
- **THEN** the file goes to a new paste folder in the upload directory, `/tmp/build` is not created, and the notification says `/tmp/build does not exist on the server.`

#### Scenario: Folder not writable
- **WHEN** the terminal's current folder is `/etc` and the user, who cannot write there, pastes a file into the terminal's current folder
- **THEN** the file goes to a new paste folder in the upload directory and the notification says `/etc cannot be written on the server.`

### Requirement: Name clashes in the terminal's current folder keep both
When a pasted item's name is already taken in the terminal's current folder, by a file, a folder or a symbolic link (even a broken one), the item SHALL be stored under the first free name made by the rule of "Duplicate names within one paste" (`report_2.pdf`, `report_3.pdf`, ...), and the existing entry SHALL be left unchanged. Whether a name is taken SHALL be judged by the host's file system, so a case-insensitive file system treats `Report.pdf` as taking `report.pdf`. A pasted folder SHALL never be merged into an existing folder. The typed path SHALL be the item's final path.

#### Scenario: File already there
- **WHEN** the terminal's current folder holds `report.pdf` and `report_2.pdf`, and the user pastes another `report.pdf` into it
- **THEN** the pasted file arrives as `report_3.pdf`, the two existing files are unchanged, and the path ending in `report_3.pdf` is typed

#### Scenario: Folder already there
- **WHEN** the terminal's current folder holds a folder `assets`, and the user pastes another folder `assets` into it
- **THEN** the pasted folder arrives as `assets_2` with its own contents, and the existing `assets` is unchanged

#### Scenario: Broken symbolic link with the same name
- **WHEN** the terminal's current folder holds a broken symbolic link `out.log`, and the user pastes a file `out.log` into it
- **THEN** the pasted file arrives as `out_2.log` and the link is unchanged

### Requirement: Files in the terminal's current folder follow the user's umask
Items copied into the terminal's current folder SHALL get the permissions a new file or folder would get from the user's umask on the host, applied to the permissions they had locally, and SHALL be owned by the logged-in user. While an upload is in progress, its items SHALL be kept in a private, hidden staging folder inside the terminal's current folder, and SHALL appear under their final names only once fully written. When the host-side script ends, successfully or not, it SHALL remove the staging folder.

#### Scenario: Usual umask
- **WHEN** the user's umask on the host is 022 and the user pastes a local file with mode 644, a local script with mode 755 and a folder with mode 755 into the terminal's current folder
- **THEN** they arrive with modes 644, 755 and 755

#### Scenario: Restrictive umask
- **WHEN** the user's umask on the host is 077 and the user pastes a local file with mode 644 into the terminal's current folder
- **THEN** it arrives with mode 600

#### Scenario: Upload fails half-way
- **WHEN** the connection fails while a paste into the terminal's current folder is being written
- **THEN** no pasted item appears in the folder under its final name
