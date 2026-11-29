// tabby-drop-n-paste: drop or paste files, folders and screenshots into remote TUIs (claude/codex/...) over SSH.
//
// When you paste in an SSH tab (Ctrl+V, Cmd+V, Ctrl+Shift+V, Shift+Insert, right/middle click)
// and the clipboard holds
//   - copied files or folders (any type)    -> uploaded with their original names, or
//   - a screenshot / copied image (pixels)  -> uploaded as clipboard.png,
// they are packed into one tar stream, sent over the tab's existing SSH connection and unpacked by
// the host's own `sh` and `tar` into a new paste folder (nothing to install there); the absolute
// path of every pasted item is typed at the cursor. Anything else (text, local tabs) pastes normally.
// Pastes and drops can also go straight into the terminal's current folder, as the shell on the host
// reports it. Tabby → Settings → Drop & Paste chooses where pastes and drops go (drops can be turned
// off), the upload directory on the host, and after how many days old paste folders are deleted.
import './log' // must stay first: logs "loaded v…" before anything else is loaded
import { NgModule } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import TabbyCoreModule, { ConfigProvider, ConfigService } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { TerminalDecorator } from 'tabby-terminal'
import { LimitError, blobName, preparePaste } from './archive'
import { clipboardFilePaths, collectItems } from './clipboard'
import { installDiagnostics } from './diagnostics'
import { droppedItems } from './drop'
import { cachedSshLookup, findLocalSsh, parseSshCommand, tokenizeCommandLine } from './localSsh'
import { DropNPasteMiddleware } from './middleware'
import { pasteItems } from './paste'
import { DEFAULT_UPLOAD_DIR, DropNPasteConfigProvider, currentSettings, useConfig } from './settings'
import { DropNPasteSettingsComponent, DropNPasteSettingsTabProvider } from './settingsTab'
import { DropNPasteDecorator } from './terminalDecorator'
import { folderFor } from './terminalFolder'
import { TMUX_FOLDER_SH, tmuxFolder } from './tmuxFolder'
import { resolveTransport } from './transport'
import { REMOTE_SH, remoteCommand, uploadViaSystemSsh } from './upload'

installDiagnostics()

@NgModule({
    imports: [CommonModule, FormsModule, TabbyCoreModule],
    declarations: [DropNPasteSettingsComponent],
    providers: [
        // Built before the first terminal tab attaches: hands Tabby's config to currentSettings() first.
        { provide: TerminalDecorator, useFactory: (config: ConfigService) => { useConfig(config); return new DropNPasteDecorator() }, deps: [ConfigService], multi: true },
        { provide: ConfigProvider, useClass: DropNPasteConfigProvider, multi: true },
        { provide: SettingsTabProvider, useClass: DropNPasteSettingsTabProvider, multi: true },
    ],
})
export default class DropNPasteModule {}

export { DropNPasteMiddleware, collectItems, clipboardFilePaths, pasteItems, preparePaste, droppedItems, blobName, LimitError, REMOTE_SH, remoteCommand, parseSshCommand, tokenizeCommandLine, findLocalSsh, cachedSshLookup, resolveTransport, uploadViaSystemSsh, DEFAULT_UPLOAD_DIR, currentSettings, useConfig, folderFor, TMUX_FOLDER_SH, tmuxFolder }
export type * from './types'
