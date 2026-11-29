import { login, register, state, DEFAULT_ADMIN_USERNAME, DEFAULT_ADMIN_PASSWORD } from '../db.js';
import { LOGO_SVG } from '../icons.js';
import { AVATARS, avatarSvg, randomAvatarId } from '../avatars.js';
import { escapeHtml, isValidEmail } from '../util.js';

export function renderAuth(root, { onSuccess }) {
  const open = state.config.registrationOpen;
  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="logo-mark">${LOGO_SVG}</div>
          <div>
            <h1>Code</h1>
            <p>AI 编程助手</p>
          </div>
        </div>
        <p class="auth-sub">使用邮箱登录或注册。每次对话按令牌计费，1 积分 = 10 令牌，管理员积分无上限。</p>

        <div class="tabs" role="tablist">
          <button class="tab active" data-tab="login" type="button">登录</button>
          ${open ? '<button class="tab" data-tab="register" type="button">注册</button>' : ''}
        </div>

        <div class="auth-error" id="auth-error" role="alert"></div>

        <form id="auth-form" autocomplete="on">
          <div class="field">
            <label for="au-email">邮箱账号</label>
            <input class="input" id="au-email" name="email" type="email" placeholder="name@example.com" autocomplete="email" required />
          </div>
          <div class="field">
            <label for="au-password">密码</label>
            <input class="input" id="au-password" name="password" type="password" placeholder="请输入密码" autocomplete="current-password" required />
          </div>
          <div class="field" id="au-confirm-wrap" hidden>
            <label for="au-confirm">确认密码</label>
            <input class="input" id="au-confirm" type="password" placeholder="再次输入密码" autocomplete="new-password" />
          </div>
          <div class="field" id="au-avatar-wrap" hidden>
            <label>选择头像（预设，注册后可更换）</label>
            <div class="avatar-grid" id="au-avatars"></div>
          </div>
          <button class="btn primary block" id="au-submit" type="submit" style="margin-top:4px">登录</button>
        </form>

        ${open ? '' : '<p class="tiny muted" style="margin:14px 0 0">当前未开放注册，请联系管理员。</p>'}

        <div class="auth-hint">
          默认管理员：<code>${escapeHtml(DEFAULT_ADMIN_USERNAME)}</code> / <code>${escapeHtml(DEFAULT_ADMIN_PASSWORD)}</code>
          · 首次登录后请及时修改密码。
          ${state.mode === 'github' ? '<br/>已连接 GitHub 云端数据。' : ''}
        </div>
      </div>
    </div>`;

  let mode = 'login';
  let selectedAvatar = randomAvatarId();
  const form = root.querySelector('#auth-form');
  const errorEl = root.querySelector('#auth-error');
  const submit = root.querySelector('#au-submit');
  const email = root.querySelector('#au-email');
  const password = root.querySelector('#au-password');
  const confirmWrap = root.querySelector('#au-confirm-wrap');
  const confirmInput = root.querySelector('#au-confirm');
  const avatarWrap = root.querySelector('#au-avatar-wrap');
  const avatarGrid = root.querySelector('#au-avatars');

  avatarGrid.innerHTML = AVATARS.map(a => `
    <button type="button" class="avatar-opt ${a.id === selectedAvatar ? 'active' : ''}" data-avatar="${a.id}" title="${a.name}">
      ${avatarSvg(a.id)}
    </button>`).join('');

  avatarGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-avatar]');
    if (!btn) return;
    selectedAvatar = btn.dataset.avatar;
    avatarGrid.querySelectorAll('.avatar-opt').forEach(b => b.classList.toggle('active', b === btn));
  });

  const showError = (msg) => {
    errorEl.textContent = msg;
    errorEl.classList.add('show');
  };
  const clearError = () => errorEl.classList.remove('show');

  root.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      mode = tab.dataset.tab;
      root.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
      clearError();
      const isReg = mode === 'register';
      confirmWrap.hidden = !isReg;
      avatarWrap.hidden = !isReg;
      confirmInput.required = isReg;
      submit.textContent = isReg ? '创建账号' : '登录';
      password.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();
    const mail = email.value.trim();
    const pass = password.value;
    if (!mail || !pass) { showError('请填写邮箱和密码'); return; }
    if (!isValidEmail(mail)) { showError('请输入有效的邮箱地址'); return; }
    if (mode === 'register') {
      if (pass !== confirmInput.value) { showError('两次输入的密码不一致'); return; }
      if (pass.length < 6) { showError('密码至少需要 6 位'); return; }
    }
    submit.disabled = true;
    const oldText = submit.textContent;
    submit.textContent = mode === 'register' ? '创建中…' : '登录中…';
    try {
      if (mode === 'register') {
        await register({ email: mail, password: pass, avatar: selectedAvatar });
      } else {
        await login(mail, pass);
      }
      onSuccess();
    } catch (err) {
      showError(err.message || '操作失败，请重试');
      submit.disabled = false;
      submit.textContent = oldText;
    }
  });

  setTimeout(() => email.focus(), 80);
}
