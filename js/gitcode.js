const API = 'https://api.gitcode.com/api/v5';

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

/**
 * GitCode OpenAPI v5 数据客户端（Gitee 风格接口）。
 * 用于用户账号、配置与对话数据的云端同步；源代码与安装包仍托管在 GitHub。
 */
export class GitCodeAPI {
  constructor({ owner, repo, branch = 'main', token }) {
    if (!owner || !repo || !token) throw new Error('GitCode 配置不完整（owner / repo / token）');
    this.owner = String(owner).trim();
    this.repo = String(repo).trim();
    this.branch = String(branch || 'main').trim();
    this.token = String(token).trim();
    this._shaCache = new Map();
  }

  async request(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error('无法连接 GitCode API，请检查网络。');
    }
    if (res.status === 204) return null;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
    if (!res.ok) {
      const msg = data?.error_message || data?.message || res.statusText || '未知错误';
      const err = new Error(`GitCode API ${res.status}: ${msg}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async getRepo() {
    return this.request(`/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`);
  }

  async verify() {
    const repo = await this.getRepo();
    if (!repo || !repo.full_name) throw new Error('GitCode 仓库不可访问，请检查仓库路径与密钥权限。');
    return repo;
  }

  async getFile(path) {
    const url = `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents/` +
      `${encodePath(path)}?ref=${encodeURIComponent(this.branch)}`;
    try {
      const data = await this.request(url);
      if (!data || Array.isArray(data) || data.type === 'dir') return null;
      const content = data.encoding === 'base64' || !data.encoding
        ? b64ToUtf8(data.content)
        : String(data.content ?? '');
      this._shaCache.set(path, data.sha);
      return { content, sha: data.sha, path };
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
    let sha = this._shaCache.get(path);
    if (!sha) {
      const existing = await this.getFile(path);
      sha = existing ? existing.sha : null;
    }
    const body = {
      content: utf8ToB64(content),
      message,
      branch: this.branch,
    };
    if (sha) body.sha = sha;
    const res = await this.request(
      `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents/${encodePath(path)}`,
      { method: sha ? 'PUT' : 'POST', body }
    );
    const nextSha = res?.content?.sha;
    if (nextSha) this._shaCache.set(path, nextSha);
    return res;
  }

  async putJson(path, obj, message) {
    return this.putFile(path, JSON.stringify(obj, null, 2) + '\n', message);
  }

  async deleteFile(path, message = 'chore: delete data') {
    const existing = await this.getFile(path);
    if (!existing) return;
    await this.request(
      `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/contents/${encodePath(path)}`,
      { method: 'DELETE', body: { message, sha: existing.sha, branch: this.branch } }
    );
    this._shaCache.delete(path);
  }
}
