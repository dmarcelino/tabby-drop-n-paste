## Why

In Tabby's built-in SSH tabs, about one paste or drop in three failed with *Paste failed: no output from host (is `sh` available?)*, even though the host had unpacked the file completely. Checked on 2026-11-29 against a macOS host: all three failed attempts left complete paste folders, with checksums identical to the successful ones. The host prints `ok <folder>` and closes the channel right after. Tabby's russh layer delivers data and close through separate native callbacks, so JavaScript can see the close first. When it does, the russh close handler deletes the channel's buffers, the reply goes into a buffer nobody reads, and the plugin, which waits for the close and then reads stdout, finds nothing. Retrying works, so the failure is random and the error message points at the wrong thing.

## What Changes

- The upload finishes as soon as the host's reply line arrives, on both transports. The plugin no longer waits for the channel (built-in SSH) or the `ssh` process (local tabs running `ssh`) to close. For built-in SSH tabs, the plugin then closes the channel itself.
- The host script waits about 1 second after printing its reply before it exits, so the reply reaches the plugin well before the close. Because of the change above, the user does not wait for this delay.
- Each upload passes a random token to the host script, and the host includes it in its reply (`ok <token> <folder>`). The plugin accepts only a reply carrying its own token, so output left over from an earlier upload on a reused channel id can never be mistaken for this upload's folder. This is hardening: it is not verified that russh reuses channel ids.
- When the channel closes without a reply after the whole upload was sent, the error says the host's reply was lost and the upload may have reached the host, instead of suggesting that `sh` is missing. The "no output from host (is `sh` available?)" message stays for a channel that closes silently before the upload was fully sent.
- The remote command gains one argument: the token (hex characters only, never a file name). File names still travel only inside the archive.

## Capabilities

### New Capabilities

<!-- none -->

### Modified Capabilities

- `remote-paste`: adds requirements for completing an upload on the host's reply, for accepting only the reply to this upload, and for the error shown when the reply is lost. `remote-paste` is still defined in the unarchived change `paste-any-file` (`openspec/specs/` is empty), so this change adds requirements to it rather than modifying an archived spec. Archive `paste-any-file` before this change.

## Impact

- Code: `src/upload.ts` (`REMOTE_SH`, `REMOTE_COMMAND`, reply parsing, `uploadViaBuiltinSsh`, `uploadViaSystemSsh`), `src/types.ts` (`SshChannel.close`).
- Tests: `test/upload-builtin.test.mts`, `test/upload-system-ssh.test.mts`, `test/remote-sh.test.mts`, `test/helpers/fakes.mts`. Existing tests that assert the exact remote command (`sh -c '<REMOTE_SH>'` with no arguments) or the `ok <folder>` reply format change with the new token.
- Host: unchanged requirements (POSIX `sh` and `tar`). Each upload holds the host's `sh` for about 1 extra second after the reply. The process ends on its own.
- Drag and drop uses the same upload path, so drops are fixed too.
- No new dependencies.
