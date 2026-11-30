# Security policy

## Supported versions

Only the latest release on npm gets security fixes.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub instead:
[Report a vulnerability](https://github.com/dmarcelino/tabby-drop-n-paste/security/advisories/new).

Include the plugin version, your Tabby version and OS, and steps to reproduce.

This plugin uploads files to SSH hosts and runs shell commands there, so reports about any of these are especially welcome:

- commands or paths that could be injected through file names or settings
- files written outside the intended upload folder on the host
- clipboard or dropped content uploaded when it shouldn't be

Third-party code bundled into the package (node-tar and its dependencies) is watched by Dependabot. A vulnerability in one of those is still worth reporting if it affects this plugin.
