import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { KitError } from '../src/errors.js';
import { WorkspaceStore } from '../src/store.js';
import { WorkspaceService } from '../src/service.js';
import { startPanel } from '../src/panel.js';
import { fixture } from './fixture.js';

async function picture(page: Page, id: string) {
  if (!process.env.SSH_KIT_SCREENSHOTS) return;
  mkdirSync('docs/images', { recursive: true });
  await page.screenshot({ path: 'docs/images/' + id + '.png', animations: 'disabled' });
}

test(
  'local panel: verify, browse, edit, search, transfer and run a job',
  { timeout: 90000 },
  async (t) => {
    const f = await fixture({
      known: false,
      multiplex: true,
      project: 'weather-api',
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
      '# Weather API\n\nA project for testing remote workspaces.\n',
    );
    writeFileSync(join(f.root, 'package.json'), '{\n  "name": "weather-api"\n}\n');
    writeFileSync(join(f.root, 'LICENSE'), 'MIT\n');
    writeFileSync(join(f.root, 'src', 'settings.ts'), 'export const timeout = 1200;\n');
    writeFileSync(join(f.root, '.gitignore'), 'node_modules\n');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    try {
      await page.goto(panel.url);
      await button('添加工作区').waitFor();
      assert(!page.url().includes('#'));
      await picture(page, 'welcome');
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
      await button('weather-api').click();
      await page.waitForFunction(
        (root) =>
          (document.querySelector('[aria-label="远程路径"]') as HTMLInputElement)?.value === root,
        f.root,
      );
      assert.equal(await page.getByLabel('工作区名称').inputValue(), 'dev-server · weather-api');
      await page.getByLabel('工作区名称').fill('Weather API');
      await picture(page, 'setup');
      await button('使用此目录').click();
      await button('README.md').waitFor();
      assert.equal(await button('上传').count(), 0);
      assert.equal(store.list()[0]?.mode, 'read');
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
      assert.deepEqual(await page.locator('.sidebar strong').allTextContents(), ['Weather API', 'Docs']);
      store.remove(second.id);
      await button('刷新工作区').click();
      await docs.waitFor({ state: 'detached' });
      await picture(page, 'workspace');
      await button('Switch to English').click();
      await button('Commands & jobs').waitFor();
      await page.getByRole('table', { name: 'Remote files' }).waitFor();
      await picture(page, 'workspace-en');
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
      await picture(page, 'mobile');
      await page.setViewportSize({ width: 1150, height: 775 });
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
