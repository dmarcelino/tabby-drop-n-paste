// Quoting for a POSIX shell, shared by typed paths (paste.ts) and the host command (upload.ts).

/** Single-quotes a string for a POSIX shell when it holds anything a shell would interpret. */
export function shellQuote (p: string): string {
    return /^[A-Za-z0-9_./@%+=:,-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`
}

/**
 * Escapes with a backslash each character a shell would interpret, as terminals do for a dropped
 * file: the text stays a path that programs reading a bracketed paste recognise, and a shell that
 * gets it as part of a command line reads it back as one word and runs nothing in it.
 */
export function shellEscape (p: string): string {
    return p.replace(/[\s!"#$&'()*;<>?[\\\]^`{|}~]/g, '\\$&')
}
