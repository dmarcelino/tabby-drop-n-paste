// tabby-drop-n-paste: drop or paste files, folders and screenshots into remote TUIs (claude/codex/...) over SSH.
//
// When you paste in an SSH tab (Ctrl+V, Cmd+V, Ctrl+Shift+V, Shift+Insert, right/middle click)
// and the clipboard holds
//   - copied files or folders (any type)    -> uploaded with their original names, or
//   - a screenshot / copied image (pixels)  -> uploaded as clipboard.png,
// they are packed into one tar stream, sent over the tab's existing SSH connection and unpacked by
// the host's own `sh` and `tar` into a new paste folder (nothing to install there); the absolute
// path of every pasted item is typed at the cursor. Anything else (text, local tabs) pastes normally.
import './log' // must stay first: logs "loaded v…" before anything else is loaded
import { NgModule } from '@angular/core'
import { TerminalDecorator } from 'tabby-terminal'
import { LimitError, blobName, preparePaste } from './archive'
import { clipboardFilePaths, collectItems } from './clipboard'
import { installDiagnostics } from './diagnostics'
import { droppedItems } from './drop'
import { findLocalSsh, parseSshCommand, tokenizeCommandLine } from './localSsh'
import { DropNPasteMiddleware } from './middleware'
import { pasteItems } from './paste'
import { DropNPasteDecorator } from './terminalDecorator'
import { resolveTransport } from './transport'
import { REMOTE_SH, uploadViaSystemSsh } from './upload'

installDiagnostics()

@NgModule({
    providers: [
        { provide: TerminalDecorator, useFactory: () => new DropNPasteDecorator(), multi: true },
    ],
})
export default class DropNPasteModule {}

export { DropNPasteMiddleware, collectItems, clipboardFilePaths, pasteItems, preparePaste, droppedItems, blobName, LimitError, REMOTE_SH, parseSshCommand, tokenizeCommandLine, findLocalSsh, resolveTransport, uploadViaSystemSsh }
export type * from './types'
