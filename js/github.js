const API = 'https://api.github.com';

function encodePath(path) {
  return String(path).split('/').map(encodeURIComponent).join('/');
}

function b64ToUtf8(b64) {
  const clean = String(b64 || '').replace(/\s/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export class GitHubAPI {
  constructor({ owner, repo, branch = 'main', token }) {
    if (!owner || !repo || !token) throw new Error('GitHub 配置不完整（owner / repo / token）');
    this.owner = owner.trim();
    this.repo = repo.trim();
    this.branch = (branch || 'main').trim();
    this.token = token.trim();
    this._branchOk = false;
    this._shaCache = new Map();
  }

  async request(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error('无法连接 GitHub API，请检查网络。');
    }
    if (res.status === 204) return null;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
    if (!res.ok) {
      const msg = (data && data.message) || res.statusText || '未知错误';
      const err = new Error(`GitHub API ${res.status}: ${msg}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async getUser() {
    return this.request('/user');
  }

  async getRepo() {
    return this.request(`/repos/${this.owner}/${this.repo}`);
  }

  async verify() {
    const repo = await this.getRepo();
    if (!repo.permissions || !repo.permissions.push) {
      throw new Error('当前令牌没有该仓库的写入权限，请使用具有 Contents 读写权限的令牌。');
    }
    return repo;
  }

  async ensureBranch() {
    if (this._branchOk) return;
    try {
      await this.request(`/repos/${this.owner}/${this.repo}/branches/${encodeURIComponent(this.branch)}`);
      this._branchOk = true;
      return;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    const repo = await this.getRepo();
    const def = repo.default_branch || 'main';
    const ref = await this.request(`/repos/${this.owner}/${this.repo}/git/ref/heads/${encodeURIComponent(def)}`);
    try {
      await this.request(`/repos/${this.owner}/${this.repo}/git/refs`, {
        method: 'POST',
        body: { ref: `refs/heads/${this.branch}`, sha: ref.object.sha },
      });
    } catch (e) {
      if (e.status !== 422) throw e;
    }
    this._branchOk = true;
  }

  async getFile(path) {
    const url = `/repos/${this.owner}/${this.repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(this.branch)}`;
    try {
      const data = await this.request(url);
      if (!data || Array.isArray(data)) return null;
      this._shaCache.set(path, data.sha);
      return { content: b64ToUtf8(data.content), sha: data.sha, path };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async getJson(path, fallback = null) {
    const file = await this.getFile(path);
    if (!file) return fallback;
    try { return JSON.parse(file.content); } catch { return fallback; }
  }

  async putFile(path, content, message = 'chore: update data') {
    await this.ensureBranch();
    let sha = this._shaCache.get(path);
    if (!sha) {
      const existing = await this.getFile(path);
      sha = existing ? existing.sha : null;
    }
    const body = {
      message,
      content: utf8ToB64(content),
      branch: this.branch,
    };
    if (sha) body.sha = sha;
    const res = await this.request(`/repos/${this.owner}/${this.repo}/contents/${encodePath(path)}`, {
      method: 'PUT',
      body,
    });
    if (res && res.content) this._shaCache.set(path, res.content.sha);
    return res;
  }

  async putJson(path, obj, message) {
    return this.putFile(path, JSON.stringify(obj, null, 2) + '\n', message);
  }

  async deleteFile(path, message = 'chore: delete data') {
    const existing = await this.getFile(path);
    if (!existing) return;
    await this.request(`/repos/${this.owner}/${this.repo}/contents/${encodePath(path)}`, {
      method: 'DELETE',
      body: { message, sha: existing.sha, branch: this.branch },
    });
    this._shaCache.delete(path);
  }
}

/**
 * 从已部署站点读取共享同步配置（data 分支根目录 sync.json）。
 * 未配置时返回 null。
 */
export async function fetchSharedSyncConfig(owner, repo, branch = 'data') {
  const cacheBust = Date.now();
  const urls = [
    `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/sync.json?t=${cacheBust}`,
    `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/sync.json?t=${cacheBust}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      if (data && data.token) return data;
    } catch { /* try next */ }
  }
  return null;
}
