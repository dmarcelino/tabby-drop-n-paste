# Spec Delta

## ADDED Requirements

### Requirement: Drag-and-drop uploads can be turned off
While drag-and-drop uploads are turned off in the plugin's settings, the system SHALL NOT upload dropped files or show the drop overlay on any tab, and SHALL let every drop reach Tabby unchanged, with no notification. Pastes SHALL keep uploading as usual.

#### Scenario: Drop on an SSH tab with drag and drop off
- **WHEN** drag-and-drop uploads are off and the user drops `report.pdf` onto a built-in SSH tab
- **THEN** nothing is uploaded, no notification is shown, and Tabby types the local path of `report.pdf` as it does without the plugin

#### Scenario: Dragging over an SSH tab with drag and drop off
- **WHEN** drag-and-drop uploads are off and the user drags a file over a built-in SSH tab
- **THEN** no overlay is shown

#### Scenario: Paste with drag and drop off
- **WHEN** drag-and-drop uploads are off and the user pastes a copied file in an SSH tab
- **THEN** the file is uploaded and its remote path is typed

#### Scenario: Turned back on
- **WHEN** the user turns drag-and-drop uploads back on and drops a file onto an SSH tab that was open the whole time
- **THEN** the file is uploaded and its remote path is typed
