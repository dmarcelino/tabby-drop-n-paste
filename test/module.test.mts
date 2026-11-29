import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadPlugin, type NgProvider } from './helpers/load-plugin.mts'
import { createRequire } from 'node:module'
import { FakeClipboard, FakeTab } from './helpers/fakes.mts'

const { plugin, ngConfig, tabbyTerminal, logFile, root, requested, electron, createDecorator, config } = loadPlugin()
const requestedAtLoad = [...requested]
const stub = createRequire(import.meta.url)
const tabbyCore = stub('./helpers/stubs/tabby-core.cts') as { ConfigProvider: new () => unknown, ConfigService: new () => unknown, default: unknown }
const tabbySettings = stub('./helpers/stubs/tabby-settings.cts') as { SettingsTabProvider: new () => unknown }
const angularCommon = stub('./helpers/stubs/angular-common.cts') as { CommonModule: unknown }
const angularForms = stub('./helpers/stubs/angular-forms.cts') as { FormsModule: unknown }
const providersOf = (token: unknown): NgProvider[] => ngConfig.providers.filter(p => p.provide === token)

test('exports stay stable', () => {
    assert.deepEqual(Object.keys(plugin).sort(), [
        'DEFAULT_UPLOAD_DIR', 'DropNPasteMiddleware', 'LimitError', 'REMOTE_SH', 'TMUX_FOLDER_SH', 'blobName', 'cachedSshLookup', 'clipboardFilePaths', 'collectItems',
        'currentSettings', 'default', 'droppedItems', 'findLocalSsh', 'folderFor', 'parseSshCommand', 'pasteItems', 'preparePaste', 'remoteCommand', 'resolveTransport',
        'tmuxFolder', 'tokenizeCommandLine', 'uploadViaSystemSsh', 'useConfig',
    ])
    assert.equal(typeof plugin.default, 'function')
})

test('registers one TerminalDecorator, one ConfigProvider and one SettingsTabProvider, all multi', () => {
    assert.equal(ngConfig.providers.length, 3)
    for (const token of [tabbyTerminal.TerminalDecorator, tabbyCore.ConfigProvider, tabbySettings.SettingsTabProvider]) {
        const found = providersOf(token)
        assert.equal(found.length, 1)
        assert.equal(found[0].multi, true)
    }
})

test('the decorator factory is given ConfigService and hands it to the settings', () => {
    const [provider] = providersOf(tabbyTerminal.TerminalDecorator)
    assert.deepEqual(provider.deps, [tabbyCore.ConfigService])
    const injected = { store: { dropNPaste: { uploadPath: '/from/angular', pasteTarget: 'terminal-folder', dropTarget: 'off', cleanupDays: 30 } } }
    try {
        assert.ok(provider.useFactory!(injected) instanceof tabbyTerminal.TerminalDecorator)
        assert.deepEqual(plugin.currentSettings(), { uploadPath: '/from/angular', pasteTarget: 'terminal-folder', dropTarget: 'off', cleanupDays: 30 })
    } finally { createDecorator() } // back to the shared test config
    assert.deepEqual(plugin.currentSettings(), { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: 7 })
})

test('config defaults: no upload path, pastes and drops to the upload folder, no cleanup age (7 days applies)', () => {
    const [provider] = providersOf(tabbyCore.ConfigProvider)
    const instance = new provider.useClass!() as { defaults: unknown }
    assert.ok(instance instanceof tabbyCore.ConfigProvider)
    assert.deepEqual(instance.defaults, { dropNPaste: { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null } })
})

test('the Settings sidebar entry is "Drop & Paste" and shows the settings component', () => {
    const [provider] = providersOf(tabbySettings.SettingsTabProvider)
    const tab = new provider.useClass!() as { id: string, title: string, icon: string, getComponentType: () => unknown }
    assert.ok(tab instanceof tabbySettings.SettingsTabProvider)
    assert.deepEqual([tab.id, tab.title, tab.icon], ['drop-n-paste', 'Drop & Paste', 'upload'])
    assert.deepEqual(ngConfig.declarations, [tab.getComponentType()])
})

test('the module imports CommonModule, FormsModule and Tabby\'s core module (for <toggle>)', () => {
    assert.deepEqual(ngConfig.imports, [angularCommon.CommonModule, angularForms.FormsModule, tabbyCore.default])
})

test('the default upload directory is the one REMOTE_SH falls back to', () => {
    assert.ok(plugin.DEFAULT_UPLOAD_DIR.startsWith('~/'))
    assert.ok(plugin.REMOTE_SH.includes(`d="\${4:-$HOME/${plugin.DEFAULT_UPLOAD_DIR.slice(2)}}"`))
})

test('a fresh config gives the defaults', () => {
    assert.deepEqual(config.store.dropNPaste, { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null })
})

test('logs the version from package.json on load, in the home directory', () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const log = fs.readFileSync(logFile, 'utf8')
    assert.match(log, new RegExp(`loaded v${version.replace(/\./g, '\\.')} on `))
})

test('rotates the log once it grows past 200 KB', () => {
    fs.writeFileSync(logFile, 'x'.repeat(200 * 1024 + 1))
    plugin.collectItems(null) // logs "no electron clipboard available"
    assert.equal(fs.statSync(logFile + '.old').size, 200 * 1024 + 1)
    assert.match(fs.readFileSync(logFile, 'utf8'), /no electron clipboard available\n$/)
})

test('takes Angular and Tabby modules from Tabby at load, but not electron', () => {
    assert.deepEqual([...requestedAtLoad].sort(), ['@angular/common', '@angular/core', '@angular/forms', 'tabby-core', 'tabby-settings', 'tabby-terminal'])
})

test('loads electron only when a paste reads the clipboard', async () => {
    electron.clipboard = new FakeClipboard({ text: 'hi' })
    const tab = new FakeTab()
    createDecorator().hookPaste(tab)
    await tab.paste()
    assert.ok(requested.includes('electron'))
})

test('the bundle requires host modules instead of inlining them', () => {
    const bundle = fs.readFileSync(path.join(root, 'dist', 'index.js'), 'utf8')
    for (const m of ['@angular/core', '@angular/common', '@angular/forms', 'tabby-core', 'tabby-settings', 'tabby-terminal', 'electron']) {
        assert.ok(bundle.includes(`require("${m}")`), `require("${m}") missing`)
    }
    assert.doesNotMatch(bundle, /node_modules[\\/](@angular|@ng-bootstrap|rxjs|tabby-|electron|@electron)/)
})

test('bundles node-tar instead of requiring it at runtime', () => {
    const bundle = fs.readFileSync(path.join(root, 'dist', 'index.js'), 'utf8')
    assert.doesNotMatch(bundle, /require\("(tar|minipass|minizlib|chownr|yallist|@isaacs\/fs-minipass)"\)/)
    assert.ok(bundle.length < 1024 * 1024, `dist/index.js is ${bundle.length} bytes`)
})

test('ships the licence texts of the bundled third-party packages', () => {
    const text = fs.readFileSync(path.join(root, 'dist', 'THIRD-PARTY-LICENSES.txt'), 'utf8')
    assert.match(text, /^tar \d+\.\d+\.\d+ \(BlueOak-1\.0\.0\)$/m)
    assert.match(text, /Blue Oak Model License/)
    for (const name of ['minipass', 'minizlib', 'chownr', 'yallist', '@isaacs/fs-minipass']) {
        assert.match(text, new RegExp(`^${name.replace('/', '\\/')} \\d`, 'm'), `${name} missing`)
    }
    const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32' }))
    assert.ok(pack.files.some((f: { path: string }) => f.path === 'dist/THIRD-PARTY-LICENSES.txt'), 'not in the npm package')
})
