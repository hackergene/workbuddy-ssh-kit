# Changelog

Version numbers follow [Semantic Versioning](https://semver.org/). Public releases use Git tags such as `v1.0.0`.

## [2.0.0-rc.2](https://github.com/hackergene/workbuddy-ssh-kit/releases/tag/v2.0.0-rc.2) · Pre-release · 2026-12-14

WorkBuddy groups require manual folder selection. Native file browsing uses a local text copy. Terminals start locally by default.

- Added WorkBuddy project setup with folder-based task routing, explicit selected-file or project sync, opt-in write-back and a print-only macOS zsh startup snippet. Existing working copies stay manual.
- Added a project-only connector that follows the task directory. A stale or invalid binding returns a structured error and keeps the MCP transport available.
- Added folder-based workspace creation and reviewed multi-file drag and drop. New child workspaces start read-only.
- Added native OpenSSH, optional independent host, project switching, history resume, sync interruption and lost-acknowledgement tests.
- Added a managed working copy for WorkBuddy's native file tree. Pull selected UTF-8 files, review local edits and explicitly submit each change. Conflicts keep the base, draft and remote versions.
- Added project-scoped MCP sessions, an explicit workspace pin and a directory-checked interactive SSH command for a dedicated terminal. The local panel and desktop connector now share a profile.
- Added real host, SSH isolation and UI regression tests, including batch selection, conflict recovery, stale reviews and project-level shell restrictions.
- Fixed a WorkBuddy AI 5.12.4 desktop connection failure when the plugin root was passed literally to Node.js. The local installer now binds and checks the versioned entry point. The public connector continues to use its pinned release download.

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
