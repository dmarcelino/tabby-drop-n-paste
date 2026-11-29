# Terminal's current folder: server setup

## Rationale

The plugin can copy pasted and dropped files straight into the folder the shell on the server is in. The plugin runs on your computer, though, and cannot see that folder by itself: the shell has to report it in the terminal output. The plugin reads two such reports: `OSC 1337;CurrentDir=<folder>` (the [iTerm2 escape code](https://iterm2.com/documentation-escape-codes.html) that Tabby also reads), preceded by `OSC 1337;RemoteHost=<user>@<host>` naming the server, and `OSC 7;file://<host>/<path>`. Most shells send neither unless you set them up. The lines below send `RemoteHost` and `CurrentDir`.

Once the shell reports its folder:

- **Pasted files go to** › **Terminal's current folder** in Tabby → Settings → **Drop & Paste** copies pasted files there;
- **Dropped files go to** › **Terminal's current folder** does the same for dropped files;
- the drop overlay and the notification name that folder.

Add the line for your shell at the end of its startup file **on the server**, then open a new shell or log in again.

## Bash

`~/.bashrc`:

```sh
_tabby_cwd() { local s=$? t=/dev/tty; if [ -n "${TMUX-}" ]; then t=$(tmux display -p -t "${TMUX_PANE-}" '#{pane_active}#{window_active}#{client_control_mode}#{client_tty}' 2>/dev/null); t=${t#110}; fi; case $t in /dev/*) { printf '\e]1337;RemoteHost=%s@%s\a\e]1337;CurrentDir=%s\a' "${USER-}" "$HOSTNAME" "$PWD" > "$t"; } 2>/dev/null;; esac; return $s; }; [[ ";${PROMPT_COMMAND-};" == *";_tabby_cwd;"* ]] || PROMPT_COMMAND="_tabby_cwd${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
```

## Zsh

`~/.zshrc`:

```sh
_tabby_cwd() { local s=$? t=/dev/tty; if [ -n "${TMUX-}" ]; then t=$(tmux display -p -t "${TMUX_PANE-}" '#{pane_active}#{window_active}#{client_control_mode}#{client_tty}' 2>/dev/null); t=${t#110}; fi; case $t in /dev/*) { printf '\e]1337;RemoteHost=%s@%s\a\e]1337;CurrentDir=%s\a' "${USER-}" "$HOST" "$PWD" > "$t"; } 2>/dev/null;; esac; return $s; }; autoload -Uz add-zsh-hook; add-zsh-hook precmd _tabby_cwd
```

## Fish

`~/.config/fish/config.fish`:

```fish
function _tabby_cwd --on-event fish_prompt; set -l s $status; set -l t /dev/tty; if set -q TMUX; set t (tmux display -p -t "$TMUX_PANE" '#{pane_active}#{window_active}#{client_control_mode}#{client_tty}' 2>/dev/null); set t (string replace -r '^110' '' -- "$t"); end; if string match -q '/dev/*' -- "$t"; begin; printf '\e]1337;RemoteHost=%s@%s\a\e]1337;CurrentDir=%s\a' "$USER" "$hostname" "$PWD" > $t; end 2>/dev/null; end; return $s; end
```

## Check that it works

1. In Tabby → Settings → **Drop & Paste**, set **Dropped files go to** to **Terminal's current folder**.
2. Open a new SSH tab to the server (or log in again), `cd` to a folder you can write to, and let the prompt appear.
3. Drag a file from your computer over the tab, without dropping it. The overlay says *Drop to copy into &lt;folder&gt; on &lt;server&gt;*, with the folder you are in.

If it says *Drop to upload to &lt;server&gt; (terminal's current folder unknown)* instead, see [Troubleshooting](#troubleshooting).

The lines report the server's name and the folder before every prompt, so after each `cd` the next prompt updates it. They keep the exit status of your last command, print nothing, and add their hook only once, however often the startup file is read. The bash and zsh lines also work in a shell with `set -u`.

## tmux

tmux on the server drops folder reports from its panes, so Tabby's own line (below) does nothing there. The lines above work around this with no tmux setting: inside tmux they ask tmux whether their pane is the one on screen (the active pane of the active window, with a terminal attached), and only then write the report straight to the terminal tmux draws on. tmux keeps filtering all other output.

- After you switch panes or windows, the folder updates at the next prompt in the pane now shown: press Enter.
- **tomux** (tmux control mode): in [tomux](https://github.com/dmarcelino/tabby-tomux) tabs the lines write nothing, because the terminal there carries tmux's own protocol. The plugin asks tomux for the pane's folder instead, so tomux tabs work even with no line on the server. A folder reported by the shell still comes first. iTerm2's `tmux -CC` is control mode too, and the lines write nothing there either.
- A tmux too old to report whether its client is in control mode gets no report from the lines.
- With several terminals attached to the same session, the report goes to the one used most recently.
- We do not recommend `set -g allow-passthrough on` for this. It would let every program in every pane (a `cat` of an untrusted file, a server reached by a nested `ssh`) send raw control sequences to Tabby.

## Tabby's wiki line

Tabby's wiki page [Shell working directory reporting](https://github.com/Eugeny/tabby/wiki/Shell-working-directory-reporting) gives lines that send the same `OSC 1337;CurrentDir=` report from the prompt, for example in bash:

```sh
export PS1="$PS1\[\e]1337;CurrentDir="'$(pwd)\a\]'
```

If you already have them, the plugin works with them in Tabby's SSH tabs outside tmux, and you do not need to change anything there. They do not work inside tmux, and not in a local tab running `ssh`: they do not name the server, so the plugin cannot tell their report from one sent by the shell on your own computer. In either case, replace them with the line for your shell above. Tabby reads the report the lines above send too, so its **Copy current path** menu item and its SFTP panel keep working.

## Troubleshooting

When the plugin cannot copy into the terminal's current folder, it saves the files in a new subfolder of the upload folder, as it always does, and the notification says *Saved in the upload folder: …* followed by one of these reasons.

### *The terminal's current folder is unknown: see Settings > Drop & Paste.*

No usable report has arrived in this tab.

- **No prompt since the tab connected.** Reports are forgotten when the tab connects or reconnects. Press Enter to draw a new prompt.
- **The line is not loaded.** Check that it is in the startup file of the shell you actually use, on the server and not on your computer, and that you opened a new shell after adding it. `type _tabby_cwd` (bash, zsh) or `functions _tabby_cwd` (fish) shows whether the function exists.
- **bash reads `~/.bash_profile`, not `~/.bashrc`.** An SSH login starts a login shell, which reads `~/.bash_profile` (or `~/.bash_login` or `~/.profile`). Many systems source `~/.bashrc` from there, and some do not. Add this to `~/.bash_profile`:

  ```sh
  [ -f ~/.bashrc ] && . ~/.bashrc
  ```

- **Something later in the startup file replaces `PROMPT_COMMAND`** (bash). Keep the line at the very end of `~/.bashrc`.
- **Inside tmux, the pane was not on screen** when its last prompt was drawn. Press Enter in the pane now shown.
- **In a local tab running `ssh`**, only reports that arrive while `ssh` runs and name a machine other than this computer count; a folder reported by your local shell is never used. Press Enter once connected. Tabby's wiki line names no machine, so it does not count there: use the line above instead. A server whose name (its first label, ignoring case) is `localhost` or the same as your computer's also does not count.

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
- **Other shells**: only bash, zsh and fish lines are given. Any shell that prints `ESC ] 1337;CurrentDir=<absolute folder> BEL` (or `OSC 7`) before its prompt works.
- **Several terminals on one tmux session**: the report goes to the most recently used one.
- **csh and tcsh**: if your login shell on the server is csh or tcsh, a paste or drop fails with *Event not found* while the terminal's current folder has a `!` in its name. csh treats `!` as history even inside quotes.
