// SPDX-License-Identifier: MIT
// The site's pages: where each one's body lives, its metadata and its FAQ.
// Every statement about the plugin must match README.md (see AGENTS.md).

export const ORIGIN = 'https://tabby-drop-n-paste.dariomarcelino.com'
export const REPO = 'https://github.com/dmarcelino/tabby-drop-n-paste'
export const NPM = 'https://www.npmjs.com/package/tabby-drop-n-paste'

/** Links in the header, in order. `page` marks the entry for a page of this site; `children` makes a menu. */
export const NAV = [
    { label: 'Home', href: '/', page: 'home' },
    { label: 'Claude Code over SSH', href: '/paste-images-claude-code-ssh/', page: 'claude-code' },
    {
        label: 'Tabby Plugins',
        children: [
            { label: 'tabby-tomux', href: 'https://tabby-tomux.dariomarcelino.com/' },
            { label: 'tabby-bell-indicator', href: 'https://tabby-bell-indicator.dariomarcelino.com/' },
            { label: 'tabby-browser-picker', href: 'https://tabby-browser-picker.dariomarcelino.com/' },
        ],
    },
    { label: 'Source', href: REPO },
    { label: 'npm', href: NPM },
]

const author = { '@type': 'Person', name: 'Dário Marcelino', url: 'https://dariomarcelino.com/' }

/**
 * Each page: `id` (matches NAV `page`), `path` (URL path), `out` (file in the output folder),
 * `content` (body in site/content/), `title`, `description`, `faq` (rendered where the body
 * has `{{faq}}`, and as FAQPage JSON-LD), `jsonLd` (other JSON-LD objects), `inSitemap`.
 * FAQ answers are HTML; the JSON-LD gets their text.
 */
export const PAGES = [
    {
        id: 'home',
        path: '/',
        out: 'index.html',
        content: 'index.html',
        title: 'tabby-drop-n-paste: paste files and screenshots into SSH tabs in Tabby',
        description: 'Free Tabby plugin: paste or drop files and screenshots into an SSH tab. It uploads them to the server and types their paths, for Claude Code, Codex or a shell.',
        inSitemap: true,
        jsonLd: [{
            '@type': 'SoftwareApplication',
            name: 'tabby-drop-n-paste',
            description: 'A plugin for the Tabby terminal that uploads pasted or dropped files, folders and screenshots to the SSH host and types their remote paths.',
            applicationCategory: 'DeveloperApplication',
            applicationSubCategory: 'Tabby terminal plugin',
            operatingSystem: 'Windows, macOS, Linux',
            url: `${ORIGIN}/`,
            downloadUrl: NPM,
            installUrl: `${ORIGIN}/#install`,
            screenshot: `${ORIGIN}/og-image.png`,
            license: 'https://opensource.org/license/mit',
            isAccessibleForFree: true,
            author,
            sameAs: [REPO, NPM],
        }],
        faq: [
            {
                q: 'How do I upload a file to an SSH server from Tabby?',
                a: '<p>With the plugin installed, copy the file in your file manager and paste it into the SSH tab, or drag it onto the tab. It is uploaded over the tab’s connection and its path on the server is typed at the cursor. Without the plugin, Tabby offers Zmodem transfers and an SFTP panel.</p>',
            },
            {
                q: 'Does anything need to be installed on the server?',
                a: '<p>No. The server only needs POSIX <code>sh</code> and <code>tar</code>, plus <code>mkdir</code>, <code>date</code>, <code>chmod</code>, <code>find</code>, <code>mv</code> and <code>id</code>, standard tools on Linux and macOS servers. If <code>tar</code> is missing, the paste stops before anything is sent and Tabby pastes normally.</p>',
            },
            {
                q: 'Can the files go to the folder I’m working in?',
                a: `<p>Yes. In Settings → Drop &amp; Paste, set <strong>Pasted files go to</strong> or <strong>Dropped files go to</strong> to <strong>Terminal’s current folder</strong>. The shell on the server has to report its folder, which takes one line in its startup file: see the <a href="${REPO}/blob/main/docs/terminal-folder-setup.md">setup guide</a>. In tmux on the server and in tomux tabs, the plugin can usually find the folder without that line. A file with the same name already there is kept: the new one arrives as <code>report_2.pdf</code>.</p>`,
            },
            {
                q: 'What happens when I paste text?',
                a: '<p>Tabby pastes it as usual. The plugin only acts when the clipboard holds copied files or folders, or an image and no text. Local tabs that aren’t running <code>ssh</code> are left alone too.</p>',
            },
            {
                q: 'What if the upload fails?',
                a: '<p>You see a notification saying why, and Tabby does its normal paste or drop instead, so nothing you pasted is lost. Pastes over 100 MB or 1,000 files are refused the same way.</p>',
            },
            {
                q: 'Can other users on the server see my uploads?',
                a: '<p>Not in the upload folder: folders there are mode 700 and files have no group or other permissions, even while they are being written. Files copied into the terminal’s current folder follow your umask, like <code>scp</code>.</p>',
            },
            {
                q: 'Is it free?',
                a: `<p>Yes. It is open source under the MIT License. The <a href="${REPO}">source is on GitHub</a>, and so are <a href="${REPO}/issues">bug reports and ideas</a>.</p>`,
            },
        ],
    },
    {
        id: 'claude-code',
        path: '/paste-images-claude-code-ssh/',
        out: 'paste-images-claude-code-ssh/index.html',
        content: 'paste-images-claude-code-ssh.html',
        title: 'How to paste screenshots into Claude Code over SSH | tabby-drop-n-paste',
        description: 'Why a copied screenshot doesn’t reach Claude Code or Codex on a server over SSH, the usual workarounds, and how to paste images and files in Tabby.',
        inSitemap: true,
        jsonLd: [{
            '@type': 'TechArticle',
            headline: 'How to paste screenshots into Claude Code over SSH',
            url: `${ORIGIN}/paste-images-claude-code-ssh/`,
            author,
            about: ['Claude Code', 'Codex', 'SSH', 'Tabby'],
        }],
        faq: [
            {
                q: 'Why can’t Claude Code see my clipboard over SSH?',
                a: '<p>Over SSH, Claude Code runs on the server, so it looks for images on the server, not on your computer. Your terminal sends it what you type and paste as text, and a copied screenshot is an image, so in most setups it doesn’t arrive. The image has to be copied to the server, and Claude Code given its path.</p>',
            },
            {
                q: 'Does it work with Codex and other terminal apps?',
                a: '<p>Yes. Codex works the same way as Claude Code: each path is sent as its own paste, as when you drag a file onto a local terminal. Any app or shell that accepts a file path works. At a shell prompt, the path is escaped or quoted so it stays one word.</p>',
            },
            {
                q: 'Can I paste files and folders, not just screenshots?',
                a: '<p>Yes. Copy any file or folder in your file manager, or several at once, and paste. They keep their names, and folders arrive with everything inside. Up to 100 MB and 1,000 files per paste.</p>',
            },
            {
                q: 'Where do the files end up on the server?',
                a: '<p>In a new folder per paste under <code>~/.cache/tabby-drop-n-paste/</code>, cleaned up after 7 days by default. You can choose another upload folder, or have pastes and drops go straight into the terminal’s current folder, in Settings → Drop &amp; Paste.</p>',
            },
            {
                q: 'Does it work with tmux on the server?',
                a: '<p>Yes. tmux on the server doesn’t change how files are uploaded. A local tmux is different: in a local tab running <code>ssh</code>, start <code>ssh</code> directly from the tab’s shell, not inside a local tmux or screen.</p>',
            },
        ],
    },
    {
        id: '404',
        path: '/404.html',
        out: '404.html',
        content: '404.html',
        title: 'Page not found | tabby-drop-n-paste',
        description: 'This page doesn’t exist. tabby-drop-n-paste is a Tabby plugin that pastes files and screenshots into SSH tabs.',
        inSitemap: false,
        noindex: true,
        jsonLd: [],
        faq: [],
    },
]
