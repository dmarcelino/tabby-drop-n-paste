// The server-setup guide for the terminal's current folder (docs/terminal-folder-setup.md) and the
// README's section on it. The guide's bash and zsh lines must stay those of the settings hint, and
// all three shell lines those of Tabby's wiki. The fish line is run in a real fish (skipped when fish
// is not installed).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { loadPlugin, root } from './helpers/load-plugin.mts'
import { tempDir } from './helpers/fakes.mts'

const { ngConfig, config } = loadPlugin()
const Component = ngConfig.declarations![0] as new (config: unknown) => { bashLine: string, zshLine: string }
const page = new Component(config)

const GUIDE = 'docs/terminal-folder-setup.md'
const WIKI_URL = 'https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting'
// Tabby's wiki page "Shell working directory reporting", verbatim.
const WIKI_FISH = String.raw`function __tabby_working_directory_reporting --on-event fish_prompt
    echo -en "\e]1337;CurrentDir=$PWD\x7"
end`
// Git may check the docs out with CRLF line endings on Windows.
const guide = fs.readFileSync(path.join(root, GUIDE), 'utf8').replace(/\r\n/g, '\n')
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8').replace(/\r\n/g, '\n')

/** The `## ` sections of a Markdown text (not `### `), as [title, body], in order. */
const sectionsOf = (md: string): [string, string][] =>
    md.split(/^## (?!#)/m).slice(1).map(s => { const nl = s.indexOf('\n'); return [s.slice(0, nl).trim(), s.slice(nl + 1)] })
/** The contents of the fenced code blocks in `md`. */
const codeBlocks = (md: string): string[] => [...md.matchAll(/^```[a-z]*\n([\s\S]*?)\n```$/gm)].map(m => m[1])
/** `md` with line breaks inside paragraphs and list items collapsed, for matching sentences. */
const flat = (md: string): string => md.replace(/\s+/g, ' ').trim()

const sections = new Map(sectionsOf(guide))
const fishLine = codeBlocks(sections.get('Fish') ?? '')[0]

describe('Setup guide in the repository', () => {
    test('the sections come in order, and each shell section names Tabby\'s wiki startup file and gives exactly one code block', () => {
        assert.deepEqual(sectionsOf(guide).map(([title]) => title),
            ['Rationale', 'Bash', 'Zsh', 'Fish', 'Check that it works', 'tmux users', 'Troubleshooting', 'Limits'])
        for (const [shell, file] of [['Bash', '~/.bash_profile'], ['Zsh', '~/.zshrc'], ['Fish', '~/.config/fish/config.fish']]) {
            const body = sections.get(shell)!
            assert.equal(body.trim().split('\n')[0], `\`${file}\`:`, `${shell} names ${file} first`)
            assert.equal(codeBlocks(body).length, 1, `${shell} has one code block`)
        }
    })

    test('the Rationale: what the plugin cannot see, the reports it reads, Tabby\'s wiki, what it enables, and where to add the line', () => {
        const rationale = flat(sections.get('Rationale')!)
        for (const text of ['cannot see that folder by itself', 'OSC 1337;CurrentDir=', 'OSC 7', `[Shell working directory reporting](${WIKI_URL})`, 'If you already set up the server from that page, you need nothing more.', '**Pasted files go to**', '**Dropped files go to**', '**Terminal\'s current folder**', 'at the end of its startup file **on the server**', 'open a new shell or log in again']) {
            assert.ok(rationale.includes(text), `Rationale mentions ${text}`)
        }
        assert.doesNotMatch(rationale, /RemoteHost/, 'Tabby\'s line needs no RemoteHost')
    })

    test('no ~/.bash_profile yet: the Bash section says creating one stops ~/.profile and ~/.bashrc loading, and to keep . ~/.profile as its first line', () => {
        const bash = flat(sections.get('Bash')!)
        assert.match(bash, /no `~\/\.bash_profile` yet\*\*, creating one makes bash stop reading `~\/\.profile`/)
        assert.match(bash, /and with it the `~\/\.bashrc` that `~\/\.profile` loads/)
        assert.match(bash, /keep `\. ~\/\.profile` as the first line of the new `~\/\.bash_profile`/)
    })
})

describe('Bash and zsh lines match the settings hint', () => {
    test('the Bash and Zsh code blocks are the hint\'s bash and zsh lines, character for character', () => {
        assert.equal(codeBlocks(sections.get('Bash')!)[0], page.bashLine)
        assert.equal(codeBlocks(sections.get('Zsh')!)[0], page.zshLine)
    })
})

describe('Fish line is Tabby\'s wiki line', () => {
    test('same as Tabby\'s wiki: the Fish code block is the wiki\'s fish code', () => {
        assert.equal(fishLine, WIKI_FISH)
    })

    test('prompt after cd: the next prompt writes the report to the terminal', { skip: spawnSync('fish', ['-c', 'true']).status !== 0 && 'fish is not installed' }, () => {
        const dir = tempDir()
        const r = spawnSync('fish', ['--no-config', '-c', 'eval $LINE; cd $DIR; emit fish_prompt'], { env: { ...process.env, LINE: fishLine, DIR: dir } })
        assert.equal(r.stdout.toString(), `\x1b]1337;CurrentDir=${dir}\x07`)
        assert.equal(r.stderr.toString(), '')
    })
})

describe('tmux users section', () => {
    const tmux = flat(sections.get('tmux users') ?? '')

    test('tmux user reading the guide: nothing to set up in built-in SSH tabs, nor in tomux tabs', () => {
        assert.match(tmux, /^There is nothing to set up for tmux on the server\./)
        assert.match(tmux, /in a built-in SSH tab, the plugin asks tmux itself, over the tab's own connection, for the folder of the pane on screen in the tab's own tmux client/)
        assert.match(tmux, /tomux\]\([^)]*\) tabs need no setup either/)
    })

    test('folder unknown inside tmux: the limits are listed, -L and -S sockets among them', () => {
        for (const text of ['**A local tab running `ssh`**', '**Another tab open to the same server as the same user.**', '**The pane on screen runs `ssh`.**', '`tmux -L <name>`', '`tmux -S <path>`', '**No `ps` on the server.**', 'configured without the alternate screen']) {
            assert.ok(tmux.includes(text), `tmux users mentions ${text}`)
        }
    })

    test('user with the old function: replace it with Tabby\'s line, because its reports come first', () => {
        assert.match(tmux, /### If you added the older `_tabby_cwd` function/)
        assert.match(tmux, /Replace it with Tabby's line for your shell above\./)
        assert.match(tmux, /its reports come first: the plugin asks tmux only when no folder has been reported\. So after you switch panes, files go to the folder of the pane shown before, until you press Enter\./)
    })

    test('the old function is given nowhere, neither in the guide nor in the README', () => {
        for (const [name, text] of [['guide', guide], ['README', readme]]) {
            assert.doesNotMatch(text, /_tabby_cwd\s*\(\)\s*\{/, `${name}: no bash or zsh definition`)
            assert.doesNotMatch(text, /function _tabby_cwd\b/, `${name}: no fish definition`)
            assert.doesNotMatch(text, /tmux display -p -t/, `${name}: none of its body`)
        }
    })
})

describe('Troubleshooting covers every fallback notice', () => {
    const troubleshooting = sections.get('Troubleshooting')!
    const unknown = flat(troubleshooting.split('### ')[1])

    test('quotes the three fallback reasons', () => {
        for (const reason of ['The terminal\'s current folder is unknown: see Settings > Drop & Paste.', '&lt;folder&gt; does not exist on the server.', '&lt;folder&gt; cannot be written on the server.']) {
            assert.ok(troubleshooting.includes(`### *${reason}*`), `a heading quotes "${reason}"`)
        }
        assert.ok(unknown.startsWith('*The terminal\'s current folder is unknown'), 'the first reason is the unknown folder')
    })

    test('files went to the upload folder: the unknown folder\'s causes, a PS1 set again after the line among them', () => {
        assert.match(unknown, /\*\*No prompt since the tab connected\.\*\*/)
        assert.match(unknown, /\*\*`PS1` or `precmd` is set again after the line\.\*\*/)
        assert.match(unknown, /\*\*A prompt framework\*\* \(starship, oh-my-posh, powerlevel10k, …\) can rebuild `PS1` before every prompt or replace `precmd`/)
        assert.match(unknown, /\*\*Inside tmux\*\*: another tab open to the same server as the same user, a pane running `ssh`, or a tmux the plugin cannot reach/)
        assert.match(unknown, /\*\*In a local tab running `ssh`\*\*.*If no report has arrived since `ssh` connected, press Enter/)
        assert.doesNotMatch(troubleshooting, /does not count there|names no machine|RemoteHost/, 'never says Tabby\'s line fails in local tabs or needs RemoteHost')
    })

    test('after closing vim: opening a full-screen program makes the folder unknown until the next prompt, and to paste again from the prompt', () => {
        assert.match(unknown, /\*\*A full-screen program was opened since the last prompt\*\* \(`vim`, .*Opening one makes the folder unknown until the next prompt\. Paste again from the prompt once it exits\./)
    })

    test('the old function\'s claims are gone: exit status, hook added once, set -u', () => {
        assert.doesNotMatch(guide, /exit status|add their hook|set -u|PROMPT_COMMAND/)
    })
})

describe('Limits', () => {
    test('a tmux configured without the alternate screen keeps the folder from before tmux started', () => {
        assert.match(flat(sections.get('Limits')!), /\*\*tmux without the alternate screen\*\*: .* keeps the folder reported before tmux started\./)
    })
})

describe('README links to the guide', () => {
    const section = new Map(sectionsOf(readme)).get('The terminal\'s current folder') ?? ''

    test('reading the README: Tabby\'s bash and zsh lines, links to Tabby\'s wiki page and to the guide', () => {
        assert.ok(section, 'the README has the section')
        assert.ok(section.includes(`](${GUIDE})`), 'links to the guide')
        assert.ok(section.includes(`](${WIKI_URL})`), 'links to Tabby\'s wiki page')
        const blocks = codeBlocks(section)
        assert.deepEqual(blocks, [`# bash, in ~/.bash_profile\n${page.bashLine}`, `# zsh, in ~/.zshrc\n${page.zshLine}`])
    })

    test('the tmux bullet points to the guide\'s tmux users section', () => {
        assert.match(section, /^- \*\*tmux\*\*: .*\]\(docs\/terminal-folder-setup\.md#tmux-users\)/m)
    })

    test('the local tab bullet does not require RemoteHost', () => {
        assert.doesNotMatch(section, /RemoteHost/)
    })
})
