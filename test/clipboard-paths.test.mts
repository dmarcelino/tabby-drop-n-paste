import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeClipboard } from './helpers/fakes.mts'

const { clipboardFilePaths } = loadPlugin().plugin
// fileURLToPath() follows the OS the tests run on: Windows refuses file:///tmp/… (no drive letter).
// The plugin only parses these formats on macOS and Linux, where they come from.
const posixUrls = process.platform === 'win32' && 'file URLs without a drive letter are not paths on Windows'
const neverCalled = { winFileDropList: (): string[] => { throw new Error('must not be called') } }

describe('clipboardFilePaths on macOS', () => {
    test('reads every file from NSFilenamesPboardType and decodes XML entities', () => {
        const cb = FakeClipboard.withFiles(['/Users/me/a & b.png', '/Users/me/<odd> "name".jpg'])
        assert.deepEqual(clipboardFilePaths(cb, 'darwin'), ['/Users/me/a & b.png', '/Users/me/<odd> "name".jpg'])
    })

    test('falls back to public.file-url, decoding percent-escapes', { skip: posixUrls }, () => {
        const cb = new FakeClipboard({ formats: { 'public.file-url': 'file:///Users/me/My%20Shot.png' } })
        assert.deepEqual(clipboardFilePaths(cb, 'darwin'), ['/Users/me/My Shot.png'])
    })

    test('returns nothing when no file formats are present', () => {
        assert.deepEqual(clipboardFilePaths(new FakeClipboard({ text: 'hello' }), 'darwin'), [])
    })

    test('removes duplicate paths', () => {
        const cb = FakeClipboard.withFiles(['/tmp/a.png', '/tmp/a.png', '/tmp/b.png'])
        assert.deepEqual(clipboardFilePaths(cb, 'darwin'), ['/tmp/a.png', '/tmp/b.png'])
    })
})

describe('clipboardFilePaths on Linux', { skip: posixUrls }, () => {
    test('reads text/uri-list: CRLF lines, comments and non-file URIs ignored', () => {
        const cb = new FakeClipboard({ formats: { 'text/uri-list': '# copied\r\nfile:///tmp/a.png\r\nhttps://example.com/x.png\r\nfile:///tmp/b%20c.png\r\n' } })
        assert.deepEqual(clipboardFilePaths(cb, 'linux'), ['/tmp/a.png', '/tmp/b c.png'])
    })

    test('falls back to x-special/gnome-copied-files (leading "copy" line ignored)', () => {
        const cb = new FakeClipboard({ formats: { 'x-special/gnome-copied-files': 'copy\nfile:///home/me/shot.png' } })
        assert.deepEqual(clipboardFilePaths(cb, 'linux'), ['/home/me/shot.png'])
    })

    test('prefers text/uri-list over gnome-copied-files', () => {
        const cb = new FakeClipboard({ formats: { 'text/uri-list': 'file:///tmp/first.png', 'x-special/gnome-copied-files': 'copy\nfile:///tmp/second.png' } })
        assert.deepEqual(clipboardFilePaths(cb, 'linux'), ['/tmp/first.png'])
    })
})

describe('clipboardFilePaths on Windows', () => {
    const fileNameW = (p: string) => new FakeClipboard({ formats: { FileNameW: Buffer.from(p + '\0garbage', 'ucs2') } })

    test('reads the first file from FileNameW (UCS-2, NUL-terminated)', () => {
        assert.deepEqual(clipboardFilePaths(fileNameW('C:\\shots\\a.png'), 'win32', { winFileDropList: () => ['C:\\shots\\a.png'] }), ['C:\\shots\\a.png'])
    })

    test('uses the PowerShell file drop list when several files are copied', () => {
        const all = ['C:\\shots\\a.png', 'C:\\shots\\b.png']
        assert.deepEqual(clipboardFilePaths(fileNameW(all[0]), 'win32', { winFileDropList: () => all }), all)
    })

    test('keeps the first file when PowerShell fails', () => {
        const deps = { winFileDropList: (): string[] => { throw new Error('powershell missing') } }
        assert.deepEqual(clipboardFilePaths(fileNameW('C:\\a.png'), 'win32', deps), ['C:\\a.png'])
    })

    test('does not start PowerShell when FileNameW is absent', () => {
        assert.deepEqual(clipboardFilePaths(new FakeClipboard(), 'win32', neverCalled), [])
    })
})

test('a clipboard that throws on every read yields no paths', () => {
    const cb = new FakeClipboard({ throws: true })
    for (const platform of ['darwin', 'linux', 'win32']) {
        assert.deepEqual(clipboardFilePaths(cb, platform, neverCalled), [], platform)
    }
})
