// The plugin's settings, stored in Tabby's config under `dropNPaste` and edited on its Settings page:
// where pasted and dropped files go (the upload folder or the terminal's current folder; drops can
// also be turned off), the upload folder on the host, and after how many days the host deletes
// old paste folders. Code outside Angular reads them through currentSettings(), on every use, so a
// change applies to the next paste, drag or drop in every tab, with no restart.
import { ConfigProvider } from 'tabby-core'

/** Where uploads go on the host when no upload path is set. REMOTE_SH (upload.ts) holds the same default. */
export const DEFAULT_UPLOAD_DIR = '~/.cache/tabby-drop-n-paste'

/** Days after which paste folders are deleted when the setting is empty or invalid. REMOTE_SH holds the same default. */
export const DEFAULT_CLEANUP_DAYS = 7

const MAX_CLEANUP_DAYS = 365

export type PasteTarget = 'upload-folder' | 'terminal-folder'
export type DropTarget = PasteTarget | 'off'

export interface Settings {
    /** The upload directory on the host, trimmed; '' means DEFAULT_UPLOAD_DIR. */
    uploadPath: string
    /** Where pasted files go. */
    pasteTarget: PasteTarget
    /** Where dropped files go; 'off' leaves drops to Tabby. */
    dropTarget: DropTarget
    /** Paste folders older than this many days are deleted; 0 never deletes. */
    cleanupDays: number
}

/** What is stored in the config: `cleanupDays` stays null until the user types one (the field then shows the default as placeholder). */
export interface StoredSettings extends Omit<Settings, 'cleanupDays'> { cleanupDays: number | string | null }

export const DEFAULT_SETTINGS: StoredSettings = { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null }

export class DropNPasteConfigProvider extends ConfigProvider {
    defaults = { dropNPaste: { ...DEFAULT_SETTINGS } }
    platformDefaults = {}
}

/** What the plugin reads of Tabby's ConfigService. */
export interface ConfigLike { store?: { dropNPaste?: Partial<Record<keyof Settings, unknown>> } | null }

let config: ConfigLike | null = null

/** Sets where currentSettings() reads from (Tabby's ConfigService); null goes back to the defaults. */
export function useConfig (source: ConfigLike | null | undefined): void { config = source || null }

/**
 * Days from 0 to 365 (a numeric string from the input counts): a fraction is rounded up and a value
 * out of range counts as the nearest limit, so uploads are never deleted sooner than asked. Anything
 * that is not a number gives the default.
 */
function cleanupDaysOf (value: unknown): number {
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN
    return Number.isFinite(n) ? Math.min(MAX_CLEANUP_DAYS, Math.max(0, Math.ceil(n))) : DEFAULT_CLEANUP_DAYS
}

/** The settings as they are now; the defaults when there is no config. Unknown values fall back to the defaults. */
export function currentSettings (): Settings {
    const s = config?.store?.dropNPaste
    return {
        uploadPath: typeof s?.uploadPath === 'string' ? s.uploadPath.trim() : '',
        pasteTarget: s?.pasteTarget === 'terminal-folder' ? 'terminal-folder' : 'upload-folder',
        dropTarget: s?.dropTarget === 'terminal-folder' || s?.dropTarget === 'off' ? s.dropTarget : 'upload-folder',
        cleanupDays: cleanupDaysOf(s?.cleanupDays),
    }
}
