// The Settings page component, checked without an Angular runtime: its template and its class.
import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { loadPlugin, type FakeConfig } from './helpers/load-plugin.mts'
import { tempDir } from './helpers/fakes.mts'

const { ngConfig, config } = loadPlugin()
const angular = createRequire(import.meta.url)('./helpers/stubs/angular-core.cts') as { components: { cls: unknown, config: { template: string, styles?: string[] } }[] }

type SettingsComponent = new (config: FakeConfig, platform?: { openExternal: (url: string) => void }) => {
    config: FakeConfig
    wikiUrl: string
    openWiki: () => void
    defaultUploadDir: string
    defaultCleanupDays: string
    bashLine: string
    zshLine: string
    showShellHint: boolean
    setUploadPath: (value: string, input?: { value: string }) => void
}
const Component = ngConfig.declarations![0] as SettingsComponent
const { template, styles = [] } = angular.components.find(c => c.cls === Component)!.config

/** The .form-line rows of the page, in order, each from its opening tag. */
const rows = template.split(/(?=<div class="form-line[" ])/).slice(1)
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

const [uploadRow, pasteRow, dropRow, cleanupRow] = rows

// Tabby's wiki page "Shell working directory reporting", verbatim.
const WIKI_URL = 'https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting'
const WIKI_BASH = String.raw`export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'`
const WIKI_ZSH = String.raw`precmd () { echo -n "\x1b]1337;CurrentDir=$(pwd)\x07" }`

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
    test('opening the page: title, then Upload folder on the server, Pasted files go to, Dropped files go to, Delete uploads after … days', () => {
        assert.match(template, /<h3>Drop &amp; Paste<\/h3>/)
        assert.equal(rows.length, 4)
        assert.deepEqual(rows.map(titleOf), ['Upload folder on the server', 'Pasted files go to', 'Dropped files go to', 'Delete uploads after'])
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
        assert.ok(template.indexOf('<select\n        class="form-control drop-target"') < at && at < template.indexOf(cleanupRow), 'between Dropped files go to and Delete uploads after')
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

    test('gives Tabby\'s bash line for ~/.bash_profile and zsh line for ~/.zshrc, then says Already have it? Nothing to do.', () => {
        assert.match(hintBlock, /bash, in ~\/\.bash_profile:<\/span> <code>\{\{ bashLine \}\}<\/code>/)
        assert.match(hintBlock, /zsh, in ~\/\.zshrc:<\/span> <code>\{\{ zshLine \}\}<\/code>/)
        assert.match(hintBlock, /<strong>Already have it\? Nothing to do\.<\/strong>/)
        const text = textOf(hintBlock)
        assert.match(text, /^For files to go to the terminal's current folder, the shell on the server must report its folder, with the line from Tabby's wiki for that shell: bash/)
        assert.ok(text.indexOf('zshLine') < text.indexOf('Already have it? Nothing to do.'), 'the sentence comes after the lines')
    })

    test('the lines are those of Tabby\'s wiki, character for character', () => {
        const page = new Component(config)
        assert.equal(page.bashLine, WIKI_BASH)
        assert.equal(page.zshLine, WIKI_ZSH)
    })

    test('the hint mentions neither tmux nor tomux', () => {
        assert.doesNotMatch(hintBlock, /tmux|tomux/i)
    })

    test('the lines report the folder before each prompt', { skip: process.platform === 'win32' && 'the lines run on the server; Git Bash rewrites Windows paths' }, () => {
        const dir = tempDir()
        const bash = spawnSync('bash', ['--norc', '--noprofile', '-c', 'PS1="$ "; eval "$LINE"; cd "$DIR"; printf %s "${PS1@P}"'], { env: { ...process.env, LINE: WIKI_BASH, DIR: dir } })
        if (bash.status === 0) {
            // Some bash versions keep \[ \] as the \x01 \x02 markers in ${PS1@P}, others drop them.
            assert.equal(bash.stdout.toString().replace(/[\x01\x02]/g, ''), `$ \x1b]1337;CurrentDir=${dir}\x07`, 'bash: the prompt holds the report')
        } else {
            assert.match(bash.stderr.toString(), /bad substitution/, 'only a bash older than 4.4 cannot expand the prompt')
        }
        const zsh = spawnSync('zsh', ['-f', '-c', 'eval "$LINE"; cd "$DIR"; precmd'], { env: { ...process.env, LINE: WIKI_ZSH, DIR: dir } })
        if (zsh.error === undefined) { assert.equal(zsh.stdout.toString(), `\x1b]1337;CurrentDir=${dir}\x07`, 'zsh') }
    })
})

describe('Shell setup hint shows Tabby\'s wiki lines', () => {
    test('the hint ends with a link to Tabby\'s wiki page, which opens in the system browser', () => {
        const link = /<a\b[^>]*>([^<]*)<\/a>\s*<\/div>$/.exec(hintBlock)
        assert.ok(link, 'the hint ends with a link')
        assert.equal(link[1].trim(), 'Tabby wiki: Shell working directory reporting')
        assert.match(link[0], /\(click\)="openWiki\(\); \$event\.preventDefault\(\)"/)
        assert.doesNotMatch(link[0], /target=/, 'never opened inside Tabby')
        const opened: string[] = []
        const page = new Component(config, { openExternal: url => { opened.push(url) } })
        page.openWiki()
        assert.deepEqual(opened, [WIKI_URL])
        assert.equal(page.wikiUrl, WIKI_URL)
    })

    test('the hint links nowhere else', () => {
        assert.equal([...hintBlock.matchAll(/<a\b/g)].length, 1)
        assert.doesNotMatch(template, /terminal-folder-setup|setupGuide/)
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

    test('long paths: the row is stacked, title and explanation first, then the field across the whole page', () => {
        assert.match(/^<div[^>]*>/.exec(uploadRow)![0], /class="form-line form-line-stacked"/)
        for (const row of [pasteRow, dropRow, cleanupRow]) { assert.match(row, /^<div class="form-line">/, titleOf(row)) }
        assert.ok(uploadRow.indexOf('<div class="header">') < uploadRow.indexOf('<input'), 'the field comes after the header')
        assert.match(tag('input', uploadRow), /class="form-control upload-path"/)
        const css = styles.join('\n')
        assert.match(css, /\.form-line-stacked\s*\{[^}]*flex-direction:\s*column/)
        assert.match(css, /\.form-line-stacked\s*\{[^}]*align-items:\s*stretch/)
        assert.match(css, /\.upload-path\s*\{[^}]*width:\s*100%/)
        assert.match(css, /\.upload-path\s*\{[^}]*margin-left:\s*0/)
        assert.doesNotMatch(css, /\.upload-path\s*\{[^}]*flex:/, 'no flex growth: in a column it would stretch the field\'s height')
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
