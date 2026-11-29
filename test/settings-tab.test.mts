// The Settings page component, checked without an Angular runtime: its template and its class.
import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { loadPlugin, type FakeConfig } from './helpers/load-plugin.mts'
import { fakeTmux, runInFakeTmux, tempDir } from './helpers/fakes.mts'

const { ngConfig, config } = loadPlugin()
const angular = createRequire(import.meta.url)('./helpers/stubs/angular-core.cts') as { components: { cls: unknown, config: { template: string, styles?: string[] } }[] }

type SettingsComponent = new (config: FakeConfig, platform?: { openExternal: (url: string) => void }) => {
    config: FakeConfig
    setupGuideUrl: string
    openSetupGuide: () => void
    defaultUploadDir: string
    defaultCleanupDays: string
    bashLine: string
    zshLine: string
    showShellHint: boolean
    setUploadPath: (value: string, input?: { value: string }) => void
}
const Component = ngConfig.declarations![0] as SettingsComponent
const { template, styles = [] } = angular.components.find(c => c.cls === Component)!.config

/** The .form-line rows of the page, in order. */
const rows = template.split('<div class="form-line">').slice(1)
/** The opening tag of the first `<name …>` element in `html`, attributes included. */
const tag = (name: string, html = template): string => {
    const m = new RegExp(`<${name}\\b[^>]*>`).exec(html)
    assert.ok(m, `<${name}> not found`)
    return m[0]
}
const titleOf = (row: string): string => /<div class="title">([^<]*)<\/div>/.exec(row)![1]
const descriptionOf = (row: string): string => (/<div class="description">([^<]*)<\/div>/.exec(row)?.[1] ?? '').replace(/\s+/g, ' ').trim()
/** [value, text] of each <option> in `html`. */
const optionsOf = (html: string): [string, string][] => [...html.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map(m => [m[1], m[2]])
/** The template's text with tags removed, whitespace collapsed. */
const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const hintBlock = (/<div class="alert alert-info shell-hint"[^>]*>[\s\S]*?\n<\/div>/.exec(template) ?? [''])[0]

const [pasteRow, dropRow, uploadRow, cleanupRow] = rows

test('is the component the Settings tab shows', () => {
    assert.equal(typeof Component, 'function')
    assert.equal(angular.components.filter(c => c.cls === Component).length, 1)
})

test('keeps the injected ConfigService for the template, and the defaults for the placeholders', () => {
    const page = new Component(config)
    assert.equal(page.config, config)
    assert.equal(page.defaultUploadDir, '~/.cache/tabby-drop-n-paste')
    assert.equal(page.defaultCleanupDays, '7')
})

describe('Settings page in Tabby\'s Settings', () => {
    test('opening the page: title, then Pasted files go to, Dropped files go to, Upload folder on the server, Delete uploads after … days', () => {
        assert.match(template, /<h3>Drop &amp; Paste<\/h3>/)
        assert.equal(rows.length, 4)
        assert.deepEqual(rows.map(titleOf), ['Pasted files go to', 'Dropped files go to', 'Upload folder on the server', 'Delete uploads after'])
        assert.match(pasteRow, /<select\b/)
        assert.match(dropRow, /<select\b/)
        assert.match(tag('input', uploadRow), /type="text"/)
        assert.match(tag('input', cleanupRow), /type="number"/)
        assert.match(cleanupRow, /<input\b[^>]*>\s*<span>days<\/span>/, 'the number field is followed by the word "days"')
    })

    test('no label, explanation or hint says "host"', () => {
        assert.doesNotMatch(textOf(template), /\bhost\b/i)
        assert.match(textOf(template), /\bserver\b/)
    })

    test('explanations under the fields: the upload folder, and what the cleanup deletes', () => {
        const upload = descriptionOf(uploadRow)
        assert.match(upload, /each paste or drop .* gets its own subfolder/i)
        assert.match(upload, /~ is your home folder on the server/)
        assert.match(upload, /other relative paths start from the folder you log in to/)
        const cleanup = descriptionOf(cleanupRow)
        assert.match(cleanup, /only the subfolders the plugin made in the upload folder are deleted/i)
        assert.match(cleanup, /never files copied into a terminal's current folder/)
    })

    test('every field saves on change', () => {
        for (const row of [pasteRow, dropRow, cleanupRow]) { assert.match(row, /\(ngModelChange\)="config\.save\(\)"/, titleOf(row)) }
        assert.match(tag('input', uploadRow), /\(ngModelChange\)="setUploadPath\(\$event, uploadPathInput\)"/)
    })
})

describe('Destination of pasted files', () => {
    test('a dropdown bound to pasteTarget, offering Upload folder and Terminal\'s current folder', () => {
        assert.match(tag('select', pasteRow), /\[\(ngModel\)\]="config\.store\.dropNPaste\.pasteTarget"/)
        assert.deepEqual(optionsOf(pasteRow), [['upload-folder', 'Upload folder'], ['terminal-folder', 'Terminal\'s current folder']])
    })
})

describe('Destination of dropped files', () => {
    test('a dropdown bound to dropTarget, offering Upload folder, Terminal\'s current folder and Off', () => {
        assert.match(tag('select', dropRow), /\[\(ngModel\)\]="config\.store\.dropNPaste\.dropTarget"/)
        assert.deepEqual(optionsOf(dropRow), [['upload-folder', 'Upload folder'], ['terminal-folder', 'Terminal\'s current folder'], ['off', 'Off']])
    })
})

describe('Shell setup hint', () => {
    afterEach(() => { config.store.dropNPaste.pasteTarget = 'upload-folder'; config.store.dropNPaste.dropTarget = 'upload-folder' })

    test('sits under the dropdowns, shown only while showShellHint', () => {
        assert.ok(hintBlock, 'no hint block')
        assert.match(/^<div[^>]*>/.exec(hintBlock)![0], /\*ngIf="showShellHint"/)
        const at = template.indexOf(hintBlock)
        assert.ok(template.indexOf(dropRow) < at && at < template.indexOf(uploadRow))
    })

    test('hint appears when either dropdown is set to the terminal\'s current folder, and is hidden otherwise', () => {
        const page = new Component(config)
        const set = (pasteTarget: string, dropTarget: string) => { config.store.dropNPaste.pasteTarget = pasteTarget; config.store.dropNPaste.dropTarget = dropTarget; return page.showShellHint }
        assert.equal(set('upload-folder', 'upload-folder'), false)
        assert.equal(set('upload-folder', 'terminal-folder'), true, 'Dropped files go to the terminal\'s current folder')
        assert.equal(set('terminal-folder', 'upload-folder'), true, 'Pasted files go to the terminal\'s current folder')
        assert.equal(set('terminal-folder', 'off'), true)
        assert.equal(set('upload-folder', 'off'), false, 'Upload folder and Off: no hint')
    })

    test('gives the bash line for ~/.bashrc and the zsh line for ~/.zshrc, says they work in tmux, and says files go to the upload folder while the folder is unknown', () => {
        assert.match(hintBlock, /bash, in ~\/\.bashrc:<\/span> <code>\{\{ bashLine \}\}<\/code>/)
        assert.match(hintBlock, /zsh, in ~\/\.zshrc:<\/span> <code>\{\{ zshLine \}\}<\/code>/)
        const text = textOf(hintBlock)
        assert.match(text, /the shell on the server must report its folder/)
        assert.match(text, /The lines work inside tmux too, with no tmux setting/)
        assert.match(text, /In tomux tabs they write nothing, and tomux gives the folder/)
        assert.match(text, /While the folder is unknown, files go to the upload folder/)
    })

    // The lines run for real, inside "tmux": a fake tmux answers `display` as the real one does,
    // with the pane and window flags, the control-mode flag and the terminal tmux draws on, here the
    // shell's fd 3. Each report names the server first: $USER and the machine's name.
    describe('the shell lines, run inside tmux', () => {
        const page = new Component(config)
        const shells = [
            { name: 'bash', line: () => page.bashLine, argv: ['bash', '--norc', '--noprofile', '-c'] },
            { name: 'zsh', line: () => page.zshLine, argv: ['zsh', '-f', '-c'] },
        ]
        for (const shell of shells) {
            const skip = spawnSync(shell.argv[0], ['-c', 'true']).status !== 0 && `${shell.name} is not installed`
            /** Runs the line, then `cd <dir>; (exit 3); <hook>; echo $?` in a pane whose `tmux display` prints `answer`. */
            const run = (answer: string, dir: string) => {
                const hook = shell.name === 'bash' ? 'eval "$PROMPT_COMMAND"' : 'for f in $precmd_functions; do $f; done'
                return runInFakeTmux(shell.argv, `eval "$LINE"\ncd "$DIR"; (exit 3); ${hook}; echo $?`, answer, { LINE: shell.line(), DIR: dir })
            }

            test(`${shell.name}: the pane on screen reports the server's name and its folder to the terminal tmux draws on, and the exit status is kept`, { skip }, () => {
                const dir = tempDir()
                const r = run('110/dev/fd/3', dir)
                assert.equal(r.terminal, `\x1b]1337;RemoteHost=${process.env.USER ?? ''}@${os.hostname()}\x07\x1b]1337;CurrentDir=${dir}\x07`)
                assert.equal(r.args, 'display -p -t %7 #{pane_active}#{window_active}#{client_control_mode}#{client_tty}', 'asks about its own pane')
                assert.equal(r.out, '3\n', 'the prompt still sees the last command\'s exit status')
                assert.equal(r.err, '')
            })

            test(`${shell.name}: a pane in the background, a window in the background or a detached session reports nothing`, { skip }, () => {
                for (const answer of ['010/dev/fd/3', '100/dev/fd/3', '000/dev/fd/3', '110', '']) {
                    const r = run(answer, tempDir())
                    assert.equal(r.terminal, '', JSON.stringify(answer))
                    assert.equal(r.out, '3\n')
                    assert.equal(r.err, '')
                }
            })

            test(`${shell.name}: in tmux's control mode (tomux) nothing is written, even for the pane on screen`, { skip }, () => {
                const r = run('111/dev/fd/3', tempDir())
                assert.equal(r.terminal, '')
                assert.equal(r.out, '3\n')
                assert.equal(r.err, '')
            })

            test(`${shell.name}: a tmux too old to know the control-mode flag writes nothing`, { skip }, () => {
                const r = run('11/dev/fd/3', tempDir())
                assert.equal(r.terminal, '')
                assert.equal(r.out, '3\n')
                assert.equal(r.err, '')
            })
        }

        test('bash: the line keeps the PROMPT_COMMAND already set, and adds itself once however often ~/.bashrc is read', () => {
            const r = spawnSync('bash', ['--norc', '--noprofile', '-c', 'PROMPT_COMMAND="history -a"; eval "$LINE"; eval "$LINE"; echo "$PROMPT_COMMAND"; export PROMPT_COMMAND; bash --norc --noprofile -c \'eval "$LINE"; echo "$PROMPT_COMMAND"\''], { env: { ...process.env, LINE: page.bashLine } })
            assert.equal(r.stdout.toString(), '_tabby_cwd; history -a\n_tabby_cwd; history -a\n', 'read twice, then by a nested bash that inherits PROMPT_COMMAND')
        })

        test('zsh: the line adds its hook once however often ~/.zshrc is read', { skip: spawnSync('zsh', ['-c', 'true']).status !== 0 && 'zsh is not installed' }, () => {
            const r = spawnSync('zsh', ['-f', '-c', 'eval "$LINE"; eval "$LINE"; print -r -- "${precmd_functions[*]}"'], { env: { ...process.env, LINE: page.zshLine } })
            assert.equal(r.stdout.toString(), '_tabby_cwd\n')
        })

        for (const shell of shells) {
            test(`${shell.name}: with set -u, outside or inside tmux, the line prints no error`, { skip: spawnSync(shell.argv[0], ['-c', 'true']).status !== 0 && `${shell.name} is not installed` }, () => {
                const hook = shell.name === 'bash' ? 'eval "$PROMPT_COMMAND"' : 'for f in $precmd_functions; do $f; done'
                const env: NodeJS.ProcessEnv = { ...process.env, LINE: shell.line() }
                delete env.TMUX; delete env.TMUX_PANE; delete env.PROMPT_COMMAND
                const outside = spawnSync(shell.argv[0], [...shell.argv.slice(1), `set -u; eval "$LINE"; (exit 3); ${hook}; echo $?`], { env })
                assert.equal(outside.stderr.toString(), '')
                assert.equal(outside.stdout.toString(), '3\n')
                const inside = spawnSync(shell.argv[0], [...shell.argv.slice(1), `set -u; eval "$LINE"; TMUX=x; ${hook}; echo $?`], { env: { ...env, PATH: fakeTmux('11') + path.delimiter + process.env.PATH } })
                assert.equal(inside.stderr.toString(), '', 'TMUX set, TMUX_PANE not')
            })
        }
    })
})

describe('Shell setup hint links to the setup guide', () => {
    test('the hint keeps its bash and zsh lines and links to the guide, which opens in the system browser', () => {
        const link = /<a\b[^>]*>([^<]*)<\/a>/.exec(hintBlock)
        assert.ok(link, 'the hint has a link')
        assert.equal(link[1].trim(), 'Setup guide: other shells, tmux and troubleshooting')
        assert.match(link[0], /\(click\)="openSetupGuide\(\); \$event\.preventDefault\(\)"/)
        assert.doesNotMatch(link[0], /target=/, 'never opened inside Tabby')
        assert.match(hintBlock, /\{\{ bashLine \}\}/)
        assert.match(hintBlock, /\{\{ zshLine \}\}/)
        const opened: string[] = []
        const page = new Component(config, { openExternal: url => { opened.push(url) } })
        page.openSetupGuide()
        assert.deepEqual(opened, ['https://github.com/dmarcelino/tabby-drop-n-paste/blob/main/docs/terminal-folder-setup.md'])
        assert.equal(page.setupGuideUrl, opened[0])
    })
})

describe('Upload folder on the server', () => {
    test('a text field bound to the config, saved on every change, with the default as placeholder', () => {
        const input = tag('input', uploadRow)
        assert.match(input, /\[placeholder\]="defaultUploadDir"/)
        assert.doesNotMatch(input, /\bvalue=/, 'the default is only a placeholder, never a value')
        assert.match(input, /\[ngModel\]="config\.store\.dropNPaste\.uploadPath"/)
        assert.match(input, /#uploadPathInput\b/)
    })

    test('an upload path of only spaces is saved as empty and clears the field, so the default placeholder shows again', () => {
        const page = new Component(config)
        config.store.dropNPaste.uploadPath = '/scratch/me/uploads'
        const field = { value: '   ' }
        const saves = config.saves
        page.setUploadPath('   ', field)
        assert.equal(config.store.dropNPaste.uploadPath, '')
        assert.equal(field.value, '', 'the spaces are gone, so the placeholder shows')
        assert.equal(config.saves, saves + 1)
        // Anything else is kept exactly as typed, spaces included.
        const typed = { value: '/data/my uploads ' }
        page.setUploadPath('/data/my uploads ', typed)
        assert.equal(config.store.dropNPaste.uploadPath, '/data/my uploads ')
        assert.equal(typed.value, '/data/my uploads ')
        assert.equal(config.saves, saves + 2)
        config.store.dropNPaste.uploadPath = ''
    })

    test('the field fills its row, so the whole default path shows in the placeholder', () => {
        assert.match(tag('input', uploadRow), /class="form-control upload-path"/)
        assert.match(styles.join('\n'), /\.upload-path\s*\{[^}]*flex:\s*1 1 auto/)
    })
})

describe('Cleanup age setting', () => {
    test('a whole-number field from 0 to 365, bound to cleanupDays, empty by default with 7 as placeholder', () => {
        const input = tag('input', cleanupRow)
        assert.match(input, /type="number"/)
        assert.match(input, /min="0"/)
        assert.match(input, /max="365"/)
        assert.match(input, /step="1"/)
        assert.match(input, /\[placeholder\]="defaultCleanupDays"/)
        assert.doesNotMatch(input, /\bvalue=/, 'the default is only a placeholder, never a value')
        assert.match(input, /\[\(ngModel\)\]="config\.store\.dropNPaste\.cleanupDays"/)
        assert.equal(config.store.dropNPaste.cleanupDays, null, 'the stored default leaves the field empty')
    })

    test('the explanation says 0 keeps uploads forever', () => {
        assert.match(descriptionOf(cleanupRow), /0 keeps them forever/)
    })
})
