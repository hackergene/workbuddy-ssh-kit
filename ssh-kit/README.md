# ssh-kit

在 WorkBuddy 中管理 SSH 远程工作区。运行环境为 macOS 或 Linux、本机 Node.js 22.14+ 与 OpenSSH，远端需要有 Python 3.8+ 的 Linux 或 macOS。依赖已打包，无需在插件目录运行 npm install。

## 安装

校验并解压插件后，在此目录运行 `node workbuddy.mjs install`。需要本机 Python 3 和 WorkBuddy AI 附带的插件创建工具。默认使用 macOS 桌面版的 CLI，其他路径用 `WORKBUDDY_CLI_PATH` 指定。只注册到本地市场时用 `node workbuddy.mjs register`。若客户端没有相应工具，可用 `node dist/cli.cjs mcp-config` 输出自定义 MCP 配置并合并到 WorkBuddy 现有连接器列表。请保留插件目录和其他连接器条目。

## 开始使用

1. 在 WorkBuddy 安装并启用 ssh-kit 及其同名连接器。若客户端询问是否启动本地进程，请核对插件来源和入口 `dist/cli.cjs`。
2. 输入「打开 ssh-kit 本机管理面板」。添加工作区，选择 SSH 别名或输入地址。首次连接时通过管理员提供的指纹核验主机。
3. 选择远程目录和权限，然后输入「在远程工作区 api 搜索 timeout 配置并标注文件和行号」。将 api 换成你保存的名称。

用现有密钥或 ssh-agent 登录，不需要填 API 密钥。默认只读。选择「可编辑」可写文件，选择「可执行」可运行拥有该远程账户权限的任意命令，请使用低权限专用账户。移除工作区仅删除本地连接记录。插件不改变 WorkBuddy 原生文件栏或本地终端。

工作区配置在 WorkBuddy 提供的 CODEBUDDY_PLUGIN_DATA 或 PLUGIN_DATA 下。独立运行时请将 SSH_KIT_DATA_DIR 指向相同目录，否则使用 ~/.config/workbuddy-ssh-kit。远程文件、搜索结果和命令输出可能进入 WorkBuddy 会话。请先阅读随包 SECURITY.md。

## English

Run `node workbuddy.mjs install` from this folder to install the full plugin with the desktop CLI. For a custom MCP server, run `node dist/cli.cjs mcp-config` and merge its entry into your connector settings. Enable ssh-kit and its connector. Ask WorkBuddy to “Open the ssh-kit local panel”, select an OpenSSH alias, verify the host fingerprint and save a remote directory. Use an explicit workspace name in chat. Start read-only. Shell access grants all rights of the remote account. WorkBuddy's native file tree and terminal remain local.

The plugin bundles its dependencies and uses Node.js 22.14+ and OpenSSH on macOS or Linux. Remote Linux and macOS hosts need Python 3.8+ in their non-interactive PATH. No password or API key is collected. See SECURITY.md for data handling and limitations.
