// Reading the local clipboard: copied image files, or pixels (screenshot / copied image).
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import { log } from './log'
import type { ClipItem, ClipboardLike } from './types'

export const MAX_FILE_BYTES = 50 * 1024 * 1024
export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'svg', 'ico'])

export function getClipboard (): ClipboardLike | null {
    try { return (require('electron') as { clipboard: ClipboardLike }).clipboard } catch { return null }
}

function decodeXml (s: string): string {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

function parseUriList (text: string): string[] {
    const out: string[] = []
    for (const line of String(text).split(/\r?\n/)) {
        const l = line.trim()
        if (!l.startsWith('file://')) { continue }
        try { out.push(fileURLToPath(l)) } catch { /* ignore */ }
    }
    return out
}

/** Windows only: every copied file via the built-in PowerShell (FileNameW holds just the first one). */
function winFileDropList (): string[] {
    const { execFileSync } = require('child_process') as typeof import('child_process')
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Clipboard]::GetFileDropList() | ForEach-Object { $_ }',
    ], { timeout: 4000, windowsHide: true, encoding: 'utf8' })
    return out.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
}

export interface ClipboardDeps { winFileDropList: () => string[] }

/** Paths of files currently copied in the OS file manager (empty if none). */
export function clipboardFilePaths (cb: ClipboardLike, platform: string = process.platform, deps: ClipboardDeps = { winFileDropList }): string[] {
    const read = <T>(fn: () => T): T | null => { try { return fn() } catch { return null } }
    let paths: string[] = []
    if (platform === 'win32') {
        const buf = read(() => cb.readBuffer('FileNameW'))
        if (buf && buf.length) {
            const p = Buffer.from(buf).toString('ucs2').replace(/\0.*$/s, '')
            if (p) {
                paths.push(p)
                try { const all = deps.winFileDropList(); if (all.length > 1) { paths = all } } catch { /* keep the first file */ }
            }
        }
    } else if (platform === 'darwin') {
        const plist = read(() => cb.read('NSFilenamesPboardType'))
        if (plist) {
            for (const m of plist.matchAll(/<string>([\s\S]*?)<\/string>/g)) { paths.push(decodeXml(m[1])) }
        }
        if (!paths.length) {
            const u = read(() => cb.read('public.file-url'))
            if (u) { paths = parseUriList(u) }
        }
    } else {
        for (const fmt of ['text/uri-list', 'x-special/gnome-copied-files']) {
            const t = read(() => Buffer.from(cb.readBuffer(fmt)).toString('utf8')) // renderer returns Uint8Array, not Buffer
            if (t) { paths = parseUriList(t) }
            if (paths.length) { break }
        }
    }
    return [...new Set(paths)]
}

function safeBase (file: string): string {
    const b = path.basename(file, path.extname(file)).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)
    return b || 'img'
}

/**
 * Image items to upload for the current clipboard, or [] when this is a normal (text) paste.
 * Each item: { base, ext, size?, load: () => Promise<Buffer> }  or { error } for unusable files.
 */
export function collectItems (cb: ClipboardLike | null, platform: string = process.platform, deps?: ClipboardDeps): ClipItem[] {
    if (!cb) { log('no electron clipboard available'); return [] }
    const files = clipboardFilePaths(cb, platform, deps)
    if (files.length) {
        const items: ClipItem[] = []
        for (const f of files) {
            const ext = path.extname(f).slice(1).toLowerCase()
            if (!IMAGE_EXTS.has(ext)) { continue }
            let st: fs.Stats
            try { st = fs.statSync(f) } catch { continue }
            if (!st.isFile()) { continue }
            if (st.size > MAX_FILE_BYTES) { items.push({ error: `${path.basename(f)} is larger than ${MAX_FILE_BYTES >> 20} MB` }); continue }
            items.push({ base: safeBase(f), ext: ext === 'jpeg' || ext === 'jfif' ? 'jpg' : ext === 'tiff' ? 'tif' : ext, size: st.size, load: () => fs.promises.readFile(f) })
        }
        return items // [] when only non-image files are copied -> normal paste
    }
    try {
        if (cb.readText()) { return [] }
        const img = cb.readImage()
        if (!img || img.isEmpty()) { return [] }
        return [{ base: 'clip', ext: 'png', load: async () => img.toPNG() }]
    } catch { return [] }
}

/** Human-readable reason when a paste in an SSH tab found nothing to upload and no text (else null). */
export function describeNothingToPaste (cb: ClipboardLike | null): string | null {
    try {
        if (!cb || cb.readText()) { return null }
        const f = cb.availableFormats()
        return f.length ? `clipboard has no text or usable image (formats: ${f.join(', ')})` : 'clipboard is empty (a screenshot saved to a file is not on the clipboard; use Cmd+Ctrl+Shift+4 on macOS)'
    } catch { return null }
}
