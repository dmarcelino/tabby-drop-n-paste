# Terminal's current folder: server setup

## Rationale

The plugin can copy pasted and dropped files straight into the folder the shell on the server is in. The plugin runs on your computer, though, and cannot see that folder by itself: the shell has to report it in the terminal output. The plugin reads two such reports: `OSC 1337;CurrentDir=<folder>` (the [iTerm2 escape code](https://iterm2.com/documentation-escape-codes.html) that Tabby also reads) and `OSC 7;file://<host>/<path>`. Most shells send neither unless you set them up.

The lines below are those of Tabby's wiki page [Shell working directory reporting](https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting). They send `OSC 1337;CurrentDir=` before every prompt. If you already set up the server from that page, you need nothing more.

Once the shell reports its folder:

- **Pasted files go to** › **Terminal's current folder** in Tabby → Settings → **Drop & Paste** copies pasted files there;
- **Dropped files go to** › **Terminal's current folder** does the same for dropped files;
- the drop overlay and the notification name that folder.

Add the line for your shell at the end of its startup file **on the server**, then open a new shell or log in again.

## Bash

`~/.bash_profile`:

```sh
export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'
```

Put it at the end of the file, after anything else that sets `PS1`.

**If you have no `~/.bash_profile` yet**, creating one makes bash stop reading `~/.profile` at login, and with it the `~/.bashrc` that `~/.profile` loads on many systems (Debian and Ubuntu among them). The prompt, aliases and `PATH` set in those files would then stop loading. If you have a `~/.profile`, keep `. ~/.profile` as the first line of the new `~/.bash_profile`, and add Tabby's line after it.

## Zsh

`~/.zshrc`:

```sh
precmd () { echo -n "\x1b]1337;CurrentDir=$(pwd)\x07" }
```

Put it at the end of the file. It defines the `precmd` function, so it replaces a `precmd` defined earlier in the file, and a `precmd` defined later replaces it.

## Fish

`~/.config/fish/config.fish`:

```fish
function __tabby_working_directory_reporting --on-event fish_prompt
    echo -en "\e]1337;CurrentDir=$PWD\x7"
end
```

## Check that it works

1. In Tabby → Settings → **Drop & Paste**, set **Dropped files go to** to **Terminal's current folder**.
2. Open a new SSH tab to the server (or log in again), `cd` to a folder you can write to, and let the prompt appear.
3. Drag a file from your computer over the tab, without dropping it. The overlay says *Drop to copy into &lt;folder&gt; on &lt;server&gt;*, with the folder you are in.

If it says *Drop to upload to &lt;server&gt; (terminal's current folder unknown)* instead, see [Troubleshooting](#troubleshooting).

The line reports the folder before every prompt, so after each `cd` the next prompt updates it.

## tmux users

There is nothing to set up for tmux on the server. tmux drops the shell's folder reports, and starting tmux makes the folder reported before it unknown. So in a built-in SSH tab, the plugin asks tmux itself, over the tab's own connection, for the folder of the pane on screen in the tab's own tmux client. tmux knows each pane's folder without any shell setup. After you switch panes or windows, the next paste or drop goes to the pane now shown, with no need to press Enter.

[tomux](https://github.com/dmarcelino/tabby-tomux) tabs need no setup either: the plugin asks tomux for the pane's folder.

The folder stays unknown, and files go to the upload folder, in these cases:

- **A local tab running `ssh`** into a server running tmux. The upload goes over a second `ssh` connection, so the plugin cannot find the tab's tmux client.
- **Another tab open to the same server as the same user.** Tabby uses one SSH connection for all those tabs, so the plugin cannot tell which tab a tmux client belongs to. It asks tmux only while the tab is the only terminal on its connection.
- **The pane on screen runs `ssh`.** Its folder is on another machine.
- **tmux started with its own socket** (`tmux -L <name>` or `tmux -S <path>`). The plugin asks only tmux's default socket.
- **No `ps` on the server.** The plugin needs it to find the tab's tmux client.

A tmux configured without the alternate screen is different: the folder reported before tmux started is kept. See [Limits](#limits).

### If you added the older `_tabby_cwd` function

Earlier versions of this plugin gave a long line, on its settings page and in this guide, that defines a `_tabby_cwd` function. Replace it with Tabby's line for your shell above. The function still works, but its reports come first: the plugin asks tmux only when no folder has been reported. So after you switch panes, files go to the folder of the pane shown before, until you press Enter. With Tabby's line, tmux gives the folder of the pane on screen.

## Troubleshooting

When the plugin cannot copy into the terminal's current folder, it saves the files in a new subfolder of the upload folder, as it always does, and the notification says *Saved in the upload folder: …* followed by one of these reasons.

### *The terminal's current folder is unknown: see Settings > Drop & Paste.*

No usable report has arrived in this tab.

- **No prompt since the tab connected.** Reports are forgotten when the tab connects or reconnects. Press Enter to draw a new prompt.
- **The line is not loaded.** Check that it is in the startup file of the shell you actually use, on the server and not on your computer, and that you opened a new shell after adding it. `echo "$PS1"` (bash) should show `1337;CurrentDir`, and `functions precmd` (zsh) or `functions __tabby_working_directory_reporting` (fish) should show the line.
- **`PS1` or `precmd` is set again after the line.** In bash, a startup file read after the line can set `PS1` again: put the line at the very end of `~/.bash_profile`, after `. ~/.profile`. A `bash` you start by hand reads only `~/.bashrc`. It keeps the prompt with the line, unless `~/.bashrc` sets `PS1` again: then add the line at the end of `~/.bashrc` too. In zsh, a `precmd` defined after the line replaces it: put the line at the very end of `~/.zshrc`, or add its `echo` to your own `precmd`.
- **A prompt framework** (starship, oh-my-posh, powerlevel10k, …) can rebuild `PS1` before every prompt or replace `precmd`, and the line is lost. Check the framework's documentation for a way to print text before each prompt, and print the report from there.
- **A full-screen program was opened since the last prompt** (`vim`, `less`, `htop`, …). Opening one makes the folder unknown until the next prompt. Paste again from the prompt once it exits.
- **Inside tmux**: another tab open to the same server as the same user, a pane running `ssh`, or a tmux the plugin cannot reach (its own socket, no `ps` on the server). See [tmux users](#tmux-users).
- **In a local tab running `ssh`**, only reports that arrive while `ssh` runs count; a folder reported by your local shell is never used. If no report has arrived since `ssh` connected, press Enter to draw a new prompt. A report that names this computer, such as `OSC 7` from a server called `localhost`, does not count either.

### *&lt;folder&gt; does not exist on the server.*

The last reported folder is not there, on the server the upload goes to.

- **The folder was deleted or renamed** after the prompt was drawn. `cd` to an existing folder.
- **The report came from somewhere else**: a nested `ssh`, `su`, `sudo -s` or `docker exec` with the line in its own startup file reports a folder of another machine, user or container. Exit back to the shell of the server the tab is connected to and press Enter.

### *&lt;folder&gt; cannot be written on the server.*

Your user on the server cannot create files in that folder (it needs write and execute permission), for example `/etc` or another user's home folder. `cd` to a folder you can write to, or check its permissions with `ls -ld .`.

The plugin never creates the terminal's folder and never changes its permissions.

## Limits

- **Nested `ssh`, `su`, containers**: a shell reached through a nested `ssh`, `su`, `sudo -s` or `docker exec` reports its own folder, which may belong to another machine or user, while the upload still goes to the server the tab is connected to. The overlay and the notification always name the folder, so you can tell.
- **Local tabs running `ssh`**: a folder reported by the local shell (before `ssh`, or after `exit`) is never used for an upload.
- **Full-screen programs**: opening `vim`, `less`, tmux or any other program that switches to the full screen makes the folder unknown until the next prompt.
- **tmux without the alternate screen**: a tmux configured not to switch to the full screen (for example with `smcup@` in `terminal-overrides`) keeps the folder reported before tmux started. Files then go to that folder, not to the pane's. The overlay and the notification name the folder, so you can tell.
- **Other shells**: only bash, zsh and fish lines are given. Any shell that prints `ESC ] 1337;CurrentDir=<absolute folder> BEL` (or `OSC 7`) before its prompt works.
- **csh and tcsh**: if your login shell on the server is csh or tcsh, a paste or drop fails with *Event not found* while the terminal's current folder has a `!` in its name. csh treats `!` as history even inside quotes.
