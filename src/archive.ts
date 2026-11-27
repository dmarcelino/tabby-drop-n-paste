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
 * Keeps every top-level name unique: `notes.txt`, `notes (2).txt`, `notes (3).txt`, `Makefile (2)`, ...
 * Names are compared ignoring case and Unicode normalisation, as a case-insensitive host file system
 * (macOS) would: `Notes.txt` then `notes.txt` gives `notes (2).txt`. Each keeps its own spelling.
 */
export function uniqueNames (names: string[]): string[] {
    const used = new Set<string>()
    const key = (name: string) => name.normalize('NFC').toLowerCase()
    return names.map(original => {
        const ext = path.posix.extname(original)
        const stem = original.slice(0, original.length - ext.length)
        let name = original
        for (let i = 2; used.has(key(name)); i++) { name = `${stem} (${i})${ext}` }
        used.add(key(name))
        return name
    })
}

/**
 * Top-level names are typed into the terminal, raw when the app enabled bracketed paste (as shells
 * do too). So each character that could act on its own there becomes '_':
 *   - control characters (C0, DEL, C1): could end a bracketed paste early and inject keystrokes;
 *   - shell syntax ($ ` ; | & < > ( ) ' " \ !): could run commands, redirect or break quoting once
 *     the path is part of a command line and the user presses Enter.
 * Spaces, dots, dashes and the rest are kept. Names inside folders are never typed and stay exact.
 */
export function typeableName (name: string): string {
    return name.replace(/[\u0000-\u001f\u007f-\u009f$`;|&<>()'"\\!]/g, '_')
}

interface Entry { absolute: string, archivePath: string }

export interface PastePlan {
    /** Every archive entry in order: local absolute path -> path inside the paste folder. */
    entries: Entry[]
    files: number
    bytes: number
}

// node-tar keys entries by their absolute path with forward slashes on Windows.
const tarAbsolute = (p: string): string => process.platform === 'win32' ? path.resolve(p).replace(/\\/g, '/') : path.resolve(p)

/**
 * Walks the selection before anything is sent. Copied top-level symlinks are resolved; inside
 * folders symlinks stay links and sockets, devices and FIFOs are skipped. Throws a LimitError as
 * soon as the paste has more than MAX_PASTE_FILES files or MAX_PASTE_BYTES bytes.
 */
export async function planPaste (sources: { path: string, name: string }[]): Promise<PastePlan> {
    const plan: PastePlan = { entries: [], files: 0, bytes: 0 }
    const visit = async (absolute: string, archivePath: string): Promise<void> => {
        const st = await fs.promises.lstat(absolute)
        if (st.isFile()) {
            await fs.promises.access(absolute, fs.constants.R_OK) // unreadable: fail now, before anything is sent
            plan.files++
            plan.bytes += st.size
            if (plan.files > MAX_PASTE_FILES) { throw new LimitError(`more than ${MAX_PASTE_FILES.toLocaleString('en-US')} files (the limit for one paste)`) }
            if (plan.bytes > MAX_PASTE_BYTES) { throw new LimitError(`more than ${MAX_PASTE_BYTES >> 20} MB (the limit for one paste)`) }
            plan.entries.push({ absolute, archivePath })
        } else if (st.isSymbolicLink()) {
            plan.entries.push({ absolute, archivePath })
        } else if (st.isDirectory()) {
            plan.entries.push({ absolute, archivePath })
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
// packed in full. Entries are always added by absolute path, so `cwd` is never used otherwise.
const NO_HARDLINKS_CWD = '\0'

/** Packs exactly the planned entries, each stored under its archive path. */
export function packArchive (plan: PastePlan): Readable {
    const pending = new Map<string, string[]>()
    for (const e of plan.entries) {
        const names = pending.get(e.absolute) || []
        names.push(e.archivePath)
        pending.set(e.absolute, names)
    }
    const pack = new Pack({
        portable: true,
        noDirRecurse: true,
        jobs: 1, // one file open at a time
        maxReadSize: 256 * 1024, // read in 256 KB pieces: memory stays small whatever the paste size

        cwd: NO_HARDLINKS_CWD,
        onwarn: () => {}, // "stripping / from absolute path": every entry is renamed below
        onWriteEntry: entry => {
            // Called just before the header is written; directories already end in '/'.
            const dir = entry.path.endsWith('/')
            entry.noMtime = false // `portable` drops folder dates, which would show up as 1970 on the host
            const name = pending.get(entry.absolute)?.shift() ?? path.posix.basename(entry.path)
            entry.path = dir ? `${name}/` : name
        },
    })
    for (const e of plan.entries) { pack.add(e.absolute) }
    pack.end()
    const out = Readable.from(pack, { objectMode: false })
    let ended = false
    pack.on('end', () => { ended = true })
    // A file that changed or became unreadable after planning fails the stream (no uncaught error).
    pack.on('error', (e: unknown) => out.destroy(e as Error))
    // Stopped early (host exited, timeout, error): let the pack run to its end with nobody reading,
    // so the file it was reading gets closed instead of staying open. A read that was pending when
    // the stream stopped leaves a 'data' listener that would pause the pack again: drop it first.
    out.on('close', () => {
        if (ended) { return }
        pack.on('error', () => {})
        pack.removeAllListeners('data')
        pack.resume() // no listeners: minipass discards the data
    })
    return out
}

export interface PreparedPaste {
    /** Top-level names inside the paste folder, in clipboard order. */
    names: string[]
    archive: Archive
    /** Removes the local temp folder used for clipboard pixels (safe to call more than once). */
    cleanup: () => Promise<void>
}

/** Names, walks and limits the items; pixels are written to a private local temp folder as clipboard.png. */
export async function preparePaste (items: ClipItem[]): Promise<PreparedPaste> {
    let tmp: string | undefined
    const cleanup = async () => {
        const dir = tmp
        tmp = undefined
        if (dir) { await fs.promises.rm(dir, { recursive: true, force: true }) }
    }
    try {
        const sources: { path: string, name: string }[] = []
        for (const item of items) {
            if (item.kind === 'pixels') {
                tmp = tmp || await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-paste-plus-')) // mode 700
                const file = path.join(tmp, 'clipboard.png')
                await fs.promises.writeFile(file, item.png(), { mode: 0o600 })
                sources.push({ path: file, name: 'clipboard.png' })
            } else {
                sources.push({ path: item.path, name: path.basename(item.path) || 'item' })
            }
        }
        const names = uniqueNames(sources.map(s => typeableName(s.name)))
        const plan = await planPaste(sources.map((s, i) => ({ path: s.path, name: names[i] })))
        const bytes = plan.bytes + plan.entries.length * 1024
        return { names, archive: { bytes, open: () => packArchive(plan) }, cleanup }
    } catch (e) {
        await cleanup()
        throw e
    }
}
