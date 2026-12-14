import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { KitError } from '../src/errors.js';
import { WorkspaceStore } from '../src/store.js';
import { WorkspaceService } from '../src/service.js';
import { startPanel } from '../src/panel.js';
import { fixture } from './fixture.js';

async function dropFiles(page: Page, names: string[]) {
  await page.locator('section.files').evaluate((el, names) => {
    const data = new DataTransfer();
    for (const name of names)
      data.items.add(new File(['contents of ' + name], name, { type: 'text/plain' }));
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const event = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      if (!event.defaultPrevented) throw Error('Unhandled drop event');
    }
  }, names);
}

async function picture(page: Page, id: string, home: string, workspaceId?: string) {
  if (!process.env.SSH_KIT_SCREENSHOTS) return;
  const destination =
    process.env.SSH_KIT_SCREENSHOTS === '1' ? 'docs/images' : process.env.SSH_KIT_SCREENSHOTS;
  mkdirSync(destination, { recursive: true });
  // Render the fixture in a static copy. Never modify the live panel or its assertions.
  const markup = await page.evaluate(() => {
    const root = document.documentElement.cloneNode(true) as HTMLElement;
    root.querySelectorAll('script').forEach((script) => script.remove());
    const inputs = document.querySelectorAll('input');
    root.querySelectorAll('input').forEach((input, i) => {
      input.setAttribute('value', inputs[i]!.value);
      input.toggleAttribute('checked', inputs[i]!.checked);
    });
    return '<!doctype html>' + root.outerHTML;
  });
  let html = markup
    .replaceAll(home + '/data/', '~/.workbuddy-ai/plugins/data/ssh-kit-workbuddy-plugins-local/')
    .replaceAll(home + '/', '/srv/');
  if (workspaceId) html = html.replaceAll(workspaceId, '0123456789abcdef');
  assert(!html.includes(home) && !html.includes('ssh-kit-test-'), 'Unexpected fixture path');
  const preview = await page.context().browser()!.newPage({ viewport: page.viewportSize() });
  try {
    await preview.setContent(html);
    await preview.locator('dialog[open]').evaluateAll((dialogs) => {
      for (const dialog of dialogs as HTMLDialogElement[]) {
        dialog.close();
        dialog.showModal();
      }
    });
    await preview.screenshot({ path: join(destination, id + '.png'), animations: 'disabled' });
  } finally {
    await preview.close();
  }
}

test(
  'local panel: verify, browse, edit, search, transfer and run a job',
  { timeout: 90000 },
  async (t) => {
    const f = await fixture({
      known: false,
      multiplex: true,
      project: 'ssh-kit-demo',
      host: 'dev-server',
    });
    const data = join(f.home, 'data');
    const store = new WorkspaceStore(data);
    const service = new WorkspaceService(store, f.transport);
    const panel = await startPanel(service, readFileSync('dist/panel.html', 'utf8'));
    t.after(async () => {
      panel.close();
      service.close();
      await f.close();
    });
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1150, height: 775 }, locale: 'zh-CN' });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.setDefaultTimeout(6500);
    for (const folder of ['src', 'docs', 'scripts', 'test']) mkdirSync(join(f.root, folder));
    writeFileSync(
      join(f.root, 'README.md'),
      '# SSH Kit Demo\n\nA project for testing remote workspaces.\n',
    );
    writeFileSync(join(f.root, 'package.json'), '{\n  "name": "ssh-kit-demo"\n}\n');
    writeFileSync(join(f.root, 'LICENSE'), 'MIT\n');
    writeFileSync(join(f.root, 'src', 'settings.ts'), 'export const timeout = 1200;\n');
    writeFileSync(join(f.root, '.gitignore'), 'node_modules\n');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    try {
      await page.goto(panel.url);
      await button('添加工作区').waitFor();
      assert(!page.url().includes('#'));
      await picture(page, 'welcome', f.home);
      await button('切换为深色主题').click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      await page.reload();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
      await button('切换为浅色主题').click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
      await button('Switch to English').click();
      await button('Add workspace').click();
      await page.getByLabel('SSH host', { exact: true }).waitFor();
      await button('Cancel').click();
      await page.reload();
      await button('Add workspace').waitFor();
      await button('切换为中文').click();
      await button('添加工作区').click();
      await page.getByLabel('SSH 主机').fill(f.target.host);
      await button('连接并选目录').click();
      await page.getByText(f.pin, { exact: true }).waitFor();
      await button('已核对，继续连接').click();
      await button('ssh-kit-demo').click();
      await page.waitForFunction(
        (root) =>
          (document.querySelector('[aria-label="远程路径"]') as HTMLInputElement)?.value === root,
        f.root,
      );
      assert.equal(await page.getByLabel('工作区名称').inputValue(), 'dev-server · ssh-kit-demo');
      await page.getByLabel('工作区名称').fill('SSH Kit Demo');
      await picture(page, 'setup', f.home);
      await button('使用此目录').click();
      await button('README.md').waitFor();
      assert.equal(await button('上传').count(), 0);
      assert.equal(store.list()[0]?.mode, 'read');
      await dropFiles(page, ['not-permitted.txt']);
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert(!existsSync(join(f.root, 'not-permitted.txt')));
      const second = store.save({ name: 'Docs', host: f.target.host, root: f.root, mode: 'read' });
      await button('刷新工作区').click();
      const docs = page.locator('.sidebar').getByText('Docs', { exact: true });
      await docs.waitFor();
      await button('编辑工作区').click();
      await button('连接并选目录').click();
      await page.getByRole('button', { name: /可执行/ }).click();
      await button('使用此目录').click();
      await button('上传').waitFor();
      await button('README.md').waitFor();
      assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), [
        'SSH Kit Demo',
        'Docs',
      ]);
      store.remove(second.id);
      await button('刷新工作区').click();
      await docs.waitFor({ state: 'detached' });
      await picture(page, 'workspace', f.home);
      await button('Switch to English').click();
      await button('Commands & jobs').waitFor();
      await page.getByRole('table', { name: 'Remote files' }).waitFor();
      await picture(page, 'workspace-en', f.home);
      await page.setViewportSize({ width: 340, height: 680 });
      assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
      await button('Edit workspace').click();
      await button('Connect & browse').click();
      await button('Use this folder').waitFor();
      assert(await page.getByRole('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth));
      await button('Close').click();
      await button('切换为中文').click();
      await page.setViewportSize({ width: 375, height: 740 });
      assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
      await picture(page, 'mobile', f.home);
      await page.setViewportSize({ width: 1150, height: 775 });
      const sizeHeader = page.locator('th', { hasText: '大小' });
      await button('按大小排序（本页）').click();
      assert.equal(await sizeHeader.getAttribute('aria-sort'), 'descending');
      assert.deepEqual((await page.locator('tbody button.entry').allTextContents()).slice(4), [
        'README.md',
        'package.json',
        'LICENSE',
      ]);
      await button('按大小排序（本页）').click();
      assert.equal(await sizeHeader.getAttribute('aria-sort'), 'ascending');
      assert.deepEqual((await page.locator('tbody button.entry').allTextContents()).slice(4), [
        'LICENSE',
        'package.json',
        'README.md',
      ]);
      await button('按大小排序（本页）').click();
      assert.equal(await sizeHeader.getAttribute('aria-sort'), 'none');
      const editor = page.getByLabel('文件内容', { exact: true });
      writeFileSync(join(f.root, 'LICENSE'), 'MIT\r\n\r\n');
      await button('LICENSE').click();
      await button('编辑').waitFor();
      assert.deepEqual(await page.locator('pre.code > div').allTextContents(), ['1MIT', '2']);
      await button('编辑').click();
      assert.equal(await editor.inputValue(), 'MIT\n\n');
      await editor.fill('changed\n');
      assert(await button('保存').isEnabled());
      await editor.fill('MIT\n\n');
      assert(await button('保存').isDisabled());
      await button('关闭').click();
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await button('LICENSE').click();
      await button('编辑').click();
      await editor.fill('MIT\nUpdated\n');
      await button('保存').click();
      await button('编辑').waitFor();
      assert.equal(readFileSync(join(f.root, 'LICENSE'), 'utf8'), 'MIT\r\nUpdated\r\n');
      await button('关闭').click();
      await button('README.md').click();
      await button('编辑').click();
      await editor.fill('# Updated\n');
      await button('保存').click();
      await button('编辑').waitFor();
      assert.equal(readFileSync(join(f.root, 'README.md'), 'utf8'), '# Updated\n');
      // A second writer saves after the editor was opened. Keep the unsaved
      // draft available and never overwrite the concurrent change.
      await button('编辑').click();
      await editor.fill('# Draft\n');
      writeFileSync(join(f.root, 'README.md'), '# Newer version\n');
      await button('保存').click();
      await page.getByRole('alert').waitFor();
      const [draft] = await Promise.all([
        page.waitForEvent('download'),
        button('下载未保存的草稿').click(),
      ]);
      assert.equal(readFileSync(await draft.path(), 'utf8'), '# Draft\n');
      await button('关闭').click();
      await button('放弃并关闭').click();
      assert.equal(readFileSync(join(f.root, 'README.md'), 'utf8'), '# Newer version\n');
      await button('搜索').click();
      await page.getByLabel('搜索文件内容', { exact: true }).fill('timeout');
      await page.locator('form').getByRole('button', { name: '搜索' }).click();
      await page.getByText('src/settings.ts:1', { exact: true }).waitFor();
      await button('文件').click();
      await button('README.md').waitFor();
      assert(await button('上传').isEnabled());
      const transfer = Buffer.from([0, 1, 2, 200, 255]);
      await page
        .locator('input[type=file]')
        .setInputFiles({ name: 'sample.bin', mimeType: 'application/octet-stream', buffer: transfer });
      await button('下载 sample.bin').waitFor();
      assert.deepEqual(readFileSync(join(f.root, 'sample.bin')), transfer);
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        button('下载 sample.bin').click(),
      ]);
      assert.deepEqual(readFileSync(await download.path()), transfer);
      await button('src').click();
      await button('settings.ts').waitFor();
      await dropFiles(page, ['cancel.txt']);
      await button('取消').click();
      assert(!existsSync(join(f.root, 'src', 'cancel.txt')));
      await dropFiles(page, ['first.txt', 'settings.ts', 'last.txt']);
      const drop = page.getByRole('dialog', { name: '上传到当前远端目录' });
      assert.equal(await drop.locator('code').innerText(), join(f.root, 'src'));
      assert(!existsSync(join(f.root, 'src', 'first.txt')));
      await button('确认上传 3 个文件').click();
      await drop.getByRole('alert').waitFor();
      assert.equal(readFileSync(join(f.root, 'src', 'first.txt'), 'utf8'), 'contents of first.txt');
      assert.equal(
        readFileSync(join(f.root, 'src', 'settings.ts'), 'utf8'),
        'export const timeout = 1200;\n',
      );
      assert(!existsSync(join(f.root, 'src', 'last.txt')));
      assert.equal(await drop.locator('li').count(), 2);
      await button('取消').click();
      await button('下载 first.txt').waitFor();
      await dropFiles(page, ['end.txt', 'extra.txt']);
      await button('确认上传 2 个文件').click();
      await button('下载 extra.txt').waitFor();
      assert.equal(readFileSync(join(f.root, 'src', 'end.txt'), 'utf8'), 'contents of end.txt');
      await button('上一级').click();
      await button('README.md').waitFor();
      await button('命令与任务').click();
      await page.getByLabel('远程命令', { exact: true }).fill('printf "OK from SSH"');
      await button('运行').click();
      await page.getByText('OK from SSH', { exact: true }).waitFor();
      const workspace = store.list()[0]!.id;
      service.jobs.close(workspace);
      service.jobs.start(workspace, async (_signal, output) => {
        output('stdout', 'out\n');
        output('stderr', 'err');
        throw new KitError('SSH', 'Disconnected');
      });
      await button('刷新任务').click();
      await page.getByText('Disconnected', { exact: true }).waitFor();
      assert.equal(await page.locator('.terminal pre').textContent(), 'out\nerr\nDisconnected');
      service.jobs.close(workspace);
      await button('刷新任务').click();
      await page.locator('.empty-console').waitFor();
      assert.equal(await page.getByRole('alert').count(), 0);
      await button('交互式终端').click();
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
      await button('复制命令').click();
      await page.getByRole('dialog').getByRole('alert').waitFor();
      await button('关闭').click();
      assert.equal(await page.getByRole('alert').count(), 0);
      await button('编辑工作区').click();
      await button('移除').click();
      await button('确认移除').click();
      await button('添加工作区').waitFor();
      assert.equal(store.list().length, 0);
      assert.equal(readFileSync(join(f.root, 'README.md'), 'utf8'), '# Newer version\n');
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(
        'Panel errors:',
        errors,
        'Visible text:',
        (await page.locator('body').innerText()).slice(0, 1200),
      );
      throw error;
    }
  },
);

test(
  'sidebar filter sizing, filter clearing, narrow switching and truncated output copy',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture({ multiplex: true, project: 'multi-ws', host: 'dev-box' });
    const store = new WorkspaceStore(join(f.home, 'data'));
    const service = new WorkspaceService(store, f.transport);
    const panel = await startPanel(service, readFileSync('dist/panel.html', 'utf8'));
    t.after(async () => {
      panel.close();
      service.close();
      await f.close();
    });
    const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Docs', 'Zeta'];
    const workspaces = names.map((name) =>
      store.save({ name, host: f.target.host, root: f.root, mode: 'shell' }),
    );
    writeFileSync(join(f.root, 'index.ts'), 'export const ok = true;\n');
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: 'zh-CN' });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.setDefaultTimeout(6500);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto(panel.url);

    // 1. With 7 workspaces at 1200x800, .side-filter stays compact and file filter still flexes.
    const sideFilter = page.locator('.side-filter');
    await sideFilter.waitFor();
    const filterBox = await sideFilter.boundingBox();
    assert(filterBox && filterBox.height > 20 && filterBox.height < 48, String(filterBox?.height));
    await page.locator('.sidebar .list button', { hasText: 'Alpha' }).click();
    await button('index.ts').waitFor();
    const fileFilterBox = await page.locator('.filter-row .filter').boundingBox();
    assert(fileFilterBox && fileFilterBox.width > 150, String(fileFilterBox?.width));

    // 2a. Filtering to Docs then shrinking to 375px clears the hidden filter so all 7 are switchable.
    await page.getByLabel('筛选工作区', { exact: true }).fill('Docs');
    assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), ['Docs']);
    await page.setViewportSize({ width: 375, height: 740 });
    await sideFilter.waitFor({ state: 'detached' });
    assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), names);
    await page.locator('.sidebar .list button', { hasText: 'Beta' }).click();
    await page.locator('.workspace-title h1', { hasText: 'Beta' }).waitFor();

    // 2b. Filtering to Docs then dropping below 6 workspaces clears the filter on reload (not 0 items).
    await page.setViewportSize({ width: 1200, height: 800 });
    await sideFilter.waitFor();
    await page.getByLabel('筛选工作区', { exact: true }).fill('Docs');
    assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), ['Docs']);
    store.remove(workspaces[5]!.id); // Docs
    store.remove(workspaces[6]!.id); // Zeta -> 5 workspaces remain
    await button('刷新工作区').click();
    await sideFilter.waitFor({ state: 'detached' });
    assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), names.slice(0, 5));

    // 3. Collapsing sidebar on desktop then shrinking to 340px keeps workspace switcher visible without overflow.
    await button('切换侧栏').click();
    await page.locator('.sidebar').waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 340, height: 680 });
    await page.locator('.sidebar').waitFor();
    assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), names.slice(0, 5));
    await page.locator('.sidebar .list button', { hasText: 'Gamma' }).click();
    await page.locator('.workspace-title h1', { hasText: 'Gamma' }).waitFor();
    assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    await button('Switch to English').click();
    await page.getByRole('button', { name: 'Commands & jobs', exact: true }).waitFor();
    await page.locator('.sidebar .list button', { hasText: 'Delta' }).click();
    await page.locator('.workspace-title h1', { hasText: 'Delta' }).waitFor();
    assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));

    // 4. Copying truncated job output includes the visible truncation warning and matches <pre>.
    await page.setViewportSize({ width: 1200, height: 800 });
    await button('切换为中文').click();
    await button('命令与任务').click();
    const deltaId = workspaces[3]!.id;
    service.jobs.start(deltaId, async (_signal, output) => {
      output('stdout', 'x'.repeat(70000) + 'TAIL\n');
      output('stderr', 'warn');
      return {
        stdout: 'x'.repeat(65531) + 'TAIL\n',
        stderr: 'warn',
        exitCode: 0,
        timedOut: false,
        truncated: true,
      };
    });
    await button('刷新任务').click();
    await page.locator('.terminal pre', { hasText: '较早的输出已截断' }).waitFor();
    let copied = '';
    await page.exposeFunction('recordCopied', (text: string) => {
      copied = text;
    });
    await page.evaluate(
      `Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text) => window.recordCopied(text) } })`,
    );
    await button('复制输出').click();
    await button('已复制').waitFor();
    const displayed = await page.locator('.terminal pre').textContent();
    assert.equal(copied, displayed);
    assert(copied.startsWith('… 较早的输出已截断\n'));
    assert(copied.endsWith('TAIL\nwarn'));
    assert.deepEqual(errors, []);
  },
);

test(
  'MCP Apps sandbox renders a workspace via the official AppBridge',
  { timeout: 60000 },
  async (t) => {
    const { build } = await import('esbuild');
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const { resolve } = await import('node:path');
    const f = await fixture();
    const data = join(f.home, 'plugin-data');
    const store = new WorkspaceStore(data);
    store.save({ name: 'Sandbox', host: f.target.host, mode: 'read', root: f.root });
    writeFileSync(join(f.root, 'remote.txt'), 'inside WorkBuddy');
    const client = new Client({ name: 'test-host', version: '1.0.0' });
    t.after(async () => {
      await client.close();
      await f.close();
    });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve('dist/cli.cjs')],
        env: { HOME: f.home, SSH_KIT_CONFIG: f.config, PLUGIN_DATA: data, PATH: process.env.PATH! },
      }),
    );
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: 'en-US' });
    const { contents } = await client.readResource({ uri: 'ui://ssh-kit/workspace.html' });
    const calls: string[] = [];
    await page.exposeFunction(
      'callMcp',
      async (params: { name: string; arguments: Record<string, unknown> }) => {
        calls.push(params.name);
        return client.callTool(params);
      },
    );
    const host = await build({
      stdin: {
        contents: `
    import {AppBridge,PostMessageTransport} from '@modelcontextprotocol/ext-apps/app-bridge';
    window.connectPanel=async(html)=>{
      const frame=document.querySelector('iframe');
      const bridge=new AppBridge(null,{name:'Test host',version:'1'}, {serverTools:{}});
      bridge.oncalltool=(params)=>window.callMcp(params);
      const transport=new PostMessageTransport(frame.contentWindow,frame.contentWindow);
      await bridge.connect(transport);
      frame.srcdoc=html;
    };`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
    });
    await page.route('http://mcp-host.test/', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<iframe sandbox="allow-scripts" width="590" height="650"></iframe>',
      }),
    );
    await page.goto('http://mcp-host.test/');
    await page.addScriptTag({ content: host.outputFiles[0]!.text });
    const document = contents[0]!;
    assert('text' in document);
    await page.evaluate(
      (html) =>
        (window as unknown as { connectPanel: (s: unknown) => Promise<void> }).connectPanel(html),
      document.text,
    );
    const frame = page.frameLocator('iframe');
    page.setDefaultTimeout(8000);
    await frame
      .getByRole('button', { name: /Sandbox/ })
      .first()
      .click();
    await frame.getByRole('button', { name: 'Commands & jobs' }).waitFor();
    await frame.getByRole('button', { name: 'remote.txt', exact: true }).click();
    await frame.getByText('inside WorkBuddy', { exact: false }).waitFor();
    assert.deepEqual(calls, ['list_workspaces', 'list_files', 'read_file']);
  },
);

test(
  'working copy: select, link, review, stale edit, submit and recover a conflict',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture({ multiplex: true, project: 'demo', host: 'demo-host' });
    const store = new WorkspaceStore(join(f.home, 'data'));
    const service = new WorkspaceService(store, f.transport);
    const workspace = store.save({ name: '演示项目', host: f.target.host, mode: 'shell', root: f.root });
    const panel = await startPanel(service, readFileSync('dist/panel.html', 'utf8'));
    t.after(async () => {
      panel.close();
      service.close();
      await f.close();
    });
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1150, height: 820 }, locale: 'zh-CN' });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const file = '说明.md';
    const remote = join(f.root, file);
    const initial = '# Demo\n\nHello, WorkBuddy!\n';
    writeFileSync(remote, initial);
    writeFileSync(join(f.root, 'CODEBUDDY.md'), 'remote instructions');
    writeFileSync(join(f.root, '.gitignore'), 'node_modules');
    let statusCount = 0;
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        request.url().endsWith('/api') &&
        request.postDataJSON().args?.action === 'status'
      )
        statusCount++;
    });
    // Some WebViews deliver a window focus event before a dialog's opening
    // render has had time to detach its background refresh listener.
    await page.addInitScript(() => {
      const show = HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal = function () {
        show.call(this);
        window.dispatchEvent(new Event('focus'));
      };
    });
    await page.goto(panel.url);
    await page.locator('.cards button').first().click();
    await button('CODEBUDDY.md').waitFor();
    await page.getByLabel('显示隐藏文件').check();
    await button('.gitignore').waitFor();
    assert.equal(await button('将 .gitignore 加入工作副本').count(), 0);
    assert.equal(await button('将 CODEBUDDY.md 加入工作副本').count(), 0);
    await button('编辑工作区').click();
    await page.getByRole('note').filter({ hasText: workspace.id }).waitFor();
    await button('关闭').click();
    await button('将 说明.md 加入工作副本').click();
    await button('创建本地工作副本').click();
    await button('复制目录路径').waitFor();
    const folder = await page.locator('.copy-folder-path').innerText();
    assert.equal(folder, join(store.directory, 'ssh-kit-projects', workspace.id));
    assert.equal(await page.getByRole('textbox').last().inputValue(), file);
    await button('拉取').click();
    await page.getByText('本地无改动', { exact: true }).waitFor();
    const local = join(folder, file);
    assert.equal(readFileSync(local, 'utf8'), initial);
    await page.getByText('在分组终端进入远端').click();
    assert.match(await page.locator('details code').innerText(), /exec env .*terminal.*--here/);
    await page.getByText('在分组终端进入远端').click();
    writeFileSync(local, 'draft 1');
    await button('刷新本地状态').click();
    await button('查看改动').waitFor();
    const before = statusCount;
    await button('查看改动').click();
    await page.locator('.copy-versions pre').nth(1).waitFor();
    assert.deepEqual(await page.locator('.copy-versions pre').allTextContents(), [initial, 'draft 1']);
    assert.equal(statusCount, before);
    writeFileSync(local, 'draft 2');
    await button('确认提交到远端').click();
    await page.getByRole('alert').filter({ hasText: '版本已变化' }).waitFor();
    assert.equal(readFileSync(remote, 'utf8'), initial);
    await button('刷新本地状态').click();
    await button('查看改动').click();
    await button('确认提交到远端').click();
    await page.getByText('已提交核对过的版本。').waitFor();
    assert.equal(readFileSync(remote, 'utf8'), 'draft 2');
    writeFileSync(local, 'draft 3');
    writeFileSync(remote, '<img src=x onerror=alert(1)>');
    await button('刷新本地状态').click();
    await button('查看改动').click();
    await button('确认提交到远端').click();
    await button('查看冲突').click();
    await page.locator('.copy-versions pre').nth(2).waitFor();
    assert.deepEqual(await page.locator('.copy-versions pre').allTextContents(), [
      'draft 2',
      'draft 3',
      '<img src=x onerror=alert(1)>',
    ]);
    assert.equal(await page.locator('.copy-versions img').count(), 0);
    await button('取消').click();
    writeFileSync(local, 'manually merged');
    await button('刷新本地状态').click();
    await button('查看冲突').click();
    await button('我已在本机合并').click();
    await page.getByText('基线已更新。本次没有写入远端。').waitFor();
    assert.equal(readFileSync(remote, 'utf8'), '<img src=x onerror=alert(1)>');
    await button('查看改动').click();
    await button('确认提交到远端').click();
    await page.getByText('已提交核对过的版本。').waitFor();
    assert.equal(readFileSync(remote, 'utf8'), 'manually merged');
    const screens = process.env.SSH_KIT_COPY_SCREENSHOTS;
    if (screens) await page.screenshot({ path: join(screens, 'copy.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 380, height: 800 });
    await button('Switch to English').click();
    await button('Refresh local status').waitFor();
    await page.getByText('Reviewed version submitted.').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (screens) await page.screenshot({ path: join(screens, 'narrow.png'), animations: 'disabled' });
    await button('Files').click();
    await button(file).click();
    await button('Add to working copy').click();
    assert.equal(await page.getByRole('textbox').last().inputValue(), file);
    mkdirSync(join(f.root, 'src'));
    mkdirSync(join(f.root, 'src', 'app'));
    writeFileSync(join(f.root, 'src', 'app', 'index.ts'), 'export const a = 1;');
    writeFileSync(join(f.root, 'src', 'types.ts'), 'export type Item = number;');
    writeFileSync(join(f.root, 'src', 'secret.ts'), 'excluded');
    writeFileSync(join(f.root, 'src', '.private.ts'), 'excluded');
    await button('Select files').click();
    await page.getByLabel('Subfolder', { exact: true }).fill('src');
    await page.getByLabel('File pattern', { exact: true }).fill('*.ts');
    await button('Find files').click();
    await page.getByLabel('src/app/index.ts', { exact: true }).check();
    await page.getByLabel('src/types.ts', { exact: true }).check();
    assert.equal(await page.getByLabel('src/.private.ts', { exact: true }).count(), 0);
    await button('Pull 2 selected').click();
    await page.locator('.pick-results > div').nth(1).waitFor();
    assert.equal(await page.locator('.pick-issue').count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (screens) await page.screenshot({ path: join(screens, 'batch.png'), animations: 'disabled' });
    // A single oversized file must not prevent the next selected file from
    // being pulled. Keep the rejected item selected for review.
    const big = join(f.root, 'src/oversize.ts');
    writeFileSync(big, '');
    truncateSync(big, 8 * 1024 * 1024 + 1);
    writeFileSync(join(f.root, 'src/next.ts'), 'ok');
    await button('Find files').click();
    const largeBox = page.getByLabel('src/oversize.ts', { exact: true });
    const nextBox = page.getByLabel('src/next.ts', { exact: true });
    await largeBox.check();
    await nextBox.check();
    await button('Pull 2 selected').click();
    await page.locator('.pick-issue').filter({ hasText: 'exceeds 8 MiB' }).waitFor();
    await page.locator('.pick-results > div').nth(1).waitFor();
    assert.equal(await largeBox.isChecked(), true);
    assert.equal(await nextBox.isChecked(), false);
    assert.equal(readFileSync(join(folder, 'src/next.ts'), 'utf8'), 'ok');
    assert(!existsSync(join(folder, 'src/oversize.ts')));
    await page
      .getByRole('dialog')
      .locator('.copy-actions')
      .getByRole('button', { name: 'Close' })
      .click();
    assert.equal(readFileSync(join(folder, 'src/app/index.ts'), 'utf8'), 'export const a = 1;');
    assert.equal(readFileSync(join(folder, 'src/types.ts'), 'utf8'), 'export type Item = number;');
    assert(!existsSync(join(folder, 'src/secret.ts')));
    assert(!existsSync(join(folder, 'src/.private.ts')));
    const bound = new WorkspaceService(store, f.transport, { id: workspace.id, project: true });
    const pinned = await startPanel(bound, readFileSync('dist/panel.html', 'utf8'));
    t.after(() => pinned.close());
    await page.goto(pinned.url);
    await page.getByText('已锁定目标').waitFor();
    await button('刷新本地状态').waitFor();
    await button('ssh-kit 首页').click();
    await page.getByText('已锁定目标').waitFor();
    assert.equal(await button('编辑工作区').count(), 0);
    assert.equal(await button('添加工作区').count(), 0);
    assert.deepEqual(errors, []);
  },
);

test(
  'WorkBuddy project onboarding, remote refresh, local-only controls and opt-out',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture({ multiplex: true, project: 'ssh-kit-demo', host: 'dev-server' });
    const store = new WorkspaceStore(join(f.home, 'data'));
    const service = new WorkspaceService(store, f.transport);
    const w = store.save({ name: 'SSH Kit Demo', host: f.target.host, mode: 'shell', root: f.root });
    const panel = await startPanel(service, readFileSync('dist/panel.html', 'utf8'));
    t.after(async () => {
      panel.close();
      service.close();
      await f.close();
    });
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1160, height: 900 },
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const checkbox = (name: string) => page.getByRole('checkbox', { name, exact: true });
    const remote = join(f.root, 'README.md');
    writeFileSync(remote, 'project');
    writeFileSync(join(f.root, '.env'), 'excluded');
    writeFileSync(join(f.root, 'AGENTS.md'), 'excluded');
    mkdirSync(join(f.root, 'src'));
    writeFileSync(join(f.root, 'src', 'index.ts'), 'export const value = 41');
    await page.goto(panel.url);
    await page.locator('.cards button').first().click();
    await button('README.md').waitFor();
    await button('WorkBuddy 项目').click();
    await button('设置远程项目').click();
    assert(await checkbox('让会话使用远端工具').isChecked());
    assert(!(await checkbox('新终端自动进入 SSH').isChecked()));
    assert(!(await checkbox('自动回写已跟踪的修改').isChecked()));
    assert.equal(await button('项目文件').getAttribute('aria-pressed'), 'true');
    await picture(page, 'project-settings', f.home, w.id);
    await button('手动').click();
    assert(await checkbox('自动回写已跟踪的修改').isDisabled());
    await button('项目文件').click();
    await button('创建远程项目').click();
    await button('复制目录路径').waitFor();
    const folder = await page.locator('.copy-folder-path').innerText();
    const local = join(folder, 'README.md');
    assert.equal(readFileSync(local, 'utf8'), 'project');
    assert(!existsSync(join(folder, '.env')) && !existsSync(join(folder, 'AGENTS.md')));
    assert.equal(await page.locator('.copy-row').count(), 2);
    assert.equal(await page.locator('.copy-panel').getByText('已锁定目标').count(), 0);
    await button('复制验证提示词').waitFor();
    await page.getByText('仅自动拉取', { exact: true }).waitFor();
    await picture(page, 'project', f.home, w.id);
    const help = page.locator('.project-guide');
    await help.locator('summary').click();
    const json = JSON.parse(await help.locator('pre').innerText());
    assert.equal(json.mcpServers['ssh-kit-project'].args.at(-1), '--project-only');
    await help.locator('summary').click();
    writeFileSync(remote, 'changed remotely');
    await page.waitForFunction(() => !!document.querySelector('.project-stats'));
    // The server keeps following this project when the browser is on a
    // different tab. No project page callback can initiate the next pull.
    await button('文件').click();
    await button('README.md').waitFor();
    for (let i = 0; i < 90 && readFileSync(local, 'utf8') !== 'changed remotely'; i++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(readFileSync(local, 'utf8'), 'changed remotely');
    await button('WorkBuddy 项目').click();
    await button('项目设置').click();
    await checkbox('自动回写已跟踪的修改').check();
    if (process.platform === 'darwin') await checkbox('新终端自动进入 SSH').check();
    await button('保存项目设置').click();
    await page.getByText('自动回写', { exact: true }).waitFor();
    if (process.platform === 'darwin') {
      const snippet = page.locator('.project-guide').first().locator('pre');
      assert.match(await snippet.innerText(), /terminal --auto/);
      assert(existsSync(join(store.directory, 'ssh-kit-records', w.id, 'auto-terminal')));
    }
    await page.setViewportSize({ width: 375, height: 810 });
    await button('Switch to English').click();
    await button('Project settings').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button('Project settings').click();
    assert(await page.getByRole('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth));
    await button('Cancel').click();
    await button('Stop sync').click();
    await page.getByText('Sync stopped. Files and task settings are unchanged.').waitFor();
    const status = await service.admin('admin_project', { action: 'status', workspace: w.id });
    assert.deepEqual((status.project as { options: object }).options, {
      sync: 'off',
      writeBack: false,
      remoteTools: true,
      terminal: process.platform === 'darwin',
    });
    writeFileSync(local, 'new draft');
    await button('Refresh local status').click();
    await button('Review changes').waitFor();
    assert.equal(readFileSync(remote, 'utf8'), 'changed remotely');

    // Narrow the root without replacing the parent binding or copying
    // its elevated access. The child opens straight into project setup.
    await button('Files').click();
    await button('src').click();
    await button('index.ts').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button('Save this folder as a workspace').click();
    await button('Use this folder').waitFor();
    assert.equal(await page.locator('.perm-read').getAttribute('aria-pressed'), 'true');
    await button('Use this folder').click();
    await button('Set up remote project').waitFor();
    const child = store.list().find((row) => row.id !== w.id)!;
    assert.equal(child.root, join(f.root, 'src'));
    assert.equal(child.host, w.host);
    assert.equal(child.mode, 'read');
    assert.deepEqual(store.get(w.id), w);
    await button('Set up remote project').click();
    await button('Create remote project').click();
    await page.locator('.copy-row').getByText('index.ts', { exact: true }).waitFor();
    assert.equal(
      readFileSync(join(store.directory, 'ssh-kit-projects', child.id, 'index.ts'), 'utf8'),
      'export const value = 41',
    );
    assert.equal(readFileSync(local, 'utf8'), 'new draft');
    assert.deepEqual(errors, []);
  },
);
