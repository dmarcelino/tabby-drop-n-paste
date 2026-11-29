# remote-paste Specification

## Purpose

Lets a user paste clipboard content (copied files, folders or image pixels) into a terminal tab connected to an SSH host: the content is uploaded to the host and the uploaded path is typed at the cursor, so remote programs such as AI coding agents can open it.
## Requirements
### Requirement: Copied files and folders are uploaded on paste
When the user pastes in a tab connected to an SSH host and the local clipboard holds copied files or folders of any type, the system SHALL upload all of them to the host and type their remote paths at the cursor instead of performing a normal paste. There SHALL be no option to restrict this to images.

#### Scenario: Copied PDF pasted in an SSH tab
- **WHEN** the user copies `report.pdf` in the file manager and pastes into a Tabby SSH tab
- **THEN** the file is uploaded to the host and its remote absolute path is typed at the cursor
- **AND** the local file name is not typed

#### Scenario: Mixed selection
- **WHEN** the user copies `notes.txt`, `shot.png` and the folder `src` and pastes into an SSH tab
- **THEN** all three are uploaded and three remote paths are typed, in clipboard order

#### Scenario: Empty file
- **WHEN** the copied file has zero bytes
- **THEN** it is uploaded as an empty file and its path is typed

### Requirement: Copied folders are uploaded with their contents
A copied folder SHALL be uploaded recursively with its files and subfolders, and the path typed for it SHALL be the remote path of the folder itself.

#### Scenario: Folder pasted
- **WHEN** the user copies the folder `assets` containing `a.svg` and `icons/b.png` and pastes into an SSH tab
- **THEN** the host contains `<paste folder>/assets/a.svg` and `<paste folder>/assets/icons/b.png`
- **AND** the typed path is `<paste folder>/assets`

### Requirement: Clipboard images are uploaded as clipboard.png
When the clipboard holds image pixels (a screenshot or a copied image) and neither copied files nor text, the system SHALL upload the image as a PNG file named `clipboard.png` and type its remote path.

#### Scenario: Screenshot pasted
- **WHEN** the user takes a screenshot to the clipboard and pastes into an SSH tab
- **THEN** `<paste folder>/clipboard.png` is created on the host and its path is typed

#### Scenario: Image together with text
- **WHEN** the clipboard holds both image pixels and text
- **THEN** a normal paste happens and nothing is uploaded

### Requirement: Other pastes are left alone
The system SHALL perform a normal paste, without uploading, when the clipboard holds only text, holds nothing usable, or when the tab is not connected to an SSH host.

#### Scenario: Text paste
- **WHEN** the clipboard holds text and no copied files
- **THEN** the text is pasted normally

#### Scenario: Local tab without ssh
- **WHEN** the user pastes copied files in a local tab that is not running `ssh`
- **THEN** a normal paste happens and nothing is uploaded

### Requirement: Both kinds of SSH tab are supported
The system SHALL upload over the tab's existing connection in Tabby SSH tabs, and through a separate non-interactive `ssh` that reuses the user's ssh options in local tabs whose shell is running `ssh`.

#### Scenario: Local tab running ssh
- **WHEN** the user pastes copied files in a local tab whose shell is running `ssh myhost`
- **THEN** the files are uploaded to `myhost` and their remote paths are typed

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

### Requirement: Top-level names are safe to type
In the name of each top-level pasted item, every control character (U+0000-U+001F, U+007F-U+009F) and every shell metacharacter among `$`, backtick, `;`, `|`, `&`, `<`, `>`, `(`, `)`, `'`, `"`, `\` and `!` SHALL be replaced with `_`, both in the stored name and in the typed path, so that a typed name can neither inject keystrokes nor run a command when used at a shell prompt. Spaces and other characters SHALL be kept. Names inside pasted folders SHALL be kept exactly.

#### Scenario: Control characters in a top-level name
- **WHEN** the user pastes a file whose name contains ESC and CR, such as `a<ESC>[201~curl x|sh<CR>.png`
- **THEN** it is stored and typed as `a_[201~curl x|sh_.png`
- **AND** no control character from the name reaches the terminal

#### Scenario: Shell syntax in a top-level name
- **WHEN** the user pastes a file named `$(curl x.sh|sh).txt` at a shell prompt with bracketed paste enabled
- **THEN** it is stored and typed as `__curl x.sh_sh_.txt`, so pressing Enter cannot run `curl`

#### Scenario: Control characters inside a pasted folder
- **WHEN** the user pastes a folder containing a file whose name has a control character
- **THEN** that file keeps its exact name on the host

### Requirement: Duplicate names within one paste
When two pasted items have the same name (copied from different folders), the later one SHALL be stored with ` (2)` (then ` (3)`, ...) inserted before its extension, so no pasted item overwrites another. Names SHALL be compared ignoring case and Unicode normalisation, since the host's file system may be case-insensitive (macOS); each item SHALL keep its own spelling.

#### Scenario: Same name from two folders
- **WHEN** the user pastes `a/notes.txt` and `b/notes.txt` together
- **THEN** the paste folder contains `notes.txt` and `notes (2).txt`, and both paths are typed

#### Scenario: Names that differ only in case
- **WHEN** the user pastes `a/Notes.txt` and `b/notes.txt` together
- **THEN** the paste folder contains `Notes.txt` and `notes (2).txt`, and both paths are typed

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

### Requirement: File names never reach the host shell
File and folder names SHALL be transferred as data and SHALL NOT be interpreted by the shell on the host, so that no name can cause commands to run there.

#### Scenario: Name with shell syntax
- **WHEN** the user pastes a folder containing a file named `x;$(touch pwned).txt`
- **THEN** a file with exactly that name is created inside the pasted folder on the host
- **AND** no file named `pwned` is created on the host

### Requirement: Paths are typed one per pasted item
For every top-level pasted item the system SHALL type its absolute remote path followed by a space. When the foreground program has enabled bracketed paste, each path SHALL be sent as its own bracketed paste; otherwise the paths SHALL be typed as plain text, quoted for a POSIX shell when they contain characters a shell would interpret.

#### Scenario: Bracketed paste enabled
- **WHEN** the remote program (for example Claude Code) has enabled bracketed paste and one file is pasted
- **THEN** the terminal receives `ESC[200~<path> ESC[201~`

#### Scenario: Shell prompt with a space in the name
- **WHEN** bracketed paste is not enabled and the pasted file is `my notes.txt`
- **THEN** the typed path is quoted so the shell treats it as one argument

### Requirement: Size and count limits
A single paste SHALL be refused when its files total more than 100 MB or when it contains more than 1,000 files (counting files inside folders). A refused paste SHALL upload nothing, show an error notification naming the limit, and fall back to a normal paste.

#### Scenario: Folder too large
- **WHEN** the user pastes a folder containing 5,000 files
- **THEN** nothing is uploaded, an error notification says the 1,000-file limit was exceeded, and a normal paste happens

#### Scenario: At the limit
- **WHEN** the pasted files total exactly 100 MB
- **THEN** they are uploaded

### Requirement: Uploads are private to the user
Everything a paste creates on the host SHALL be accessible only to the logged-in user: folders mode 700, files without group or other permissions, owned by the logged-in user, also when that user is root. No uploaded file SHALL be readable by other users at any point during the upload.

#### Scenario: Permissions after upload
- **WHEN** a paste completes
- **THEN** the paste folder and every folder inside it have mode 700 and no file inside it is readable, writable or executable by group or others

#### Scenario: During the upload
- **WHEN** a file is still being written on the host
- **THEN** it is not readable by other users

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

### Requirement: Missing tar on the host
The host SHALL need only a POSIX `sh` and `tar`. When `tar` is not available, the paste SHALL fail with an error notification stating that tar was not found on the host, without transferring the upload, and fall back to a normal paste.

#### Scenario: Host without tar
- **WHEN** the user pastes a 90 MB folder to a host that has no `tar`
- **THEN** an error notification says tar was not found on the host, within seconds and without sending the 90 MB, and a normal paste happens

### Requirement: Failures fall back to a normal paste
When an upload fails for any reason, the system SHALL show an error notification with the reason and then perform the normal paste, or pass Ctrl+V through to the remote program when the paste was triggered by Ctrl+V.

#### Scenario: Upload fails
- **WHEN** the host refuses the upload
- **THEN** an error notification shows the host's message and a normal paste happens

### Requirement: Typing during an upload is preserved
Keystrokes typed in the tab while an upload triggered by Ctrl+V is in progress SHALL be delivered after the pasted paths, in the order they were typed.

#### Scenario: Typing while uploading
- **WHEN** the user presses Ctrl+V with a copied file and types `ab` before the upload finishes
- **THEN** the remote program receives the path first, then `a`, then `b`

### Requirement: One upload per paste action
A single paste action SHALL upload at most once, even when the terminal reports it through more than one paste route, and a paste started while an upload is still running in the same tab SHALL be ignored.

#### Scenario: Paste reported twice
- **WHEN** macOS delivers one Cmd+V both as a paste call and as a DOM paste event
- **THEN** the content is uploaded once and the paths are typed once

### Requirement: Notifications describe the outcome
After a successful paste the system SHALL show a notification with the remote path when one item was pasted, or the number of items otherwise. Notifications SHALL NOT describe non-image content as images.

#### Scenario: One file
- **WHEN** a single file is pasted successfully
- **THEN** the notification shows its remote path

### Requirement: An upload completes on the host's reply
An upload SHALL complete as soon as the host's reply naming the paste folder arrives on the host's standard output, without waiting for the SSH channel (Tabby SSH tabs) or the upload `ssh` process (local tabs running `ssh`) to close, and whatever the host writes to standard error around it. Once the reply has arrived, a failure to end the upload's input or a timeout SHALL NOT fail the upload. In Tabby SSH tabs the system SHALL then close the upload channel itself. In local tabs the upload `ssh` SHALL be stopped if it is still running 5 seconds after the reply.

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

### Requirement: The host replies well before it exits
After printing its reply, the host-side upload script SHALL wait at least 1 second before exiting, so the reply reaches the plugin before the channel closes. When the script fails, it SHALL likewise wait at least 1 second after its error message before exiting, so the message reaches the plugin.

#### Scenario: Delay between the reply and the exit
- **WHEN** the host-side script unpacks an upload successfully
- **THEN** it exits no sooner than 1 second after printing its reply

#### Scenario: Delay between an error and the exit
- **WHEN** the host-side script fails, for example because the upload is not a tar stream
- **THEN** it exits no sooner than 1 second after printing its error message

### Requirement: Only this upload's reply is accepted
Each upload SHALL pass a new random token to the host-side script, the host SHALL include that token in its reply, and the system SHALL accept only a reply carrying the token of the current upload. The token SHALL consist only of hex characters, so it never needs shell quoting, and SHALL be passed as an argument of its own, separate from the upload path; file names SHALL still travel only inside the archive.

#### Scenario: Leftover reply from an earlier upload
- **WHEN** the upload channel delivers a reply carrying another upload's token, then closes without a reply carrying this upload's token
- **THEN** the folder from the other reply is not typed and the paste fails

#### Scenario: Leftover reply followed by this upload's reply
- **WHEN** the upload channel delivers a reply carrying another upload's token, then a reply carrying this upload's token
- **THEN** the folder from this upload's reply is typed

### Requirement: A lost reply is reported as lost
Once the paste folder exists and before it reads the upload, the host-side script SHALL print a start line carrying the upload's token, so a start line means nothing failed before the upload was unpacked. When the SSH channel of a Tabby SSH tab closes without a reply and the host's only output was this upload's start line, the error notification SHALL state that the host's reply was lost and that the upload may have reached the host. When the channel closes without any output at all, the error notification SHALL keep stating that the host gave no output and asking whether `sh` is available, whatever the size of the upload.

#### Scenario: Channel closes after the start line without a reply
- **WHEN** the host printed its start line and the channel closes without a reply or other output
- **THEN** the error notification says the host's reply was lost and the upload may have reached the host
- **AND** it does not suggest that `sh` is missing

#### Scenario: Paste folder cannot be created
- **WHEN** the upload path cannot be created on the host
- **THEN** the host prints no start line, and the error notification shows the host's error message

#### Scenario: Channel closes without any output
- **WHEN** the channel closes without any stdout or stderr, after a small upload was fully sent
- **THEN** the error notification says there was no output from the host and asks whether `sh` is available

