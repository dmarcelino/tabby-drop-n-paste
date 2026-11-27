import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'

const { tokenizeCommandLine, parseSshCommand } = loadPlugin().plugin

describe('tokenizeCommandLine', () => {
    test('splits on whitespace and honours single and double quotes', () => {
        assert.deepEqual(
            tokenizeCommandLine(`ssh  -o "ProxyCommand=ssh -W %h:%p jump"\t'my host'`),
            ['ssh', '-o', 'ProxyCommand=ssh -W %h:%p jump', 'my host'],
        )
    })

    test('keeps an empty quoted argument', () => {
        assert.deepEqual(tokenizeCommandLine(`ssh '' host`), ['ssh', '', 'host'])
    })

    test('returns nothing for an empty line', () => {
        assert.deepEqual(tokenizeCommandLine('   '), [])
    })
})

describe('parseSshCommand', () => {
    const parse = (line: string) => parseSshCommand(line.split(' '))

    test('plain destination', () => {
        assert.deepEqual(parse('ssh host'), { prefix: [], dest: 'host' })
    })

    test('option with a separate value', () => {
        assert.deepEqual(parse('ssh -p 2222 user@host'), { prefix: ['-p', '2222'], dest: 'user@host' })
    })

    test('option with an attached value', () => {
        assert.deepEqual(parse('ssh -p2222 host'), { prefix: ['-p', '2222'], dest: 'host' })
    })

    test('combined flags: forwardable kept, tty/verbosity dropped', () => {
        assert.deepEqual(parse('ssh -tAX host'), { prefix: ['-A', '-X'], dest: 'host' })
    })

    test('drops tty, background and verbosity flags', () => {
        assert.deepEqual(parse('ssh -t -T -N -f -n -v -vvv -q -V -G -M host'), { prefix: [], dest: 'host' })
    })

    test('combined flags ending in an option that takes the next token', () => {
        assert.deepEqual(parse('ssh -Ai key host'), { prefix: ['-A', '-i', 'key'], dest: 'host' })
    })

    test('forwards -o, -J, -i and -F in order', () => {
        assert.deepEqual(
            parse('ssh -o ControlMaster=auto -J jump -i ~/.ssh/k -F cfg host'),
            { prefix: ['-o', 'ControlMaster=auto', '-J', 'jump', '-i', '~/.ssh/k', '-F', 'cfg'], dest: 'host' },
        )
    })

    test('stops option parsing at --', () => {
        assert.deepEqual(parse('ssh -A -- host'), { prefix: ['-A'], dest: 'host' })
    })

    test('drops the remote command', () => {
        assert.deepEqual(parse('ssh host tmux attach'), { prefix: [], dest: 'host' })
    })

    test('null when an option is missing its value', () => {
        assert.equal(parse('ssh -p'), null)
    })

    test('null when there is no destination', () => {
        assert.equal(parse('ssh -A'), null)
        assert.equal(parseSshCommand(['ssh']), null)
    })
})
