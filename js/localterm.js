/**
 * 内置终端适配层：使用 APK 内的 Capacitor Terminal 插件（Android 系统 shell）。
 * 不需要下载任何可执行文件，命令与应用文件都在应用沙箱内。
 */

const listeners = new Set();
let bound = false;
let info = null;

function plugin() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor?.Plugins?.Terminal || null;
}

export function localTerminalAvailable() {
  if (typeof window === 'undefined') return false;
  const cap = window.Capacitor;
  try {
    if (!cap?.isNativePlatform?.()) return false;
    if (cap.getPlatform && cap.getPlatform() !== 'android') return false;
    return !!(cap.isPluginAvailable?.('Terminal') ?? cap.Plugins?.Terminal);
  } catch {
    return false;
  }
}

function emit(payload) {
  for (const fn of listeners) {
    try { fn(payload); } catch { /* ignore */ }
  }
}

function bind(p) {
  if (bound || !p?.addListener) return;
  bound = true;
  try {
    p.addListener('terminalEvent', (event) => {
      if (!event) return;
      if (event.type === 'output') {
        emit({ id: event.id, type: 'stdout', data: event.data || '' });
      } else if (event.type === 'done') {
        emit({ id: event.id, type: 'exit', code: Number(event.code ?? -1), cwd: event.cwd || '' });
      }
    });
  } catch { /* ignore */ }
}

export function localTerminalOnEvent(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function newId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `term_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  }
}

export async function localTerminalStatus() {
  const p = plugin();
  if (!p) return { available: false };
  bind(p);
  try {
    return { available: true, ...(await p.status()) };
  } catch (err) {
    return { available: false, message: err?.message || String(err) };
  }
}

export async function localTerminalStart() {
  const p = plugin();
  if (!p) throw new Error('内置终端不可用');
  bind(p);
  const res = await p.start();
  info = res;
  return res;
}

export async function localTerminalExec(command, id) {
  const p = plugin();
  if (!p) throw new Error('内置终端不可用');
  bind(p);
  const runId = id || newId();
  await p.exec({ command, id: runId });
  return runId;
}

export async function localTerminalInterrupt() {
  const p = plugin();
  if (!p) return;
  try { await p.interrupt(); } catch { /* ignore */ }
}

async function ensureInfo() {
  if (!info) await localTerminalStart();
  return info;
}

function shq(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function safeRel(input) {
  let raw = String(input || '').replace(/\\/g, '/').trim();
  if (!raw || raw === '.') return '.';
  if (raw.startsWith('~/')) raw = raw.slice(2);
  else if (raw.startsWith('~')) throw new Error('不允许访问工作区外的路径');
  if (raw.startsWith('/')) throw new Error('只允许使用相对路径');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') throw new Error('路径不能包含 ..');
    parts.push(seg);
  }
  return parts.join('/') || '.';
}

function resolveDir(input, base) {
  if (!input) return base;
  if (input.startsWith('/')) {
    if (input === base || input.startsWith(base + '/')) return input;
    throw new Error('只允许在工作区内执行命令');
  }
  return `${base}/${safeRel(input)}`;
}

export function createLocalTerminalApi() {
  const p = plugin();
  if (p) bind(p);
  return {
    isDesktop: false,
    platform: 'android',
    engine: 'builtin',
    getWorkspace: async () => {
      const res = await ensureInfo();
      return { path: res.workspace };
    },
    pickWorkspace: async () => {
      const res = await ensureInfo();
      return { path: res.workspace };
    },
    listFiles: async (dir, depth) => {
      const res = await ensureInfo();
      return p.listFiles({ path: dir || '.', depth: depth || 2 });
    },
    readFile: async (file) => p.readFile({ path: file }),
    writeFile: async (file, content) => p.writeFile({ path: file, content }),
    runCommand: async (command, cwd, id) => {
      const res = await ensureInfo();
      const dir = resolveDir(cwd, res.workspace);
      const runId = id || newId();
      const script = `cd ${shq(dir)} && { ${command}\n}`;
      await p.exec({ command: script, id: runId });
      return { id: runId };
    },
    killCommand: async () => ({ ok: false }),
    onCommandEvent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
