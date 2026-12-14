# ssh-kit

本插件包含 WorkBuddy 的 Skill、本机 stdio MCP 服务和 MCP Apps 面板。无需在解压目录运行 npm install。需要 macOS 或 Linux、Node.js 22.14+、OpenSSH 和可信密钥。远端需要支持非交互式 `python3` 3.8+ 的 Linux 或 macOS。完整安装还需本机 Python 3 和 WorkBuddy 的插件创建工具。

## 安装后如何打开

1. 核对包和校验值，在本目录执行 `node workbuddy.mjs install`。旧版升级用 `node workbuddy.mjs install --replace`。默认查找 macOS 桌面 CLI，其他路径用 `WORKBUDDY_CLI_PATH` 指定。也可以仅运行 `node workbuddy.mjs register`，或将 `node dist/cli.cjs mcp-config` 输出的 MCP 条目添加到自定义连接器。
2. 重新启动 WorkBuddy。启用 ssh-kit 及其同名连接器。卡片显示 **Unbind** 时关闭弹窗即可。核对启动程序指向安装版本的 `dist/cli.cjs serve`。
3. 在已有任务右侧 **Open terminal** 的本地终端中，进入本目录运行 `node workbuddy.mjs panel`。保持终端运行，点 **+ → Open browser**，在地址栏打开打印的完整临时地址。地址含密钥，切勿放入聊天。结束时按 Ctrl+C。另可让会话「打开 ssh-kit 本机管理面板」。
4. 从 SSH 配置添加主机，独立核实首次连接的指纹。优先选择项目子目录。默认只读，可编辑允许写入，可执行允许该 SSH 用户权限内的任意命令，包括访问项目外的路径。

## 分组、文件树与终端

1. 在本机管理面板选择 **WorkBuddy 项目 → 设置远程项目**。选择「已选文件」「项目文件」或「手动」，开启「让会话使用远端工具」，再点「创建远程项目」。常见主目录建议用「已选文件」。也可进入远端子目录并将其另存为单独工作区。
2. 复制项目路径，在 WorkBuddy 选 **New Task → Select Group → Select Local Folder**。Mac 可按 ⇧⌘G 粘贴。每个分组只关联一个项目目录。用 **View folder** 打开同步到本机的文本。
3. 在新任务和继续的任务中，核对 `list_workspaces` 返回 `bound: true` 和唯一匹配的 ID。若无法使用工具，通过项目页或 `node workbuddy.mjs project-connector` 复制 `ssh-kit-project` 配置，添加到自定义连接器，从对应分组新建任务。
4. 会话通过 MCP 直接操作远端。原生编辑器默认保存本地草稿，先查看改动再逐个提交。可选自动回写只处理已跟踪的稳定修改，不传播新文件和删除。遇到冲突时保留基线、本地稿和远端稿，合并后仍须单独提交。
5. 交互式 SSH 需要可执行权限。在专用终端进入工作副本，执行「在分组终端进入远端」中的命令。可选的新终端自动进入还需要用户自行加载 macOS zsh 片段，默认关闭。插件不会改写 `~/.zshrc`。

项目同步每轮最多传输 8 MiB，工作副本最多 200 个 UTF-8 文本文件，基线最多 64 MiB。检查在选中的本机面板、绑定的会话、专用项目终端或前台 `project watch` 运行时进行。移除或重新配置工作区会使旧 ID 失效。草稿、基线和冲突备份以明文保存在本机数据目录中的 `ssh-kit-projects/<id>` 和 `ssh-kit-records/<id>`。请阅读随包 SECURITY.md。

## English

Run `node workbuddy.mjs install` in this directory. Restart WorkBuddy and enable the ssh-kit connector. Run `node workbuddy.mjs panel` and open the private URL via **Open browser**. Never share the URL. Choose a trusted SSH alias, independently verify its fingerprint and save a project root. Start read-only. Commands in shell mode have all privileges of that SSH account.

Use **WorkBuddy project → Set up remote project** to choose file sync and route tasks to SSH. Copy the folder into **New Task → Select Group → Select Local Folder**. Verify a single matching ID and `bound: true` in `list_workspaces`. If needed, generate the dedicated connector with `node workbuddy.mjs project-connector`. The file tree holds local copies. Review and submit edits unless you enable automatic write-back. SSH terminal startup is optional. The installer never edits shell startup files.

Requirements include Node.js 22.14+, OpenSSH and Python 3 for the installer. Remote Linux or macOS hosts need Python 3.8+. Review SECURITY.md for trust boundaries, permissions and retained local files.
