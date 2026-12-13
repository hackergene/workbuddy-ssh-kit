# Changelog

Version numbers follow [Semantic Versioning](https://semver.org/). Public releases use Git tags such as `v1.0.0`.

## [1.0.1](https://github.com/hackergene/workbuddy-ssh-kit/releases/tag/v1.0.1) · 2026-12-14

- Added `-h`, `-v` and `-V` and clearer usage errors for invalid CLI arguments.
- Fixed SSH host confirmation on Linux and handling of visual host keys.
- Fixed CRLF editing, preview line numbers, workspace ordering and job output in the panel.
- Aligned the plugin and connector on WorkBuddy 5.12.4 or later and clarified stale marketplace conflicts.
- Added repository and homepage links to the WorkBuddy plugin and CLI package, plus an issue tracker link for the CLI.
- Added a code of conduct and configured GitHub issue templates to direct vulnerability reports to a private channel.

## [1.0.0](https://github.com/hackergene/workbuddy-ssh-kit/releases/tag/v1.0.0) · Initial release · 2026-12-14

- Added the `ssh-kit` WorkBuddy skill, stdio MCP connector, local management panel and MCP Apps workspace view.
- Added OpenSSH profile discovery, first-use fingerprint confirmation, per-workspace permissions and connection reuse.
- Added directory browsing, paged text previews, literal and glob search, conflict-aware file editing and binary transfers.
- Added remote commands, cancellable jobs and a CLI for interactive SSH sessions.
- Added isolated SSH, browser and WorkBuddy integration tests, a release verifier, an offline installer and an optional GitHub Release based marketplace build.
