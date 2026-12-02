import { GitCodeAPI } from './gitcode.js';
import { GITCODE_DEFAULT } from './gitcode-config.js';
import { makePasswordRecord, verifyPassword } from './crypto.js';
import { uid, monthKey, isValidEmail, toast } from './util.js';
import { AVATAR_IDS, randomAvatarId } from './avatars.js';

export const APP_VERSION = '10.0.0';
export const APP_NAME = 'Code';

/* 管理员引导账号：源码中只保留编码后的邮箱与密码哈希，不保存明文密码。 */
const B64_ADMIN = 'bGN6ZHl4MjAyNkAxNjMuY29t';
const B64_ADMIN_LEGACY = 'bGN6ZHl4MjAyNg==';
const ADMIN_RECORD = {
  salt: 'TpCmjKAUXRachXMQP5yUVw==',
  passwordHash: 'jwjVVvATU7fBlq7/XSSSU2uaFNm1JXEUOdidT4S+i+I=',
  iterations: 150000,
  credentialVersion: 9,
};

function decodeB64(value) {
  try {
    return atob(value);
  } catch {
    return '';
  }
}

function detectDeployTarget() {
  try {
    if (typeof location !== 'undefined' && /\.github\.io$/i.test(location.hostname)) {
      const owner = location.hostname.split('.')[0];
      const repo = location.pathname.split('/').filter(Boolean)[0];
      if (owner && repo) return { owner, repo };
    }
  } catch { /* ignore */ }
  return { owner: 'lcz-ok', repo: 'Code' };
}

const DEPLOY = detectDeployTarget();
export const REPO_OWNER = DEPLOY.owner;
export const REPO_NAME = DEPLOY.repo;
export const DATA_BRANCH = GITCODE_DEFAULT.branch;
export const GITCODE_OWNER = GITCODE_DEFAULT.owner;
export const GITCODE_REPO = GITCODE_DEFAULT.repo;
export const GITCODE_LABEL = GITCODE_DEFAULT.label;

const KEYS = {
  users: 'code.users',
  config: 'code.config',
  session: 'code.session',
  sync: 'code.sync',
  chats: 'code.chats.',
  model: 'code.model.',
};

const DEFAULT_SYSTEM_PROMPT = `你是 Code，一名资深、严谨的编程 AI 助手。
- 用简体中文回答，除非用户使用其他语言。
- 代码必须完整、可运行，使用 Markdown 代码块并标注语言。
- 先给结论或可执行的代码，再补充必要的解释。
- 指代不清时先给出合理假设再作答，不要编造 API。
- 涉及删除、覆盖、迁移等危险操作时明确提示风险。`;

export const DEFAULT_MODEL = {
  preset: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
  temperature: 0.3,
  maxTokens: 4096,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
};

export const DEFAULT_CONFIG = {
  appName: APP_NAME,
  version: APP_VERSION,
  registrationOpen: true,
  monthlyCredits: 500,
  creditsPerToken: 0.1,
  defaultTheme: 'cool',
  announcement: '',
  model: { ...DEFAULT_MODEL },
  updatedAt: 0,
};

export const DEFAULT_SYNC = {
  enabled: true,
  provider: 'gitcode',
  owner: GITCODE_DEFAULT.owner,
  repo: GITCODE_DEFAULT.repo,
  branch: GITCODE_DEFAULT.branch,
  token: GITCODE_DEFAULT.token,
  // 数据仓库为私有仓库；访问密钥已内置，所有设备自动连接，无需用户输入
  shared: false,
};

export const state = {
  config: JSON.parse(JSON.stringify(DEFAULT_CONFIG)),
  users: [],
  chats: [],
  currentChatId: null,
  sessionId: null,
  sync: { ...DEFAULT_SYNC },
  mode: 'local',
  ready: false,
  lastSyncAt: 0,
  syncError: '',
};

let gcRef = null;
let lastSyncToastAt = 0;
let syncTimer = null;
let syncInFlight = false;

const pushTimers = new Map();

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn('localStorage write failed', e);
    return false;
  }
}

function mergeConfig(raw) {
  const base = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(base)) {
      if (key === 'model') continue;
      if (raw[key] !== undefined) base[key] = raw[key];
    }
    if (raw.model && typeof raw.model === 'object') {
      base.model = { ...base.model, ...raw.model };
    }
  }
  base.monthlyCredits = Math.max(0, Number(base.monthlyCredits) || 500);
  base.creditsPerToken = 0.1;
  return base;
}

function migrateUsers() {
  let changed = false;
  for (const user of state.users) {
    if (!AVATAR_IDS.includes(user.avatar)) {
      user.avatar = randomAvatarId();
      changed = true;
    }
    if (user.displayName !== user.username) {
      user.displayName = user.username;
      changed = true;
    }
  }
  return changed;
}

function persistUsers() {
  writeJson(KEYS.users, state.users);
}

function persistConfig() {
  writeJson(KEYS.config, state.config);
}

function saveLocalSync() {
  writeJson(KEYS.sync, state.sync);
}

function ensureCloudRef() {
  if (!gcRef && state.sync?.enabled && state.sync?.token && state.sync?.provider === 'gitcode') {
    try {
      gcRef = new GitCodeAPI(state.sync);
      state.mode = 'gitcode';
    } catch {
      return null;
    }
  }
  return gcRef;
}

function schedulePush(path, getContent, { quiet = false } = {}) {
  clearTimeout(pushTimers.get(path));
  pushTimers.set(path, setTimeout(async () => {
    pushTimers.delete(path);
    const ref = ensureCloudRef();
    if (!ref) return;
    try {
      const content = typeof getContent === 'function' ? getContent() : getContent;
      await ref.putFile(path, content, `data: update ${path}`);
      state.lastSyncAt = Date.now();
      state.syncError = '';
    } catch (e) {
      console.warn('[sync] push failed', path, e);
      state.syncError = e.message;
      const now = Date.now();
      if (!quiet && now - lastSyncToastAt > 12000) {
        lastSyncToastAt = now;
        toast(`云端同步失败：${e.message}`, 'error', 4200);
      }
    }
  }, 900));
}

export function currentUser() {
  const user = state.users.find(u => u.id === state.sessionId);
  if (!user || user.status === 'disabled') return null;
  return user;
}

export function findUser(id) {
  return state.users.find(u => u.id === id) || null;
}

export function isAdmin(user = currentUser()) {
  return !!user && user.role === 'admin';
}

export function isUnlimited(user = currentUser()) {
  return !!user && (user.role === 'admin' || user.unlimited === true);
}

export function remainingCredits(user = currentUser()) {
  if (!user) return 0;
  if (isUnlimited(user)) return Infinity;
  return Math.max(0, Number(user.credits) || 0);
}

/* -------- 用户自定义模型（仅本地保存，不上传云端，避免泄露 API Key） -------- */

export function getUserModelOverride(userId) {
  const raw = readJson(KEYS.model + userId, null);
  return raw && typeof raw === 'object' ? raw : null;
}

export function setUserModelOverride(userId, override) {
  if (!override) {
    localStorage.removeItem(KEYS.model + userId);
    return;
  }
  writeJson(KEYS.model + userId, override);
}

/**
 * 当前账号实际使用的模型：
 * - 管理员：始终使用管理后台里的全局配置；
 * - 普通用户：设置过自定义模型则用自己的，否则沿用管理员全局配置。
 * 自定义时若未填 API 地址或 Key，则自动沿用管理员的值。
 */
export function effectiveModel(user = currentUser()) {
  const base = state.config.model || DEFAULT_MODEL;
  if (!user || user.role === 'admin') return { ...base, source: 'admin' };
  const o = getUserModelOverride(user.id);
  if (!o) return { ...base, source: 'admin' };
  return {
    preset: o.preset || base.preset || 'custom',
    baseUrl: o.baseUrl || base.baseUrl,
    apiKey: o.apiKey || base.apiKey,
    model: o.model || base.model,
    temperature: o.temperature === '' || o.temperature === undefined
      ? base.temperature
      : Number(o.temperature),
    maxTokens: Number(o.maxTokens) || base.maxTokens,
    systemPrompt: base.systemPrompt,
    source: 'custom',
  };
}

export async function initDB() {
  state.config = mergeConfig(readJson(KEYS.config, null));
  state.users = readJson(KEYS.users, []);
  if (!Array.isArray(state.users)) state.users = [];
  migrateUsers();
  state.sessionId = localStorage.getItem(KEYS.session) || null;

  let cloudUsers = null;
  let cloudConfig = null;
  let cloudReachable = false;

  const localSync = readJson(KEYS.sync, null);
  if (localSync && typeof localSync === 'object') {
    state.sync = { ...DEFAULT_SYNC, ...localSync };
  }
  // 旧版使用 GitHub 数据同步，升级后统一切换到 GitCode 数据仓库
  if (state.sync.provider !== 'gitcode' || !state.sync.token) {
    state.sync = { ...DEFAULT_SYNC };
    saveLocalSync();
  }

  if (state.sync.enabled && state.sync.token) {
    gcRef = new GitCodeAPI(state.sync);
    state.mode = 'gitcode';
    try {
      cloudUsers = await gcRef.getJson('users.json', null);
      cloudConfig = await gcRef.getJson('config.json', null);
      if (cloudUsers && Array.isArray(cloudUsers.users) && cloudUsers.users.length) {
        state.users = cloudUsers.users;
      }
      if (cloudConfig) state.config = mergeConfig({ ...state.config, ...cloudConfig });
      cloudReachable = true;
    } catch (e) {
      console.warn('[sync] GitCode 初始化拉取失败', e);
      state.syncError = e.message;
    }
  }

  await ensureAdmin();
  await monthlyReset();

  persistUsers();
  persistConfig();

  if (gcRef && cloudReachable) {
    try {
      if (!cloudUsers || !Array.isArray(cloudUsers.users) || !cloudUsers.users.length) {
        await gcRef.putJson('users.json', { users: state.users, updatedAt: Date.now() }, 'chore: init users');
      }
      if (!cloudConfig) {
        await gcRef.putJson('config.json', { ...state.config, updatedAt: Date.now() }, 'chore: init config');
      }
      state.lastSyncAt = Date.now();
      state.syncError = '';
    } catch (e) {
      console.warn('[sync] GitCode 初始化上传失败', e);
      state.syncError = e.message;
    }
  }

  startPeriodicSync();

  if (state.sessionId) {
    const u = currentUser();
    if (!u) {
      state.sessionId = null;
      localStorage.removeItem(KEYS.session);
    } else {
      await loadChats(u.id);
    }
  }

  state.ready = true;
  return state;
}

function migrateAdminCredential(user) {
  if (user.credentialVersion === ADMIN_RECORD.credentialVersion) return;
  Object.assign(user, ADMIN_RECORD);
  saveUsers();
}

async function ensureAdmin() {
  const adminAccount = decodeB64(B64_ADMIN);
  const adminEmail = adminAccount.toLowerCase();
  const existing = state.users.find(u => String(u.username).toLowerCase() === adminEmail);
  if (existing) {
    existing.role = 'admin';
    existing.unlimited = true;
    if (existing.status === 'disabled') existing.status = 'active';
    if (!AVATAR_IDS.includes(existing.avatar)) existing.avatar = 'a1';
    migrateAdminCredential(existing);
    return;
  }

  const legacyAccount = decodeB64(B64_ADMIN_LEGACY).toLowerCase();
  const legacy = legacyAccount && state.users.find(u => String(u.username).toLowerCase() === legacyAccount);
  if (legacy) {
    legacy.username = adminAccount;
    legacy.displayName = adminAccount;
    legacy.role = 'admin';
    legacy.unlimited = true;
    legacy.status = 'active';
    if (!AVATAR_IDS.includes(legacy.avatar)) legacy.avatar = 'a1';
    migrateAdminCredential(legacy);
    return;
  }

  state.users.unshift({
    id: uid('u'),
    username: adminAccount,
    displayName: adminAccount,
    avatar: 'a1',
    role: 'admin',
    unlimited: true,
    status: 'active',
    credits: Number(state.config.monthlyCredits) || 500,
    monthTokens: 0,
    totalTokens: 0,
    lastReset: monthKey(),
    createdAt: Date.now(),
    ...ADMIN_RECORD,
  });
}

export async function monthlyReset() {
  const mk = monthKey();
  let changed = false;
  for (const user of state.users) {
    if (user.lastReset === mk) continue;
    if (!isUnlimited(user)) {
      user.credits = Number(state.config.monthlyCredits) || 500;
    }
    user.monthTokens = 0;
    user.lastReset = mk;
    changed = true;
  }
  if (changed) {
    persistUsers();
    schedulePush('users.json', usersPayload);
  }
  return changed;
}

function usersPayload() {
  return JSON.stringify({ users: state.users, updatedAt: Date.now() }, null, 2) + '\n';
}

function configPayload() {
  return JSON.stringify({ ...state.config, updatedAt: Date.now() }, null, 2) + '\n';
}

export function saveUsers() {
  persistUsers();
  schedulePush('users.json', usersPayload);
}

export function saveConfig() {
  state.config.updatedAt = Date.now();
  persistConfig();
  schedulePush('config.json', configPayload);
}

export function saveChats() {
  if (!state.sessionId) return;
  localStorage.setItem(KEYS.chats + state.sessionId, JSON.stringify(state.chats));
  schedulePush(`chats/${state.sessionId}.json`, () =>
    JSON.stringify({ chats: state.chats, updatedAt: Date.now() }, null, 2) + '\n');
}

export async function loadChats(userId) {
  let chats = readJson(KEYS.chats + userId, null);
  if (gcRef) {
    try {
      const remote = await gcRef.getJson(`chats/${userId}.json`, null);
      if (remote && Array.isArray(remote.chats)) chats = remote.chats;
    } catch (e) {
      console.warn('[sync] 读取对话失败', e);
    }
  }
  state.chats = Array.isArray(chats) ? chats : [];
  state.currentChatId = state.chats[0]?.id || null;
  try {
    localStorage.setItem(KEYS.chats + userId, JSON.stringify(state.chats));
  } catch { /* ignore */ }
}

/**
 * 管理员查看任意用户的对话数据。
 * 云端模式直接读取 GitCode 上 chats/<userId>.json；本地模式读取本设备缓存。
 */
export async function fetchUserChats(userId) {
  if (gcRef) {
    try {
      const remote = await gcRef.getJson(`chats/${userId}.json`, null);
      if (remote && Array.isArray(remote.chats)) return remote.chats;
      return [];
    } catch (e) {
      console.warn('[sync] 读取用户对话失败', e);
      throw new Error(`读取云端对话失败：${e.message}`);
    }
  }
  const local = readJson(KEYS.chats + userId, null);
  return Array.isArray(local) ? local : [];
}

export async function login(email, password) {
  const mail = String(email || '').trim();
  if (!mail) throw new Error('请输入邮箱账号');
  if (!isValidEmail(mail)) throw new Error('请输入有效的邮箱地址');
  const user = state.users.find(u => String(u.username).toLowerCase() === mail.toLowerCase());
  if (!user) throw new Error('该邮箱尚未注册');
  if (user.status === 'disabled') throw new Error('该账号已被禁用，请联系管理员');
  const ok = await verifyPassword(password, user);
  if (!ok) throw new Error('密码错误');
  state.sessionId = user.id;
  localStorage.setItem(KEYS.session, user.id);
  await monthlyReset();
  await loadChats(user.id);
  return user;
}

export async function register({ email, password, avatar }) {
  if (!state.config.registrationOpen) throw new Error('当前暂未开放注册，请联系管理员');
  const mail = String(email || '').trim();
  if (!isValidEmail(mail)) throw new Error('请输入有效的邮箱地址');
  if (String(password || '').length < 6) throw new Error('密码至少需要 6 位');
  if (state.users.some(u => String(u.username).toLowerCase() === mail.toLowerCase())) {
    throw new Error('该邮箱已被注册');
  }
  const record = await makePasswordRecord(password);
  const user = {
    id: uid('u'),
    username: mail,
    displayName: mail,
    avatar: AVATAR_IDS.includes(avatar) ? avatar : randomAvatarId(),
    role: 'user',
    unlimited: false,
    status: 'active',
    credits: Number(state.config.monthlyCredits) || 500,
    monthTokens: 0,
    totalTokens: 0,
    lastReset: monthKey(),
    createdAt: Date.now(),
    ...record,
  };
  state.users.push(user);
  saveUsers();
  state.sessionId = user.id;
  localStorage.setItem(KEYS.session, user.id);
  state.chats = [];
  state.currentChatId = null;
  return user;
}

export function logout() {
  state.sessionId = null;
  localStorage.removeItem(KEYS.session);
  state.chats = [];
  state.currentChatId = null;
}

export async function changePassword(userId, oldPassword, newPassword) {
  const user = findUser(userId);
  if (!user) throw new Error('用户不存在');
  if (String(newPassword || '').length < 6) throw new Error('新密码至少需要 6 位');
  const ok = await verifyPassword(oldPassword, user);
  if (!ok) throw new Error('当前密码不正确');
  const record = await makePasswordRecord(newPassword);
  Object.assign(user, record);
  saveUsers();
}

export async function resetUserPassword(userId, newPassword) {
  const user = findUser(userId);
  if (!user) throw new Error('用户不存在');
  if (String(newPassword || '').length < 6) throw new Error('新密码至少需要 6 位');
  const record = await makePasswordRecord(newPassword);
  Object.assign(user, record);
  saveUsers();
  return user;
}

export async function chargeTokens(tokens) {
  const user = currentUser();
  if (!user) return 0;
  const total = Math.max(0, Math.round(Number(tokens) || 0));
  user.totalTokens = (Number(user.totalTokens) || 0) + total;
  user.monthTokens = (Number(user.monthTokens) || 0) + total;
  let cost = 0;
  if (!isUnlimited(user)) {
    const rate = Number(state.config.creditsPerToken) || 0.1;
    cost = total * rate;
    user.credits = Math.max(0, Math.round(((Number(user.credits) || 0) - cost) * 100) / 100);
  }
  saveUsers();
  return cost;
}

/* ---------------- 对话 ---------------- */

export function getChat(id = state.currentChatId) {
  return state.chats.find(c => c.id === id) || null;
}

export function createChat() {
  const chat = {
    id: uid('c'),
    title: '新对话',
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  state.chats.unshift(chat);
  state.currentChatId = chat.id;
  saveChats();
  return chat;
}

export function touchChat(chat) {
  if (!chat) return;
  chat.updatedAt = Date.now();
  const idx = state.chats.findIndex(c => c.id === chat.id);
  if (idx > 0) state.chats.splice(idx, 1);
  if (idx !== 0) state.chats.unshift(chat);
}

export function deleteChat(id) {
  state.chats = state.chats.filter(c => c.id !== id);
  if (state.currentChatId === id) {
    state.currentChatId = state.chats[0]?.id || null;
  }
  saveChats();
}

export function clearChats() {
  state.chats = [];
  state.currentChatId = null;
  saveChats();
}

/* ---------------- 管理员操作 ---------------- */

export function setUserCredits(userId, value) {
  const user = findUser(userId);
  if (!user) throw new Error('用户不存在');
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error('积分必须是非负数字');
  user.credits = Math.round(n * 100) / 100;
  saveUsers();
  return user;
}

export function setUserStatus(userId, status) {
  const user = findUser(userId);
  if (!user) throw new Error('用户不存在');
  user.status = status === 'disabled' ? 'disabled' : 'active';
  saveUsers();
  return user;
}

export function deleteUser(userId) {
  const user = findUser(userId);
  if (!user) throw new Error('用户不存在');
  if (user.role === 'admin') {
    const admins = state.users.filter(u => u.role === 'admin');
    if (admins.length <= 1) throw new Error('至少需要保留一个管理员');
  }
  state.users = state.users.filter(u => u.id !== userId);
  localStorage.removeItem(KEYS.model + userId);
  saveUsers();
}

export async function createUserByAdmin({ email, password, credits }) {
  const mail = String(email || '').trim();
  if (!isValidEmail(mail)) throw new Error('请输入有效的邮箱地址');
  if (String(password || '').length < 6) throw new Error('密码至少需要 6 位');
  if (state.users.some(u => String(u.username).toLowerCase() === mail.toLowerCase())) {
    throw new Error('该邮箱已存在');
  }
  const record = await makePasswordRecord(password);
  const user = {
    id: uid('u'),
    username: mail,
    displayName: mail,
    avatar: randomAvatarId(),
    role: 'user',
    unlimited: false,
    status: 'active',
    credits: credits === '' || credits === undefined || credits === null
      ? Number(state.config.monthlyCredits) || 500
      : Math.max(0, Number(credits) || 0),
    monthTokens: 0,
    totalTokens: 0,
    lastReset: monthKey(),
    createdAt: Date.now(),
    ...record,
  };
  state.users.push(user);
  saveUsers();
  return user;
}

export function setUserAvatar(userId, avatarId) {
  if (!AVATAR_IDS.includes(avatarId)) throw new Error('无效的头像');
  const user = findUser(userId);
  if (!user) throw new Error('用户不存在');
  user.avatar = avatarId;
  saveUsers();
  return user;
}

export function resetAllCreditsNow() {
  const mk = monthKey();
  for (const user of state.users) {
    if (!isUnlimited(user)) user.credits = Number(state.config.monthlyCredits) || 500;
    user.monthTokens = 0;
    user.lastReset = mk;
  }
  saveUsers();
}

/* ---------------- GitCode 数据同步 ---------------- */

/**
 * 每 10 分钟合并一次云端数据：拉取其他设备的注册用户与配置，
 * 再把本机最新数据推回 GitCode，避免多设备互相覆盖。
 */
async function mergeCloudData() {
  if (!gcRef) return;
  const remoteUsers = await gcRef.getJson('users.json', null).catch(() => null);
  const remoteConfig = await gcRef.getJson('config.json', null).catch(() => null);

  if (remoteUsers && Array.isArray(remoteUsers.users)) {
    const map = new Map(remoteUsers.users.map(user => [user.id, user]));
    for (const user of state.users) {
      if (!map.has(user.id)) map.set(user.id, user);
    }
    state.users = Array.from(map.values());
  }
  if (remoteConfig) state.config = mergeConfig({ ...state.config, ...remoteConfig });

  await ensureAdmin();
  await monthlyReset();
  persistUsers();
  persistConfig();

  await gcRef.putJson('users.json', { users: state.users, updatedAt: Date.now() }, 'chore: sync users');
  await gcRef.putJson('config.json', { ...state.config, updatedAt: Date.now() }, 'chore: sync config');

  if (state.sessionId) {
    const remoteChats = await gcRef.getJson(`chats/${state.sessionId}.json`, null).catch(() => null);
    const map = new Map();
    for (const chat of remoteChats?.chats || []) map.set(chat.id, chat);
    for (const chat of state.chats) map.set(chat.id, chat);
    state.chats = Array.from(map.values())
      .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
    await gcRef.putJson(`chats/${state.sessionId}.json`, { chats: state.chats, updatedAt: Date.now() }, 'chore: sync chats');
    try {
      localStorage.setItem(KEYS.chats + state.sessionId, JSON.stringify(state.chats));
    } catch { /* ignore */ }
  }

  state.lastSyncAt = Date.now();
  state.syncError = '';
}

export async function syncNow() {
  if (!ensureCloudRef() || syncInFlight) return false;
  syncInFlight = true;
  try {
    await mergeCloudData();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('code:sync', { detail: { at: state.lastSyncAt } }));
    }
    return true;
  } catch (e) {
    state.syncError = e.message;
    console.warn('[sync] GitCode 定时同步失败', e);
    return false;
  } finally {
    syncInFlight = false;
  }
}

export function startPeriodicSync() {
  if (syncTimer) return;
  syncTimer = setInterval(() => { syncNow().catch(() => {}); }, 10 * 60 * 1000);
}

export function syncInfo() {
  return {
    ...state.sync,
    mode: state.mode,
    lastSyncAt: state.lastSyncAt,
    error: state.syncError,
    connected: !!gcRef,
  };
}

export async function connectSync(cfg) {
  const next = {
    enabled: true,
    provider: 'gitcode',
    owner: String(cfg.owner || '').trim(),
    repo: String(cfg.repo || '').trim(),
    branch: String(cfg.branch || DATA_BRANCH).trim(),
    token: String(cfg.token || '').trim(),
    shared: false,
  };
  if (!next.owner || !next.repo || !next.token) throw new Error('请完整填写仓库所有者、仓库路径与访问密钥');
  const gc = new GitCodeAPI(next);
  await gc.verify();

  const remoteUsers = await gc.getJson('users.json', null);
  const remoteConfig = await gc.getJson('config.json', null);

  state.sync = next;
  gcRef = gc;
  state.mode = 'gitcode';
  state.syncError = '';

  if (remoteUsers && Array.isArray(remoteUsers.users) && remoteUsers.users.length) {
    state.users = remoteUsers.users;
    state.sessionId = null;
    localStorage.removeItem(KEYS.session);
  }
  if (remoteConfig) state.config = mergeConfig(remoteConfig);

  await ensureAdmin();
  await monthlyReset();
  persistUsers();
  persistConfig();
  saveLocalSync();

  await gc.putJson('users.json', { users: state.users, updatedAt: Date.now() }, 'chore: init users data');
  await gc.putJson('config.json', { ...state.config, updatedAt: Date.now() }, 'chore: init config data');

  state.lastSyncAt = Date.now();
  return { pulled: !!remoteUsers, owner: next.owner, repo: next.repo, branch: next.branch };
}

export async function disconnectSync() {
  gcRef = null;
  state.mode = 'local';
  state.sync = { ...state.sync, enabled: false, token: '', shared: false };
  saveLocalSync();
}

export async function pullSync() {
  if (!gcRef) throw new Error('尚未连接 GitCode');
  const remoteUsers = await gcRef.getJson('users.json', null);
  const remoteConfig = await gcRef.getJson('config.json', null);
  if (remoteUsers && Array.isArray(remoteUsers.users) && remoteUsers.users.length) {
    state.users = remoteUsers.users;
  }
  if (remoteConfig) state.config = mergeConfig(remoteConfig);
  await ensureAdmin();
  await monthlyReset();
  persistUsers();
  persistConfig();
  if (state.sessionId) await loadChats(state.sessionId);
  return true;
}

export async function pushSync() {
  if (!gcRef) throw new Error('尚未连接 GitCode');
  await gcRef.putJson('users.json', { users: state.users, updatedAt: Date.now() }, 'chore: upload users');
  await gcRef.putJson('config.json', { ...state.config, updatedAt: Date.now() }, 'chore: upload config');
  if (state.sessionId) {
    await gcRef.putJson(`chats/${state.sessionId}.json`, { chats: state.chats, updatedAt: Date.now() }, 'chore: upload chats');
  }
  state.lastSyncAt = Date.now();
  return true;
}

export async function testSyncConnection(cfg) {
  const gc = new GitCodeAPI({ ...DEFAULT_SYNC, ...cfg });
  const repo = await gc.verify();
  return { repo: repo.full_name, private: repo.private, defaultBranch: repo.default_branch };
}
