// The plugin's settings, stored in Tabby's config under `dropNPaste` and edited on its Settings page.
// Code outside Angular reads them through currentSettings(), on every use, so a change applies to
// the next paste, drag or drop in every tab, with no restart.
import { ConfigProvider } from 'tabby-core'

/** Where uploads go on the host when no upload path is set. REMOTE_SH (upload.ts) holds the same default. */
export const DEFAULT_UPLOAD_DIR = '~/.cache/tabby-drop-n-paste'

export interface Settings {
    /** The upload directory on the host, trimmed; '' means DEFAULT_UPLOAD_DIR. */
    uploadPath: string
    /** Whether dropped files are uploaded (false: drops are left to Tabby). */
    dragAndDrop: boolean
}

export const DEFAULT_SETTINGS: Settings = { uploadPath: '', dragAndDrop: true }

export class DropNPasteConfigProvider extends ConfigProvider {
    defaults = { dropNPaste: { ...DEFAULT_SETTINGS } }
    platformDefaults = {}
}

/** What the plugin reads of Tabby's ConfigService. */
export interface ConfigLike { store?: { dropNPaste?: Partial<Record<keyof Settings, unknown>> } | null }

let config: ConfigLike | null = null

/** Sets where currentSettings() reads from (Tabby's ConfigService); null goes back to the defaults. */
export function useConfig (source: ConfigLike | null | undefined): void { config = source || null }

/** The settings as they are now; the defaults when there is no config. */
export function currentSettings (): Settings {
    const s = config?.store?.dropNPaste
    return {
        uploadPath: typeof s?.uploadPath === 'string' ? s.uploadPath.trim() : '',
        dragAndDrop: s?.dragAndDrop !== false,
    }
}
