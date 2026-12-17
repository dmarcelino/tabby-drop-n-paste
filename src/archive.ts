// Turning clipboard items into one tar stream: names, limits, and packing.
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { Readable } from 'stream'
import { Pack } from 'tar'
import type { Archive, ClipItem } from './types'

export const MAX_PASTE_BYTES = 100 * 1024 * 1024
export const MAX_PASTE_FILES = 1000

/** A paste refused before anything was sent (too many files or too large). */
export class LimitError extends Error {}

/**
 * The empty file the host script puts in every paste folder it creates. Cleanup only removes
 * date-named folders holding it, so folders of the same shape that the plugin did not create
 * (in an upload directory the user chose) are never deleted.
 */
export const PASTE_MARKER = '.tabby-drop-n-paste'

/**
 * Keeps every top-level name unique: `notes.txt`, `notes_2.txt`, `notes_3.txt`, `Makefile_2`, `.env_2`,
 * `archive.tar_2.gz`, ... The suffix adds no space or parenthesis, so a typed path stays one shell word.
 * Names are compared ignoring case and Unicode normalisation, as a case-insensitive host file system
 * (macOS) would: `Notes.txt` then `notes.txt` gives `notes_2.txt`. Each keeps its own spelling.
 * The first item with a name keeps it, and a generated name never takes the name of another item,
 * even a later one: `notes.txt`, `notes.txt`, `notes_2.txt` gives `notes.txt`, `notes_3.txt`,
 * `notes_2.txt`. PASTE_MARKER counts as taken, so a pasted item never replaces the paste folder's
 * marker: it becomes `.tabby-drop-n-paste_2`. REMOTE_SH (upload.ts) uses the same rule for names
 * already taken in the terminal's current folder.
 */
export function uniqueNames (names: string[]): string[] {
    const key = (name: string) => name.normalize('NFC').toLowerCase()
    const taken = new Set<string>([key(PASTE_MARKER), ...names.map(key)]) // every item's own name is reserved
    const kept = new Set<string>([key(PASTE_MARKER)])
    return names.map(original => {
        if (!kept.has(key(original))) { kept.add(key(original)); return original }
        const ext = path.posix.extname(original)
        const stem = original.slice(0, original.length - ext.length)
        let name = original
        for (let i = 2; taken.has(key(name)); i++) { name = `${stem}_${i}${ext}` }
        taken.add(key(name))
        return name
    })
}

/**
 * Top-level names are typed into the terminal (backslash-escaped in a bracketed paste, quoted
 * otherwise: see paste.ts). Each character that could still act on its own there becomes '_':
 *   - control characters (C0, DEL, C1): could end a bracketed paste early and inject keystrokes;
 *   - shell syntax ($ ` ; | & < > ( ) ' " \ !): could run commands, redirect or break quoting once
 *     the path is part of a command line and the user presses Enter.
 * Spaces, dots, dashes and the rest are kept. Names inside folders are never typed and stay exact.
 */
export function typeableName (name: string): string {
    return name.replace(/[\u0000-\u001f\u007f-\u009f$`;|&<>()'"\\!]/g, '_')
}

interface Entry { absolute: string, archivePath: string, mtime: Date }

export interface PastePlan {
    /** Every archive entry in order: local absolute path -> path inside the paste folder, and its date. */
    entries: Entry[]
    files: number
    bytes: number
}

// node-tar keys entries by their absolute path with forward slashes on Windows.
const tarAbsolute = (p: string): string => process.platform === 'win32' ? path.resolve(p).replace(/\\/g, '/') : path.resolve(p)

/** Throws a LimitError when a paste has more than MAX_PASTE_FILES files or MAX_PASTE_BYTES bytes. */
export function checkLimits (files: number, bytes: number): void {
    if (files > MAX_PASTE_FILES) { throw new LimitError(`more than ${MAX_PASTE_FILES.toLocaleString('en-US')} files (the limit for one paste)`) }
    if (bytes > MAX_PASTE_BYTES) { throw new LimitError(`more than ${MAX_PASTE_BYTES >> 20} MB (the limit for one paste)`) }
}

/**
 * Walks the selection before anything is sent. Copied top-level symlinks are resolved; inside
 * folders symlinks stay links and sockets, devices and FIFOs are skipped. Throws a LimitError as
 * soon as the paste has more than MAX_PASTE_FILES files or MAX_PASTE_BYTES bytes, counting from
 * `reserved` (files not on disk yet, such as dropped content still to be read).
 */
export async function planPaste (sources: { path: string, name: string }[], reserved = { files: 0, bytes: 0 }): Promise<PastePlan> {
    const plan: PastePlan = { entries: [], files: reserved.files, bytes: reserved.bytes }
    const visit = async (absolute: string, archivePath: string): Promise<void> => {
        const st = await fs.promises.lstat(absolute)
        if (st.isFile()) {
            await fs.promises.access(absolute, fs.constants.R_OK) // unreadable: fail now, before anything is sent
            plan.files++
            plan.bytes += st.size
            checkLimits(plan.files, plan.bytes)
            plan.entries.push({ absolute, archivePath, mtime: st.mtime })
        } else if (st.isSymbolicLink()) {
            plan.entries.push({ absolute, archivePath, mtime: st.mtime })
        } else if (st.isDirectory()) {
            plan.entries.push({ absolute, archivePath, mtime: st.mtime })
            for (const child of (await fs.promises.readdir(absolute)).sort()) {
                await visit(path.join(absolute, child), `${archivePath}/${child}`)
            }
        }
    }
    for (const s of sources) {
        await visit(await fs.promises.realpath(s.path), s.name)
    }
    plan.entries = plan.entries.map(e => ({ ...e, absolute: tarAbsolute(e.absolute) }))
    return plan
}

// node-tar writes a later hard link to an already packed file as a `Link` entry pointing at the
// earlier one's original path, but only when that path is under `cwd`. Entries are renamed here, so
// such a link would point at the wrong name: with a `cwd` no real path starts with, every file is
// packed in full. Entries are always added by absolute path, so `cwd` is never used otherwise
// (node-tar only requires it to be absolute).
const NO_HARDLINKS_CWD = '/\0'

/** Packs exactly the planned entries, each stored under its archive path. */
export function packArchive (plan: PastePlan): Readable {
    const pending = new Map<string, Entry[]>()
    for (const e of plan.entries) {
        const same = pending.get(e.absolute) || []
        same.push(e)
        pending.set(e.absolute, same)
    }
    const pack = new Pack({
        fs: fs.promises,
        platform: process.platform === 'win32' ? 'win32' : 'posix', // Pack assumes POSIX paths unless told
        portable: true,
        noDirRecurse: true,
        jobs: 1, // one file open at a time
        maxReadSize: 256 * 1024, // read in 256 KB pieces: memory stays small whatever the paste size

        cwd: NO_HARDLINKS_CWD,
        onwarn: (code, message, data) => {
            if (code === 'TAR_ENTRY_INFO') { return } // "stripping / from absolute path": every entry is renamed below
            // node-tar only warns about a file that was deleted or replaced after planning, and leaves
            // it out. Throwing fails the stream instead, so an incomplete paste is never reported as done.
            throw data instanceof Error ? data : new Error(data.path ? `${message}: ${data.path}` : message)
        },
        onWriteEntry: entry => {
            // Called just before the header is written; directories already end in '/'.
            const dir = entry.path.endsWith('/')
            const planned = pending.get(entry.absolute ?? '')?.shift()
            const name = planned?.archivePath ?? path.posix.basename(entry.path)
            if (dir) { entry.mtime = planned?.mtime } // `portable` drops folder dates, which would show up as 1970 on the host
            entry.path = dir ? `${name}/` : name
        },
    })
    for (const e of plan.entries) { pack.add(e.absolute) }
    pack.end()
    // Fails when the pack does (a file changed or became unreadable after planning). When the stream is
    // stopped early (host exited, timeout, error), it ends the pack, which closes the file it was reading.
    return Readable.from(pack, { objectMode: false })
}

// Extensions for dropped content that comes without a name, by media type.
const MEDIA_EXTENSIONS = new Map([['image/png', '.png'], ['image/jpeg', '.jpg'], ['image/gif', '.gif'], ['image/webp', '.webp']])

/**
 * The name to upload content without a local path under: its own name (last path component only),
 * or `dropped` plus an extension for a known media type when it has none (`dropped.png`, `dropped`).
 */
export function blobName (name: string, type?: string): string {
    const base = (name || '').split('/').pop() || ''
    if (base.trim() && base !== '.' && base !== '..') { return base }
    return 'dropped' + (MEDIA_EXTENSIONS.get((type || '').split(';')[0].trim().toLowerCase()) || '')
}

export interface PreparedPaste {
    /** Top-level names inside the paste folder, in clipboard order. */
    names: string[]
    archive: Archive
    /** Removes the local temp folder used for clipboard pixels and dropped content (safe to call more than once). */
    cleanup: () => Promise<void>
}

/**
 * Names, walks and limits the items. Pixels (as clipboard.png) and content without a local path are
 * written to one private local temp folder (700, files 600); each blob gets its own numbered
 * subfolder, so files never overwrite each other there whatever their names. A blob's `size` is
 * checked against the limits, together with the path items, before its content is read.
 */
export async function preparePaste (items: ClipItem[]): Promise<PreparedPaste> {
    let tmp: string | undefined
    const cleanup = async () => {
        const dir = tmp
        tmp = undefined
        if (dir) { await fs.promises.rm(dir, { recursive: true, force: true }) }
    }
    try {
        const sourceName = (item: ClipItem): string => {
            if (item.kind === 'pixels') { return 'clipboard.png' }
            if (item.kind === 'blob') { return blobName(item.name, item.type) }
            return path.basename(item.path) || 'item'
        }
        const names = uniqueNames(items.map(item => typeableName(sourceName(item))))

        const blobs = items.filter(item => item.kind === 'blob')
        if (blobs.length) {
            // Before reading anything: the declared sizes, plus every path item.
            const reserved = { files: blobs.length, bytes: blobs.reduce((sum, b) => sum + b.size, 0) }
            checkLimits(reserved.files, reserved.bytes)
            const pathSources = items.flatMap((item, i) => item.kind === 'path' ? [{ path: item.path, name: names[i] }] : [])
            await planPaste(pathSources, reserved)
        }

        const sources: { path: string, name: string }[] = []
        let blobCount = 0
        for (const [i, item] of items.entries()) {
            if (item.kind === 'path') {
                sources.push({ path: item.path, name: names[i] })
                continue
            }
            tmp = tmp || await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-drop-n-paste-')) // mode 700
            let file: string
            if (item.kind === 'pixels') {
                file = path.join(tmp, 'clipboard.png')
                await fs.promises.writeFile(file, item.png(), { mode: 0o600 })
            } else {
                const dir = path.join(tmp, String(++blobCount))
                await fs.promises.mkdir(dir, { mode: 0o700 })
                file = path.join(dir, 'content') // a fixed name: valid on every OS; the archive stores it under names[i]
                await fs.promises.writeFile(file, await item.read(), { mode: 0o600 })
            }
            sources.push({ path: file, name: names[i] })
        }
        // Counts the bytes actually written too, in case a blob held more than it declared.
        const plan = await planPaste(sources)
        const bytes = plan.bytes + plan.entries.length * 1024
        return { names, archive: { bytes, open: () => packArchive(plan) }, cleanup }
    } catch (e) {
        await cleanup()
        throw e
    }
}
