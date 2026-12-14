# workbuddy-ssh-kit

[Download 2.0.0-rc.2 (pre-release)](https://github.com/hackergene/workbuddy-ssh-kit/releases/tag/v2.0.0-rc.2) · [Stable release](https://github.com/hackergene/workbuddy-ssh-kit/releases/latest) · [简体中文](README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

**ssh-kit** brings SSH workspaces to WorkBuddy. Pick a host and a project directory in the local panel, then ask WorkBuddy to inspect code, edit a file or run tests there. OpenSSH handles authentication on your machine. No persistent service is installed on the remote.

![The remote workspace browser](docs/images/workspace-en.png)

Screenshots use an isolated fixture with sample hosts, paths and workspace IDs. A fresh installation starts with an empty list.

## Use one WorkBuddy group per remote project

These steps require the **2.0.0-rc.2 pre-release**. Stable 1.0.1 predates project support. Link the local folder manually the first time. Tasks use ssh-kit tools for remote operations. WorkBuddy's native tree shows a local copy of synced text files and new terminals start locally by default.

1. Close the connector card if it says **Unbind**. Ask an existing task to “Open the ssh-kit local management panel” to launch your default browser. To stay in WorkBuddy, open a local terminal in a task's right panel and run `npm run panel:workbuddy` from the source root or `node workbuddy.mjs panel` from the extracted plugin. Keep it running and paste its private URL into **+ → Open browser**. Keep the URL out of chat.
2. Select **Add workspace → Import from SSH config**, choose a host alias and click **Connect & browse**. Verify the fingerprint, navigate to the project root and click **Use this folder**. An existing parent workspace lets you browse into a subfolder and use **Save this folder as a workspace**. Under **WorkBuddy project → Set up remote project**, choose manual, selected files or eligible project files. Enable **Route tasks to SSH** and create the project.
3. Copy the generated folder path into **New Task → Select Group → Select Local Folder**. Link just that folder to a group. Use **View folder** for the local text projection.
4. Copy the verification prompt. On new and resumed tasks verify `bound: true` and exactly one matching ID from `list_workspaces`. The optional `ssh-kit-project` connector follows the task folder. Generate it with `node workbuddy.mjs project-connector` if needed.
5. MCP tools access remote files directly. Native editor changes stay local until reviewed and submitted unless you turn on automatic write-back. Dedicated SSH terminals check the selected project. Optional automatic startup on macOS requires a separate zsh snippet. The installer never changes your shell startup files.

Up to 200 text files and 64 MiB of baselines can be tracked. Remote changes are checked about every five seconds while a bound connector, selected local panel or project terminal is running. Write-back requires edit or shell access. Conflicts, uncertain writes and merged drafts require review. New local files and deletions never propagate automatically. Local drafts and conflict backups persist in plaintext. See the [project guide in Chinese](docs/WORKING-COPY.md) and [security notes](SECURITY.md).

## Install

Use macOS or Linux with Node.js 22.14+ and OpenSSH. The full plugin installer also needs local Python 3 and WorkBuddy's bundled plugin creator. The remote host must be a Linux or macOS system with Python 3.8+ on its non-interactive SSH PATH. Use an SSH key or agent.

Download the [full plugin archive](https://github.com/hackergene/workbuddy-ssh-kit/releases/download/v2.0.0-rc.2/ssh-kit-2.0.0-rc.2.zip), verify its digest against [SHA256SUMS](https://github.com/hackergene/workbuddy-ssh-kit/releases/download/v2.0.0-rc.2/SHA256SUMS) and run the following from its directory. To upgrade, back up your changes to the installed plugin and append `--replace` to the last command.

```sh
unzip ssh-kit-2.0.0-rc.2.zip
node ssh-kit/dist/cli.cjs doctor
node ssh-kit/workbuddy.mjs install
```

The installer validates and registers the plugin with WorkBuddy's local marketplace and invokes the desktop CLI to install it. It defaults to the macOS WorkBuddy AI path. Set `WORKBUDDY_CLI_PATH` to the bundled CLI's absolute `.mjs` path for other installations. For registration only, replace `install` with `register`.

From a source checkout, run `npm ci --ignore-scripts` followed by `npm run install:workbuddy`. Use `npm run dev` to try the standalone panel without installing the plugin.

### Custom connector option

Run `node ssh-kit/dist/cli.cjs mcp-config` in the download directory. Open **Experts · Skills · Connectors → Connectors → Custom connectors → Add MCP Server**. Merge the generated `ssh-kit` entry into `mcpServers`, preserving existing entries. Keep the unpacked directory in place. This option enables the MCP tools without installing the companion skill. Avoid duplicate generic connectors. Use the dedicated project configuration above when a task requires folder-based routing.

## Open a remote workspace

1. Restart WorkBuddy, check that the connector is enabled and ask it to “Open the ssh-kit local management panel”.
2. Choose **Add workspace** to add a workspace. Enter an alias from `~/.ssh/config` or a hostname. Verify the first-use SHA-256 fingerprint with the server administrator through an independent channel.
3. Choose a narrow project directory. Name it `api`, keep read-only access and save.
4. Ask “Use ssh-kit to find all timeout settings in workspace api and report paths and line numbers.”

The panel follows the browser language and offers an English or Chinese switch in the header. The local browser handles setup, including host key confirmation. Clients supporting MCP Apps can render the workspace view inline. Upload through the Files tab, including drag and drop for up to 20 files and 64 MiB per batch. Chat attachments remain with WorkBuddy.

| Mode             | Capabilities                                                        |
| ---------------- | ------------------------------------------------------------------- |
| 只读 · `read`    | Browse, search, read UTF-8 files and download                       |
| 可编辑 · `edit`  | Also create directories, upload and change files                    |
| 可执行 · `shell` | Also run commands, manage jobs and open an interactive SSH terminal |

**Shell mode grants the full privileges of the remote account, including access outside the workspace.** Use a dedicated low-privilege account. Tool results may enter WorkBuddy history and model context. Read [SECURITY.md](SECURITY.md) before working with sensitive data.

File operations use relative paths and reject symlink traversal. Editing checks a SHA-256 precondition before atomic replacement. Uploads through the panel refuse collisions. The transfer limit is 8 MiB. Literal text search skips binary files and files above 2 MiB. Foreground commands run for up to 25 seconds. Background jobs live in the connector process for up to one hour. A disconnect never causes automatic command replay.

## CLI and data

The unpacked `dist/cli.cjs` supports `ui`, `doctor`, `mcp-config`, `add`, `list`, `remove`, `copy`, `project`, `shell-init`, `terminal` and `serve`. Run it with `--help` for arguments. The separate CLI archive has no npm runtime dependencies or installation scripts.

The configuration directory is selected in order from `SSH_KIT_DATA_DIR`, `CODEBUDDY_PLUGIN_DATA`, `PLUGIN_DATA` and `~/.config/workbuddy-ssh-kit`. Use the panel opened by WorkBuddy for the correct plugin profile. A standalone CLI may use a different configuration. Removing a workspace forgets the local mapping and leaves remote files intact.

## Project

The GitHub project is named `workbuddy-ssh-kit`. The WorkBuddy plugin, connector and skill are named `ssh-kit`. See the [installation guide](docs/INSTALL.md) and [release process](docs/RELEASE.md) in Chinese.

The interaction model was inspired by [DeepSeek Harness SSH Toolkit](https://github.com/MaiwulanjiangMaiming/Deepseek-harness-SSH-toolkit). This independent implementation for WorkBuddy is available under the [MIT license](LICENSE).
