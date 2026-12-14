# 安装、使用与排障

[首页](../README.md) · [安全说明](../SECURITY.md) · [发布包区别](RELEASE.md)

## 使用 2.0 候选版

本页以 `2.0.0-rc.2` 为例。历史发布包 `1.0.1` 没有项目同步和分组绑定功能。安装新版本前请备份旧插件内自行改动的文件。升级命令为 `node ssh-kit/workbuddy.mjs install --replace` 或源码根目录下的 `npm run install:workbuddy -- --replace`。

如果连接器卡片显示 **Unbind**，直接关闭即可。在已有任务中说「打开 ssh-kit 本机管理面板」可以请求在系统默认浏览器打开。要在 WorkBuddy 内打开，可在本机终端进入解压位置执行 `node ssh-kit/workbuddy.mjs panel`，或在源码根目录执行 `npm run panel:workbuddy`。在 WorkBuddy 右侧新建标签，选择 **Open browser**，在地址栏粘贴完整的临时地址。请勿把地址发给模型。分组绑定、原生编辑、会话验证和终端设置见[WorkBuddy 远程项目指南](WORKING-COPY.md)。

## 选一条安装路径

- **完整插件**包含 WorkBuddy 技能、连接器、面板和运行代码，适合日常使用。内置插件工具负责写入客户端配置。
- **自定义 MCP 连接器**适合没有本地市场入口的客户端，只连接 MCP 服务。需要在聊天中明确使用 `ssh-kit`。
- **独立面板**适合先检查 SSH 配置。它不会为 WorkBuddy 自动注册连接器。

避免重复添加同名的通用连接器。可按需额外添加仅在项目目录可用的 `ssh-kit-project`。每个连接器进程有独立的后台任务列表。

## 完整插件

在可信来源拿到 `ssh-kit-2.0.0-rc.2.zip` 和校验值，先核对所需文件，再解压。可在 macOS 下用 `shasum -a 256 ssh-kit-2.0.0-rc.2.zip` 或在 Linux 下用 `sha256sum ssh-kit-2.0.0-rc.2.zip`。

```sh
unzip ssh-kit-2.0.0-rc.2.zip
node ssh-kit/dist/cli.cjs doctor
node ssh-kit/workbuddy.mjs install
```

脚本调用客户端附带的 `validate_plugin.py` 和 `register_plugin.py`，把经过校验的文件复制到 `plugins/marketplaces/workbuddy-plugins-local/ssh-kit`，然后使用客户端 CLI 安装并启用 `ssh-kit@workbuddy-plugins-local`。希望只注册市场条目时运行 `node ssh-kit/workbuddy.mjs register`。源码对应命令是 `npm run install:workbuddy` 和 `npm run register`。

安装器优先使用 `WORKBUDDY_CONFIG_DIR`，缺省依次查找含内置创建工具的 `~/.workbuddy-ai`、`~/.workbuddy`。默认 CLI 路径是 `/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs`。若客户端装在其他目录，设置 `WORKBUDDY_CLI_PATH` 为实际的绝对路径。内置 CLI 的位置与行为可能随版本改变。没有这套工具时用下方自定义方式。

完全退出并重新打开 WorkBuddy。进入「专家 · 技能 · 连接器 → 连接器」（Experts · Skills · Connectors → Connectors），搜索 `ssh-kit`。点卡片上的「连接」（Connect），看到绿点或 Connected 表示本机 MCP 连接成功。安装器启用插件和桌面端首次连接是两个步骤。此时还没有登录远程服务器。

首次启动若出现本地进程授权，核对入口是安装目录下的 `dist/cli.cjs serve`。插件不要求填 WorkBuddy API 密钥或向远端上传私钥。需要内嵌视图时，在已有会话中输入「调用 ssh-kit 的 ssh_panel，open_browser 设为 false」。首次添加主机、更改权限和核对指纹请通过本机管理面板完成。

### 点击连接后立即出现 `MCP error -32000: Connection closed`

这表示本地 MCP 进程提前退出。先检查连接器启动日志，暂时不需要调整远端 SSH 配置。WorkBuddy AI 5.12.4 的桌面连接器不会展开 1.0.1 完整插件使用的 `${CODEBUDDY_PLUGIN_ROOT}`。如果日志中出现 `Cannot find module` 且文件名中原样包含这个变量，请用包含修复的新版完整插件执行 `node ssh-kit/workbuddy.mjs install --replace`，完全重启 WorkBuddy 后在卡片重试。保留旧插件目录内自行修改的文件备份。

新版安装器只为本机的插件副本写入当前版本的绝对入口。迁移用户目录或切换 WorkBuddy 配置后要重新安装。请勿把本机的缓存目录直接压缩分发。公开连接器用 `npx` 下载固定版本，若其启动失败，另行检查 Node.js、网络与下载地址。

## 自定义 MCP 连接器

把解压出的 `ssh-kit` 文件夹放在固定位置。以下命令仅输出一段 JSON，不会覆盖客户端设置。

```sh
node ssh-kit/dist/cli.cjs mcp-config
```

在 WorkBuddy 桌面版打开「专家 · 技能 · 连接器 → 连接器 → 自定义连接器 → 添加 MCP Server」。英文界面为 **Experts · Skills · Connectors → Connectors → Custom connectors → Add MCP Server**。在空配置中粘贴输出并保存。若已有 `mcpServers`，仅合并其中的 `ssh-kit` 条目，保留其他连接器。此配置使用绝对路径，移动目录或更换 Node 安装位置后要重新生成。

已构建源码可用 `node dist/cli.cjs mcp-config`。已安装独立 CLI 可用 `workbuddy-ssh-kit mcp-config`。上述配置直接启动程序，不依赖插件专用的根目录变量。

### 项目专用连接器

已安装完整插件时，在解压目录执行 `node ssh-kit/workbuddy.mjs project-connector`，或在源码根目录执行 `node scripts/workbuddy.mjs project-connector`。优先用项目设置页的「复制连接器配置」，该输出使用当前面板的数据目录和 SSH 配置。

在自定义连接器中添加输出的 `ssh-kit-project`。配置不含特定主机，可在不同分组复用。在项目外调用会得到 `UNBOUND`。迁移目录或升级版本后请用最新配置替换这个条目，保留其他条目。独立 CLI 可用 `mcp-config --project-only`。手动传入 `--workspace ID` 仅限固定一个目标，不能按分组变更目标。

## 独立面板与命令行

解压后用 `node ssh-kit/dist/cli.cjs ui`，或在源码根目录用 `npm run dev`。另可把已经校验的 CLI 压缩包安装到个人目录。

```sh
npm install --offline --ignore-scripts --global --prefix "$HOME/.local" ./workbuddy-ssh-kit-2.0.0-rc.2.tgz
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

本地市场安装器为本机注册副本设置 `CODEBUDDY_PLUGIN_DATA`，值为 WorkBuddy 配置目录下的 `plugins/data/ssh-kit-workbuddy-plugins-local`。安装后的 `panel` 命令使用相同目录。若自行设置了 `SSH_KIT_DATA_DIR`，请让两个进程保持一致。

安装插件后，优先在 WorkBuddy 请求「打开 ssh-kit 本机管理面板」，这样保存的工作区与当前连接器一致。`doctor` 只显示当前进程解析到的配置文件路径、工作区数量和本机环境。需要共享配置时，将独立进程的 `SSH_KIT_DATA_DIR` 指向插件实际使用的数据目录。请放在自己可控的私有目录中，避开会随项目提交的路径。

## 连接、选目录和传文件

1. 在本机面板导入明确的 SSH 别名，或填写地址和可选账号。地址栏只填主机，不填 `user@host:port`。导入器只枚举 `~/.ssh` 内可识别的 `Host` 和 `Include`，不会执行 `Match exec`。连接时由 OpenSSH 处理真实配置，包括跳板机和代理。
2. 建议先在可信终端中完成跳板机认证、指纹核验和加密密钥解锁。首连面板显示的 SHA-256 指纹须与运维方独立提供的指纹相符。确认后由 OpenSSH 根据本机策略记录主机密钥。
3. 从 `~` 开始浏览，或直接输入绝对路径。检查最终解析出的真实路径，选择工作区权限并保存。编辑主机、目录或权限会更换 ID。此后在对话中重新选择目标。
4. 点击目录进入，使用顶部面包屑返回。搜索和命令使用当前目录。从系统选择器或拖放上传普通文件，每批最多 20 个、64 MiB，每个最多 8 MiB。同名文件会停止后续上传。嵌入式客户端可能限制文件选择与下载，请优先使用本机面板操作。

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

移除时先检查草稿和冲突，关闭项目同步、自动回写及可选终端开关，停止仍在运行的任务，再在 WorkBuddy 内停用或卸载插件。自行加载过 zsh 片段时一并移除。工作副本和备份会保留在数据目录中。自定义连接器只需移除自己添加的条目。若装过上述独立 CLI，可用 `npm uninstall --global --prefix "$HOME/.local" workbuddy-ssh-kit`。本地工作区配置和 OpenSSH 的 known_hosts 独立存放，按需保留。远端项目文件不会因卸载而删除。
