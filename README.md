# workbuddy-ssh-kit

[下载插件](https://github.com/hackergene/workbuddy-ssh-kit/releases/latest) · [English](README.en.md) · [安装与排障](docs/INSTALL.md) · [贡献指南](CONTRIBUTING.md) · [发布与提审](docs/RELEASE.md)

**ssh-kit** 是 WorkBuddy 的 SSH 远程工作区插件。选择一台主机和一个项目目录，之后就能在 WorkBuddy 对话里查代码、改文件、运行测试，也可以在面板里直接操作。连接使用本机 OpenSSH，远端无需部署常驻服务。

![ssh-kit 远程工作区，包含主机、目录、文件列表和任务入口](docs/images/workspace.png)

截图中的 Weather API 是演示项目。首次打开时工作区为空，你可以添加自己的主机和项目目录。

## 快速开始

本机需要 macOS 或 Linux、Node.js 22.14+ 和 OpenSSH。完整插件的安装脚本还需要 Python 3 和带有 `plugin-creator` 的 WorkBuddy 桌面端。远端需要 Linux 或 macOS、SSH 账户及非交互式 shell 可用的 `python3` 3.8+。建议先准备好密钥或 ssh-agent。

### 用完整插件包安装

下载 [ssh-kit-1.0.1.zip](https://github.com/hackergene/workbuddy-ssh-kit/releases/download/v1.0.1/ssh-kit-1.0.1.zip)，对照 [SHA256SUMS](https://github.com/hackergene/workbuddy-ssh-kit/releases/download/v1.0.1/SHA256SUMS) 核对校验值。在下载目录执行以下命令，将技能和连接器一起安装到当前用户的 WorkBuddy 中。

```sh
unzip ssh-kit-1.0.1.zip
node ssh-kit/workbuddy.mjs install
```

安装脚本默认查找 macOS 的 WorkBuddy AI。其他安装位置可以通过 `WORKBUDDY_CLI_PATH` 指向桌面端附带的 CLI 文件。仅注册到本地市场可把 `install` 换成 `register`。也可以[通过自定义 MCP 入口接入](docs/INSTALL.md#自定义-mcp-连接器)。

### 从源码安装

克隆仓库并安装锁文件中指定的依赖。

```sh
git clone https://github.com/hackergene/workbuddy-ssh-kit.git
cd workbuddy-ssh-kit
npm ci --ignore-scripts
npm run install:workbuddy
```

先试用独立面板可以将最后一行换为 `npm run dev`。独立运行和 WorkBuddy 可能使用不同的配置目录，详见[数据目录](docs/INSTALL.md#数据目录)。

### 第一次连接

1. 重新启动 WorkBuddy，检查同名连接器已启用。在新对话输入「打开 ssh-kit 本机管理面板」。
2. 点击「添加工作区」，从 `~/.ssh/config` 导入别名，或输入主机、用户名和端口。高级选项可指定私钥文件路径。
3. 通过可信渠道核对首次连接的 SHA-256 指纹。选择项目目录，命名为 `api`，以默认只读权限保存。
4. 输入「在远程工作区 api 搜索 timeout，列出文件名和行号」，核对返回的路径。需要写入或执行命令时，再在本机面板调整该工作区权限。

![选择远程目录和权限](docs/images/setup.png)

## 可以做什么

| 权限           | 允许的操作                                           | 示例                                                        |
| -------------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| 只读 `read`    | 浏览目录、按文件名查找、搜索、分页预览、下载         | 「在 api 的 src 目录查找所有调用 fetch 的 TypeScript 文件」 |
| 可编辑 `edit`  | 另可创建目录、新建或修改文件、上传文件               | 「在 api 的 README.md 里补充启动说明，保留其他内容」        |
| 可执行 `shell` | 另可执行远程命令、查看或停止后台任务、进入交互式终端 | 「在 api 跑 npm test，汇总失败用例和退出码」                |

- 每个工具调用都带有工作区 ID。换主机、目录或权限会使原 ID 失效。连接中断后，插件不会自动重放写入或命令。
- 文件编辑先核对原文的 SHA-256，再在同一目录原子替换。并发修改会提示冲突。新建和面板上传遇到同名文件会停止。
- 浏览器面板包含主机管理、文件、搜索和命令视图，顶部可切换中英文。兼容 MCP Apps 的客户端还可展示内嵌面板。敏感的主机配置与授权仅在本机面板或 CLI 完成。
- 交互式终端入口提供可在本机终端执行的 SSH 启动命令。面板内执行的每条命令使用独立的远端 `/bin/sh`。后台任务支持轮询输出、超时和停止。

## 使用边界

**可执行权限会授予命令该 SSH 账户的全部权限，作用范围可超出项目目录。** 建议使用专用低权限账户，仔细选择目录。只读也可能读到目录内的隐藏文件。经模型调用的文件内容和命令输出可能进入 WorkBuddy 会话，请勿在聊天中粘贴密钥或口令。详见[安全与隐私说明](SECURITY.md)。

| 项目           | 范围                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| WorkBuddy 集成 | Skill 和本地 MCP 连接器。原生文件栏、本地终端及聊天附件保持原有行为。需要显式选择远程工作区，使用插件面板传文件 |
| SSH            | 复用现有 SSH 配置，支持密钥和 ssh-agent。跳板机沿用 OpenSSH 配置。无需在插件中填写密码                          |
| 文件           | 相对路径，拒绝穿过符号链接。单文件读取与传输上限 8 MiB，文本使用 UTF-8。分页预览不能直接覆盖全文                |
| 搜索           | 递归搜索字面文本，跳过二进制和大于 2 MiB 的文件，默认略过 `.git`、`node_modules`、`.venv`、`__pycache__`        |
| 命令           | 前台最长 25 秒，后台最长 1 小时，每个连接器进程最多同时运行 6 个后台任务。关闭进程可能中断任务                  |

## 开发与分发

GitHub 项目名为 `workbuddy-ssh-kit`，WorkBuddy 中英文展示名、插件名、技能名和连接器标识均为 `ssh-kit`。本地完整插件和开放平台连接器使用不同的打包结构。

```sh
npm ci --ignore-scripts
npm run lint
npm test
npm run test:ui
npm run test:workbuddy
npm run verify:release
```

[开发指南](CONTRIBUTING.md)说明测试所需的 Chrome、WorkBuddy 和 Python 环境。[发布手册](docs/RELEASE.md)包含完整插件、CLI、源码、离线连接器与公开市场提审包的生成与校验方法。

交互设计参考了 [DeepSeek Harness SSH Toolkit](https://github.com/MaiwulanjiangMaiming/Deepseek-harness-SSH-toolkit)。本项目针对 WorkBuddy 独立实现，采用 [MIT 许可证](LICENSE)。
