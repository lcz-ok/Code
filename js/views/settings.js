import {
  state, currentUser, isAdmin, isUnlimited,
  changePassword, syncInfo, APP_VERSION, REPO_OWNER, REPO_NAME, setUserAvatar,
  effectiveModel, getUserModelOverride, setUserModelOverride,
} from '../db.js';
import { icon } from '../icons.js';
import { AVATARS, avatarSvg } from '../avatars.js';
import { applyTheme, currentTheme } from '../theme.js';
import { currentLanguage, savePreferences, applyDocumentLanguage } from '../preferences.js';
import { escapeHtml, fmtNum, toast, nextMonthFirst } from '../util.js';
import { openAdmin } from './admin.js';
import { openTerminalPanel } from './terminal.js';
import { localTerminalAvailable, localTerminalStatus } from '../localterm.js';
import { termuxAvailable, termuxOpenInstallPage } from '../termux.js';
import { manualCheckUpdate } from '../update.js';

export function openSettings(root, { onClose, onChanged, onLogout } = {}) {
  const user = currentUser();
  if (!user) return;
  const theme = currentTheme();
  const language = currentLanguage();
  const unlimited = isUnlimited(user);
  const credits = unlimited ? Infinity : Math.max(0, Number(user.credits) || 0);
  const monthly = Number(state.config.monthlyCredits) || 500;
  const pct = unlimited ? 100 : Math.max(0, Math.min(100, (credits / monthly) * 100));
  const sync = syncInfo();
  const adminUser = isAdmin(user);
  const modelOverride = getUserModelOverride(user.id);
  const effModel = effectiveModel(user);
  const terminalReady = localTerminalAvailable();
  const termuxReady = termuxAvailable();

  const modelSection = adminUser
    ? `
        <div class="section">
          <h3 class="section-title">模型</h3>
          <div class="switch-row">
            <div class="sr-text">
              <div class="sr-title">所有用户的默认模型</div>
              <div class="sr-desc">${escapeHtml(effModel.model || '未配置')} · ${escapeHtml(effModel.baseUrl || '')}</div>
            </div>
            <span class="badge admin">管理员配置</span>
          </div>
          <p class="section-desc" style="margin-bottom:0">此配置对所有账号生效；用户可在自己的设置中选择自定义模型，未修改时始终跟随这里。</p>
        </div>`
    : `
        <div class="section">
          <h3 class="section-title">模型</h3>
          <p class="section-desc">默认使用管理员配置的模型。你可以自定义，仅对当前账号生效；API Key 只保存在本设备。</p>
          <div class="switch-row">
            <div class="sr-text">
              <div class="sr-title">当前生效</div>
              <div class="sr-desc" id="um-current">${escapeHtml(effModel.model || '未配置')} · ${escapeHtml(effModel.baseUrl || '')}</div>
            </div>
            <span class="badge ${effModel.source === 'custom' ? 'ok' : 'neutral'}" id="um-source">${effModel.source === 'custom' ? '自定义' : '管理员默认'}</span>
          </div>
          <form id="model-form" style="margin-top:14px">
            <div class="field"><label>API 地址（留空沿用管理员）</label><input class="input mono" id="um-base" value="${escapeHtml(modelOverride?.baseUrl || '')}" placeholder="${escapeHtml(effModel.baseUrl || 'https://api.deepseek.com/v1')}" /></div>
            <div class="field"><label>API Key（留空沿用管理员）</label><input class="input mono" id="um-key" type="password" value="${escapeHtml(modelOverride?.apiKey || '')}" placeholder="sk-..." autocomplete="off" /></div>
            <div class="form-row">
              <div class="field"><label>模型名称（留空沿用管理员）</label><input class="input mono" id="um-model" value="${escapeHtml(modelOverride?.model || '')}" placeholder="${escapeHtml(effModel.model || 'deepseek-chat')}" /></div>
              <div class="field"><label>Temperature</label><input class="input" id="um-temp" type="number" min="0" max="2" step="0.1" value="${modelOverride?.temperature ?? ''}" placeholder="${Number(effModel.temperature ?? 0.3)}" /></div>
            </div>
            <div class="form-actions">
              <button class="btn sm primary" type="submit">保存自定义</button>
              <button class="btn sm" id="um-reset" type="button">恢复管理员默认</button>
            </div>
          </form>
        </div>`;

  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal" style="width:min(700px,100%)">
      <div class="modal-head">
        <h2>设置</h2>
        <button class="icon-btn" data-close title="关闭">${icon('close')}</button>
      </div>
      <div class="modal-body">
        <div class="section">
          <h3 class="section-title">外观</h3>
          <div class="field">
            <label for="pref-language">AI 回复语言 / AI response language</label>
            <select class="input" id="pref-language">
              <option value="auto" ${language === 'auto' ? 'selected' : ''}>自动跟随输入</option>
              <option value="zh-CN" ${language === 'zh-CN' ? 'selected' : ''}>简体中文</option>
              <option value="en-US" ${language === 'en-US' ? 'selected' : ''}>English</option>
            </select>
            <p class="section-desc" style="margin:7px 0 0">默认自动跟随你输入的语言；也可以固定为中文或英文。修改后立即用于新消息。</p>
          </div>
          <div class="theme-grid">
            <button class="theme-card ${theme === 'cool' ? 'active' : ''}" data-theme-choice="cool" type="button">
              <div class="theme-preview cool"></div>
              <div class="t-name">炫酷 <span class="check">✓</span></div>
              <div class="t-desc">动态极光、网格与玻璃拟态（默认）</div>
            </button>
            <button class="theme-card ${theme === 'plain' ? 'active' : ''}" data-theme-choice="plain" type="button">
              <div class="theme-preview plain"></div>
              <div class="t-name">简朴 <span class="check">✓</span></div>
              <div class="t-desc">浅色、克制、无动画，专注阅读</div>
            </button>
          </div>
        </div>

        <div class="section">
          <h3 class="section-title">账户</h3>
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px">
            <div class="avatar avatar-lg">${avatarSvg(user.avatar)}</div>
            <div style="min-width:0">
              <div style="font-weight:600;font-size:14px;word-break:break-all">${escapeHtml(user.username)}</div>
              <div class="tiny muted" style="margin-top:2px">邮箱账号不可修改</div>
            </div>
          </div>
          <p class="section-desc">选择头像（只能从预设人机头像中选择，不能上传自定义图片）</p>
          <div class="avatar-grid" id="set-avatars">
            ${AVATARS.map(a => `
              <button type="button" class="avatar-opt ${a.id === user.avatar ? 'active' : ''}" data-avatar="${a.id}" title="${a.name}">
                ${avatarSvg(a.id)}
              </button>`).join('')}
          </div>
          <div class="divider"></div>
          <p class="section-desc">修改密码（建议首次登录后立即修改默认密码）</p>
          <form id="pw-form">
            <div class="field"><label>当前密码</label><input class="input" id="pw-old" type="password" autocomplete="current-password" /></div>
            <div class="form-row">
              <div class="field"><label>新密码</label><input class="input" id="pw-new" type="password" autocomplete="new-password" /></div>
              <div class="field"><label>确认新密码</label><input class="input" id="pw-confirm" type="password" autocomplete="new-password" /></div>
            </div>
            <div class="form-actions"><button class="btn sm primary" type="submit">更新密码</button></div>
          </form>
        </div>

        <div class="section">
          <h3 class="section-title">用量</h3>
          <div class="kv-grid">
            <div class="kv"><div class="k">剩余积分</div><div class="v">${unlimited ? '∞' : fmtNum(credits)}<small>${unlimited ? '无限' : '积分'}</small></div></div>
            <div class="kv"><div class="k">本月消耗</div><div class="v">${fmtNum(user.monthTokens || 0)}<small>令牌</small></div></div>
            <div class="kv"><div class="k">累计消耗</div><div class="v">${fmtNum(user.totalTokens || 0)}<small>令牌</small></div></div>
          </div>
          <div class="progress"><i style="width:${pct}%"></i></div>
          <p class="tiny muted" style="margin:10px 0 0">
            每月额度 ${monthly} 积分，1 积分 = 10 令牌。
            ${unlimited ? '管理员积分无上限。' : `下次刷新：${nextMonthFirst().toLocaleDateString('zh-CN')}。`}
          </p>
        </div>

        ${modelSection}

        ${terminalReady ? `
        <div class="section">
          <h3 class="section-title">终端</h3>
          <p class="section-desc">内置终端使用 Android 系统自带 shell，无需下载大文件；命令与文件都在应用沙箱内运行。</p>
          <div class="switch-row">
            <div class="sr-text">
              <div class="sr-title">内置终端</div>
              <div class="sr-desc" id="term-desc">正在读取环境…</div>
            </div>
            <button class="btn sm" id="open-terminal" type="button">${icon('terminal')} 打开</button>
          </div>
          ${termuxReady ? `
          <div class="switch-row">
            <div class="sr-text">
              <div class="sr-title">Termux 引擎（可选）</div>
              <div class="sr-desc">需要 node、gradle 等完整 Linux 工具链时可安装 Termux；AI 编程默认使用内置终端。</div>
            </div>
            <button class="btn sm" id="termux-page" type="button">了解</button>
          </div>` : ''}
        </div>` : ''}

        <div class="section">
          <h3 class="section-title">关于</h3>
          <div class="switch-row">
            <div class="sr-text"><div class="sr-title">Code · AI 编程助手</div><div class="sr-desc">版本 ${APP_VERSION}</div></div>
            <a class="btn sm" href="https://github.com/${REPO_OWNER}/${REPO_NAME}" target="_blank" rel="noopener noreferrer">GitHub ${icon('external')}</a>
          </div>
          <div class="switch-row">
            <div class="sr-text"><div class="sr-title">软件更新</div><div class="sr-desc">启动时自动检测新版本，也可手动检测</div></div>
            <button class="btn sm" id="check-update" type="button">${icon('refresh')} 检查更新</button>
          </div>
          <div class="switch-row">
            <div class="sr-text"><div class="sr-title">数据存储</div><div class="sr-desc">${sync.mode === 'gitcode' ? `已连接 GitCode：${escapeHtml(sync.owner)}/${escapeHtml(sync.repo)} · ${escapeHtml(sync.branch)} · 每 10 分钟同步` : '本地浏览器存储（可在管理后台检查 GitCode 云端）'}</div></div>
            <span class="badge ${sync.mode === 'gitcode' ? 'ok' : 'neutral'}">${sync.mode === 'gitcode' ? '云端' : '本地'}</span>
          </div>
          <div class="switch-row">
            <div class="sr-text"><div class="sr-title">当前模型</div><div class="sr-desc mono">${escapeHtml(state.config.model?.model || '未配置')}</div></div>
            <span class="badge neutral">${escapeHtml(state.config.model?.preset || 'custom')}</span>
          </div>
        </div>

        <div class="form-actions" style="justify-content:space-between">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${isAdmin(user) ? `<button class="btn" id="open-admin" type="button">${icon('shield')} 管理后台</button>` : ''}
            <button class="btn danger" id="do-logout" type="button">${icon('logout')} 退出登录</button>
          </div>
          <button class="btn primary" data-close type="button">完成</button>
        </div>
      </div>
    </div>`;

  root.appendChild(wrap);

  if (terminalReady) {
    localTerminalStatus().then((st) => {
      const el = wrap.querySelector('#term-desc');
      if (!el) return;
      el.textContent = st.available
        ? `${st.shell || '/system/bin/sh'} · ${st.workspace || ''}`
        : (st.message || '内置终端不可用');
    }).catch(() => {});
  }

  const close = () => { wrap.remove(); onClose?.(); };

  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close]')) { close(); return; }

    const themeBtn = e.target.closest('[data-theme-choice]');
    if (themeBtn) {
      const t = applyTheme(themeBtn.dataset.themeChoice);
      savePreferences({ theme: t });
      wrap.querySelectorAll('[data-theme-choice]').forEach(b => b.classList.toggle('active', b.dataset.themeChoice === t));
      onChanged?.({ theme: t });
      return;
    }

    const avatarBtn = e.target.closest('#set-avatars [data-avatar]');
    if (avatarBtn) {
      try {
        setUserAvatar(user.id, avatarBtn.dataset.avatar);
        wrap.querySelectorAll('#set-avatars .avatar-opt').forEach(b => b.classList.toggle('active', b === avatarBtn));
        const big = wrap.querySelector('.avatar-lg');
        if (big) big.innerHTML = avatarSvg(user.avatar);
        toast('头像已更新', 'success');
        onChanged?.();
      } catch (err) {
        toast(err.message || '头像更新失败', 'error');
      }
      return;
    }

    if (e.target.closest('#open-admin')) {
      close();
      openAdmin(document.getElementById('overlay-root'), { onClose: () => {}, onChanged });
      return;
    }

    if (e.target.closest('#check-update')) {
      manualCheckUpdate();
      return;
    }

    if (e.target.closest('#open-terminal')) {
      openTerminalPanel();
      return;
    }

    if (e.target.closest('#termux-page')) {
      termuxOpenInstallPage();
      return;
    }

    if (e.target.closest('#do-logout')) {
      close();
      onLogout?.();
    }
  });

  wrap.querySelector('#pref-language').addEventListener('change', (event) => {
    savePreferences({ language: event.target.value });
    applyDocumentLanguage();
    toast('AI 回复语言已保存', 'success');
  });

  const reflectModel = () => {
    const eff = effectiveModel(user);
    const src = wrap.querySelector('#um-source');
    if (src) {
      src.textContent = eff.source === 'custom' ? '自定义' : '管理员默认';
      src.classList.toggle('ok', eff.source === 'custom');
      src.classList.toggle('neutral', eff.source !== 'custom');
    }
    const cur = wrap.querySelector('#um-current');
    if (cur) cur.textContent = `${eff.model || '未配置'} · ${eff.baseUrl || ''}`;
    onChanged?.({ model: eff });
  };

  wrap.querySelector('#model-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const base = wrap.querySelector('#um-base').value.trim();
    const key = wrap.querySelector('#um-key').value.trim();
    const modelName = wrap.querySelector('#um-model').value.trim();
    const tempRaw = wrap.querySelector('#um-temp').value.trim();
    if (base && !/^https?:\/\//i.test(base)) {
      toast('API 地址需以 http:// 或 https:// 开头', 'error');
      return;
    }
    if (!base && !key && !modelName && !tempRaw) {
      setUserModelOverride(user.id, null);
      reflectModel();
      toast('已恢复为管理员默认模型', 'success');
      return;
    }
    if (!modelName) {
      toast('请填写模型名称，或留空全部字段以恢复默认', 'error');
      return;
    }
    setUserModelOverride(user.id, {
      preset: 'custom',
      baseUrl: base,
      apiKey: key,
      model: modelName,
      temperature: tempRaw === '' ? '' : Number(tempRaw),
    });
    reflectModel();
    toast('已保存自定义模型', 'success');
  });

  wrap.querySelector('#um-reset')?.addEventListener('click', () => {
    setUserModelOverride(user.id, null);
    wrap.querySelector('#um-base').value = '';
    wrap.querySelector('#um-key').value = '';
    wrap.querySelector('#um-model').value = '';
    wrap.querySelector('#um-temp').value = '';
    reflectModel();
    toast('已恢复为管理员默认模型', 'success');
  });

  wrap.querySelector('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPw = wrap.querySelector('#pw-old').value;
    const newPw = wrap.querySelector('#pw-new').value;
    const confirm = wrap.querySelector('#pw-confirm').value;
    if (!oldPw || !newPw) { toast('请填写当前密码与新密码', 'error'); return; }
    if (newPw !== confirm) { toast('两次输入的新密码不一致', 'error'); return; }
    try {
      await changePassword(user.id, oldPw, newPw);
      toast('密码已更新', 'success');
      wrap.querySelector('#pw-form').reset();
    } catch (err) {
      toast(err.message || '修改失败', 'error');
    }
  });
}
