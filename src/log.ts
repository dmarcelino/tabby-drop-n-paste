import * as os from 'os'
import * as path from 'path'

// The `version` in package.json, set by webpack at build time (see webpack.config.js).
export const VERSION: string = __PLUGIN_VERSION__

// Trace to the console AND to ~/.tabby-drop-n-paste.log (capped) so problems can be diagnosed without DevTools.
const LOG_FILE = path.join(os.homedir(), '.tabby-drop-n-paste.log')

export const log = (...a: unknown[]): void => {
    console.log('[tabby-drop-n-paste]', ...a)
    try {
        const fsx = require('fs') as typeof import('fs')
        try { if (fsx.statSync(LOG_FILE).size > 200 * 1024) { fsx.renameSync(LOG_FILE, LOG_FILE + '.old') } } catch { /* no file yet */ }
        fsx.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}\n`)
    } catch { /* never break the terminal because of logging */ }
}

// First thing the plugin does when Tabby loads it (this module is imported first by index.ts).
log('loaded v' + VERSION + ' on ' + process.platform + ' ' + process.arch)
