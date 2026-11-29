#!/usr/bin/env node
// Stand-in for the `ssh` binary. Records its argv (and SSH_AUTH_SOCK) to $FAKE_SSH_LOG,
// then runs the last argument (the remote command) with the local `sh`, piping stdin.
// $FAKE_SSH_MODE simulates failures: deny | silent-fail | noisy-fail, or reply-and-linger: prints the
// reply for the token in the remote command, then keeps running for 10 s (like a host still sleeping).
// $FAKE_SSH_HOST_PATH replaces PATH for the remote command (e.g. a host without tar).
const fs = require('fs') as typeof import('fs')
const { spawn } = require('child_process') as typeof import('child_process')

const args: string[] = process.argv.slice(2)
if (process.env.FAKE_SSH_LOG) {
    fs.writeFileSync(process.env.FAKE_SSH_LOG, JSON.stringify({ args, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK || null, pid: process.pid }))
}

const mode = process.env.FAKE_SSH_MODE || 'run'
if (mode === 'deny') {
    process.stderr.write('debug1: Authentications that can continue: publickey\nuser@host: Permission denied (publickey).\n')
    process.exit(255)
}
if (mode === 'silent-fail') { process.exit(3) }
if (mode === 'reply-and-linger') {
    process.stdin.resume() // read the upload like a host would
    process.stdout.write(`ok ${/^sh -c '[^']*' sh ([0-9a-f]+)/.exec(args[args.length - 1])?.[1] ?? ''} /remote/p\n`)
    setTimeout(() => process.exit(0), 10000)
}
if (mode === 'noisy-fail') {
    process.stderr.write('line one\nline two\nline three\n')
    process.exit(1)
}

if (mode !== 'reply-and-linger') {
    const env = process.env.FAKE_SSH_HOST_PATH ? { ...process.env, PATH: process.env.FAKE_SSH_HOST_PATH } : process.env
    const child = spawn('/bin/sh', ['-c', args[args.length - 1]], { stdio: ['pipe', 'inherit', 'inherit'], env })
    child.stdin!.on('error', () => {}) // EPIPE when the remote command exits before reading everything
    process.stdin.pipe(child.stdin!)
    child.on('close', (code: number | null) => process.exit(code === null ? 1 : code))
}
