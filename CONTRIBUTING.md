# Contributing to workbuddy-ssh-kit

Issues and pull requests are welcome in Chinese or English. Describe the user-visible problem, expected behavior, client and platform, and a small reproduction using a disposable host. Keep real SSH configuration, credentials, hostnames, browser launch URLs, logs and project files out of public reports. See [SECURITY.md](SECURITY.md) for private reporting.

## Development environment

Use macOS or Linux, Node.js 22.14+, npm, OpenSSH, and a supported Python 3 interpreter. The remote helper targets the Python 3.8 standard library. Install Ruff 0.17.7 in a development environment for Python checks. Chrome is needed for the browser tests. Only the WorkBuddy host test requires a desktop installation.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.cjs doctor
npm run dev
```

`npm run dev` launches a local browser and uses real SSH only after you pick a target. Set `SSH_KIT_DATA_DIR` to an absolute path in a private temporary directory to keep development settings separate. Use your own trusted test account. Avoid testing against production.

## Code map

| Location                                         | Responsibility                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `ssh-kit/`                                       | WorkBuddy manifest, MCP entry, icon and companion skill                     |
| `src/model.ts`, `src/store.ts`, `src/aliases.ts` | Validation, per-user workspace records and bounded alias discovery          |
| `src/tools.ts`, `src/service.ts`, `src/mcp.ts`   | Tool catalog, permission enforcement and MCP transport                      |
| `src/ssh.ts`, `src/remote.py`, `src/command.ts`  | OpenSSH lifecycle, descriptor-relative remote I/O and job supervision       |
| `src/cli.ts`, `src/panel.ts`                     | Local CLI, browser launch and authenticated loopback API                    |
| `ui/`                                            | Preact panel, MCP Apps bridge and local panel client                        |
| `marketplace/`, `scripts/`                       | Public connector metadata, offline packaging, verification and installation |
| `test/`                                          | Isolated protocol, storage, real SSH transport and browser tests            |

The agent obtains workspace IDs from `list_workspaces`. Every remote request resolves its ID again and checks the operation's minimum permission before it reaches OpenSSH. Only the fixed helper is included in the SSH command line. A bounded request travels on stdin and framed JSON returns on stdout. Keep prompts, progress, debug output and credentials off MCP stdout.

## Checks before a pull request

```sh
npm run format
npm run lint
ruff check src/remote.py
ruff format --check src/remote.py
npm test
npm run test:ui
npm run verify:release
```

- `npm test` uses real OpenSSH against loopback-only ssh2 servers with disposable Ed25519 keys. The fixture's configuration, login environment and known_hosts are separate from the user's SSH settings. It does not require a system SSH daemon.
- `npm run test:ui` runs headless Chrome and the official MCP Apps bridge in a sandboxed iframe. Set `CHROME_PATH` to choose a local Chromium executable. Use `SSH_KIT_SCREENSHOTS=1 npm run test:ui` only when refreshing documentation screenshots. The capture step uses a static copy of the fixture with sample paths and project IDs. Inspect the images before committing. Keep personal screenshots, local verification logs and panel URLs out of the repository and release assets.
- `npm run test:workbuddy` invokes the actual WorkBuddy desktop CLI in a temporary HOME, validates manifests, installs and upgrades a test plugin, then checks MCP connection and tool indexing. On macOS with sandbox-exec it also drives an isolated task with a loopback model and SSH fixture. The task verifies the project rules, rejected local tools and cross-project access, an edit and test, history resume, and A/B routing through the same generated connector JSON. It uses no real model credentials or user chat. Outside that task the host may check its bundled marketplaces. Override `WORKBUDDY_CLI_PATH` and `WORKBUDDY_CONFIG_DIR` if needed.
- `node --import tsx --test test/copy.test.ts test/binding.test.ts test/live.test.ts` exercises working copies and independent SSH sessions after a build. Set `SSH_KIT_COPY_SCREENSHOTS` to a private temporary directory when capturing working copy UI tests. Screenshots show temporary machine paths.
- `npm run test:openssh` is optional on macOS. It runs the system OpenSSH client and an unprivileged `sshd -i` over pipes with temporary keys and configuration. No listening port or Remote Login setting is required. It checks the CLI, real PTY, draft submission, three-way conflict and a missing trusted host key. Set `SSH_KIT_TEST_CLI` to the absolute path of a verified installed `cli.cjs` to check that build with isolated test data.
- `npm run test:remote` is opt-in. Set `SSH_KIT_TEST_HOST` to a disposable OpenSSH alias and `SSH_KIT_TEST_CONFIG` to an absolute path to a dedicated trusted config with host keys already verified. Use a low-privilege test account with Python 3.8+, key authentication, a POSIX shell and PTY support. The test creates two projects under one temporary directory, edits test data, executes a Python check in the foreground and background, opens an SSH PTY, checks automatic write-back and verifies cleanup. A transport failure can interrupt cleanup. No real host is selected by default. `SSH_KIT_TEST_CLI` can point to a verified installed build.
- `npm run verify:release` rebuilds the artifacts, checks contents, names and checksums, and starts the bundled CLI, the custom MCP configuration and the connector in temporary directories. It tests the npx invocation with a local tarball and offline npm.
- `npm run register` and `npm run install:workbuddy` target the real WorkBuddy profile unless directed elsewhere. These are opt-in local actions, outside the test suite.

## Change guidelines

Add a regression test for a bug and document new user-facing behavior. Keep TypeScript strict and Python free of third-party runtime dependencies. Register every new MCP tool in the permission table and describe it in the skill. Do not expose host enrollment or permission changes through MCP. Escape remote content on display, keep remote input out of local shell commands and never automatically retry operations with side effects.

Prefer focused pull requests. Do not commit `dist/`, `release/`, private data or local test state. Update [CHANGELOG.md](CHANGELOG.md) for visible changes. Maintainers follow [the release guide](docs/RELEASE.md) when preparing a version.
