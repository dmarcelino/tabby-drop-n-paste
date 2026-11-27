import { log } from './log'

// Diagnostics: do real Cmd/Ctrl+V key presses and DOM paste events reach the page? (logged to the trace file)
let diagInstalled = false
export function installDiagnostics (): void {
    if (diagInstalled || typeof document === 'undefined') { return }
    diagInstalled = true
    const where = (el: EventTarget | null) => el ? `${(el as Element).tagName}.${String((el as Element).className || '').slice(0, 40)}` : 'null'
    document.addEventListener('keydown', e => {
        if ((e.key || '').toLowerCase() === 'v' && (e.metaKey || e.ctrlKey)) { log(`keydown v meta=${e.metaKey} ctrl=${e.ctrlKey} shift=${e.shiftKey} target=${where(e.target)} defaultPrevented=${e.defaultPrevented}`) }
    }, true)
    document.addEventListener('paste', e => {
        log(`DOM paste event target=${where(e.target)} types=${e.clipboardData ? Array.from(e.clipboardData.types).join(',') : 'none'}`)
    }, true)
}
