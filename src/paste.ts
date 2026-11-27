// Delivering uploaded paths to the terminal, and the per-tab state shared by all paste entry points.
import { log } from './log'
import { resolveTransport } from './transport'
import type { ClipItem, NotificationKind, PluginTab, Transport, UploadItem } from './types'

// Typed before each path. '' (plain absolute path) is recognised as an image attachment by both
// Claude Code and Codex when it arrives as a bracketed paste; '@' only works as a file mention in Claude Code.
const PATH_PREFIX = ''

export function notifyTab (tab: PluginTab, kind: NotificationKind, msg: string): void { try { tab.notifications?.[kind]?.(msg) } catch { /* ignore */ } }

export const busyTabs = new WeakSet<PluginTab>()
const lastHandled = new WeakMap<PluginTab, number>() // tab -> timestamp of the last paste this plugin took over
export const markHandled = (tab: PluginTab): void => { lastHandled.set(tab, Date.now()) }
export const handledRecently = (tab: PluginTab): boolean => Date.now() - (lastHandled.get(tab) || 0) < 1500

/**
 * Upload all items and call emit(buffer) with the typed paths.
 * Resolves true when at least one path was emitted.
 */
export async function pasteItems (tab: PluginTab, items: ClipItem[], emit: (data: Buffer) => void, transport?: Transport | null): Promise<boolean> {
    const notify = (kind: NotificationKind, msg: string) => { try { tab.notifications?.[kind]?.(msg) } catch { /* ignore */ } }
    const tr = transport || await resolveTransport(tab)
    if (!tr) { notify('error', 'Image paste: this tab is not connected to an SSH host'); return false }
    log('uploading ' + items.length + ' item(s) via ' + tr.kind + (tr.target ? ' to ' + tr.target.dest : ''))
    const paths: string[] = []
    for (const item of items) {
        if (item.error) { notify('error', `Image paste: ${item.error}`); continue }
        try { paths.push(await tr.upload(item as UploadItem)) } catch (e) { log('upload error: ' + ((e as Error) && (e as Error).stack || e)); notify('error', `Image paste failed: ${(e as Error).message || e}`) }
    }
    if (!paths.length) { return false }
    notify('notice', paths.length === 1 ? `Image saved on host: ${paths[0]}` : `${paths.length} images saved on host`)
    // Like a drag-and-drop: one bracketed paste per path when the app enabled it (TUIs then attach the image),
    // plain text otherwise (shell prompt).
    const bracketed = !!(tab.frontend && tab.frontend.supportsBracketedPaste && tab.frontend.supportsBracketedPaste())
    log('uploaded ' + paths.length + ' file(s), bracketed=' + bracketed)
    emit(Buffer.from(paths.map(p => bracketed ? `\x1b[200~${PATH_PREFIX}${p} \x1b[201~` : `${PATH_PREFIX}${p} `).join('')))
    return true
}
