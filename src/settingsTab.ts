// The plugin's page in Tabby's Settings: the upload path on the host and the drag-and-drop toggle.
// Both are bound straight to config.store.dropNPaste and saved on every change; the rest of the
// plugin reads them through currentSettings() (settings.ts) at the moment they are needed.
import { Component, Injectable } from '@angular/core'
import { ConfigService } from 'tabby-core'
import { SettingsTabProvider } from 'tabby-settings'
import { DEFAULT_UPLOAD_DIR } from './settings'

// Tabby's own settings markup (an <h3>, then .form-line rows) and its <toggle>. The field stays
// empty until the user types: the default shows as the input's placeholder, which the theme greys
// out, and clearing the field brings it back (an empty upload path means the default).
export const SETTINGS_TEMPLATE = `
<h3>Drop &amp; Paste</h3>

<div class="form-line">
    <div class="header">
        <div class="title">Upload path on host</div>
    </div>
    <input
        class="form-control"
        type="text"
        spellcheck="false"
        [placeholder]="defaultUploadDir"
        [(ngModel)]="config.store.dropNPaste.uploadPath"
        (ngModelChange)="config.save()"
    >
</div>

<div class="form-line">
    <div class="header">
        <div class="title">Enable drag and drop files and folders to upload</div>
    </div>
    <toggle
        [(ngModel)]="config.store.dropNPaste.dragAndDrop"
        (ngModelChange)="config.save()"
    ></toggle>
</div>
`

@Component({ template: SETTINGS_TEMPLATE })
export class DropNPasteSettingsComponent {
    readonly defaultUploadDir = DEFAULT_UPLOAD_DIR
    config: ConfigService
    constructor (config: ConfigService) { this.config = config }
}

@Injectable()
export class DropNPasteSettingsTabProvider extends SettingsTabProvider {
    id = 'drop-n-paste'
    icon = 'upload'
    title = 'Drop & Paste'

    getComponentType (): typeof DropNPasteSettingsComponent { return DropNPasteSettingsComponent }
}
