# file-drop Specification

## Purpose

Lets users drag files and folders from their computer onto a terminal tab connected to an SSH host, so programs on the host receive the uploaded remote paths instead of local paths they cannot open.

## Requirements

### Requirement: Dropped files are uploaded to the SSH host
When files or folders are dropped onto a terminal tab connected to an SSH host (a built-in SSH tab, or a local tab whose shell is running `ssh`), the system SHALL upload all of them to the host as one transfer and SHALL NOT type their local paths. Where they go SHALL follow the **Dropped files go to** setting, with the same rules as pastes: into a new folder for that drop under the upload directory used for pastes when it is **Upload folder**, and straight into the terminal's current folder when it is **Terminal's current folder**, with the same fallback to the upload folder when that folder is unknown or cannot be used.

#### Scenario: One file dropped on a built-in SSH tab
- **WHEN** **Dropped files go to** is **Upload folder** and the user drops `report.pdf` onto a built-in SSH tab
- **THEN** `report.pdf` is uploaded to a new folder `<upload dir>/<YYYYMMDD-HHMMSS-pid>/` on the host
- **AND** no local path is typed

#### Scenario: Several files and a folder dropped together
- **WHEN** the user drops `notes.txt`, `shot.png` and the folder `src` in one drop
- **THEN** all three arrive in the same destination on the host, the folder with all its contents

#### Scenario: Local tab running ssh
- **WHEN** the user drops a file onto a local tab whose shell is running `ssh myhost`
- **THEN** the file is uploaded to `myhost` and no local path is typed

#### Scenario: Two drops
- **WHEN** **Dropped files go to** is **Upload folder** and the user drops one file, then drops another file
- **THEN** each drop creates its own folder on the host

#### Scenario: Drop into the terminal's current folder
- **WHEN** **Dropped files go to** is **Terminal's current folder**, the shell has reported `/home/u/proj`, and the user drops `shot.png`
- **THEN** the file arrives as `/home/u/proj/shot.png` and that path is typed

#### Scenario: Drop with the terminal's folder unknown
- **WHEN** **Dropped files go to** is **Terminal's current folder** and the shell has never reported its folder
- **THEN** the file goes to a new drop folder under the upload directory and the notification says the terminal's current folder is unknown

### Requirement: Remote paths are typed in the drop target tab
After a successful upload, the system SHALL type the absolute remote path of each dropped item, in drop order, followed by a space, into the tab the files were dropped on. Each path SHALL be sent as its own bracketed paste, escaped with backslashes as for a paste, when the program in the tab enabled bracketed paste, and as text quoted for a POSIX shell when needed otherwise.

#### Scenario: Program with bracketed paste
- **WHEN** a file `shot.png` is dropped onto a tab running a program that enabled bracketed paste, and the upload finishes in folder `/home/u/.cache/tabby-drop-n-paste/20261128-101500-42`
- **THEN** the tab receives `ESC[200~/home/u/.cache/tabby-drop-n-paste/20261128-101500-42/shot.png ESC[201~`

#### Scenario: Name with a space, bracketed paste
- **WHEN** a file `spec sheet.pdf` is dropped onto a tab running a program that enabled bracketed paste
- **THEN** the path ends in `spec\ sheet.pdf`

#### Scenario: Shell prompt without bracketed paste
- **WHEN** a file `my notes.txt` is dropped onto a tab where bracketed paste is off
- **THEN** the path is typed single-quoted, followed by a space

#### Scenario: Drop on a split pane without focus
- **WHEN** a tab is split into two panes, the left pane has focus, and the user drops a file onto the right pane
- **THEN** the remote path is typed in the right pane

### Requirement: Drops follow the paste rules for names, limits and privacy
A drop SHALL apply the same rules as a paste: at most 100 MB and 1,000 files counting files inside folders, unique top-level names, control characters and shell syntax in top-level names replaced by `_`, name clashes in the terminal's current folder resolved without overwriting, permissions on the host as for a paste to the same destination, and drop folders removed by the same cleanup as paste folders.

#### Scenario: Drop over the size limit
- **WHEN** the user drops files totalling more than 100 MB onto a tab connected over SSH
- **THEN** nothing is uploaded and an error notification names the limit

#### Scenario: Two dropped files with the same name
- **WHEN** the user drops `a/notes.txt` and `b/notes.txt` in one drop
- **THEN** they arrive as `notes.txt` and `notes_2.txt`

#### Scenario: Dropped file already in the terminal's current folder
- **WHEN** **Dropped files go to** is **Terminal's current folder**, the folder already holds `notes.txt`, and the user drops another `notes.txt`
- **THEN** the dropped file arrives as `notes_2.txt` and the existing `notes.txt` is unchanged

### Requirement: Dropped files without a local path are uploaded under their own name
A dropped file that has content but no local path (for example an image dragged from a web browser) SHALL be uploaded under the name the drop gives it, together with the other dropped items. When the drop gives no name, the system SHALL name it `dropped`, plus an extension that matches its media type when the type is known. Its size SHALL count towards the limits before its content is read.

#### Scenario: Image dragged from a browser
- **WHEN** the user drags an image `cat.webp` from a web browser onto a tab connected over SSH
- **THEN** `cat.webp` is uploaded to a new drop folder and its remote path is typed

#### Scenario: Browser image and a file from disk in one drop
- **WHEN** one drop holds a file from disk and an image without a local path
- **THEN** both are uploaded into the same drop folder

#### Scenario: Unnamed image
- **WHEN** a dropped PNG image has no local path and no name
- **THEN** it is uploaded as `dropped.png`

#### Scenario: Oversized file without a local path
- **WHEN** a dropped file without a local path is larger than 100 MB
- **THEN** the drop is refused before the file's content is read

### Requirement: Drops that cannot be uploaded get Tabby's normal drop
When a drop holding files cannot be uploaded, the system SHALL let Tabby handle it as it would without the plugin, with the same files. This applies when the tab is not connected to an SSH host, and when the upload fails or is refused (limit exceeded, `tar` not found on the host, connection error). Failures and refusals SHALL also show an error notification. A tab that is not connected to an SSH host SHALL show no notification.

#### Scenario: Plain local tab
- **WHEN** the user drops a file onto a local tab that is not running `ssh`
- **THEN** Tabby types the file's local path, as it does without the plugin, and no notification is shown

#### Scenario: Host without tar
- **WHEN** the user drops a file onto an SSH tab whose host has no `tar`
- **THEN** an error notification says `tar` was not found on the host
- **AND** Tabby's normal drop then types the local path

#### Scenario: Limit exceeded
- **WHEN** the user drops a folder holding more than 1,000 files onto an SSH tab
- **THEN** an error notification names the limit, nothing is uploaded, and Tabby's normal drop then types the local path

### Requirement: Drops without files are left to Tabby
The system SHALL NOT handle a drop that holds no files, such as dragged text or links. Tabby and the terminal SHALL receive it unchanged.

#### Scenario: Text dragged onto an SSH tab
- **WHEN** the user drags selected text from another application onto an SSH tab
- **THEN** the plugin uploads nothing and the drop reaches Tabby unchanged

### Requirement: A drop during an upload is ignored
While a paste or a drop is uploading for a tab, the system SHALL ignore further drops of files onto that tab: nothing is uploaded and nothing is typed for them.

#### Scenario: Second drop while the first is uploading
- **WHEN** the user drops a large file onto an SSH tab, and drops another file onto the same tab before the first upload finishes
- **THEN** only the first file is uploaded and only its path is typed

### Requirement: An overlay shows when a drop will upload
While files are dragged over a tab that can upload them, the system SHALL show an overlay on that tab saying where dropping will put them, naming the host when known:
- **Upload folder**: `Drop to upload to <host>`;
- **Terminal's current folder**, with the folder known: `Drop to copy into <folder> on <host>`;
- **Terminal's current folder**, with the folder unknown: `Drop to upload to <host> (terminal's current folder unknown)`.

While that tab is uploading, the overlay SHALL say an upload is in progress instead. The overlay SHALL disappear when the drag leaves the tab, the files are dropped or the drag is cancelled.

#### Scenario: Dragging over an SSH tab
- **WHEN** **Dropped files go to** is **Upload folder** and the user drags a file over a built-in SSH tab connected to `myhost`
- **THEN** the tab shows an overlay saying that dropping will upload to `myhost`

#### Scenario: Dragging with the terminal's current folder known
- **WHEN** **Dropped files go to** is **Terminal's current folder**, the shell in a tab connected to `myhost` has reported `/home/u/proj`, and the user drags a file over the tab
- **THEN** the overlay says `Drop to copy into /home/u/proj on myhost`

#### Scenario: Dragging with the terminal's current folder unknown
- **WHEN** **Dropped files go to** is **Terminal's current folder**, the shell in a tab connected to `myhost` has not reported its folder, and the user drags a file over the tab
- **THEN** the overlay says `Drop to upload to myhost (terminal's current folder unknown)`

#### Scenario: Dragging over a plain local tab
- **WHEN** the user drags a file over a local tab that is not running `ssh`
- **THEN** no overlay is shown

#### Scenario: Drag leaves the tab
- **WHEN** the user drags a file over an SSH tab and then moves it out of the tab without dropping
- **THEN** the overlay disappears

#### Scenario: Drag cancelled
- **WHEN** the user drags a file over an SSH tab and presses Escape
- **THEN** the overlay disappears and nothing is uploaded

#### Scenario: Dragging text
- **WHEN** the user drags text, not files, over an SSH tab
- **THEN** no overlay is shown

#### Scenario: Tab is busy uploading
- **WHEN** the user drags a file over an SSH tab that is still uploading an earlier paste
- **THEN** the overlay says an upload is in progress

### Requirement: Drag-and-drop uploads can be turned off
While **Dropped files go to** is **Off** in the plugin's settings, the system SHALL NOT upload dropped files or show the drop overlay on any tab, and SHALL let every drop reach Tabby unchanged, with no notification. Pastes SHALL keep uploading as usual.

#### Scenario: Drop on an SSH tab with drops off
- **WHEN** **Dropped files go to** is **Off** and the user drops `report.pdf` onto a built-in SSH tab
- **THEN** nothing is uploaded, no notification is shown, and Tabby types the local path of `report.pdf` as it does without the plugin

#### Scenario: Dragging over an SSH tab with drops off
- **WHEN** **Dropped files go to** is **Off** and the user drags a file over a built-in SSH tab
- **THEN** no overlay is shown

#### Scenario: Paste with drops off
- **WHEN** **Dropped files go to** is **Off** and the user pastes a copied file in an SSH tab
- **THEN** the file is uploaded and its remote path is typed

#### Scenario: Turned back on
- **WHEN** the user sets **Dropped files go to** back to **Upload folder** and drops a file onto an SSH tab that was open the whole time
- **THEN** the file is uploaded and its remote path is typed
