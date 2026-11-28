# plugin-settings Specification

## Purpose

Lets users configure the plugin from Tabby's Settings, where the upload directory on the host and drag-and-drop uploads can be changed for every host in one place.

## Requirements

### Requirement: Settings page in Tabby's Settings
The system SHALL add a **Drop & Paste** entry to the sidebar of Tabby's Settings tab. Selecting it SHALL show a page titled **Drop & Paste** with two settings, in this order: the upload path on the host, and the drag-and-drop toggle.

#### Scenario: Opening the page
- **WHEN** the user opens Tabby's Settings and selects **Drop & Paste** in the sidebar
- **THEN** the page shows an **Upload path on host** text field followed by an **Enable drag and drop files and folders to upload** toggle

### Requirement: Upload path field shows the default when empty
While no upload path is set, the upload path field SHALL be empty and SHALL show the default upload directory, `~/.cache/tabby-drop-n-paste`, as placeholder text in a subdued color that is distinct from typed text. The placeholder SHALL NOT count as a value.

#### Scenario: Fresh install
- **WHEN** the user opens the page and has never set an upload path
- **THEN** the field shows `~/.cache/tabby-drop-n-paste` in a subdued color, and the field's value is empty

#### Scenario: Typing in the empty field
- **WHEN** the user types `/scratch/me` into the empty field
- **THEN** the placeholder disappears and `/scratch/me` is shown in the normal text color

### Requirement: Upload path override
A non-empty upload path SHALL be saved as soon as it is typed and SHALL be used as the upload directory for the next paste or drop, on every host and in tabs that are already open, with no restart. Leading and trailing spaces SHALL be ignored.

#### Scenario: Setting an override
- **WHEN** the user types `/scratch/me/uploads` into the field and then pastes a file in an SSH tab that was already open
- **THEN** the paste folder is created under `/scratch/me/uploads` on the host

#### Scenario: Override kept after restart
- **WHEN** the user sets the upload path to `/scratch/me/uploads` and restarts Tabby
- **THEN** the field shows `/scratch/me/uploads` in the normal text color, and uploads still go there

### Requirement: Clearing the upload path restores the default
When the user deletes all text from the upload path field, or leaves only spaces, the system SHALL remove the override: the field SHALL show the default placeholder again, and the next paste or drop SHALL use the default upload directory.

#### Scenario: Deleting the override
- **WHEN** the upload path is `/scratch/me/uploads` and the user deletes all its text
- **THEN** the field shows `~/.cache/tabby-drop-n-paste` as a subdued placeholder
- **AND** the next paste goes under `~/.cache/tabby-drop-n-paste` on the host

#### Scenario: Only spaces
- **WHEN** the user replaces the upload path with three spaces
- **THEN** no override applies and the next paste uses the default upload directory

### Requirement: Drag-and-drop toggle
The drag-and-drop toggle SHALL be on by default. Its state SHALL be saved as soon as it changes, SHALL survive a restart, and SHALL apply to the next drag over or drop onto any tab, including tabs that are already open, with no restart.

#### Scenario: Fresh install
- **WHEN** the user opens the page and has never changed the toggle
- **THEN** the toggle is on

#### Scenario: Turning it off
- **WHEN** the user turns the toggle off and then drops a file onto an SSH tab that was already open
- **THEN** the drop is handled as with drag-and-drop uploads turned off

#### Scenario: Off after restart
- **WHEN** the user turns the toggle off and restarts Tabby
- **THEN** the toggle is still off
