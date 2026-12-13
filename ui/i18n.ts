const messages = {
  welcome: ['连接第一个远程工作区', 'Connect your first workspace'],
  welcomeIntro: [
    '从 SSH 配置选择主机，或直接输入地址。选好目录后，就能在 WorkBuddy 中浏览代码、编辑文件和运行命令。',
    'Choose a host from your SSH config or enter its address. Select a folder to browse code, edit files and run commands in WorkBuddy.',
  ],
  addWorkspace: ['添加工作区', 'Add workspace'],
  openPanel: ['打开本机管理面板', 'Open local panel'],
  welcomeHint: [
    '默认只读 · 使用本机 OpenSSH · 不保存密码',
    'Read-only by default · OpenSSH · No stored passwords',
  ],
  files: ['文件', 'Files'],
  search: ['搜索', 'Search'],
  commands: ['命令与任务', 'Commands & jobs'],
  connecting: ['连接中', 'Connecting'],
  connected: ['已连接', 'Connected'],
  readFailed: ['读取失败', 'Read failed'],
  editWorkspace: ['编辑工作区', 'Edit workspace'],
  manageInBrowser: ['在浏览器中管理', 'Manage in browser'],
  noShell: ['未开启命令执行', 'Commands are disabled'],
  noShellHelp: [
    '只有「可执行」工作区才能运行命令。开启后，命令将拥有远程账户的全部权限。',
    'Change this workspace to Shell to run commands with all the privileges of the remote account.',
  ],
  managePermissions: ['管理权限', 'Manage access'],
  panelOpened: [
    '已打开本机管理面板。保存后，请在此处刷新列表。',
    'Local panel opened. When you finish setting up, refresh this list.',
  ],
  toggleSidebar: ['切换侧栏', 'Toggle sidebar'],
  home: ['ssh-kit 首页', 'ssh-kit home'],
  remoteWorkspaces: ['远程工作区', 'Remote workspaces'],
  refreshWorkspaces: ['刷新工作区', 'Refresh workspaces'],
  refresh: ['刷新', 'Refresh'],
  workspaces: ['工作区 ', 'Workspaces'],
  filterWorkspaces: ['筛选工作区', 'Filter workspaces'],
  nameOrHost: ['名称或主机', 'Name or host'],
  selectWorkspace: ['选择远程工作区', 'Choose a workspace'],
  selectHint: [
    '选择后才会建立 SSH 连接。每个工作区单独设置目录和权限。',
    'Select a workspace to connect. Each has its own remote folder and access level.',
  ],
  init: ['正在连接 ssh-kit…', 'Connecting to ssh-kit…'],
  read: ['只读', 'Read-only'],
  readDetail: ['浏览、搜索与下载', 'Browse, search and download'],
  editAccess: ['可编辑', 'Edit'],
  editDetail: ['另可修改、上传文件', 'Also write and upload files'],
  shell: ['可执行', 'Shell'],
  shellDetail: ['另可运行任意命令', 'Also run any command'],
  loading: ['正在加载…', 'Loading…'],
  close: ['关闭', 'Close'],
  busyConnect: ['正在连接…', 'Connecting…'],
  busyAliases: ['读取配置…', 'Reading SSH config…'],
  busySave: ['正在保存…', 'Saving…'],
  busyRemove: ['正在移除…', 'Removing…'],
  removeWorkspace: ['移除工作区', 'Remove workspace'],
  verifyHost: ['核对主机指纹', 'Check the host fingerprint'],
  chooseFolder: ['选择远程目录', 'Choose a remote folder'],
  removeQuestion: [
    '从 ssh-kit 移除「{}」并停止本连接器中的相关任务？远程文件和本机 SSH 配置会保留。',
    'Remove “{}” from ssh-kit and stop its jobs in this connector? Remote files and local SSH settings will be kept.',
  ],
  cancel: ['取消', 'Cancel'],
  confirmRemove: ['确认移除', 'Confirm removal'],
  verifyHint: [
    '请通过可信渠道向管理员核对 SHA-256 指纹。确认后，OpenSSH 会将此主机密钥加入本机的 known_hosts。',
    'Verify this SHA-256 fingerprint with your administrator over a trusted channel. Once confirmed, OpenSSH will record this host key in known_hosts.',
  ],
  back: ['返回', 'Back'],
  verifyContinue: ['已核对，继续连接', 'Verified, connect'],
  sshHost: ['SSH 主机', 'SSH host'],
  importAliases: ['从 SSH 配置导入', 'Import from SSH config'],
  hostHint: ['主机别名、域名或 IP 地址', 'Alias, hostname or IP address'],
  noAliases: [
    '未找到明确的 Host 别名。可直接输入主机。',
    'No explicit Host aliases found. Enter a host instead.',
  ],
  authHint: [
    '使用本机 ~/.ssh/config、密钥和 ssh-agent。跳板机沿用 SSH 配置。',
    'Uses your ~/.ssh/config, SSH keys and ssh-agent. Jump hosts follow your OpenSSH configuration.',
  ],
  advanced: ['用户名、端口与密钥路径', 'Username, port and key path'],
  username: ['用户名', 'Username'],
  useConfig: ['跟随 SSH 配置', 'Use SSH config'],
  port: ['端口', 'Port'],
  portHint: ['默认 22', 'Default 22'],
  identity: ['私钥路径（可选）', 'Private key path (optional)'],
  startingFolder: ['起始目录', 'Starting folder'],
  pathHint: ['~ 或绝对路径', '~ or an absolute path'],
  localSettings: [
    '仅在本机保存连接配置。远端需要 Python 3.8+，无需安装代理。',
    'Settings stay on this machine. The remote host needs Python 3.8+ with no agent installation.',
  ],
  remove: ['移除', 'Remove'],
  connectBrowse: ['连接并选目录', 'Connect & browse'],
  homeFolder: ['主目录', 'Home folder'],
  parentFolder: ['上级目录', 'Parent folder'],
  remotePath: ['远程路径', 'Remote path'],
  go: ['前往', 'Go'],
  emptyFolder: ['没有子目录，可以直接使用当前目录。', 'No subfolders. You can use this directory.'],
  folderLimit: [
    '仅显示前 500 个子目录。可在上方输入完整路径。',
    'Only the first 500 folders are shown. Enter a full path above to reach another one.',
  ],
  workspaceName: ['工作区名称', 'Workspace name'],
  access: ['权限', 'Access'],
  shellWarning: [
    '命令拥有远程账户的全部权限，可以访问此目录之外的文件。仅对可信账户开启。',
    'Commands have all the rights of the remote account and can access files outside this folder. Enable only for a trusted account.',
  ],
  broadRoot: [
    '当前选择了主目录或系统根目录。建议缩小到项目目录，减少可修改的文件范围。',
    'You selected the home folder or filesystem root. Choose a narrower project folder to limit what can be changed.',
  ],
  changeHost: ['更换主机', 'Change host'],
  useFolder: ['使用此目录', 'Use this folder'],
  fileTooLarge: ['请上传不超过 8 MiB 的文件。', 'Choose a file up to 8 MiB.'],
  fileReadFailed: ['所选文件读取失败。', 'Could not read the selected file.'],
  discardPrompt: ['放弃未保存的更改？', 'Discard unsaved changes?'],
  keepEditing: ['继续编辑', 'Keep editing'],
  discard: ['放弃并关闭', 'Discard & close'],
  paged: [' · 分页只读', ' · Read-only preview'],
  download: ['下载', 'Download'],
  edit: ['编辑', 'Edit'],
  save: ['保存', 'Save'],
  fileContent: ['文件内容', 'File contents'],
  backPage: ['上页', 'Previous'],
  startingAt: ['从第 {} 行开始', 'From line {}'],
  forwardPage: ['下页', 'Next'],
  enterName: ['请填写一个文件或目录名。', 'Enter a file or folder name.'],
  uploaded: ['{} 已上传', 'Uploaded {}'],
  up: ['上一级', 'Up'],
  refreshFolder: ['刷新目录', 'Refresh folder'],
  newFile: ['新建文件', 'New file'],
  newDirectory: ['新建目录', 'New folder'],
  upload: ['上传', 'Upload'],
  chooseFile: ['选择上传文件', 'Choose a file to upload'],
  filterPage: ['筛选本页', 'Filter this page'],
  filterFiles: ['筛选本页文件', 'Filter files on this page'],
  hidden: ['显示隐藏文件', 'Show hidden files'],
  dismiss: ['收起', 'Dismiss'],
  reading: ['正在读取远程目录…', 'Reading remote folder…'],
  remoteFiles: ['远程文件', 'Remote files'],
  name: ['名称', 'Name'],
  size: ['大小', 'Size'],
  modified: ['修改时间', 'Modified'],
  actions: ['操作', 'Actions'],
  link: ['链接', 'Link'],
  downloadName: ['下载 {}', 'Download {}'],
  noMatches: ['当前筛选下没有文件', 'No files match the current filter'],
  directoryEmpty: ['此目录为空', 'This folder is empty'],
  pageCount: ['本页显示 {} 项', 'Items on this page · {}'],
  previousPage: ['上一页', 'Previous'],
  nextPage: ['下一页', 'Next'],
  create: ['创建', 'Create'],
  searchContent: ['搜索文件内容', 'Search file contents'],
  patternHint: ['文件名，如 *.ts', 'Name, e.g. *.ts'],
  pattern: ['文件名模式', 'Filename pattern'],
  searchHint: [
    '范围为 {}。只填文件名可按名称查找。',
    'Search in {}. Enter only a filename pattern to find files by name.',
  ],
  searching: ['正在搜索…', 'Searching…'],
  resultCount: ['{} 条结果', 'Results · {}'],
  limitReached: [' · 已达上限，请缩小搜索范围', ' · Limit reached, narrow your search'],
  skipped: [' · 跳过 {} 项', ' · Skipped {}'],
  running: ['运行中', 'Running'],
  stopping: ['停止中', 'Stopping'],
  success: ['成功', 'Succeeded'],
  failed: ['失败', 'Failed'],
  timedOut: ['已超时', 'Timed out'],
  cancelled: ['已取消', 'Cancelled'],
  terminal: ['交互式终端', 'Interactive terminal'],
  remoteCommand: ['远程命令', 'Remote command'],
  commandHint: [
    '输入远程命令，例如 git status --short',
    'Enter a remote command, e.g. git status --short',
  ],
  commandWarning: [
    '使用远程账户执行，可访问工作区外的路径。每次使用独立的 shell。',
    'Each command runs in a new shell with the remote account’s privileges, including access outside this folder.',
  ],
  timeout: ['超时', 'Timeout'],
  oneMinute: ['1 分钟', '1 minute'],
  tenMinutes: ['10 分钟', '10 minutes'],
  oneHour: ['1 小时', '1 hour'],
  run: ['运行', 'Run'],
  jobs: ['后台任务', 'Background jobs'],
  refreshJobs: ['刷新任务', 'Refresh jobs'],
  noJobs: ['尚无任务', 'No jobs yet'],
  exitCode: [' · 退出码 {}', ' · Exit code {}'],
  commandOutput: ['命令输出', 'Command output'],
  stop: ['停止', 'Stop'],
  truncated: ['… 较早的输出已截断\n', '… Earlier output was truncated\n'],
  outputHint: ['运行命令后，输出会显示在这里。', 'Run a command to see its output here.'],
  jobHint: [
    '任务跟随本次连接器进程。关闭连接器会中止任务。',
    'Jobs belong to this connector process. Closing the connector interrupts them.',
  ],
  terminalHint: [
    '在本机终端执行以下命令，进入远程工作区根目录。',
    'Run this command in a local terminal to start a shell in the remote workspace root.',
  ],
  copyFailed: ['请手动选中并复制命令。', 'Select the command and copy it manually.'],
  copied: ['已复制', 'Copied'],
  copy: ['复制命令', 'Copy command'],
  reopen: ['请从 WorkBuddy 重新打开面板。', 'Open the panel again from WorkBuddy.'],
  expired: ['连接已过期，请重新打开 ssh-kit。', 'Your session expired. Please reopen ssh-kit.'],
  waiting: ['等待 MCP Apps 连接。', 'Waiting for MCP Apps.'],
  mcpError: ['MCP 请求失败', 'MCP request failed.'],
  conflict: [
    '配置或文件已变更，请先刷新再保存。工作区名称也不能重复。',
    'The file or settings changed. Refresh before saving. Workspace names must be unique.',
  ],
  hostKey: [
    '首次连接需要核对主机指纹，请在本机管理面板测试连接。',
    'Verify the host fingerprint in the local setup panel.',
  ],
  hostKeyChanged: [
    '主机密钥已变更或已被撤销。请先联系管理员核实。',
    'The host key changed or was revoked. Verify the change with your administrator first.',
  ],
  authFailed: [
    '认证失败。请检查用户名、密钥权限和 ssh-agent。',
    'Authentication failed. Check the username, key permissions and ssh-agent.',
  ],
  networkTimeout: [
    '请求超时。请检查网络和跳板机配置，重试前先确认远程状态。',
    'Request timed out. Check the network and jump host. Verify remote state before retrying.',
  ],
  noHost: [
    '无法解析主机，请检查 SSH 别名或域名。',
    'Could not resolve the host. Check the alias or DNS name.',
  ],
  refused: [
    '连接被拒绝，请检查 SSH 端口和服务状态。',
    'Connection refused. Check the SSH port and service.',
  ],
  python: [
    '远端非交互式 shell 需要能运行 Python 3.8 以上版本的 python3。',
    'The remote non-interactive shell must provide python3 version 3.8 or later.',
  ],
  denied: ['远程账户无权访问此路径。', 'The remote account lacks access to this path.'],
  notDirectory: [
    '此路径不是普通目录，或包含符号链接。',
    'The path is not a regular directory or contains a symbolic link.',
  ],
  missing: ['远程路径不存在，请检查目录。', 'The remote path does not exist.'],
  alreadyExists: ['同名文件或目录已存在。', 'A file or directory with that name already exists.'],
  permission: [
    '当前工作区权限不足。请在本机面板编辑工作区。',
    'Insufficient access. Edit this workspace in the local panel.',
  ],
  binary: [
    '二进制文件无法预览，可下载后查看。',
    'Binary files can be downloaded but cannot be previewed.',
  ],
  encoding: ['这不是 UTF-8 文本，可下载原文件。', 'This file is not UTF-8. Download the original file.'],
  updated: [
    '工作区已更新，请刷新列表后重新选择。',
    'The workspace changed. Refresh and select it again.',
  ],
  rootChanged: [
    '目录指向已改变，请重新选择并核对实际路径。',
    'The folder now points elsewhere. Choose it again and check the resolved path.',
  ],
  sshFailed: [
    'SSH 会话意外结束，请检查主机、跳板机与远端 shell。',
    'SSH disconnected. Check the host, jump host and non-interactive shell.',
  ],
  localUnavailable: [
    '无法连接本机服务。请在 WorkBuddy 重新打开 ssh-kit。',
    'Cannot reach the local service. Reopen ssh-kit from WorkBuddy.',
  ],
  unknownError: ['请求未完成，请重试。', 'The request failed. Please try again.'],
  saveDraft: ['下载未保存的草稿', 'Download unsaved draft'],
} as const;

type Language = 'zh-CN' | 'en';
const key = 'ssh-kit-language';

function preferred(): Language {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'zh-CN' || saved === 'en') return saved;
  } catch {
    /* An MCP Apps iframe may have an opaque origin. */
  }
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export let language = preferred();

export function t(id: keyof typeof messages, value?: string | number): string {
  const sentence = messages[id][language === 'zh-CN' ? 0 : 1];
  return value === undefined ? sentence : sentence.replace('{}', () => String(value));
}

function updateDocument() {
  document.documentElement.lang = language;
  document.title = 'ssh-kit · ' + t('remoteWorkspaces');
}
updateDocument();

export function switchLanguage() {
  language = language === 'zh-CN' ? 'en' : 'zh-CN';
  try {
    localStorage.setItem(key, language);
  } catch {
    /* In-memory preference only. */
  }
  updateDocument();
  return language;
}
