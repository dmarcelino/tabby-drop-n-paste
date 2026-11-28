// currentSettings(): what the rest of the plugin reads of the `dropNPaste` config.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'

const { plugin } = loadPlugin()
const { currentSettings, useConfig, DEFAULT_UPLOAD_DIR } = plugin

afterEach(() => useConfig(null))

const withStore = (dropNPaste: unknown) => useConfig({ store: { dropNPaste } as never })

test('no config: the defaults', () => {
    useConfig(null)
    assert.deepEqual(currentSettings(), { uploadPath: '', dragAndDrop: true })
})

test('the default upload directory is the one on the host', () => {
    assert.equal(DEFAULT_UPLOAD_DIR, '~/.cache/tabby-drop-n-paste')
})

test('a config without the dropNPaste key: the defaults', () => {
    useConfig({ store: {} })
    assert.deepEqual(currentSettings(), { uploadPath: '', dragAndDrop: true })
    useConfig({ store: null })
    assert.deepEqual(currentSettings(), { uploadPath: '', dragAndDrop: true })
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

test('drag and drop is off only when exactly false', () => {
    withStore({ dragAndDrop: false })
    assert.equal(currentSettings().dragAndDrop, false)
    for (const dragAndDrop of [true, undefined, null, 0, '']) {
        withStore({ dragAndDrop })
        assert.equal(currentSettings().dragAndDrop, true, JSON.stringify(dragAndDrop))
    }
})

test('reads the config on every call, so changes apply at once', () => {
    const store = { dropNPaste: { uploadPath: '/a', dragAndDrop: true } }
    useConfig({ store })
    assert.equal(currentSettings().uploadPath, '/a')
    store.dropNPaste.uploadPath = '/b'
    store.dropNPaste.dragAndDrop = false
    assert.deepEqual(currentSettings(), { uploadPath: '/b', dragAndDrop: false })
})
