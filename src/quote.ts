// Quoting for a POSIX shell, shared by typed paths (paste.ts) and the host command (upload.ts).

/** Single-quotes a string for a POSIX shell when it holds anything a shell would interpret. */
export function shellQuote (p: string): string {
    return /^[A-Za-z0-9_./@%+=:,-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`
}
