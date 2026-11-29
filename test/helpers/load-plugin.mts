// Loads the built plugin (dist/index.js, what Tabby loads) with its host dependencies
// (@angular/*, tabby-core, tabby-settings, tabby-terminal, electron) replaced by local stubs, and with HOME pointed at a
// temporary directory so the plugin's log file never lands in the real home directory.
import Module, { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type * as PluginApi from '../../src/index.ts'
import type { DropNPasteDecorator } from '../../src/terminalDecorator.ts'

export type Plugin = typeof PluginApi

export interface NgProvider { provide: unknown, multi: boolean, useFactory?: (...deps: unknown[]) => DropNPasteDecorator, useClass?: new () => unknown, deps?: unknown[] }

/** The ConfigService Angular injects, as far as the plugin uses it: `store.dropNPaste`, and save(). */
export interface FakeConfig { store: { dropNPaste: { uploadPath: unknown, pasteTarget: unknown, dropTarget: unknown, cleanupDays: unknown } }, saves: number, save: () => Promise<void> }
export interface StubTerminalDecorator { subscriptions: unknown[] }
export interface StubTabbyTerminal { TerminalDecorator: new () => StubTerminalDecorator, SessionMiddleware: new () => unknown }
export interface RecordingSubject { values: unknown[] }
export interface StubElectron { clipboard: unknown, webUtils?: { getPathForFile: (file: unknown) => string } }

const here = path.dirname(fileURLToPath(import.meta.url))
export const root = path.resolve(here, '..', '..')
const BUNDLE = path.join(root, 'dist', 'index.js')

const STUBS: Record<string, string> = {
    '@angular/core': path.join(here, 'stubs', 'angular-core.cts'),
    '@angular/common': path.join(here, 'stubs', 'angular-common.cts'),
    '@angular/forms': path.join(here, 'stubs', 'angular-forms.cts'),
    'tabby-core': path.join(here, 'stubs', 'tabby-core.cts'),
    'tabby-settings': path.join(here, 'stubs', 'tabby-settings.cts'),
    'tabby-terminal': path.join(here, 'stubs', 'tabby-terminal.cts'),
    electron: path.join(here, 'stubs', 'electron.cts'),
}

export interface Loaded {
    plugin: Plugin
    electron: StubElectron
    tabbyTerminal: StubTabbyTerminal
    ngConfig: { providers: NgProvider[], imports?: unknown[], declarations?: unknown[] }
    /** The config every decorator from createDecorator() is given (what Angular would inject); tests change its store. */
    config: FakeConfig
    home: string
    root: string
    logFile: string
    /** Host modules the bundle has asked for so far, in order. */
    requested: string[]
    /** The (unexported) DropNPasteDecorator, built the way Angular would: by its factory, given `config`. */
    createDecorator: () => DropNPasteDecorator
}

let loaded: Loaded | undefined

/** Loads the plugin once per test file (node --test runs each file in its own process). */
export function loadPlugin (): Loaded {
    if (loaded) { return loaded }
    if (!fs.existsSync(BUNDLE)) { throw new Error(`${BUNDLE} not found: run \`npm run build\` first (\`npm test\` does it for you)`) }

    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-test-home-'))
    process.env.HOME = home
    process.env.USERPROFILE = home
    process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true }) } catch { /* ignore */ } })

    const requested: string[] = []
    const mod = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string }
    const originalResolve = mod._resolveFilename
    mod._resolveFilename = function (this: unknown, request: string, ...rest: unknown[]) {
        if (Object.prototype.hasOwnProperty.call(STUBS, request)) { requested.push(request); return STUBS[request] }
        return originalResolve.call(this, request, ...rest)
    }

    // The plugin traces every step to the console; keep test output readable unless asked.
    // Everything still goes to the (temporary) log file.
    if (!process.env.DROP_N_PASTE_TEST_VERBOSE) {
        const consoleLog = console.log
        console.log = (...args: unknown[]) => { if (args[0] !== '[tabby-drop-n-paste]') { consoleLog(...args) } }
    }

    const require = createRequire(import.meta.url)
    const angular = require(STUBS['@angular/core']) as { modules: Loaded['ngConfig'][] }
    const tabbyTerminal = require(STUBS['tabby-terminal']) as StubTabbyTerminal
    const electron = require(STUBS.electron) as StubElectron
    const plugin = require(BUNDLE) as Plugin
    const ngConfig = angular.modules[0]
    const config: FakeConfig = {
        store: { dropNPaste: { uploadPath: '', pasteTarget: 'upload-folder', dropTarget: 'upload-folder', cleanupDays: null } },
        saves: 0,
        save () { this.saves++; return Promise.resolve() },
    }
    const decoratorProvider = ngConfig.providers.find(p => p.provide === tabbyTerminal.TerminalDecorator)!

    loaded = {
        plugin,
        electron,
        tabbyTerminal,
        ngConfig,
        home,
        root,
        logFile: path.join(home, '.tabby-drop-n-paste.log'),
        requested,
        config,
        createDecorator: () => decoratorProvider.useFactory!(config),
    }
    return loaded
}
