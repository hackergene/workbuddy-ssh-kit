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
- `npm run test:ui` runs headless Chrome and the official MCP Apps bridge in a sandboxed iframe. Set `CHROME_PATH` to choose a local Chromium executable. Use `TMPDIR=/tmp SSH_KIT_SCREENSHOTS=1 npm run test:ui` only when refreshing documentation screenshots. Inspect them before committing.
- `npm run test:workbuddy` invokes the actual WorkBuddy desktop CLI in an isolated temporary HOME, validates manifests, installs and upgrades a test plugin, then checks host logs for MCP connection and tool indexing. It does not send a chat prompt. The host may check its bundled marketplaces. Override `WORKBUDDY_CLI_PATH` and `WORKBUDDY_CONFIG_DIR` if the default paths do not apply.
- `npm run verify:release` rebuilds the artifacts, checks contents, names and checksums, and starts the bundled CLI, the custom MCP configuration and the connector in temporary directories. It tests the npx invocation with a local tarball and offline npm.
- `npm run register` and `npm run install:workbuddy` target the real WorkBuddy profile unless directed elsewhere. These are opt-in local actions, outside the test suite.

## Change guidelines

Add a regression test for a bug and document new user-facing behavior. Keep TypeScript strict and Python free of third-party runtime dependencies. Register every new MCP tool in the permission table and describe it in the skill. Do not expose host enrollment or permission changes through MCP. Escape remote content on display, keep remote input out of local shell commands and never automatically retry operations with side effects.

Prefer focused pull requests. Do not commit `dist/`, `release/`, private data or local test state. Update [CHANGELOG.md](CHANGELOG.md) for visible changes. Maintainers follow [the release guide](docs/RELEASE.md) when preparing a version.
