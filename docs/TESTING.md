# Testing in a running Tabby

Results of checks done by hand in a running Tabby, newest first. The automated tests (`npm test`) run against fakes; this file records what was seen in Tabby itself. Write down only what was actually checked.

For each entry: date, OS, Tabby version, how the plugin was installed (Settings → Plugins, or linked from source), and what was checked with its result. After a release, also how long it took until the version was listed in Settings → Plugins, or that it wasn't listed yet.

## 2026-11-29: 0.1.0 installed from Settings → Plugins

- OS: Windows (version not recorded).
- Tabby version: not recorded.
- Installed from Settings → Plugins, searching `drop-n-paste`, after the release workflow published 0.1.0 to npm.
- Listing: the plugin was listed as soon as it was searched for, a few minutes after the publish. npm's search API already returned 0.1.0 for `keywords:tabby-plugin` about 5 minutes after the publish.
- Result: installed, and the plugin works. Which pastes and drops were tried, the "is active" notification and the `loaded v0.1.0` log line were not recorded separately.
