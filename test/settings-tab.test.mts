// The Settings page component, checked without an Angular runtime: its template and its class.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { loadPlugin, type FakeConfig } from './helpers/load-plugin.mts'

const { ngConfig, config } = loadPlugin()
const angular = createRequire(import.meta.url)('./helpers/stubs/angular-core.cts') as { components: { cls: unknown, config: { template: string, styles?: string[] } }[] }

type SettingsComponent = new (config: FakeConfig) => {
    config: FakeConfig
    defaultUploadDir: string
    setUploadPath: (value: string, input?: { value: string }) => void
}
const Component = ngConfig.declarations![0] as SettingsComponent
const { template, styles = [] } = angular.components.find(c => c.cls === Component)!.config

/** The opening tag of the first `<name …>` element in the template, attributes included. */
const tag = (name: string): string => {
    const m = new RegExp(`<${name}\\b[^>]*>`).exec(template)
    assert.ok(m, `<${name}> not found in the template`)
    return m[0]
}
/** The text of the .title label in the .form-line row holding `<name …>`. */
const labelOf = (name: string): string => {
    const row = template.split('<div class="form-line">').find(r => new RegExp(`<${name}\\b`).test(r))
    assert.ok(row, `no .form-line row holds <${name}>`)
    return /<div class="title">([^<]*)<\/div>/.exec(row)![1]
}

test('is the component the Settings tab shows', () => {
    assert.equal(typeof Component, 'function')
    assert.equal(angular.components.filter(c => c.cls === Component).length, 1)
})

test('keeps the injected ConfigService for the template, and the default upload directory for the placeholder', () => {
    const page = new Component(config)
    assert.equal(page.config, config)
    assert.equal(page.defaultUploadDir, '~/.cache/tabby-drop-n-paste')
})

test('page title, then the upload path row, then the toggle row', () => {
    assert.match(template, /<h3>Drop &amp; Paste<\/h3>/)
    assert.ok(template.indexOf('<h3>') < template.indexOf('<input') && template.indexOf('<input') < template.indexOf('<toggle'))
    assert.equal(labelOf('input'), 'Upload path on host')
    assert.equal(labelOf('toggle'), 'Enable drag and drop files and folders to upload')
})

test('the upload path is a text field bound to the config, saved on every change, with the default as placeholder', () => {
    const input = tag('input')
    assert.match(input, /type="text"/)
    assert.match(input, /\[placeholder\]="defaultUploadDir"/)
    assert.doesNotMatch(input, /\bvalue=/, 'the default is only a placeholder, never a value')
    assert.match(input, /\[ngModel\]="config\.store\.dropNPaste\.uploadPath"/)
    assert.match(input, /#uploadPathInput\b/)
    assert.match(input, /\(ngModelChange\)="setUploadPath\(\$event, uploadPathInput\)"/)
})

test('an upload path of only spaces is saved as empty and clears the field, so the default placeholder shows again', () => {
    const page = new Component(config)
    config.store.dropNPaste.uploadPath = '/scratch/me/uploads'
    const field = { value: '   ' }
    const saves = config.saves
    page.setUploadPath('   ', field)
    assert.equal(config.store.dropNPaste.uploadPath, '')
    assert.equal(field.value, '', 'the spaces are gone, so the placeholder shows')
    assert.equal(config.saves, saves + 1)
    // Anything else is kept exactly as typed, spaces included.
    const typed = { value: '/data/my uploads ' }
    page.setUploadPath('/data/my uploads ', typed)
    assert.equal(config.store.dropNPaste.uploadPath, '/data/my uploads ')
    assert.equal(typed.value, '/data/my uploads ')
    assert.equal(config.saves, saves + 2)
})

test('the upload path field fills its row, so the whole default path shows in the placeholder', () => {
    assert.match(tag('input'), /class="form-control upload-path"/)
    assert.match(styles.join('\n'), /\.upload-path\s*\{[^}]*flex:\s*1 1 auto/)
})

test('drag and drop is Tabby\'s toggle bound to the config, saved on every change', () => {
    const toggle = tag('toggle')
    assert.match(toggle, /\[\(ngModel\)\]="config\.store\.dropNPaste\.dragAndDrop"/)
    assert.match(toggle, /\(ngModelChange\)="config\.save\(\)"/)
})
