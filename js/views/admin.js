import {
  state, currentUser, isAdmin, isUnlimited, saveConfig,
  setUserCredits, setUserStatus, deleteUser, createUserByAdmin, resetAllCreditsNow,
  resetUserPassword, connectSync, disconnectSync, pullSync, pushSync, testSyncConnection,
  syncInfo, REPO_OWNER, REPO_NAME, DATA_BRANCH, fetchUserChats,
} from '../db.js';
import { icon } from '../icons.js';
import { avatarSvg } from '../avatars.js';
import { escapeHtml, fmtNum, fmtDateTime, toast, confirmDialog } from '../util.js';
import { testModel } from '../ai.js';

const PRESETS = {
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  moonshot: { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  custom: null,
};

export function openAdmin(root, { onClose, onChanged } = {}) {
  if (!isAdmin()) { toast('无权访问管理后台', 'error'); return; }

  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal">
      <div class="modal-head">
        <h2>管理后台</h2>
        <span class="badge admin">${icon('shield')} 管理员</span>
        <button class="icon-btn" data-close title="关闭">${icon('close')}</button>
      </div>
      <div class="modal-body">
        <div class="seg" id="admin-tabs">
          <button data-tab="users" class="active">用户管理</button>
          <button data-tab="model">模型配置</button>
          <button data-tab="global">全局设置</button>
          <button data-tab="sync">数据同步</button>
        </div>
        <div id="admin-panel"></div>
      </div>
    </div>`;
  root.appendChild(wrap);

  let tab = 'users';
  let showAddForm = false;
  const panel = wrap.querySelector('#admin-panel');
  const close = () => { wrap.remove(); onClose?.(); };

  wrap.querySelector('[data-close]').addEventListener('click', close);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });

  wrap.querySelectorAll('#admin-tabs button').forEach(btn => {
    btn.addEventListener('click', () => {
      tab = btn.dataset.tab;
      showAddForm = false;
      wrap.querySelectorAll('#admin-tabs button').forEach(b => b.classList.toggle('active', b === btn));
      renderPanel();
    });
  });

  function avatarFor(u) {
    return avatarSvg(u.avatar);
  }

  function userRow(u) {
    const admin = u.role === 'admin';
    const self = u.id === state.sessionId;
    const disabled = u.status === 'disabled';
    const creditsCell = admin
      ? '<span class="badge admin">∞ 无限</span>'
      : `<div class="credits-edit">
           <input type="number" min="0" step="1" value="${Number(u.credits) || 0}" data-credits-input="${u.id}" aria-label="修改 ${escapeHtml(u.username)} 的积分" />
           <button class="btn sm" data-act="save-credits" data-id="${u.id}" type="button">保存</button>
         </div>`;
    return `
      <tr>
        <td>
          <div class="tbl-user">
            <div class="avatar">${avatarFor(u)}</div>
            <div>
              <div class="tu-name">${escapeHtml(u.username)}${self ? ' <span class="muted tiny">（我）</span>' : ''}</div>
              <div class="tu-sub">注册于 ${fmtDateTime(u.createdAt)} · 账号不可修改</div>
            </div>
          </div>
        </td>
        <td><span class="badge ${admin ? 'admin' : 'neutral'}">${admin ? '管理员' : '用户'}</span></td>
        <td>${creditsCell}</td>
        <td class="mono">${fmtNum(u.monthTokens || 0)}</td>
        <td><span class="badge ${disabled ? 'danger' : 'ok'}">${disabled ? '已禁用' : '正常'}</span></td>
        <td>
          <div class="row-actions">
            <button class="btn sm" data-act="view-chats" data-id="${u.id}">对话</button>
            ${self ? '' : `<button class="btn sm" data-act="toggle-status" data-id="${u.id}">${disabled ? '启用' : '禁用'}</button>`}
            <button class="btn sm" data-act="reset-pw" data-id="${u.id}">重置密码</button>
            ${self ? '' : `<button class="btn sm danger" data-act="delete-user" data-id="${u.id}">删除</button>`}
          </div>
        </td>
      </tr>`;
  }

  function addUserForm() {
    return `
      <form id="add-user-form" style="border:1px solid var(--border);border-radius:12px;padding:16px;background:var(--field);margin-bottom:16px">
        <div class="field"><label>邮箱账号</label><input class="input" name="email" type="email" placeholder="name@example.com" required /></div>
        <div class="form-row">
          <div class="field"><label>初始密码</label><input class="input" name="password" type="password" placeholder="至少 6 位" required /></div>
          <div class="field"><label>初始积分</label><input class="input" name="credits" type="number" min="0" step="10" value="${state.config.monthlyCredits}" /></div>
        </div>
        <button class="btn sm primary" type="submit">创建用户</button>
      </form>`;
  }

  function usersPanel() {
    const s = syncInfo();
    const users = [...state.users].sort((a, b) => {
      const ra = a.role === 'admin' ? 0 : 1;
      const rb = b.role === 'admin' ? 0 : 1;
      return ra - rb || (a.createdAt || 0) - (b.createdAt || 0);
    });
    return `
      <div class="section">
        <div class="status-line" style="margin-bottom:14px">
          <span class="status-dot ${s.connected ? 'on' : 'off'}"></span>
          <span style="flex:1;min-width:0">${s.connected
            ? `云端已连接 ${escapeHtml(s.owner)}/${escapeHtml(s.repo)}：所有注册用户的账号与对话数据都上传至 GitHub，可在此查看。`
            : '本地模式：用户数据仅保存在各自设备。请到「数据同步」配置 GitHub 并开启共享，之后所有注册用户的数据都会自动上传。'}</span>
          ${s.connected ? '<button class="btn sm" data-act="refresh-users" type="button">刷新云端数据</button>' : ''}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:14px">
          <div>
            <h3 class="section-title" style="margin:0">用户（${users.length}）</h3>
            <p class="tiny muted" style="margin:5px 0 0">可直接修改任意普通用户的积分并保存，也可一键重置本月积分。每月 1 号自动刷新为 ${state.config.monthlyCredits}，1 积分 = 10 令牌。点「对话」可查看云端聊天数据。</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn sm" data-act="toggle-add">${showAddForm ? '收起表单' : '新增用户'}</button>
            <button class="btn sm" data-act="reset-all">重置本月积分</button>
          </div>
        </div>
        ${showAddForm ? addUserForm() : ''}
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th>用户</th><th>角色</th><th>积分（可编辑）</th><th>本月令牌</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>${users.map(userRow).join('')}</tbody>
          </table>
        </div>
      </div>`;
  }

  function modelPanel() {
    const m = state.config.model || {};
    return `
      <div class="section">
        <div class="alert info">${icon('alert')}<div>此模型配置是<strong>所有账号的默认模型</strong>。只需填写接口地址、API Key 与模型名，保存后立即对所有用户生效；用户也可以在「设置 → 模型」中自定义，未自定义时始终跟随这里。</div></div>
        <div class="alert warn">${icon('alert')}<div>API Key 会写入应用数据。如果 GitHub 数据仓库是公开仓库，密钥可能被他人读取；建议使用独立的私有数据仓库，或仅在本地模式下保存。</div></div>
        <div class="field">
          <label>服务预设</label>
          <select class="input" id="m-preset">
            <option value="deepseek" ${m.preset === 'deepseek' ? 'selected' : ''}>DeepSeek</option>
            <option value="openai" ${m.preset === 'openai' ? 'selected' : ''}>OpenAI</option>
            <option value="moonshot" ${m.preset === 'moonshot' ? 'selected' : ''}>Moonshot（Kimi）</option>
            <option value="custom" ${m.preset === 'custom' ? 'selected' : ''}>自定义 / 代理</option>
          </select>
        </div>
        <div class="field"><label>API 地址（Base URL）</label><input class="input mono" id="m-base" value="${escapeHtml(m.baseUrl || '')}" placeholder="https://api.deepseek.com/v1" /></div>
        <div class="field">
          <label>API Key</label>
          <div style="display:flex;gap:8px">
            <input class="input mono" id="m-key" type="password" value="${escapeHtml(m.apiKey || '')}" placeholder="sk-..." />
            <button class="btn sm" id="m-eye" type="button">显示</button>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label>模型名称</label><input class="input mono" id="m-model" value="${escapeHtml(m.model || '')}" placeholder="deepseek-chat" /></div>
          <div class="field"><label>Temperature</label><input class="input" id="m-temp" type="number" min="0" max="2" step="0.1" value="${Number(m.temperature ?? 0.3)}" /></div>
        </div>
        <div class="field"><label>最大输出令牌（max_tokens）</label><input class="input" id="m-max" type="number" min="64" step="64" value="${Number(m.maxTokens || 4096)}" /></div>
        <div class="field"><label>系统提示词</label><textarea class="input" id="m-sys" style="min-height:130px">${escapeHtml(m.systemPrompt || '')}</textarea></div>
        <div class="form-actions">
          <button class="btn" id="m-test" type="button">测试连接</button>
          <button class="btn primary" id="m-save" type="button">保存配置</button>
          <span class="status-line" id="m-status" style="margin:0"></span>
        </div>
      </div>`;
  }

  function globalPanel() {
    return `
      <div class="section">
        <h3 class="section-title">注册与额度</h3>
        <div class="switch-row">
          <div class="sr-text"><div class="sr-title">开放注册</div><div class="sr-desc">关闭后，新用户无法自行注册，只能由管理员创建。</div></div>
          <label class="switch"><input type="checkbox" id="g-reg" ${state.config.registrationOpen ? 'checked' : ''} /><span class="track"></span></label>
        </div>
        <div class="form-row" style="margin-top:14px">
          <div class="field"><label>每人每月默认积分</label><input class="input" id="g-monthly" type="number" min="0" step="10" value="${state.config.monthlyCredits}" /></div>
          <div class="field"><label>计费比例</label><input class="input" value="1 积分 = 10 令牌（固定）" disabled /></div>
        </div>
        <p class="section-desc">修改默认积分后，新注册用户立即生效；已有用户将在下月 1 号刷新时使用新额度。</p>
        <div class="form-actions">
          <button class="btn primary" id="g-save" type="button">保存设置</button>
          <button class="btn" id="g-reset" type="button">立即刷新所有积分</button>
        </div>
      </div>
      <div class="section">
        <h3 class="section-title">数据概况</h3>
        <div class="kv-grid">
          <div class="kv"><div class="k">用户总数</div><div class="v">${state.users.length}</div></div>
          <div class="kv"><div class="k">管理员</div><div class="v">${state.users.filter(u => u.role === 'admin').length}</div></div>
          <div class="kv"><div class="k">累计令牌</div><div class="v">${fmtNum(state.users.reduce((a, u) => a + (u.totalTokens || 0), 0))}</div></div>
        </div>
      </div>`;
  }

  function syncPanel() {
    const s = syncInfo();
    return `
      <div class="section">
        <div class="status-line">
          <span class="status-dot ${s.connected ? 'on' : 'off'}"></span>
          ${s.connected
            ? `已连接 ${escapeHtml(s.owner)}/${escapeHtml(s.repo)} · 分支 ${escapeHtml(s.branch)}`
            : '当前为本地模式，数据仅保存在本设备'}
        </div>
        <div class="alert warn">${icon('alert')}<div>
          使用 GitHub 作为数据后端：需要一个具有 <code>Contents</code> 读写权限的令牌。
          启用「共享此同步配置」后，令牌会写入公开的 <code>sync.json</code>，本站所有访问者都能自动连接并读写同一份数据；
          请使用仅限该仓库的细粒度令牌，并自行评估风险。
        </div></div>
        <div class="form-row">
          <div class="field"><label>仓库所有者</label><input class="input" id="s-owner" value="${escapeHtml(s.owner || REPO_OWNER)}" /></div>
          <div class="field"><label>仓库名</label><input class="input" id="s-repo" value="${escapeHtml(s.repo || REPO_NAME)}" /></div>
        </div>
        <div class="form-row">
          <div class="field"><label>数据分支</label><input class="input mono" id="s-branch" value="${escapeHtml(s.branch || DATA_BRANCH)}" /></div>
          <div class="field"><label>访问令牌</label><input class="input mono" id="s-token" type="password" value="${escapeHtml(s.token || '')}" placeholder="github_pat_..." /></div>
        </div>
        <div class="switch-row">
          <div class="sr-text">
            <div class="sr-title">共享此同步配置</div>
            <div class="sr-desc">写入 sync.json，让所有访问设备自动使用同一份云端数据（令牌将公开）。</div>
          </div>
          <label class="switch"><input type="checkbox" id="s-shared" ${s.shared ? 'checked' : ''} /><span class="track"></span></label>
        </div>
        <div class="form-actions">
          <button class="btn" id="s-test" type="button">测试连接</button>
          <button class="btn primary" id="s-connect" type="button">连接并同步</button>
          ${s.connected ? '<button class="btn" id="s-pull" type="button">从云端拉取</button><button class="btn" id="s-push" type="button">上传到云端</button><button class="btn danger" id="s-disconnect" type="button">断开连接</button>' : ''}
        </div>
        <p class="tiny muted" style="margin-top:10px">
          数据文件：users.json、config.json、chats/*.json${s.shared ? '、sync.json' : ''}
          ${s.lastSyncAt ? ' · 上次同步 ' + fmtDateTime(s.lastSyncAt) : ''}
        </p>
      </div>`;
  }

  async function viewUserChats(u) {
    const s = syncInfo();
    const cw = document.createElement('div');
    cw.className = 'modal-backdrop';
    cw.innerHTML = `
      <div class="modal" style="width:min(760px,100%)">
        <div class="modal-head">
          <h2 style="word-break:break-all">对话数据 · ${escapeHtml(u.username)}</h2>
          <button class="icon-btn" data-close title="关闭">${icon('close')}</button>
        </div>
        <div class="modal-body"><p class="section-desc">正在读取${s.connected ? ' GitHub 云端' : '本设备'}数据…</p></div>
      </div>`;
    document.body.appendChild(cw);
    const closeViewer = () => cw.remove();
    cw.addEventListener('click', (e) => {
      if (e.target === cw || e.target.closest('[data-close]')) closeViewer();
    });

    const body = cw.querySelector('.modal-body');
    let chats;
    try {
      chats = await fetchUserChats(u.id);
    } catch (err) {
      body.innerHTML = `<div class="alert warn">${icon('alert')}<div>${escapeHtml(err.message || '读取失败')}</div></div>`;
      return;
    }
    const msgCount = c => Array.isArray(c.messages) ? c.messages.length : 0;
    const totalMsgs = chats.reduce((a, c) => a + msgCount(c), 0);
    if (!chats.length) {
      body.innerHTML = `<p class="section-desc">该用户暂无对话数据。${s.connected ? '用户开始聊天后，对话会自动上传到 GitHub。' : '当前为本地模式，只能看到本设备上的数据；配置 GitHub 同步后可查看所有用户数据。'}</p>`;
      return;
    }
    body.innerHTML = `
      <p class="section-desc" style="margin-top:0">共 ${chats.length} 个对话 · ${totalMsgs} 条消息 · 累计 ${fmtNum(u.totalTokens || 0)} 令牌${s.connected ? ' · 数据来源：GitHub 云端' : ' · 数据来源：本设备'}</p>
      ${chats.map(c => `
        <details class="cv-chat">
          <summary><span class="cv-title">${escapeHtml(c.title || '未命名对话')}</span><span class="tiny muted">${msgCount(c)} 条 · ${fmtDateTime(c.updatedAt || c.createdAt)}</span></summary>
          <div class="cv-msgs">
            ${(Array.isArray(c.messages) ? c.messages : []).map(m => `
              <div class="cv-msg">
                <div class="cv-role ${m.role === 'user' ? 'user' : 'ai'}">${m.role === 'user' ? '用户' : 'AI'}</div>
                <div class="cv-text">${escapeHtml(String(m.content ?? '').length > 3000 ? `${String(m.content).slice(0, 3000)}…（过长已截断）` : String(m.content ?? ''))}</div>
              </div>`).join('')}
          </div>
        </details>`).join('')}`;
  }

  function renderPanel() {
    if (tab === 'users') panel.innerHTML = usersPanel();
    else if (tab === 'model') panel.innerHTML = modelPanel();
    else if (tab === 'global') panel.innerHTML = globalPanel();
    else panel.innerHTML = syncPanel();
    bindPanel();
  }

  function readModelForm() {
    return {
      preset: panel.querySelector('#m-preset').value,
      baseUrl: panel.querySelector('#m-base').value.trim(),
      apiKey: panel.querySelector('#m-key').value.trim(),
      model: panel.querySelector('#m-model').value.trim(),
      temperature: Number(panel.querySelector('#m-temp').value) || 0,
      maxTokens: Number(panel.querySelector('#m-max').value) || 4096,
      systemPrompt: panel.querySelector('#m-sys').value,
    };
  }

  function readSyncForm() {
    return {
      owner: panel.querySelector('#s-owner').value.trim(),
      repo: panel.querySelector('#s-repo').value.trim(),
      branch: panel.querySelector('#s-branch').value.trim() || DATA_BRANCH,
      token: panel.querySelector('#s-token').value.trim(),
      shared: panel.querySelector('#s-shared').checked,
    };
  }

  function bindPanel() {
    /* ---------- 用户管理 ---------- */
    if (tab === 'users') {
      const toggleAdd = panel.querySelector('[data-act="toggle-add"]');
      toggleAdd?.addEventListener('click', () => { showAddForm = !showAddForm; renderPanel(); });

      panel.querySelector('[data-act="refresh-users"]')?.addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await pullSync();
          toast('已拉取最新云端数据', 'success');
          onChanged?.();
          renderPanel();
        } catch (err) {
          toast(err.message || '拉取失败', 'error');
        } finally {
          e.target.disabled = false;
        }
      });

      panel.querySelectorAll('[data-act="view-chats"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const u = state.users.find(x => x.id === btn.dataset.id);
          if (u) viewUserChats(u);
        });
      });

      panel.querySelector('[data-act="reset-all"]')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: '重置本月积分',
          message: `将把所有普通用户的积分重置为 ${state.config.monthlyCredits}，本月令牌用量清零。管理员不受影响。`,
          okText: '确认重置',
        });
        if (!ok) return;
        resetAllCreditsNow();
        toast('已重置所有用户积分', 'success');
        onChanged?.();
        renderPanel();
      });

      panel.querySelectorAll('[data-act="save-credits"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.id;
          const input = panel.querySelector(`[data-credits-input="${id}"]`);
          try {
            setUserCredits(id, input.value);
            toast('积分已更新', 'success');
            onChanged?.();
            renderPanel();
          } catch (err) {
            toast(err.message || '更新失败', 'error');
          }
        });
      });

      panel.querySelectorAll('[data-act="toggle-status"]').forEach(btn => {
        btn.addEventListener('click', () => {
          const u = state.users.find(x => x.id === btn.dataset.id);
          if (!u) return;
          setUserStatus(u.id, u.status === 'disabled' ? 'active' : 'disabled');
          toast(u.status === 'disabled' ? '账号已禁用' : '账号已启用', 'success');
          onChanged?.();
          renderPanel();
        });
      });

      panel.querySelectorAll('[data-act="reset-pw"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const u = state.users.find(x => x.id === btn.dataset.id);
          if (!u) return;
          const pw = window.prompt(`为用户「${u.username}」设置新密码（至少 6 位）：`, '');
          if (pw === null) return;
          try {
            await resetUserPassword(u.id, pw);
            toast('密码已重置', 'success');
          } catch (err) {
            toast(err.message || '重置失败', 'error');
          }
        });
      });

      panel.querySelectorAll('[data-act="delete-user"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const u = state.users.find(x => x.id === btn.dataset.id);
          if (!u) return;
          const ok = await confirmDialog({
            title: '删除用户',
            message: `确定删除用户「${u.username}」吗？该操作不可恢复（对应的云端对话文件仍会保留）。`,
            danger: true,
            okText: '删除',
          });
          if (!ok) return;
          try {
            deleteUser(u.id);
            toast('用户已删除', 'success');
            onChanged?.();
            renderPanel();
          } catch (err) {
            toast(err.message || '删除失败', 'error');
          }
        });
      });

      panel.querySelector('#add-user-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await createUserByAdmin({
            email: fd.get('email'),
            password: fd.get('password'),
            credits: fd.get('credits'),
          });
          toast('用户已创建', 'success');
          showAddForm = false;
          onChanged?.();
          renderPanel();
        } catch (err) {
          toast(err.message || '创建失败', 'error');
        }
      });
    }

    /* ---------- 模型配置 ---------- */
    if (tab === 'model') {
      panel.querySelector('#m-preset')?.addEventListener('change', (e) => {
        const preset = PRESETS[e.target.value];
        if (!preset) return;
        panel.querySelector('#m-base').value = preset.baseUrl;
        panel.querySelector('#m-model').value = preset.model;
      });

      panel.querySelector('#m-eye')?.addEventListener('click', (e) => {
        const input = panel.querySelector('#m-key');
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        e.target.textContent = showing ? '显示' : '隐藏';
      });

      panel.querySelector('#m-test')?.addEventListener('click', async (e) => {
        const status = panel.querySelector('#m-status');
        const cfg = readModelForm();
        if (!cfg.baseUrl || !cfg.apiKey) { toast('请先填写 API 地址与 Key', 'error'); return; }
        e.target.disabled = true;
        status.textContent = '测试中…';
        status.style.color = 'var(--muted)';
        try {
          const res = await testModel(cfg);
          status.textContent = res.models.length ? `连接成功 · ${res.models.length} 个模型可用` : '连接成功';
          status.style.color = 'var(--success)';
          toast('连接成功', 'success');
        } catch (err) {
          status.textContent = err.message;
          status.style.color = 'var(--danger)';
          toast(err.message || '连接失败', 'error');
        } finally {
          e.target.disabled = false;
        }
      });

      panel.querySelector('#m-save')?.addEventListener('click', () => {
        const cfg = readModelForm();
        if (!/^https?:\/\//i.test(cfg.baseUrl)) { toast('API 地址需以 http:// 或 https:// 开头', 'error'); return; }
        if (!cfg.model) { toast('请填写模型名称', 'error'); return; }
        state.config.model = cfg;
        saveConfig();
        toast('模型配置已保存，对所有用户生效', 'success');
        onChanged?.({ model: cfg });
        renderPanel();
      });
    }

    /* ---------- 全局设置 ---------- */
    if (tab === 'global') {
      panel.querySelector('#g-reg')?.addEventListener('change', (e) => {
        state.config.registrationOpen = e.target.checked;
        saveConfig();
        toast(e.target.checked ? '已开放注册' : '已关闭注册', 'success');
      });

      panel.querySelector('#g-save')?.addEventListener('click', () => {
        const v = Number(panel.querySelector('#g-monthly').value);
        if (!Number.isFinite(v) || v < 0) { toast('默认积分必须是非负数字', 'error'); return; }
        state.config.monthlyCredits = v;
        saveConfig();
        toast('全局设置已保存', 'success');
        onChanged?.();
        renderPanel();
      });

      panel.querySelector('#g-reset')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: '立即刷新积分',
          message: `将所有普通用户积分设为 ${state.config.monthlyCredits}，并清零本月令牌用量。`,
          okText: '立即刷新',
        });
        if (!ok) return;
        resetAllCreditsNow();
        toast('已刷新所有用户积分', 'success');
        onChanged?.();
        renderPanel();
      });
    }

    /* ---------- 数据同步 ---------- */
    if (tab === 'sync') {
      panel.querySelector('#s-test')?.addEventListener('click', async (e) => {
        e.target.disabled = true;
        const old = e.target.textContent;
        e.target.textContent = '测试中…';
        try {
          const cfg = readSyncForm();
          const info = await testSyncConnection(cfg);
          toast(`连接成功：${info.repo}（${info.private ? '私有' : '公开'}仓库）`, 'success', 4200);
        } catch (err) {
          toast(err.message || '连接失败', 'error', 4200);
        } finally {
          e.target.disabled = false;
          e.target.textContent = old;
        }
      });

      panel.querySelector('#s-connect')?.addEventListener('click', async (e) => {
        const cfg = readSyncForm();
        if (!cfg.owner || !cfg.repo || !cfg.token) { toast('请完整填写仓库信息与令牌', 'error'); return; }
        const ok = await confirmDialog({
          title: '连接 GitHub 数据仓库',
          message: '连接后将优先使用云端 users.json 数据；若云端为空，则上传本地数据。连接成功后页面会自动刷新。',
          okText: '连接',
        });
        if (!ok) return;
        e.target.disabled = true;
        e.target.textContent = '连接中…';
        try {
          const res = await connectSync(cfg);
          toast(res.pulled ? '已连接，并载入云端数据' : '已连接，本地数据已上传', 'success');
          setTimeout(() => location.reload(), 900);
        } catch (err) {
          toast(err.message || '连接失败', 'error', 5000);
          e.target.disabled = false;
          e.target.textContent = '连接并同步';
        }
      });

      panel.querySelector('#s-pull')?.addEventListener('click', async (e) => {
        const ok = await confirmDialog({
          title: '从云端拉取',
          message: '将用云端数据覆盖本地用户与配置，当前未同步的本地修改会丢失。',
          danger: true,
          okText: '拉取',
        });
        if (!ok) return;
        e.target.disabled = true;
        try {
          await pullSync();
          toast('已从云端拉取数据', 'success');
          onChanged?.();
          renderPanel();
        } catch (err) {
          toast(err.message || '拉取失败', 'error');
        } finally {
          e.target.disabled = false;
        }
      });

      panel.querySelector('#s-push')?.addEventListener('click', async (e) => {
        e.target.disabled = true;
        try {
          await pushSync();
          toast('已上传到云端', 'success');
          renderPanel();
        } catch (err) {
          toast(err.message || '上传失败', 'error');
        } finally {
          e.target.disabled = false;
        }
      });

      panel.querySelector('#s-disconnect')?.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: '断开 GitHub 同步',
          message: '断开后将回到本地模式，当前设备的数据仍会保留。若已开启共享配置，也会同时关闭其他设备的自动连接。',
          danger: true,
          okText: '断开',
        });
        if (!ok) return;
        await disconnectSync();
        toast('已断开连接', 'success');
        setTimeout(() => location.reload(), 700);
      });
    }
  }

  renderPanel();
}
