## Context

`uploadViaBuiltinSsh` (`src/upload.ts`) opens an exec channel on the tab's russh connection and runs `sh -c '<REMOTE_SH>'`. It subscribes to `data$`, `extendedData$` and `closed$`, streams the tar archive, sends EOF, waits for `closed$`, and only then parses stdout for `ok <folder>`. `uploadViaSystemSsh` does the same with a child `ssh`, waiting for the process `close` event.

On 2026-11-29 three of nine uploads of the same file from Tabby on Windows to a macOS host failed with "no output from host (is `sh` available?)". Each failure took about 100 ms, like the successes. On the host, all three left a complete paste folder whose file had the same checksum as the successful uploads. The script's `&&` chain cannot stop silently after `tar` succeeds, so the host printed `ok <folder>` every time.

Tabby's russh binding (russh 0.1.38, `app.asar.unpacked/node_modules/russh/lib/events.js`) delivers data, extended data, eof and close through separate native callbacks, so JavaScript can see them in a different order than the host sent them. Its `closeCallback` emits close and then deletes the channel's buffers for all four event types. Running that file with close delivered before data showed the plugin's subscriber getting nothing, and the late data being parked in a fresh buffer under the same channel id, where any later channel with that id would read it first. The exact reason the close overtakes the data was not observed directly. The design does not depend on it.

## Goals / Non-Goals

**Goals:**
- A paste or drop whose upload reached the host also types the path, regardless of the order in which russh delivers the reply and the close.
- No extra wait for the user.
- Output from an earlier upload can never be typed as the folder of the current one.
- When the reply is lost anyway, the error says so instead of blaming `sh`.

**Non-Goals:**
- Fixing or working around russh's buffer handling inside Tabby.
- Recovering a lost reply (for example by reading russh's orphaned buffer, or by a second exec that looks for the newest folder).
- Changing what the host needs (POSIX `sh` and `tar`), the paste folder layout, limits, privacy or cleanup.

## Decisions

### 1. Complete on the reply line, not on close
Both transports scan stdout (only stdout: a stderr fragment without a newline must not hide the reply) as it arrives and complete as soon as a complete line `ok <token> <folder>` (terminated by `\n`, with an optional `\r` stripped) is seen. Requiring the newline matters: the current `pasteFolderOf` would match a partial line if a chunk boundary fell inside the path, which was harmless only because it ran after close.

- Built-in SSH: on the reply, stop waiting, close the channel (`channel.close()`, errors ignored) and unsubscribe. `SshChannel` in `src/types.ts` gains `close()`. russh's `Channel` already has it.
- Built-in SSH: once the reply is in, EOF is not sent if it has not been yet, and a failure of a pending EOF or the timeout is ignored: the paste folder exists.
- System `ssh`: on the reply, resolve, clear the timeout and end the child's stdin. The child normally exits on its own when the host script ends about 1 s later. If it is still running 5 s after the reply (for example an `ssh` that became a ControlMaster without ControlPersist), it is killed, so no process is left behind per paste.
- Close without a reply keeps today's behaviour (error from the host's output), refined by decision 4.

Alternative considered: keep waiting for close and add a short grace period for late data. Rejected: with russh, data delivered after close goes to an orphaned buffer that the plugin's subscription never sees, so no grace period can recover it.

### 2. The host waits 1 second after replying
`REMOTE_SH` ends with `echo "ok $1 $p" && sleep 1`. The reply and the close then reach Tabby about a second apart, so the reply is delivered and decision 1 has completed the upload before the close exists. POSIX `sleep` takes whole seconds, so 1 is the smallest portable value. Because of decision 1 the user never waits for it.

Alternatives considered: a client-chosen folder path (the client still needs the host's `$HOME`, which again comes from a reply), and having the host wait for a byte from the client after the archive (`tar` reads stdin in 10 KB records and may consume it). Both are more complex for no gain.

### 3. A per-upload token, passed as `$1`
Each upload generates `crypto.randomBytes(16).toString('hex')` and runs `sh -c '<REMOTE_SH>' sh <token> [<upload path>]`. The script echoes `ok $1 $p`, and the plugin accepts only `ok <its token> <folder>`. `remoteCommand` takes the token and the upload path.

Merged with the settings page (`settings-page`, archived 2026-11-28), which had made the upload path the script's `$1`. The token is now `$1`, always present, and the optional upload path is `$2`, still single-quoted by `shellQuote`. Hex needs no quoting in any login shell (sh, bash, zsh, fish, csh), and it is not a file name, so the "File names never reach the host shell" rule is untouched.

Alternative considered: an environment assignment (`T=<token> sh -c ...`). Rejected: fish and csh login shells do not accept that syntax, and `ssh` does not forward environment variables without `AcceptEnv`.

### 4. Error text for a silent close
Once the `tar` check passes, `REMOTE_SH` prints `start <token>` before reading stdin. In the built-in transport, when the channel closes without a reply and the output, with all `start`/`ok` lines removed, is empty:
- if this upload's `start` line arrived: `the host's reply was lost; the upload may have reached the host`
- otherwise: the existing `no output from host (is \`sh\` available?)`

The start line reaches Tabby long before any close: the host can only exit after reading the whole upload. So the distinction does not depend on timing. A first version decided by whether EOF had been sent. Review showed that a small upload is fully sent before a silent host's close arrives, so a host that cannot run the script was reported as a lost reply.

Non-empty output keeps being shown as the error, as today. `start` and `ok` lines are removed from that text so they never appear in a notification.

### 5. Tests that run the real script stay fast
Every run of the real script now takes at least 1 s. Tests that do not check the delay put a temporary directory first on `PATH` holding a no-op `sleep`, so they still run the unmodified script. One test in `remote-sh` keeps the real `sleep` and measures the gap between the reply and the exit.

## Risks / Trade-offs

- [The Electron renderer stalls for more than 1 s exactly between the reply and the close, so both are queued together and close can still win] → the user gets the accurate "reply was lost" error and a retry works. If it shows up in practice, raise the delay. It costs the host nothing visible.
- [Each upload keeps a `sh` running on the host for about 1 s after the reply, after the plugin closed the channel] → negligible. The process ends by itself, and without a PTY it gets no SIGHUP that could kill it early.
- [The remote command and the reply format change] → the script ships inside the plugin, so client and host always match. There is no other consumer.
- [russh reuses channel ids and an orphaned reply sits in the reused id's buffer] → decision 3 ignores it. Not verified whether russh reuses ids, so this is hardening.

## Migration Plan

Rebuild (`npm run build`), copy `package.json` and `dist/` over `%APPDATA%\tabby\plugins\node_modules\tabby-drop-n-paste`, restart Tabby. Rollback: copy the previous build back. Nothing on hosts needs migrating. Paste folders keep their layout.

## Open Questions

- Does russh reuse channel ids? It does not change this design, which handles both cases.
