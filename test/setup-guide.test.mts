// The server-setup guide for the terminal's current folder (docs/terminal-folder-setup.md) and the
// README's link to it. The guide's bash and zsh lines must stay those of the settings hint, and its
// fish line is run in a real fish (skipped when fish is not installed).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadPlugin, root } from './helpers/load-plugin.mts'
import { runInFakeTmux, tempDir } from './helpers/fakes.mts'

const { ngConfig, config } = loadPlugin()
const Component = ngConfig.declarations![0] as new (config: unknown) => { bashLine: string, zshLine: string }
const page = new Component(config)

const GUIDE = 'docs/terminal-folder-setup.md'
const guide = fs.readFileSync(path.join(root, GUIDE), 'utf8')
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')

/** The `## ` sections of a Markdown text (not `### `), as [title, body], in order. */
const sectionsOf = (md: string): [string, string][] =>
    md.split(/^## (?!#)/m).slice(1).map(s => { const nl = s.indexOf('\n'); return [s.slice(0, nl).trim(), s.slice(nl + 1)] })
/** The contents of the fenced code blocks in `md`. */
const codeBlocks = (md: string): string[] => [...md.matchAll(/^```[a-z]*\n([\s\S]*?)\n```$/gm)].map(m => m[1])

const sections = new Map(sectionsOf(guide))
const fishLine = codeBlocks(sections.get('Fish') ?? '')[0]
/** What the lines print before a prompt in `dir`: the server's name ($USER and the machine's name), then the folder. */
const REPORT = (dir: string) => `\x1b]1337;RemoteHost=${process.env.USER ?? ''}@${os.hostname()}\x07\x1b]1337;CurrentDir=${dir}\x07`

describe('Setup guide in the repository', () => {
    test('the sections come in order, and each shell section names its startup file and gives exactly one code block', () => {
        assert.deepEqual(sectionsOf(guide).map(([title]) => title),
            ['Rationale', 'Bash', 'Zsh', 'Fish', 'Check that it works', 'tmux', 'Tabby\'s wiki line', 'Troubleshooting', 'Limits'])
        for (const [shell, file] of [['Bash', '~/.bashrc'], ['Zsh', '~/.zshrc'], ['Fish', '~/.config/fish/config.fish']]) {
            const body = sections.get(shell)!
            assert.equal(body.trim().split('\n')[0], `\`${file}\`:`, `${shell} names ${file} first`)
            assert.equal(codeBlocks(body).length, 1, `${shell} has one code block`)
        }
        const rationale = sections.get('Rationale')!
        for (const text of ['cannot see that folder by itself', 'OSC 1337;CurrentDir=', 'OSC 1337;RemoteHost=', 'OSC 7', '**Pasted files go to**', '**Dropped files go to**', '**Terminal\'s current folder**', '**on the server**', 'open a new shell or log in again']) {
            assert.ok(rationale.includes(text), `Rationale mentions ${text}`)
        }
    })
})

describe('Bash and zsh lines match the settings hint', () => {
    test('the Bash and Zsh code blocks are the hint\'s bash and zsh lines, character for character', () => {
        assert.equal(codeBlocks(sections.get('Bash')!)[0], page.bashLine)
        assert.equal(codeBlocks(sections.get('Zsh')!)[0], page.zshLine)
    })
})

describe('Fish line reports the folder like the bash and zsh lines', () => {
    const skip = spawnSync('fish', ['-c', 'true']).status !== 0 && 'fish is not installed'
    const fish = ['fish', '--no-config', '-c']

    test('prompt after cd, outside tmux: the report is written to the terminal', { skip: skip || (spawnSync('script', ['--version']).status !== 0 && process.platform !== 'darwin' && 'script is not installed') }, () => {
        const dir = tempDir()
        const env: NodeJS.ProcessEnv = { ...process.env, LINE: fishLine, DIR: dir }
        delete env.TMUX; delete env.TMUX_PANE
        // `script` gives fish a terminal of its own, so /dev/tty exists; what fish writes there is script's output.
        const cmd = 'fish --no-config -c \'eval $LINE; cd $DIR; emit fish_prompt\''
        const r = process.platform === 'darwin'
            ? spawnSync('script', ['-q', '/dev/null', 'sh', '-c', cmd], { env })
            : spawnSync('script', ['-qec', cmd, '/dev/null'], { env })
        assert.ok(r.stdout.toString().includes(REPORT(dir)), JSON.stringify(r.stdout.toString()))
    })

    test('pane on screen inside tmux: the server\'s name and the folder go to the terminal tmux draws on, and the exit status is kept', { skip }, () => {
        const dir = tempDir()
        const r = runInFakeTmux(fish, 'eval $LINE; cd $DIR; emit fish_prompt; false; _tabby_cwd; echo $status', '110/dev/fd/3', { LINE: fishLine, DIR: dir })
        assert.equal(r.terminal, REPORT(dir).repeat(2), 'once from the prompt event, once from the direct call')
        assert.equal(r.args, 'display -p -t %7 #{pane_active}#{window_active}#{client_control_mode}#{client_tty}', 'asks about its own pane')
        assert.equal(r.out, '1\n', 'the prompt still sees the last command\'s exit status')
        assert.equal(r.err, '')
    })

    test('pane not on screen inside tmux: nothing is reported and no error is printed', { skip }, () => {
        for (const answer of ['010/dev/fd/3', '100/dev/fd/3', '000/dev/fd/3', '110', '', '110/dev/fd/9']) {
            const r = runInFakeTmux(fish, 'eval $LINE; emit fish_prompt; false; _tabby_cwd; echo $status', answer, { LINE: fishLine, DIR: tempDir() })
            assert.equal(r.terminal, '', JSON.stringify(answer))
            assert.equal(r.out, '1\n', JSON.stringify(answer))
            assert.equal(r.err, '', JSON.stringify(answer))
        }
    })

    test('tomux tab (tmux control mode), or a tmux too old to tell: nothing is written, even for the pane on screen', { skip }, () => {
        for (const answer of ['111/dev/fd/3', '11/dev/fd/3']) {
            const r = runInFakeTmux(fish, 'eval $LINE; emit fish_prompt; false; _tabby_cwd; echo $status', answer, { LINE: fishLine, DIR: tempDir() })
            assert.equal(r.terminal, '', JSON.stringify(answer))
            assert.equal(r.out, '1\n', JSON.stringify(answer))
            assert.equal(r.err, '', JSON.stringify(answer))
        }
    })

    test('startup file read twice: the folder is reported once per prompt', { skip }, () => {
        const dir = tempDir()
        const r = runInFakeTmux(fish, 'eval $LINE; eval $LINE; cd $DIR; emit fish_prompt', '110/dev/fd/3', { LINE: fishLine, DIR: dir })
        assert.equal(r.terminal, REPORT(dir))
        assert.equal(r.err, '')
    })
})

describe('Troubleshooting covers every fallback notice', () => {
    test('quotes the three fallback reasons, and covers a login shell that reads ~/.bash_profile but not ~/.bashrc, and a local tab whose server\'s line names no machine', () => {
        const troubleshooting = sections.get('Troubleshooting')!
        for (const reason of ['The terminal\'s current folder is unknown: see Settings > Drop & Paste.', '&lt;folder&gt; does not exist on the server.', '&lt;folder&gt; cannot be written on the server.']) {
            assert.ok(troubleshooting.includes(`### *${reason}*`), `a heading quotes "${reason}"`)
        }
        assert.match(troubleshooting, /~\/\.bash_profile/)
        assert.match(troubleshooting, /\[ -f ~\/\.bashrc \] && \. ~\/\.bashrc/)
        assert.match(troubleshooting, /No prompt since the tab connected/)
        assert.match(troubleshooting, /In a local tab running `ssh`.*name a machine other than this computer.*Tabby's wiki line names no machine/)
    })
})

describe('README links to the guide', () => {
    test('the section on the terminal\'s current folder keeps the bash and zsh lines and links to the guide', () => {
        const section = new Map(sectionsOf(readme)).get('The terminal\'s current folder')
        assert.ok(section, 'the README has the section')
        assert.ok(section.includes(`](${GUIDE})`), 'links to the guide')
        const blocks = codeBlocks(section).join('\n')
        assert.ok(blocks.includes(page.bashLine), 'bash line kept')
        assert.ok(blocks.includes(page.zshLine), 'zsh line kept')
    })
})
