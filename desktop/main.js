const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');

function resolveRoot() {
  const candidates = app.isPackaged
    ? [
        path.join(app.getAppPath(), 'www'),
        path.join(process.resourcesPath, 'www'),
        path.join(app.getAppPath(), '..', 'www'),
      ]
    : [path.join(__dirname, 'www'), path.join(__dirname, '..', 'www')];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
    } catch { /* ignore */ }
  }
  return candidates[0];
}

const ROOT = resolveRoot();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let pathname = decodeURIComponent(req.url.split('?')[0]);
      if (pathname === '/' || pathname === '') pathname = '/index.html';
      const file = path.normalize(path.join(ROOT, pathname));
      if (!file.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(file, (err, data) => {
        if (err) {
          fs.readFile(path.join(ROOT, 'index.html'), (err2, html) => {
            if (err2) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('Not found');
            } else {
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end(html);
            }
          });
          return;
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/* ---------------- 本地编程代理（仅桌面端） ---------------- */

/* 用户授权的工作区根目录：所有文件操作和命令都被限制在该目录内 */
let workspaceRoot = '';
const runningCommands = new Map();
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'release',
  '.next', '.nuxt', '.cache', '.gradle', '.idea', '.vscode', '__pycache__',
  '.venv', 'venv', 'target', 'coverage', '.DS_Store',
]);

function requireWorkspace() {
  if (!workspaceRoot) throw new Error('尚未选择工作区文件夹');
  return workspaceRoot;
}

function resolveInside(input) {
  const root = path.resolve(requireWorkspace());
  const target = path.resolve(root, input || '.');
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error('路径超出工作区范围，已拒绝访问');
  }
  return target;
}

function toRelative(target) {
  const rel = path.relative(path.resolve(workspaceRoot), target);
  return (rel || '.').split(path.sep).join('/');
}

function collectEntries(dir, depth, maxDepth, out, limit) {
  if (depth > maxDepth || out.length >= limit) return;
  let items = [];
  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  items.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const item of items) {
    if (out.length >= limit) return;
    const full = path.join(dir, item.name);
    const rel = toRelative(full);
    if (item.isDirectory()) {
      if (SKIP_DIRS.has(item.name)) {
        out.push({ path: rel + '/', type: 'dir', skipped: true });
        continue;
      }
      out.push({ path: rel + '/', type: 'dir' });
      collectEntries(full, depth + 1, maxDepth, out, limit);
    } else if (item.isFile()) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch { /* ignore */ }
      out.push({ path: rel, type: 'file', size });
    }
  }
}

function registerAgentIpc() {
  ipcMain.handle('agent:pick-workspace', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const options = {
      title: '选择 AI 编程工作区',
      buttonLabel: '选择此文件夹',
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths?.length) return null;
    workspaceRoot = path.resolve(result.filePaths[0]);
    return { path: workspaceRoot };
  });

  ipcMain.handle('agent:get-workspace', () => ({ path: workspaceRoot }));

  ipcMain.handle('agent:list', (_event, { dir, depth } = {}) => {
    const root = requireWorkspace();
    const target = resolveInside(dir || '.');
    const maxDepth = Math.min(Math.max(Number(depth) || 2, 1), 4);
    const entries = [];
    collectEntries(target, 0, maxDepth, entries, 500);
    return { root, path: toRelative(target), entries, truncated: entries.length >= 500 };
  });

  ipcMain.handle('agent:read', (_event, { path: file } = {}) => {
    if (!file) throw new Error('缺少文件路径');
    const target = resolveInside(file);
    let stat;
    try { stat = fs.statSync(target); } catch { throw new Error(`文件不存在：${file}`); }
    if (!stat.isFile()) throw new Error(`不是文件：${file}`);
    if (stat.size > 2 * 1024 * 1024) throw new Error('文件超过 2MB，已拒绝读取');
    const content = fs.readFileSync(target, 'utf8');
    if (content.includes('\u0000')) throw new Error('该文件看起来是二进制文件，无法读取');
    const limit = 120000;
    return {
      path: toRelative(target),
      content: content.length > limit ? content.slice(0, limit) : content,
      truncated: content.length > limit,
      bytes: stat.size,
    };
  });

  ipcMain.handle('agent:write', (_event, { path: file, content } = {}) => {
    if (!file) throw new Error('缺少文件路径');
    const target = resolveInside(file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const text = String(content ?? '');
    fs.writeFileSync(target, text, 'utf8');
    return { ok: true, path: toRelative(target), bytes: Buffer.byteLength(text) };
  });

  ipcMain.handle('agent:run', (event, { command, cwd, id } = {}) => {
    const root = requireWorkspace();
    const cmd = String(command || '').trim();
    if (!cmd) throw new Error('命令不能为空');
    const dir = cwd ? resolveInside(cwd) : root;
    const runId = String(id || crypto.randomUUID());
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;

    const send = (payload) => {
      try {
        if (win && !win.isDestroyed()) {
          win.webContents.send('agent:run-event', { id: runId, ...payload });
        }
      } catch { /* ignore */ }
    };

    let child;
    try {
      child = spawn(cmd, {
        cwd: dir,
        shell: true,
        windowsHide: true,
        env: { ...process.env, FORCE_COLOR: '0', CI: '1', NO_COLOR: '1' },
      });
    } catch (err) {
      throw new Error('启动命令失败：' + err.message);
    }

    runningCommands.set(runId, child);
    send({ type: 'start', command: cmd, cwd: toRelative(dir) });

    let total = 0;
    const forward = (type) => (buf) => {
      const text = buf.toString('utf8');
      total += Buffer.byteLength(text);
      if (total > 2 * 1024 * 1024) {
        try { child.kill(); } catch { /* ignore */ }
        send({ type: 'stderr', data: '\n[输出超过 2MB，已终止命令]\n' });
        return;
      }
      send({ type, data: text });
    };

    child.stdout?.on('data', forward('stdout'));
    child.stderr?.on('data', forward('stderr'));
    child.on('error', (err) => send({ type: 'stderr', data: String(err.message) + '\n' }));
    child.on('close', (code, signal) => {
      runningCommands.delete(runId);
      send({ type: 'exit', code: code ?? -1, signal: signal || '' });
    });

    return { id: runId };
  });

  ipcMain.handle('agent:kill', (_event, { id } = {}) => {
    const child = runningCommands.get(id);
    if (!child) return { ok: false };
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } else {
        child.kill('SIGTERM');
      }
    } catch { /* ignore */ }
    return { ok: true };
  });
}

let mainWindow = null;

app.whenReady().then(async () => {
  registerAgentIpc();
  const server = await startServer();
  const { port } = server.address();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#05060a',
    autoHideMenuBar: true,
    title: 'Code · AI 编程助手',
    icon: path.join(ROOT, 'assets', 'icon-512.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      // 只加载本地打包页面；关闭同源策略以便直连用户配置的 AI 接口（避免 CORS 限制）
      webSecurity: false,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}/`);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = new BrowserWindow({
        width: 1280,
        height: 860,
        backgroundColor: '#05060a',
        autoHideMenuBar: true,
        icon: path.join(ROOT, 'assets', 'icon-512.png'),
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          preload: path.join(__dirname, 'preload.js'),
          webSecurity: false,
        },
      });
      mainWindow.loadURL(`http://127.0.0.1:${port}/`);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
