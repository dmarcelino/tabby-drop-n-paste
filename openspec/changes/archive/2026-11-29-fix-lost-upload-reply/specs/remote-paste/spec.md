## ADDED Requirements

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
After printing its reply, the host-side upload script SHALL wait at least 1 second before exiting, so the reply reaches the plugin before the channel closes.

#### Scenario: Delay between the reply and the exit
- **WHEN** the host-side script unpacks an upload successfully
- **THEN** it exits no sooner than 1 second after printing its reply

### Requirement: Only this upload's reply is accepted
Each upload SHALL pass a new random token to the host-side script, the host SHALL include that token in its reply, and the system SHALL accept only a reply carrying the token of the current upload. The token SHALL consist only of hex characters, so it never needs shell quoting, and SHALL be passed as an argument of its own, separate from the upload path; file names SHALL still travel only inside the archive.

#### Scenario: Leftover reply from an earlier upload
- **WHEN** the upload channel delivers a reply carrying another upload's token, then closes without a reply carrying this upload's token
- **THEN** the folder from the other reply is not typed and the paste fails

#### Scenario: Leftover reply followed by this upload's reply
- **WHEN** the upload channel delivers a reply carrying another upload's token, then a reply carrying this upload's token
- **THEN** the folder from this upload's reply is typed

### Requirement: A lost reply is reported as lost
Once its `tar` check has passed and before it reads the upload, the host-side script SHALL print a start line carrying the upload's token. When the SSH channel of a Tabby SSH tab closes without a reply and the host's only output was this upload's start line, the error notification SHALL state that the host's reply was lost and that the upload may have reached the host. When the channel closes without any output at all, the error notification SHALL keep stating that the host gave no output and asking whether `sh` is available, whatever the size of the upload.

#### Scenario: Channel closes after the start line without a reply
- **WHEN** the host printed its start line and the channel closes without a reply or other output
- **THEN** the error notification says the host's reply was lost and the upload may have reached the host
- **AND** it does not suggest that `sh` is missing

#### Scenario: Channel closes without any output
- **WHEN** the channel closes without any stdout or stderr, after a small upload was fully sent
- **THEN** the error notification says there was no output from the host and asks whether `sh` is available
