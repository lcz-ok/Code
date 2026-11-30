/**
 * 安卓端 Termux 适配层：
 * 通过 Capacitor 原生插件 Termux 调用 RUN_COMMAND，把命令交给 Termux 的 Linux 环境执行。
 * 文件读写与目录列举也都通过 shell 命令完成，工作区固定为 Termux 内的 ~/code-workspace。
 */

const WORKSPACE = '~/code-workspace';
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'release',
  '.next', '.nuxt', '.cache', '.gradle', '.idea', '.vscode', '__pycache__',
  '.venv', 'venv', 'target', 'coverage',
]);

const listeners = new Set();
let eventBound = false;
let cachedApi = null;

function plugin() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor?.Plugins?.Termux || null;
}

export function termuxAvailable() {
  if (typeof window === 'undefined') return false;
  const cap = window.Capacitor;
  try {
    if (!cap?.isNativePlatform?.()) return false;
    if (cap.getPlatform && cap.getPlatform() !== 'android') return false;
    return !!(cap.isPluginAvailable?.('Termux') ?? cap.Plugins?.Termux);
  } catch {
    return false;
  }
}

function emit(payload) {
  for (const fn of listeners) {
    try { fn(payload); } catch { /* ignore */ }
  }
}

function bindEvents(p) {
  if (eventBound || !p?.addListener) return;
  eventBound = true;
  try {
    p.addListener('termuxEvent', (event) => {
      if (!event) return;
      const id = event.id;
      if (event.type === 'exit') {
        if (event.stdout) emit({ id, type: 'stdout', data: event.stdout });
        if (event.stderr) emit({ id, type: 'stderr', data: event.stderr });
        emit({ id, type: 'exit', code: Number(event.code ?? -1) });
      } else if (event.type === 'error') {
        if (event.stdout) emit({ id, type: 'stdout', data: event.stdout });
        if (event.stderr) emit({ id, type: 'stderr', data: event.stderr });
        emit({ id, type: 'stderr', data: event.message || 'Termux 执行失败' });
        emit({ id, type: 'exit', code: Number(event.code ?? -1) });
      }
    });
  } catch { /* ignore */ }
}

function newId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `run_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  }
}

export async function termuxStatus() {
  const p = plugin();
  if (!p) return { available: false, installed: false, permission: false };
  try {
    const status = await p.status();
    return { available: true, ...status };
  } catch (err) {
    return { available: true, installed: false, permission: false, message: err?.message || String(err) };
  }
}

export async function termuxRequestPermission() {
  const p = plugin();
  if (!p) return false;
  try {
    const res = await p.requestPermission();
    return !!res?.granted;
  } catch {
    return false;
  }
}

export async function termuxOpenInstallPage() {
  try { await plugin()?.openUrl({ url: 'https://f-droid.org/packages/com.termux/' }); } catch { /* ignore */ }
}

export async function termuxOpenTermux() {
  try { await plugin()?.openTermux(); } catch { /* ignore */ }
}

export async function termuxOpenAppSettings() {
  try { await plugin()?.openAppSettings(); } catch { /* ignore */ }
}

function shq(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function safeRel(input) {
  let raw = String(input || '').replace(/\\/g, '/').trim();
  if (!raw || raw === '.') return '.';
  if (raw.startsWith('~/')) raw = raw.slice(2);
  else if (raw.startsWith('~')) throw new Error('不允许访问工作区外的路径');
  if (raw.startsWith('/')) throw new Error('只允许使用工作区内的相对路径');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') throw new Error('路径不能包含 ..');
    parts.push(seg);
  }
  return parts.join('/') || '.';
}

function toBase64(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function execCapture(command, timeoutMs = 180000, onData, cwd = WORKSPACE) {
  return new Promise((resolve, reject) => {
    const p = plugin();
    if (!p) {
      reject(new Error('Termux 插件不可用，请使用最新版安卓安装包'));
      return;
    }
    bindEvents(p);
    const id = newId();
    let stdout = '';
    let stderr = '';
    let done = false;

    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      listeners.delete(onEvent);
      resolve(result);
    };

    const onEvent = (payload) => {
      if (payload.id !== id) return;
      if (payload.type === 'stdout') {
        stdout += payload.data;
        onData?.(payload.data);
      } else if (payload.type === 'stderr') {
        stderr += payload.data;
        onData?.(payload.data);
      } else if (payload.type === 'exit') {
        finish({ stdout, stderr, code: Number(payload.code ?? -1) });
      }
    };

    const timer = setTimeout(() => finish({ stdout, stderr, code: -1, timedOut: true }), timeoutMs);
    listeners.add(onEvent);

    p.runCommand({ command, cwd, id }).catch((err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      listeners.delete(onEvent);
      reject(err instanceof Error ? err : new Error(err?.message || 'Termux 启动失败'));
    });
  });
}

export async function termuxProbe() {
  try {
    const res = await execCapture('echo CODE_TERMUX_OK', 25000, undefined, '~');
    const ok = res.code === 0 && res.stdout.includes('CODE_TERMUX_OK');
    return {
      ok,
      message: ok ? '' : (res.stderr || res.stdout || 'Termux 没有返回结果').slice(0, 300),
      timedOut: !!res.timedOut,
    };
  } catch (err) {
    return { ok: false, message: err?.message || String(err) };
  }
}

export async function prepareTermuxWorkspace() {
  const res = await execCapture('mkdir -p ~/code-workspace && cd ~/code-workspace && pwd', 30000, undefined, '~');
  if (res.code !== 0) throw new Error(res.stderr || '无法创建 Termux 工作区');
  return WORKSPACE;
}

async function listFiles(dir, depth) {
  const target = safeRel(dir);
  const maxDepth = Math.min(Math.max(Number(depth) || 2, 1), 4);
  const res = await execCapture(
    `find ${shq(target)} -maxdepth ${maxDepth} -printf '%y|%p|%s\\n' 2>/dev/null`
  );
  if (res.code !== 0 && !res.stdout) throw new Error(res.stderr || '列目录失败');

  const entries = [];
  const skipped = [];
  for (const line of res.stdout.split('\n')) {
    if (!line) continue;
    const first = line.indexOf('|');
    const second = line.indexOf('|', first + 1);
    if (first < 0 || second < 0) continue;
    const type = line.slice(0, first);
    let rel = line.slice(first + 1, second).replace(/^\.\//, '').replace(/^\/+/, '');
    const size = Number(line.slice(second + 1)) || 0;
    if (target !== '.' && rel.startsWith(target + '/')) rel = rel.slice(target.length + 1);
    if (!rel || rel === target) continue;
    if (skipped.some(prefix => rel.startsWith(prefix))) continue;
    if (type === 'd') {
      const name = rel.split('/').pop();
      if (SKIP_DIRS.has(name)) {
        entries.push({ path: rel + '/', type: 'dir', skipped: true });
        skipped.push(rel + '/');
        continue;
      }
      entries.push({ path: rel + '/', type: 'dir' });
    } else if (type === 'f') {
      entries.push({ path: rel, type: 'file', size });
    }
  }

  entries.sort((a, b) => {
    const ad = a.type === 'dir' ? 0 : 1;
    const bd = b.type === 'dir' ? 0 : 1;
    if (ad !== bd) return ad - bd;
    return a.path.localeCompare(b.path);
  });

  return {
    root: WORKSPACE,
    path: target,
    entries: entries.slice(0, 500),
    truncated: entries.length > 500,
  };
}

async function readFile(file) {
  const path = safeRel(file);
  const res = await execCapture(`cat -- ${shq(path)}`);
  if (res.code !== 0) throw new Error(res.stderr || `读取失败：${file}`);
  const content = res.stdout;
  if (content.includes('\u0000')) throw new Error('该文件看起来是二进制文件，无法读取');
  const limit = 90000;
  return {
    path,
    content: content.length > limit ? content.slice(0, limit) : content,
    truncated: content.length > limit,
    bytes: content.length,
  };
}

async function writeFile(file, content) {
  const path = safeRel(file);
  const text = String(content ?? '');
  if (text.length > 60000) {
    throw new Error('单次写入内容过长（超过 60000 字符），请拆分成多个文件或分段写入');
  }
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.';
  const b64 = toBase64(text);
  const res = await execCapture(
    `mkdir -p ${shq(dir)} && printf '%s' ${shq(b64)} | base64 -d > ${shq(path)} && wc -c < ${shq(path)}`
  );
  if (res.code !== 0) throw new Error(res.stderr || '写入文件失败');
  const bytes = parseInt(res.stdout.trim(), 10) || text.length;
  return { ok: true, path, bytes };
}

export function createTermuxApi() {
  if (cachedApi) return cachedApi;
  const p = plugin();
  if (p) bindEvents(p);

  cachedApi = {
    isDesktop: false,
    platform: 'android',
    getWorkspace: async () => ({ path: WORKSPACE }),
    pickWorkspace: async () => {
      await prepareTermuxWorkspace();
      return { path: WORKSPACE };
    },
    listFiles,
    readFile,
    writeFile,
    runCommand: async (command, cwd, id) => {
      if (!p) throw new Error('Termux 插件不可用');
      let dir = WORKSPACE;
      if (cwd && cwd !== WORKSPACE) {
        if (cwd.startsWith('~/code-workspace/')) dir = cwd;
        else if (cwd.startsWith('/')) throw new Error('只允许在工作区内执行命令');
        else dir = `${WORKSPACE}/${safeRel(cwd)}`;
      }
      const runId = id || newId();
      await p.runCommand({ command, cwd: dir, id: runId });
      return { id: runId };
    },
    killCommand: async () => ({ ok: false }),
    onCommandEvent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return cachedApi;
}
