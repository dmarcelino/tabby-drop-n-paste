import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeClipboard, FakeTab } from './helpers/fakes.mts'

const { plugin, ngConfig, tabbyTerminal, logFile, root, requested, electron, createDecorator } = loadPlugin()
const requestedAtLoad = [...requested]

test('exports stay stable', () => {
    assert.deepEqual(Object.keys(plugin).sort(), [
        'DropNPasteMiddleware', 'LimitError', 'REMOTE_SH', 'blobName', 'clipboardFilePaths', 'collectItems', 'default', 'droppedItems',
        'findLocalSsh', 'parseSshCommand', 'pasteItems', 'preparePaste', 'resolveTransport', 'tokenizeCommandLine',
        'uploadViaSystemSsh',
    ])
    assert.equal(typeof plugin.default, 'function')
})

test('registers exactly one TerminalDecorator (multi provider)', () => {
    assert.equal(ngConfig.providers.length, 1)
    const [provider] = ngConfig.providers
    assert.equal(provider.provide, tabbyTerminal.TerminalDecorator)
    assert.equal(provider.multi, true)
    assert.ok(provider.useFactory() instanceof tabbyTerminal.TerminalDecorator)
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

test('takes @angular/core and tabby-terminal from Tabby at load, but not electron', () => {
    assert.deepEqual(requestedAtLoad, ['@angular/core', 'tabby-terminal'])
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
    for (const m of ['@angular/core', 'tabby-terminal', 'electron']) {
        assert.ok(bundle.includes(`require("${m}")`), `require("${m}") missing`)
    }
    assert.doesNotMatch(bundle, /node_modules[\\/](@angular|rxjs|tabby-)/)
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
    const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
    assert.ok(pack.files.some((f: { path: string }) => f.path === 'dist/THIRD-PARTY-LICENSES.txt'), 'not in the npm package')
})
