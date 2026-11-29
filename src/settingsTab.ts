// The plugin's page in Tabby's Settings, top to bottom: where pasted files go, where dropped files go
// (or Off), a hint on the shell setup the terminal's current folder needs (shown only while either
// dropdown is set to it, with a link to the setup guide in docs/), the upload folder on the server,
// and after how many days old uploads are deleted. Every field is bound to config.store.dropNPaste and saved on every change (the upload
// path through setUploadPath); the rest of the plugin reads them through currentSettings()
// (settings.ts) at the moment they are needed. The page says "server", never "host".
import { Component, Injectable } from '@angular/core'
import { ConfigService, PlatformService } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { DEFAULT_CLEANUP_DAYS, DEFAULT_UPLOAD_DIR } from './settings'

// The shell function the bash and zsh lines define, run before every prompt. It reports the
// server's name and then its folder (iTerm2's RemoteHost and CurrentDir sequences): in a local tab
// running `ssh`, the name tells the server's reports from the local shell's. Outside tmux it writes
// the report to the terminal. tmux drops such reports (its allow-passthrough would open the way to
// every program's output), so inside tmux the function writes the report straight to the terminal
// tmux draws on, and only while its pane is the one on screen: the active pane of the active window
// of an attached session. tmux keeps filtering everything else. In tmux's control mode (tomux, or
// iTerm2's `tmux -CC`) that terminal carries tmux's own protocol, so nothing is written: tomux gives
// the folder itself. The exit status of the last command is kept for the prompt, and a missing or
// old tmux writes nothing. It works under `set -u`, and reading the startup file again (or a nested
// bash inheriting PROMPT_COMMAND) does not add the hook twice. `hostVar` is the shell's variable for
// the machine's name: $HOSTNAME in bash, $HOST in zsh.
const reportFolder = (hostVar: string): string => '_tabby_cwd() { local s=$? t=/dev/tty; if [ -n "${TMUX-}" ]; then '
    + 't=$(tmux display -p -t "${TMUX_PANE-}" \'#{pane_active}#{window_active}#{client_control_mode}#{client_tty}\' 2>/dev/null); t=${t#110}; fi; '
    + `case $t in /dev/*) { printf '\\e]1337;RemoteHost=%s@%s\\a\\e]1337;CurrentDir=%s\\a' "\${USER-}" "$${hostVar}" "$PWD" > "$t"; } 2>/dev/null;; esac; return $s; }`

/** The full shell setup (fish, checking it works, tmux, troubleshooting), opened from the hint. */
export const SETUP_GUIDE_URL = 'https://github.com/dmarcelino/tabby-drop-n-paste/blob/main/docs/terminal-folder-setup.md'

// Tabby's own settings markup (an <h3>, then .form-line rows with a .title and a .description).
// The text and number fields stay empty until the user types: the default shows as the input's
// placeholder, which the theme greys out, and clearing the field brings it back (empty means the
// default). The shell lines are component fields shown by interpolation, so nothing in them needs
// escaping for the template.
export const SETTINGS_TEMPLATE = `
<h3>Drop &amp; Paste</h3>

<div class="form-line">
    <div class="header">
        <div class="title">Pasted files go to</div>
    </div>
    <select
        class="form-control paste-target"
        [(ngModel)]="config.store.dropNPaste.pasteTarget"
        (ngModelChange)="config.save()"
    >
        <option value="upload-folder">Upload folder</option>
        <option value="terminal-folder">Terminal's current folder</option>
    </select>
</div>

<div class="form-line">
    <div class="header">
        <div class="title">Dropped files go to</div>
    </div>
    <select
        class="form-control drop-target"
        [(ngModel)]="config.store.dropNPaste.dropTarget"
        (ngModelChange)="config.save()"
    >
        <option value="upload-folder">Upload folder</option>
        <option value="terminal-folder">Terminal's current folder</option>
        <option value="off">Off</option>
    </select>
</div>

<div class="alert alert-info shell-hint" *ngIf="showShellHint">
    <p>
        For files to go to the terminal's current folder, the shell on the server must report its
        folder. Add this line on the server:
    </p>
    <div class="shell-line"><span class="shell-file">bash, in ~/.bashrc:</span> <code>{{ bashLine }}</code></div>
    <div class="shell-line"><span class="shell-file">zsh, in ~/.zshrc:</span> <code>{{ zshLine }}</code></div>
    <p>
        The lines work inside tmux too, with no tmux setting: only the pane on screen reports its
        folder. In tomux tabs they write nothing, and tomux gives the folder. While the folder is
        unknown, files go to the upload folder instead, and the notification says so.
    </p>
    <a href="#" (click)="openSetupGuide(); $event.preventDefault()">Setup guide: other shells, tmux and troubleshooting</a>
</div>

<div class="form-line">
    <div class="header">
        <div class="title">Upload folder on the server</div>
        <div class="description">
            Each paste or drop sent here gets its own subfolder. ~ is your home folder on the server;
            other relative paths start from the folder you log in to.
        </div>
    </div>
    <input
        #uploadPathInput
        class="form-control upload-path"
        type="text"
        spellcheck="false"
        [placeholder]="defaultUploadDir"
        [ngModel]="config.store.dropNPaste.uploadPath"
        (ngModelChange)="setUploadPath($event, uploadPathInput)"
    >
</div>

<div class="form-line">
    <div class="header">
        <div class="title">Delete uploads after</div>
        <div class="description">
            Only the subfolders the plugin made in the upload folder are deleted, never files copied
            into a terminal's current folder. 0 keeps them forever.
        </div>
    </div>
    <div class="cleanup-days">
        <input
            class="form-control"
            type="number"
            min="0"
            max="365"
            step="1"
            [placeholder]="defaultCleanupDays"
            [(ngModel)]="config.store.dropNPaste.cleanupDays"
            (ngModelChange)="config.save()"
        >
        <span>days</span>
    </div>
</div>
`

// Tabby's .form-line keeps a text input at its own narrow width, which cut the default path off in
// the placeholder: the field grows to fill the row instead, a little apart from its label.
export const SETTINGS_STYLES = [
    '.upload-path { flex: 1 1 auto; min-width: 0; margin-left: 1rem; }',
    '.cleanup-days { display: flex; align-items: center; gap: 0.5rem; }',
    '.cleanup-days input { width: 6rem; }',
    '.shell-line { margin: 0.25rem 0; }',
    '.shell-line code { user-select: all; white-space: pre-wrap; word-break: break-all; }',
].join('\n')

@Component({ template: SETTINGS_TEMPLATE, styles: [SETTINGS_STYLES] })
export class DropNPasteSettingsComponent {
    readonly defaultUploadDir = DEFAULT_UPLOAD_DIR
    readonly defaultCleanupDays = String(DEFAULT_CLEANUP_DAYS)
    /** Makes bash report its folder on every prompt. */
    readonly bashLine = `${reportFolder('HOSTNAME')}; [[ ";\${PROMPT_COMMAND-};" == *";_tabby_cwd;"* ]] || PROMPT_COMMAND="_tabby_cwd\${PROMPT_COMMAND:+; $PROMPT_COMMAND}"`
    /** Makes zsh report its folder before every prompt. */
    readonly zshLine = `${reportFolder('HOST')}; autoload -Uz add-zsh-hook; add-zsh-hook precmd _tabby_cwd`
    readonly setupGuideUrl = SETUP_GUIDE_URL
    config: ConfigService
    private platform: PlatformService
    constructor (config: ConfigService, platform: PlatformService) { this.config = config; this.platform = platform }

    /** Whether either dropdown is set to the terminal's current folder. */
    get showShellHint (): boolean {
        const s = this.config.store.dropNPaste
        return s.pasteTarget === 'terminal-folder' || s.dropTarget === 'terminal-folder'
    }

    /** Opens the setup guide in the system browser, not in a Tabby window. */
    openSetupGuide (): void { this.platform.openExternal(this.setupGuideUrl) }

    /**
     * Saves the upload path as typed, or '' when it is blank. A blank value also empties the field
     * itself: ngModel does not rewrite a field whose model was already '', so typing spaces into an
     * empty field would otherwise keep them there and hide the default placeholder.
     */
    setUploadPath (value: string, input?: { value: string }): void {
        const blank = !value.trim()
        this.config.store.dropNPaste.uploadPath = blank ? '' : value
        if (blank && input) { input.value = '' }
        this.config.save()
    }
}

@Injectable()
export class DropNPasteSettingsTabProvider extends SettingsTabProvider {
    id = 'drop-n-paste'
    icon = 'upload'
    title = 'Drop & Paste'

    getComponentType (): typeof DropNPasteSettingsComponent { return DropNPasteSettingsComponent }
}
