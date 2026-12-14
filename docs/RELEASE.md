# GitHub 发布与 WorkBuddy 提审

## 名称与边界

| 用途                                                     | 标识                              |
| -------------------------------------------------------- | --------------------------------- |
| GitHub 仓库、CLI 可执行文件                              | `workbuddy-ssh-kit`               |
| WorkBuddy 中英文名称、插件名、连接器来源、服务键、技能名 | `ssh-kit`                         |
| 本地市场安装 ID                                          | `ssh-kit@workbuddy-plugins-local` |
| 插件内连接器 ID                                          | `ssh-kit.ssh-kit`                 |

WorkBuddy 本地插件和公开连接器采用两套目录结构。公开渠道以[WorkBuddy 开放平台连接器规范](https://open.workbuddy.cn/docs/connector)为准。本项目采用 **MCP 连接器 + Skill + MCP Apps 交互面板**，使用本机 stdio 进程，无独立云服务。SSH 认证由本机 OpenSSH 处理。连接器本身不收集平台令牌，元数据省略 `auth_mode`。本地进程会接受更严格的审核。本地验证通过不代表名称可用或通过平台审核。

## 构建前

1. 确认仓库所有者、开源许可证、版权署名和漏洞报告渠道。启用 GitHub 私密漏洞报告后再对外公告。首版使用 MIT 和 `workbuddy-ssh-kit contributors` 署名。
2. 保持 `package.json`、锁文件、`ssh-kit/.codebuddy-plugin/plugin.json`、技能 Frontmatter 和 `marketplace/connector-meta.json` 版本一致。更新各安装说明中的文件名和变更记录。修复升修订版本，新增能力升次版本，破坏性变更升主版本。
3. 在干净工作目录执行以下命令。WorkBuddy 集成测试需要桌面客户端及其内置插件创建工具。GitHub Actions 覆盖构建、格式、类型、单元和集成测试，真实 WorkBuddy 主机测试在本地单独跑。

```sh
npm ci --ignore-scripts
npm run lint
ruff check src/remote.py
ruff format --check src/remote.py
npm test
npm run test:ui
npm run test:workbuddy
npm run verify:release
npm audit --audit-level=high
(cd release && shasum -a 256 -c SHA256SUMS)
```

## 制品

以版本 2.0.0-rc.2 为例，`npm run verify:release` 将以下文件写入 `release/`。不要打包整个开发目录。

| 文件                                      | 供谁使用               | 内容                                                                             |
| ----------------------------------------- | ---------------------- | -------------------------------------------------------------------------------- |
| `ssh-kit-2.0.0-rc.2.zip`                  | WorkBuddy 本地用户     | 解压得到 `ssh-kit/`，含插件清单、技能、连接器、完整运行代码、图标和安装器        |
| `workbuddy-ssh-kit-2.0.0-rc.2.tgz`        | 独立使用者、市场启动器 | 无 npm 运行时依赖或安装脚本的 CLI。入口是 `workbuddy-ssh-kit serve`              |
| `workbuddy-ssh-kit-2.0.0-rc.2-source.zip` | 开源使用者             | 由白名单收集的源码、锁文件、文档、截图、测试与 CI 配置                           |
| `ssh-kit-connector-2.0.0-rc.2.zip`        | 本地联调、离线评审     | 标准连接器结构，需要已安装的 `workbuddy-ssh-kit` 命令出现在 WorkBuddy 的 PATH 中 |
| `SHA256SUMS`                              | 所有使用者             | 上述四份制品的 SHA-256 校验值。通过可信渠道提供，条件允许时加签                  |

公开连接器 ZIP 根目录包含 `connector-meta.json`、`mcp.json`、`icon.svg` 和 `skills/ssh-kit/SKILL.md`。完整插件包按客户端清单规范使用 `${PLUGIN_ROOT}`。WorkBuddy AI 5.12.4 的桌面连接器与随附 CLI 解析路径变量的方式不同。本地安装器在注册副本中写入以当前配置目录和插件版本定位的绝对入口，安装后校验它与 WorkBuddy 实际安装路径一致。手动添加 MCP Server 时用 `mcp-config` 的绝对路径。

## GitHub Release

1. 确认没有私钥、主机配置、面板链接、真实工作区数据和本地日志。审查归档中的第三方许可证清单、源码与测试。根包设有 `private: true`，避免意外发布开发工程到 npm。
2. 核对目标仓库为 [hackergene/workbuddy-ssh-kit](https://github.com/hackergene/workbuddy-ssh-kit)。维护者确认发布后，从通过检查的提交创建 `v2.0.0-rc.2` 标签及 Release。候选版标记为 Pre-release，保留稳定版的 Latest 标记。仅上传表中的四个制品和 `SHA256SUMS`，填写支持环境、安装方法、已知限制和更新说明。保留本机验收报告、原始截图和测试日志用于内部核对，禁止整目录上传。
3. 保留同一版本的原始字节，不替换已发布的标签或文件。若发现问题，递增版本后重新发布。市场下载链接依赖公开可访问的版本化 GitHub Release。建议开启不可变发布。

## 生成公开市场包

先发布且校验 GitHub Release 中的 CLI 压缩包，再在保留原始发布产物的目录执行下方命令。如果从自己的分支仓库发布，需将 `hackergene` 换为对应的仓库所有者。

```sh
npm run prepare:marketplace -- hackergene
```

脚本只读取指定仓库的版本化 GitHub Release，逐字节比对已发布的 CLI 与本地已校验制品。成功后另存 `release/ssh-kit-marketplace-2.0.0-rc.2.zip` 和独立的 `.sha256`。它不创建仓库、不上传文件、不调用提审接口。

公开包声明 WorkBuddy 托管的 Node.js 运行环境。`npx` 从指定 GitHub Release 下载版本固定的压缩包，禁用安装脚本并启动本地 stdio 服务。此模式需要用户网络可访问 GitHub。构建时的校验不能替代用户安装时对发布者和托管渠道的信任。暂时无法使用 GitHub 的用户可选择完整离线插件。

## 提审检查

- 在开放平台核实 `ssh-kit` 的全局唯一性，确认中英文名称、功能说明、示例、图标及最低版本。未取得该标识时先与维护者确认，避免自动更名。
- 分开验证桌面卡片和 CLI。在 WorkBuddy 连接器页搜索 `ssh-kit`，点击连接并确认绿点。用已有会话请求内嵌面板，确认能列出工作区、在面板里浏览文件并刷新。本地 CLI 索引成功不能证明桌面连接器已经握手，AppBridge 的沙箱测试也不能代替真实客户端渲染。
- 在提交说明中列明支持的平台、Node.js 和 OpenSSH 要求、远端 Python 版本、GitHub 下载依赖、费用和维护者联系方式。说明工作区记录的存储和移除方式、SSH 认证和授权撤回，以及哪些文件内容或命令结果可能交给模型。参见[开放平台开发者公约](https://open.workbuddy.cn/docs/developer-agreement)。
- 使用未安装 CLI、无开发依赖的全新环境验证公开包。确认客户端能下载对应版本、连接后识别 14 个模型工具和 2 个界面工具，再用自己的低权限测试主机核对只读、编辑、命令、冲突、断线与取消。
- 附上 GitHub 源码和版本化制品链接、校验值、[安全说明](../SECURITY.md)与[安装说明](INSTALL.md)。告知审核人员浏览器仅按需监听回环地址，SSH 需要用户手动选择主机和权限。命令执行有远程账户的全部权限。不要提供生产主机、密钥或真实授权链接。
- 按开放平台当前流程提交公开市场包。审核通过后由维护者决定何时上架。后续更新需递增版本并重新提审。

### 供审核人员复现

1. 在全新会话请求「打开 ssh-kit 本机管理面板」。无工作区时不应建立 SSH 连接。
2. 添加独立测试目录，使用可信渠道核对指纹，选择只读。列出文件并搜索已知字符串，尝试写文件应返回 `PERMISSION`。
3. 将工作区改为可编辑，核对原工作区 ID 失效。创建测试文件，再由另一客户端修改原文，使用旧哈希保存应返回 `CONFLICT`。
4. 在测试账户中选择可执行，运行 `pwd`，检查输出与目录相符。启动短时任务并停止，检查状态。恢复只读或移除工作区，确认原远端文件保留。
5. 按[远程项目指南](WORKING-COPY.md)创建两个独立项目。在新任务和历史续聊中检查 `bound: true` 和唯一 ID。跨工作区读取必须返回 `WORKSPACE_MISMATCH`。专用连接器在项目外应报告 `UNBOUND`，不能返回通用工作区列表。
6. 先用默认设置确认原生编辑器的修改留在本机，手动审核提交。再在独立测试项目中开启回写，验证远端变动刷新、稳定修改提交、双边冲突保留、合并需再次确认，最后关闭回写并停止同步。验证上传遇到同名文件会停止。
7. 在 WorkBuddy 专用终端检查 SSH 后路径及退出行为。macOS 通过 `npm run test:openssh` 使用系统 sshd 做无监听端口的本机验收。自动终端应使用临时 HOME 和 ZDOTDIR 测试，保持个人 shell 配置不变。
8. 独立服务器验收使用临时低权限账户和单独的 SSH 配置。设置 `SSH_KIT_TEST_HOST` 与 `SSH_KIT_TEST_CONFIG` 后执行 `npm run test:remote`，见[贡献指南](../CONTRIBUTING.md)。记录服务端系统、连接方式和清理结果。区分本机回环、隔离虚拟机和跨网络测试结果。
