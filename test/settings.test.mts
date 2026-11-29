// currentSettings(): what the rest of the plugin reads of the `dropNPaste` config.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'

const { plugin } = loadPlugin()
const { currentSettings, useConfig, DEFAULT_UPLOAD_DIR } = plugin

afterEach(() => useConfig(null))

const withStore = (dropNPaste: unknown) => useConfig({ store: { dropNPaste } as never })

const DEFAULTS = { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: 7 }

test('no config: the defaults', () => {
    useConfig(null)
    assert.deepEqual(currentSettings(), DEFAULTS)
})

test('the default upload directory is the one on the host', () => {
    assert.equal(DEFAULT_UPLOAD_DIR, '~/.cache/tabby-drop-n-paste')
})

test('a config without the dropNPaste key: the defaults', () => {
    useConfig({ store: {} })
    assert.deepEqual(currentSettings(), DEFAULTS)
    useConfig({ store: null })
    assert.deepEqual(currentSettings(), DEFAULTS)
})

test('the stored defaults (cleanupDays null): the defaults', () => {
    withStore({ uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null })
    assert.deepEqual(currentSettings(), DEFAULTS)
})

test('the upload path is trimmed', () => {
    withStore({ uploadPath: '  /x  ' })
    assert.equal(currentSettings().uploadPath, '/x')
})

test('an upload path of only spaces is no upload path', () => {
    withStore({ uploadPath: '   ' })
    assert.equal(currentSettings().uploadPath, '')
})

test('a non-string upload path is no upload path', () => {
    for (const uploadPath of [null, 42, {}, ['/x'], true]) {
        withStore({ uploadPath })
        assert.equal(currentSettings().uploadPath, '', JSON.stringify(uploadPath))
    }
})

test('the paste target is the stored one when known', () => {
    for (const pasteTarget of ['upload-folder', 'terminal-folder']) {
        withStore({ pasteTarget })
        assert.equal(currentSettings().pasteTarget, pasteTarget)
    }
})

test('the drop target is the stored one when known, Off included', () => {
    for (const dropTarget of ['upload-folder', 'terminal-folder', 'off']) {
        withStore({ dropTarget })
        assert.equal(currentSettings().dropTarget, dropTarget)
    }
})

test('unknown target values fall back to the upload folder', () => {
    for (const value of [undefined, null, '', 'Terminal-Folder', 'cwd', 42, true, {}]) {
        withStore({ pasteTarget: value, dropTarget: value })
        assert.equal(currentSettings().pasteTarget, 'upload-folder', JSON.stringify(value))
        assert.equal(currentSettings().dropTarget, 'upload-folder', JSON.stringify(value))
    }
})

test('Off is not a paste target: it is ignored', () => {
    withStore({ pasteTarget: 'off' })
    assert.equal(currentSettings().pasteTarget, 'upload-folder')
})

test('cleanup days: out of range counts as 0 or 365, a fraction is rounded up, not a number is 7', () => {
    const cases: [unknown, number][] = [
        [null, 7], [undefined, 7], ['', 7], ['  ', 7],
        ['30', 30], [' 30 ', 30], [30, 30], [0, 0], ['0', 0], [1, 1], [365, 365],
        [-3, 0], ['-3', 0], [1000, 365], ['1000', 365], [366, 365], [400, 365],
        [2.5, 3], ['2.5', 3], [0.2, 1], [364.1, 365], [-0.5, 0],
        ['abc', 7], ['3e1', 7], ['0x1f', 7], [NaN, 7], [Infinity, 7], [true, 7], [{}, 7], [[30], 7],
    ]
    for (const [cleanupDays, expected] of cases) {
        withStore({ cleanupDays })
        assert.equal(currentSettings().cleanupDays, expected, JSON.stringify(cleanupDays))
    }
})

test('a leftover dragAndDrop key changes nothing', () => {
    for (const dragAndDrop of [false, true]) {
        withStore({ dragAndDrop })
        assert.deepEqual(currentSettings(), DEFAULTS)
    }
})

test('reads the config on every call, so changes apply at once', () => {
    const store = { dropNPaste: { uploadPath: '/a', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null as unknown } }
    useConfig({ store })
    assert.equal(currentSettings().uploadPath, '/a')
    store.dropNPaste.uploadPath = '/b'
    store.dropNPaste.pasteTarget = 'terminal-folder'
    store.dropNPaste.dropTarget = 'off'
    store.dropNPaste.cleanupDays = '30'
    assert.deepEqual(currentSettings(), { uploadPath: '/b', pasteTarget: 'terminal-folder', dropTarget: 'off', cleanupDays: 30 })
})
