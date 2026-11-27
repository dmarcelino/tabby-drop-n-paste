// tabby-paste-plus: paste images into remote TUIs (claude/codex/...) over SSH.
//
// When you paste in an SSH tab (Ctrl+V, Cmd+V, Ctrl+Shift+V, Shift+Insert, right/middle click)
// and the clipboard holds
//   - copied image FILE(s)  (png/jpg/gif/webp/bmp/tiff/heic/avif/svg/ico) -> uploaded as-is, or
//   - a screenshot / copied image (pixels)                                  -> uploaded as PNG,
// the bytes are streamed over the tab's existing SSH connection to a fixed directory on the host
// (plain `sh` + `cat`; nothing to install there) and the absolute path is typed at the cursor.
// Anything else (text, non-image files, local tabs) pastes normally.
import './log' // must stay first: logs "loaded v…" before anything else is loaded
import { NgModule } from '@angular/core'
import { TerminalDecorator } from 'tabby-terminal'
import { clipboardFilePaths, collectItems } from './clipboard'
import { installDiagnostics } from './diagnostics'
import { findLocalSsh, parseSshCommand, tokenizeCommandLine } from './localSsh'
import { PastePlusMiddleware } from './middleware'
import { pasteItems } from './paste'
import { PastePlusDecorator } from './terminalDecorator'
import { resolveTransport } from './transport'
import { REMOTE_SH, uploadViaSystemSsh } from './upload'

installDiagnostics()

@NgModule({
    providers: [
        { provide: TerminalDecorator, useFactory: () => new PastePlusDecorator(), multi: true },
    ],
})
export default class PastePlusModule {}

export { PastePlusMiddleware, collectItems, clipboardFilePaths, pasteItems, REMOTE_SH, parseSshCommand, tokenizeCommandLine, findLocalSsh, resolveTransport, uploadViaSystemSsh }
export type * from './types'
