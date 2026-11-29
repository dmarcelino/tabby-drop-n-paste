// The plugin's page in Tabby's Settings, top to bottom: the upload folder on the server (on a line
// of its own, so a long path shows whole), where pasted files go, where dropped files go (or Off), a
// hint on the shell setup the terminal's current folder needs (shown only while either dropdown is
// set to it: Tabby's wiki lines, and a link to that wiki page), and after how many days old uploads
// are deleted. Every field is bound to config.store.dropNPaste and saved on every change (the upload
// path through setUploadPath); the rest of the plugin reads them through currentSettings()
// (settings.ts) at the moment they are needed. The page says "server", never "host".
import { Component, Injectable } from '@angular/core'
import { ConfigService, PlatformService } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { DEFAULT_CLEANUP_DAYS, DEFAULT_UPLOAD_DIR } from './settings'

// The lines of Tabby's wiki page, character for character, so that anyone who followed the page
// can tell they already have them. Each makes the shell report its folder (OSC 1337;CurrentDir)
// before every prompt. Inside tmux the reports never reach the terminal, and the plugin asks tmux
// itself (tmuxFolder.ts); the hint does not need to say so.
/** Tabby's wiki line for bash, in ~/.bash_profile. */
export const BASH_LINE = String.raw`export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'`
/** Tabby's wiki line for zsh, in ~/.zshrc. */
export const ZSH_LINE = String.raw`precmd () { echo -n "\x1b]1337;CurrentDir=$(pwd)\x07" }`

/** Tabby's wiki page on these lines, opened from the hint. */
export const SHELL_REPORTING_WIKI_URL = 'https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting'

// Tabby's own settings markup (an <h3>, then .form-line rows with a .title and a .description).
// The text and number fields stay empty until the user types: the default shows as the input's
// placeholder, which the theme greys out, and clearing the field brings it back (empty means the
// default). The shell lines are component fields shown by interpolation, so nothing in them needs
// escaping for the template.
export const SETTINGS_TEMPLATE = `
<h3>Drop &amp; Paste</h3>

<div class="form-line form-line-stacked">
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
        folder, with the line from Tabby's wiki for that shell:
    </p>
    <div class="shell-line"><span class="shell-file">bash, in ~/.bash_profile:</span> <code>{{ bashLine }}</code></div>
    <div class="shell-line"><span class="shell-file">zsh, in ~/.zshrc:</span> <code>{{ zshLine }}</code></div>
    <p><strong>Already have it? Nothing to do.</strong></p>
    <a href="#" (click)="openWiki(); $event.preventDefault()">Tabby wiki: Shell working directory reporting</a>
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

// Tabby's .form-line is a row, and its long description left the upload folder field too narrow
// for a long path, or even the default one in the placeholder. That row is stacked as a column
// instead: title and description, then the field across the whole page. The other rows keep
// Tabby's layout.
export const SETTINGS_STYLES = [
    '.form-line-stacked { flex-direction: column; align-items: stretch; }',
    '.form-line-stacked .header { margin: 0 0 0.5rem 0; }',
    '.upload-path { width: 100%; min-width: 0; margin-left: 0; }',
    '.cleanup-days { display: flex; align-items: center; gap: 0.5rem; }',
    '.cleanup-days input { width: 6rem; }',
    '.shell-line { margin: 0.25rem 0; }',
    '.shell-line code { user-select: all; white-space: pre-wrap; word-break: break-all; }',
].join('\n')

@Component({ template: SETTINGS_TEMPLATE, styles: [SETTINGS_STYLES] })
export class DropNPasteSettingsComponent {
    readonly defaultUploadDir = DEFAULT_UPLOAD_DIR
    readonly defaultCleanupDays = String(DEFAULT_CLEANUP_DAYS)
    /** Tabby's wiki line for bash, shown in the hint. */
    readonly bashLine = BASH_LINE
    /** Tabby's wiki line for zsh, shown in the hint. */
    readonly zshLine = ZSH_LINE
    readonly wikiUrl = SHELL_REPORTING_WIKI_URL
    config: ConfigService
    private platform: PlatformService
    constructor (config: ConfigService, platform: PlatformService) { this.config = config; this.platform = platform }

    /** Whether either dropdown is set to the terminal's current folder. */
    get showShellHint (): boolean {
        const s = this.config.store.dropNPaste
        return s.pasteTarget === 'terminal-folder' || s.dropTarget === 'terminal-folder'
    }

    /** Opens Tabby's wiki page in the system browser, not in a Tabby window. */
    openWiki (): void { this.platform.openExternal(this.wikiUrl) }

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
