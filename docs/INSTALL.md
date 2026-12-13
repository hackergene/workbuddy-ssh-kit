# 安装、使用与排障

[首页](../README.md) · [安全说明](../SECURITY.md) · [发布包区别](RELEASE.md)

## 选一条安装路径

- **完整插件**包含 WorkBuddy 技能、连接器、面板和运行代码，适合日常使用。内置插件工具负责写入客户端配置。
- **自定义 MCP 连接器**适合没有本地市场入口的客户端，只连接 MCP 服务。需要在聊天中明确使用 `ssh-kit`。
- **独立面板**适合先检查 SSH 配置。它不会为 WorkBuddy 自动注册连接器。

同一份 WorkBuddy 配置中只需启用一种接入方式。若并存，可能出现重名工具和各自独立的任务列表。

## 完整插件

在可信来源拿到 `ssh-kit-1.0.1.zip` 和校验值，先核对所需文件，再解压。可在 macOS 下用 `shasum -a 256 ssh-kit-1.0.1.zip` 或在 Linux 下用 `sha256sum ssh-kit-1.0.1.zip`。

```sh
unzip ssh-kit-1.0.1.zip
node ssh-kit/dist/cli.cjs doctor
node ssh-kit/workbuddy.mjs install
```

脚本调用客户端附带的 `validate_plugin.py` 和 `register_plugin.py`，把经过校验的文件复制到 `plugins/marketplaces/workbuddy-plugins-local/ssh-kit`，然后使用客户端 CLI 安装并启用 `ssh-kit@workbuddy-plugins-local`。希望只注册市场条目时运行 `node ssh-kit/workbuddy.mjs register`。源码对应命令是 `npm run install:workbuddy` 和 `npm run register`。

安装器优先使用 `WORKBUDDY_CONFIG_DIR`，缺省依次查找含内置创建工具的 `~/.workbuddy-ai`、`~/.workbuddy`。默认 CLI 路径是 `/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs`。若客户端装在其他目录，设置 `WORKBUDDY_CLI_PATH` 为实际的绝对路径。内置 CLI 的位置与行为可能随版本改变。没有这套工具时用下方自定义方式。

完全退出并重新打开 WorkBuddy。在连接器列表中确认来自插件的 `ssh-kit` 已启用。首次启动若出现本地进程授权，核对入口是安装目录下的 `dist/cli.cjs serve`。插件不要求填 WorkBuddy API 密钥或向远端上传私钥。

## 自定义 MCP 连接器

把解压出的 `ssh-kit` 文件夹放在固定位置。以下命令仅输出一段 JSON，不会覆盖客户端设置。

```sh
node ssh-kit/dist/cli.cjs mcp-config
```

在 WorkBuddy 桌面版打开「专家 · 技能 · 连接器 → 连接器 → 自定义连接器 → 添加 MCP Server」。英文界面为 **Experts · Skills · Connectors → Connectors → Custom connectors → Add MCP Server**。在空配置中粘贴输出并保存。若已有 `mcpServers`，仅合并其中的 `ssh-kit` 条目，保留其他连接器。此配置使用绝对路径，移动目录或更换 Node 安装位置后要重新生成。

已构建源码可用 `node dist/cli.cjs mcp-config`。已安装独立 CLI 可用 `workbuddy-ssh-kit mcp-config`。上述配置直接启动程序，不依赖插件专用的根目录变量。

## 独立面板与命令行

解压后用 `node ssh-kit/dist/cli.cjs ui`，或在源码根目录用 `npm run dev`。另可把已经校验的 CLI 压缩包安装到个人目录。

```sh
npm install --offline --ignore-scripts --global --prefix "$HOME/.local" ./workbuddy-ssh-kit-1.0.1.tgz
export PATH="$HOME/.local/bin:$PATH"
workbuddy-ssh-kit doctor
workbuddy-ssh-kit ui
```

没有桌面浏览器时，`ui --no-open` 会把带临时密钥的本机地址输出到终端。仅在同一台可信设备上打开，不要复制到聊天、日志或工单。面板只监听 `127.0.0.1`，连续 30 分钟没有通过认证的请求时关闭。独立进程可用 Ctrl+C 结束。

已有可信别名和指纹时可以直接添加。以下示例中的 `dev-host` 是自己的 OpenSSH 别名，`api` 是显示名。

```sh
workbuddy-ssh-kit add api dev-host /srv/api --mode read
workbuddy-ssh-kit list
workbuddy-ssh-kit --help
```

`add` 支持 `--user`、`--port`、`--identity`。`terminal ID` 仅适用于可执行工作区，使用本机终端打开交互式 SSH。`remove ID` 只删除本地工作区记录。`serve` 用于 MCP stdio，等待客户端协议输入，直接在终端运行不会显示面板。

## 数据目录

连接器按以下优先级选一个绝对路径，在其中维护 `workspaces.json`。

1. `SSH_KIT_DATA_DIR`，供明确指定存储位置。
2. WorkBuddy 的 `CODEBUDDY_PLUGIN_DATA`。
3. 兼容宿主的 `PLUGIN_DATA`。
4. 独立运行默认使用 `~/.config/workbuddy-ssh-kit`。

安装插件后，优先在 WorkBuddy 请求「打开 ssh-kit 本机管理面板」，这样保存的工作区与当前连接器一致。`doctor` 只显示当前进程解析到的配置文件路径、工作区数量和本机环境。需要共享配置时，将独立进程的 `SSH_KIT_DATA_DIR` 指向插件实际使用的数据目录。请放在自己可控的私有目录中，避开会随项目提交的路径。

## 连接、选目录和传文件

1. 在本机面板导入明确的 SSH 别名，或填写地址和可选账号。地址栏只填主机，不填 `user@host:port`。导入器只枚举 `~/.ssh` 内可识别的 `Host` 和 `Include`，不会执行 `Match exec`。连接时由 OpenSSH 处理真实配置，包括跳板机和代理。
2. 建议先在可信终端中完成跳板机认证、指纹核验和加密密钥解锁。首连面板显示的 SHA-256 指纹须与运维方独立提供的指纹相符。确认后由 OpenSSH 根据本机策略记录主机密钥。
3. 从 `~` 开始浏览，或直接输入绝对路径。检查最终解析出的真实路径，选择工作区权限并保存。编辑主机、目录或权限会更换 ID。此后在对话中重新选择目标。
4. 点击目录进入，使用顶部面包屑返回。搜索和命令使用当前目录。上传文件时在系统选择器中选择本地文件，单次最多 8 MiB。嵌入式客户端可能限制文件选择与下载，请优先使用本机面板操作。

## 常见问题

| 现象                      | 建议操作                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 没看到内嵌面板            | 输入「调用 ssh-kit 的 ssh_panel，设置 open_browser 为 true」。若没有图形环境，使用本机 CLI                                             |
| 终端能连接，插件提示 AUTH | 检查客户端进程能否访问 ssh-agent、非交互式 SSH 配置和正确的用户。用 `ssh -o BatchMode=yes dev-host 'python3 --version'` 验证自己的别名 |
| HOST_KEY_CHANGED          | 停止连接并向管理员确认密钥变更。不要关闭校验或直接删掉原记录                                                                           |
| PYTHON                    | 检查远端非交互式环境里的 `python3` 版本和 PATH。登录脚本应避免向 stdout 写入额外内容                                                   |
| CONFLICT                  | 同名创建或文件已被他人修改。保存失败时可以下载未保存的草稿，重新读取后合并，再用新哈希保存                                             |
| ENOTDIR 或 FILE_TYPE      | 可能包含符号链接、特殊文件或目录已变化。选择实际目录并检查路径                                                                         |
| 断网或超时                | 手动核对远端状态后决定是否重试。断线不会自动重放。脱离进程组的子进程可能仍在运行                                                       |
| 新对话看不到旧任务        | 后台任务属于启动它的连接器进程。保存的工作区可复用，任务历史不会跨进程持久化                                                           |
| 启动器找不到 Node         | 用 `mcp-config` 生成包含绝对路径的自定义 MCP 设置。确认 Node.js 版本至少为 22.14                                                       |

## 升级与移除

升级前先备份自行修改过的插件目录。校验新版后用新版 `node ssh-kit/workbuddy.mjs install --replace`，或源码命令 `npm run install:workbuddy -- --replace`。发行版本号必须递增，以免客户端继续使用旧缓存。

移除时先停止仍在运行的任务，再在 WorkBuddy 内停用或卸载插件。自定义连接器只需移除自己添加的条目。若装过上述独立 CLI，可用 `npm uninstall --global --prefix "$HOME/.local" workbuddy-ssh-kit`。本地工作区配置和 OpenSSH 的 known_hosts 独立存放，按需保留。远端项目文件不会因卸载而删除。
