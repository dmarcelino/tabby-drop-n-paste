import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeSshConnection, asTab } from './helpers/fakes.mts'
import type { Archive, ChildProcessInfo } from '../src/types.ts'

const { findLocalSsh, cachedSshLookup, resolveTransport } = loadPlugin().plugin
const tabWith = (procs: ChildProcessInfo[]) => asTab({ session: { getChildProcesses: async () => procs } })

// The lookup that tags each folder report in a local tab: it runs at every prompt, so on macOS and
// Windows (where Tabby gives no arguments) it must not start a process each time.
describe('cachedSshLookup', () => {
    const counting = (lines: Record<number, string>) => {
        const seen: number[] = []
        return { seen, commandLineOf: async (pid: number) => { seen.push(pid); if (!(pid in lines)) { throw new Error('gone') } return lines[pid] } }
    }

    test('reads the command line of an ssh process once, however many prompts follow, and never its agent socket', async () => {
        const reads = counting({ 7: `ssh -J jump 'my host'` })
        const lookup = cachedSshLookup(reads)
        const tab = tabWith([{ command: 'ssh', pid: 7 }])
        for (let i = 0; i < 3; i++) { assert.deepEqual(await lookup(tab), { prefix: ['-J', 'jump'], dest: 'my host' }) }
        assert.deepEqual(reads.seen, [7])
    })

    test('forgets an ssh process once it is gone, so a new process with the same pid is read again', async () => {
        const lines: Record<number, string> = { 7: 'ssh alpha' }
        const reads = counting(lines)
        const lookup = cachedSshLookup(reads)
        const procs: ChildProcessInfo[] = [{ command: 'ssh', pid: 7 }]
        const tab = asTab({ session: { getChildProcesses: async () => procs } })
        assert.equal((await lookup(tab))?.dest, 'alpha')
        procs.length = 0
        assert.equal(await lookup(tab), null)
        procs.push({ command: 'ssh', pid: 7 })
        lines[7] = 'ssh beta'
        assert.equal((await lookup(tab))?.dest, 'beta')
        assert.deepEqual(reads.seen, [7, 7])
    })

    test('reads again after a failed read', async () => {
        const lines: Record<number, string> = {}
        const reads = counting(lines)
        const lookup = cachedSshLookup(reads)
        const tab = tabWith([{ command: 'ssh', pid: 9 }])
        assert.equal(await lookup(tab), null)
        lines[9] = 'ssh gamma'
        assert.equal((await lookup(tab))?.dest, 'gamma')
        assert.deepEqual(reads.seen, [9, 9])
    })
})

describe('findLocalSsh', () => {
    let savedSock: string | undefined
    beforeEach(() => { savedSock = process.env.SSH_AUTH_SOCK; delete process.env.SSH_AUTH_SOCK })
    afterEach(() => { if (savedSock === undefined) { delete process.env.SSH_AUTH_SOCK } else { process.env.SSH_AUTH_SOCK = savedSock } })

    const deps = (extra = {}) => ({
        commandLineOf: async (): Promise<string> => { throw new Error('not expected') },
        agentSockOf: async (pid: number) => `/tmp/agent-${pid}.sock`,
        ...extra,
    })

    test('uses the process arguments Tabby reports, and the agent socket of that process', async () => {
        const tab = tabWith([{ command: 'bash', pid: 1 }, { command: '/usr/bin/ssh', pid: 42, arguments: ['-p', '22', 'host'] }])
        assert.deepEqual(await findLocalSsh(tab, deps()), { prefix: ['-p', '22'], dest: 'host', agentSock: '/tmp/agent-42.sock' })
    })

    test('reads the full command line when Tabby gives no arguments', async () => {
        const tab = tabWith([{ command: 'ssh', pid: 7 }])
        const seen: number[] = []
        const result = await findLocalSsh(tab, deps({ commandLineOf: async (pid: number) => { seen.push(pid); return `ssh -J jump 'my host'` } }))
        assert.deepEqual(seen, [7])
        assert.equal(result?.dest, 'my host')
        assert.deepEqual(result?.prefix, ['-J', 'jump'])
    })

    test('recognises ssh.exe', async () => {
        const result = await findLocalSsh(tabWith([{ command: 'ssh.exe', pid: 3, arguments: ['host'] }]), deps())
        assert.equal(result?.dest, 'host')
    })

    test('ignores other processes', async () => {
        const tab = tabWith([{ command: 'vim', pid: 1, arguments: ['host'] }, { command: 'sshd', pid: 2, arguments: ['host'] }])
        assert.equal(await findLocalSsh(tab, deps()), null)
    })

    test('skips an ssh whose command line cannot be read and tries the next', async () => {
        const tab = tabWith([{ command: 'ssh', pid: 1 }, { command: 'ssh', pid: 2, arguments: ['second'] }])
        const result = await findLocalSsh(tab, deps({ commandLineOf: async () => { throw new Error('ps failed') } }))
        assert.equal(result?.dest, 'second')
    })

    test('skips an ssh without a destination', async () => {
        assert.equal(await findLocalSsh(tabWith([{ command: 'ssh', pid: 1, arguments: ['-V'] }]), deps()), null)
    })

    test('null when the child processes cannot be listed', async () => {
        const tab = asTab({ session: { getChildProcesses: async () => { throw new Error('nope') } } })
        assert.equal(await findLocalSsh(tab, deps()), null)
    })

    test('null for a tab without a session', async () => {
        assert.equal(await findLocalSsh(asTab({}), deps()), null)
    })
})

describe('resolveTransport', () => {
    test('builtin SSH tab uploads over its own connection', async () => {
        const tr = await resolveTransport(asTab({ sshSession: { ssh: new FakeSshConnection() } }))
        assert.equal(tr?.kind, 'tabby-ssh')
        assert.equal(typeof tr?.upload, 'function')
    })

    test('builtin SSH tab that is not connected yet fails the upload', async () => {
        const tr = await resolveTransport(asTab({ sshSession: {} }))
        assert.equal(tr?.kind, 'tabby-ssh')
        await assert.rejects(tr!.upload({} as Archive, { target: '', cleanupDays: 7 }), /SSH session not ready/)
    })

    test('local tab running ssh uploads through a second system ssh', async () => {
        const tr = await resolveTransport(tabWith([{ command: 'ssh', pid: 999999, arguments: ['-p', '2200', 'box'] }]))
        assert.equal(tr?.kind, 'system-ssh')
        assert.equal(tr?.target?.dest, 'box')
        assert.deepEqual(tr?.target?.prefix, ['-p', '2200'])
    })

    test('local tab without ssh has no transport', async () => {
        assert.equal(await resolveTransport(tabWith([{ command: 'zsh', pid: 1 }])), null)
        assert.equal(await resolveTransport(asTab({})), null)
    })
})
