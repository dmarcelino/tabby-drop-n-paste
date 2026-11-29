## 1. Failing test first (TDD)

- [x] 1.1 Let the scripted host in `test/helpers/fakes.mts` reply with the token from the exec command (`ok <token> <folder>`), keep the channel open when asked (`close: false`), and record `close()` calls on `FakeChannel`
- [x] 1.2 In `test/upload-builtin.test.mts`, add `completes on the host's reply without waiting for the channel to close, then closes it` (requirement "An upload completes on the host's reply", Tabby SSH scenario): the host replies and never closes; the upload must resolve with the folder within 2 s and `close()` must have been called
- [x] 1.3 Run `npm test` and confirm the new test fails on the current code because the upload waits for close. Record the failure output (2026-11-29, before the fix: `not ok - completes on the host's reply ...: still waiting for the channel to close after 2 s`)

## 2. Host script and remote command

- [x] 2.1 In `src/upload.ts`, end `REMOTE_SH` with `echo "ok $1 $p" && sleep 1`, keep it free of single quotes, and replace `REMOTE_COMMAND` with `remoteCommand(token)` returning `sh -c '<REMOTE_SH>' sh <token>`
- [x] 2.2 Generate the token per upload with `crypto.randomBytes(16).toString('hex')` in both transports
- [x] 2.3 Replace `pasteFolderOf` with a parser that accepts only a complete, newline-terminated `ok <token> <folder>` line (stripping a trailing `\r`), and a helper that removes other uploads' `ok` lines from error text

## 3. Built-in SSH transport

- [x] 3.1 Add `close: () => Promise<unknown>` to `SshChannel` in `src/types.ts`
- [x] 3.2 In `uploadViaBuiltinSsh`, scan stdout as it arrives and finish on the reply: wait for `reply or close` instead of `close`, then call `channel.close()` (errors ignored) and unsubscribe
- [x] 3.3 On close without a reply and with empty output (after removing other uploads' `ok` lines): if EOF was sent, fail with `the host's reply was lost; the upload may have reached the host`; otherwise keep `no output from host (is \`sh\` available?)`
- [x] 3.4 Make the test from 1.2 pass

## 4. System ssh transport

- [x] 4.1 In `uploadViaSystemSsh`, resolve as soon as stdout holds this upload's reply line, clear the timeout, and leave the child to exit by itself. Keep the existing error handling on `close` when no reply came
- [x] 4.2 Add `completes on the reply while ssh is still running` to `test/upload-system-ssh.test.mts` (requirement "An upload completes on the host's reply", local-tab scenario), using a `test/helpers/fake-ssh.cts` mode that prints the reply and then stays alive

## 5. Remaining requirement tests

- [x] 5.1 In `test/remote-sh.test.mts`, add `waits at least 1 second after printing its reply before exiting` (requirement "The host replies well before it exits"), running the real script with the real `sleep`
- [x] 5.2 In `test/upload-builtin.test.mts`, add `accepts only the reply carrying this upload's token` (requirement "Only this upload's reply is accepted"): a leftover reply with another token followed by close must fail without typing its folder, and a leftover reply followed by this upload's reply must return this upload's folder
- [x] 5.3 In `test/upload-builtin.test.mts`, replace `fails with a hint when the host prints nothing` with `reports a lost reply when the channel closes silently after the whole upload was sent, and the sh hint when it closes before` (requirement "A lost reply is reported as lost")

## 6. Update existing tests to the new protocol

- [x] 6.1 Update the tests that assert the exact remote command (`test/upload-builtin.test.mts`, `test/names.test.mts`, `test/upload-system-ssh.test.mts`) to expect `sh -c '<REMOTE_SH>' sh <32 hex characters>`, still with no file name on the command line
- [x] 6.2 Update `test/remote-sh.test.mts` (`runRemote` and the direct `spawn`/`spawnSync` calls) to pass a token as `$1` and parse `ok <token> <folder>`
- [x] 6.3 Keep the suite fast: tests that run the real script and do not test the delay put a temporary directory with a no-op `sleep` first on `PATH`
- [x] 6.4 Update the scripted replies in `host responses` (`test/upload-builtin.test.mts`) to carry the token

## 7. Verify and deploy

- [x] 7.1 Run `npm run typecheck` and `npm test`. All tests pass, and each new test maps to its requirement
- [x] 7.2 Update the README where it describes the reply or the host script, if needed
- [x] 7.3 Build and copy `package.json` and `dist/` to `%APPDATA%\tabby\plugins\node_modules\tabby-drop-n-paste`, ask the user to restart Tabby, and check in `~/.tabby-drop-n-paste.log` that 10 pastes or drops of the same file to the macOS host all succeed, with one paste folder each on the host
  - 2026-11-29, Tabby on Windows, an SSH tab to the macOS host, after the restart at 07:48: 12 uploads (pastes and drops, 9 files, 3 repeated: 2x, 3x and the 13.6 MB screenshot 3x), all `uploaded` in the log, no upload error; 12 paste folders on the host, repeated files with identical size and md5. The user accepted this in place of 10 uploads of one file. Before the fix: 3 of 9 failed.

## 8. Review fixes (code review of 2026-11-29)

- [x] 8.1 Failing test first: in `test/upload-builtin.test.mts`, add `completes on the reply even when stderr without a newline arrives just before it`; confirm it fails, then parse the reply from stdout only
- [x] 8.2 Failing test first: in `test/upload-builtin.test.mts`, add `completes when the reply arrives before EOF and ending the input then fails`; confirm it fails, then skip EOF once the reply is in and ignore EOF/timeout failures after it
- [x] 8.3 Print `start <token>` in `REMOTE_SH` after the tar check; report a lost reply only when this upload's start line arrived, and the `sh` hint when there was no output at all. Update `reports a lost reply ...` in `test/upload-builtin.test.mts` (small upload, no output -> `sh` hint) and the reply-format assertions in `test/remote-sh.test.mts`
- [x] 8.4 In `uploadViaSystemSsh`, end the child's stdin on the reply and kill it if still running 5 s later; extend `test/upload-system-ssh.test.mts` to check the lingering `ssh` is stopped
- [x] 8.5 Allow 100 ms of measuring slack in `waits at least 1 second after printing its reply before exiting` (`>= 900`)
- [x] 8.6 Run `npm run typecheck` and `npm test`, redeploy to Tabby on Windows
