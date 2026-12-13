# workbuddy-ssh-kit

[Download](https://github.com/hackergene/workbuddy-ssh-kit/releases/latest) · [简体中文](README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

**ssh-kit** brings SSH workspaces to WorkBuddy. Pick a host and a project directory in the local panel, then ask WorkBuddy to inspect code, edit a file or run tests there. OpenSSH handles authentication on your machine. No persistent service is installed on the remote.

![The remote workspace browser](docs/images/workspace-en.png)

Weather API is an example workspace. The panel starts empty until you add a host and a project folder.

## Install

Use macOS or Linux with Node.js 22.14+ and OpenSSH. The full plugin installer also needs local Python 3 and WorkBuddy's bundled plugin creator. The remote host must be a Linux or macOS system with Python 3.8+ on its non-interactive SSH PATH. Use an SSH key or agent.

Download [ssh-kit-1.0.1.zip](https://github.com/hackergene/workbuddy-ssh-kit/releases/download/v1.0.1/ssh-kit-1.0.1.zip), verify it against [SHA256SUMS](https://github.com/hackergene/workbuddy-ssh-kit/releases/download/v1.0.1/SHA256SUMS) and run these commands from your download directory.

```sh
unzip ssh-kit-1.0.1.zip
node ssh-kit/dist/cli.cjs doctor
node ssh-kit/workbuddy.mjs install
```

The installer validates and registers the plugin with WorkBuddy's local marketplace and invokes the desktop CLI to install it. It defaults to the macOS WorkBuddy AI path. Set `WORKBUDDY_CLI_PATH` to the bundled CLI's absolute `.mjs` path for other installations. For registration only, replace `install` with `register`.

From a source checkout, run `npm ci --ignore-scripts` followed by `npm run install:workbuddy`. Use `npm run dev` to try the standalone panel without installing the plugin.

### Custom connector option

Run `node ssh-kit/dist/cli.cjs mcp-config` in the download directory. Open **Experts · Skills · Connectors → Connectors → Custom connectors → Add MCP Server**. Merge the generated `ssh-kit` entry into `mcpServers`, preserving existing entries. Keep the unpacked directory in place. This option enables the MCP tools without installing the companion skill. Avoid enabling both paths at once.

## Open a remote workspace

1. Restart WorkBuddy, check that the connector is enabled and ask it to “Open the ssh-kit local management panel”.
2. Choose **Add workspace** to add a workspace. Enter an alias from `~/.ssh/config` or a hostname. Verify the first-use SHA-256 fingerprint with the server administrator through an independent channel.
3. Choose a narrow project directory. Name it `api`, keep read-only access and save.
4. Ask “Use ssh-kit to find all timeout settings in workspace api and report paths and line numbers.”

The panel follows the browser language and offers an English or Chinese switch in the header. The local browser handles setup, including host key confirmation. Clients supporting MCP Apps can render the workspace view inline. Native WorkBuddy file tools and terminals stay local. Upload files through the panel.

| Mode             | Capabilities                                                        |
| ---------------- | ------------------------------------------------------------------- |
| 只读 · `read`    | Browse, search, read UTF-8 files and download                       |
| 可编辑 · `edit`  | Also create directories, upload and change files                    |
| 可执行 · `shell` | Also run commands, manage jobs and open an interactive SSH terminal |

**Shell mode grants the full privileges of the remote account, including access outside the workspace.** Use a dedicated low-privilege account. Tool results may enter WorkBuddy history and model context. Read [SECURITY.md](SECURITY.md) before working with sensitive data.

File operations use relative paths and reject symlink traversal. Editing checks a SHA-256 precondition before atomic replacement. Uploads through the panel refuse collisions. The transfer limit is 8 MiB. Literal text search skips binary files and files above 2 MiB. Foreground commands run for up to 25 seconds. Background jobs live in the connector process for up to one hour. A disconnect never causes automatic command replay.

## CLI and data

The unpacked `dist/cli.cjs` supports `ui`, `doctor`, `mcp-config`, `add`, `list`, `remove`, `terminal` and `serve`. Run it with `--help` for arguments. The separate `workbuddy-ssh-kit-1.0.1.tgz` is a bundled CLI with no npm runtime dependencies or installation scripts.

The configuration directory is selected in order from `SSH_KIT_DATA_DIR`, `CODEBUDDY_PLUGIN_DATA`, `PLUGIN_DATA` and `~/.config/workbuddy-ssh-kit`. Use the panel opened by WorkBuddy for the correct plugin profile. A standalone CLI may use a different configuration. Removing a workspace forgets the local mapping and leaves remote files intact.

## Project

The GitHub project is named `workbuddy-ssh-kit`. The WorkBuddy plugin, connector and skill are named `ssh-kit`. See the [installation guide](docs/INSTALL.md) and [release process](docs/RELEASE.md) in Chinese.

The interaction model was inspired by [DeepSeek Harness SSH Toolkit](https://github.com/MaiwulanjiangMaiming/Deepseek-harness-SSH-toolkit). This independent implementation for WorkBuddy is available under the [MIT license](LICENSE).
