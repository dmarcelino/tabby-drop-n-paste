import { findLocalSsh } from './localSsh'
import { uploadViaBuiltinSsh, uploadViaSystemSsh } from './upload'
import type { PluginTab, Transport } from './types'

/** How to upload for this tab: Tabby's SSH connection, the local shell's running `ssh`, or null (nothing to do). */
export async function resolveTransport (tab: PluginTab): Promise<Transport | null> {
    if (tab.sshSession) {
        const ssh = tab.sshSession.ssh
        if (ssh && typeof ssh.openSessionChannel === 'function') { return { kind: 'tabby-ssh', upload: (archive, options) => uploadViaBuiltinSsh(ssh, archive, options) } }
        return { kind: 'tabby-ssh', upload: async () => { throw new Error('SSH session not ready') } }
    }
    const target = await findLocalSsh(tab)
    if (target) { return { kind: 'system-ssh', target, upload: (archive, options) => uploadViaSystemSsh(target, archive, options) } }
    return null
}
