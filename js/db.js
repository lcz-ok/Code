import { GitHubAPI, fetchSharedSyncConfig } from './github.js';
import { makePasswordRecord, verifyPassword } from './crypto.js';
import { uid, monthKey, isValidEmail, toast } from './util.js';
import { AVATAR_IDS, randomAvatarId } from './avatars.js';

export const APP_VERSION = '9.0.0';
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
export const DATA_BRANCH = 'data';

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
  enabled: false,
  owner: REPO_OWNER,
  repo: REPO_NAME,
  branch: DATA_BRANCH,
  token: '',
  // 默认共享：管理员配置一次后，所有注册用户的设备自动连接同一份云端数据
  shared: true,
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

let ghRef = null;
let lastSyncToastAt = 0;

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

function schedulePush(path, getContent, { quiet = false } = {}) {
  if (!ghRef) return;
  clearTimeout(pushTimers.get(path));
  pushTimers.set(path, setTimeout(async () => {
    pushTimers.delete(path);
    try {
      const content = typeof getContent === 'function' ? getContent() : getContent;
      await ghRef.putFile(path, content, `data: update ${path}`);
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

  const localSync = readJson(KEYS.sync, null);
  if (localSync && typeof localSync === 'object') {
    state.sync = { ...DEFAULT_SYNC, ...localSync };
  }

  if (!state.sync.enabled || !state.sync.token) {
    const shared = await fetchSharedSyncConfig(
      state.sync.owner || REPO_OWNER,
      state.sync.repo || REPO_NAME,
      state.sync.branch || DATA_BRANCH
    ).catch(() => null);
    if (shared && shared.token && shared.enabled !== false) {
      state.sync = {
        ...DEFAULT_SYNC,
        ...shared,
        enabled: true,
        owner: shared.owner || state.sync.owner || REPO_OWNER,
        repo: shared.repo || state.sync.repo || REPO_NAME,
        branch: shared.branch || state.sync.branch || DATA_BRANCH,
      };
      saveLocalSync();
    }
  }

  if (state.sync.enabled && state.sync.token) {
    ghRef = new GitHubAPI(state.sync);
    try {
      const remoteUsers = await ghRef.getJson('users.json', null);
      const remoteConfig = await ghRef.getJson('config.json', null);
      if (remoteUsers && Array.isArray(remoteUsers.users)) state.users = remoteUsers.users;
      if (remoteConfig) state.config = mergeConfig(remoteConfig);
      state.mode = 'github';
    } catch (e) {
      console.warn('[sync] 初始化拉取失败', e);
      state.syncError = e.message;
      state.mode = 'local';
    }
  }

  await ensureAdmin();
  await monthlyReset();

  persistUsers();
  persistConfig();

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
  if (ghRef) {
    try {
      const remote = await ghRef.getJson(`chats/${userId}.json`, null);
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
 * 云端模式直接读取 GitHub 上 chats/<userId>.json；本地模式读取本设备缓存。
 */
export async function fetchUserChats(userId) {
  if (ghRef) {
    try {
      const remote = await ghRef.getJson(`chats/${userId}.json`, null);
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

/* ---------------- GitHub 同步 ---------------- */

export function syncInfo() {
  return {
    ...state.sync,
    mode: state.mode,
    lastSyncAt: state.lastSyncAt,
    error: state.syncError,
    connected: !!ghRef,
  };
}

export async function connectSync(cfg) {
  const next = {
    enabled: true,
    owner: String(cfg.owner || '').trim(),
    repo: String(cfg.repo || '').trim(),
    branch: String(cfg.branch || DATA_BRANCH).trim(),
    token: String(cfg.token || '').trim(),
    shared: !!cfg.shared,
  };
  if (!next.owner || !next.repo || !next.token) throw new Error('请完整填写仓库所有者、仓库名与令牌');
  const gh = new GitHubAPI(next);
  await gh.verify();
  await gh.ensureBranch();

  const remoteUsers = await gh.getJson('users.json', null);
  const remoteConfig = await gh.getJson('config.json', null);

  state.sync = next;
  ghRef = gh;
  state.mode = 'github';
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

  await gh.putJson('users.json', { users: state.users, updatedAt: Date.now() }, 'chore: init users data');
  await gh.putJson('config.json', { ...state.config, updatedAt: Date.now() }, 'chore: init config data');
  if (next.shared) {
    await gh.putJson('sync.json', { ...next, enabled: true }, 'chore: share sync config');
  }

  state.lastSyncAt = Date.now();
  return { pulled: !!remoteUsers, owner: next.owner, repo: next.repo, branch: next.branch };
}

export async function disconnectSync() {
  const gh = ghRef;
  const cfg = state.sync;
  if (gh && cfg.shared) {
    try {
      await gh.putJson('sync.json', { ...cfg, enabled: false, token: '' }, 'chore: disable shared sync');
    } catch (e) {
      console.warn('[sync] 关闭共享配置失败', e);
    }
  }
  ghRef = null;
  state.mode = 'local';
  state.sync = { ...cfg, enabled: false, token: '', shared: false };
  saveLocalSync();
}

export async function pullSync() {
  if (!ghRef) throw new Error('尚未连接 GitHub');
  const remoteUsers = await ghRef.getJson('users.json', null);
  const remoteConfig = await ghRef.getJson('config.json', null);
  if (remoteUsers && Array.isArray(remoteUsers.users)) state.users = remoteUsers.users;
  if (remoteConfig) state.config = mergeConfig(remoteConfig);
  await ensureAdmin();
  await monthlyReset();
  persistUsers();
  persistConfig();
  if (state.sessionId) await loadChats(state.sessionId);
  return true;
}

export async function pushSync() {
  if (!ghRef) throw new Error('尚未连接 GitHub');
  await ghRef.putJson('users.json', { users: state.users, updatedAt: Date.now() }, 'chore: upload users');
  await ghRef.putJson('config.json', { ...state.config, updatedAt: Date.now() }, 'chore: upload config');
  if (state.sessionId) {
    await ghRef.putJson(`chats/${state.sessionId}.json`, { chats: state.chats, updatedAt: Date.now() }, 'chore: upload chats');
  }
  if (state.sync.shared) {
    await ghRef.putJson('sync.json', { ...state.sync, enabled: true }, 'chore: share sync config');
  }
  state.lastSyncAt = Date.now();
  return true;
}

export async function testSyncConnection(cfg) {
  const gh = new GitHubAPI({ ...DEFAULT_SYNC, ...cfg });
  const repo = await gh.verify();
  return { repo: repo.full_name, private: repo.private, defaultBranch: repo.default_branch };
}
