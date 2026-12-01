import {
  state, currentUser, isAdmin, isUnlimited, remainingCredits, effectiveModel,
  getChat, createChat, touchChat, deleteChat, logout, saveChats, chargeTokens,
} from '../db.js';
import { chatStream, buildMessages } from '../ai.js';
import { runAgent, agentConfirm, agentAvailable } from '../agent.js';
import {
  termuxAvailable, termuxStatus, termuxRequestPermission, termuxProbe,
  termuxOpenInstallPage, termuxOpenTermux, termuxOpenAppSettings, prepareTermuxWorkspace,
} from '../termux.js';
import { renderMarkdown } from '../markdown.js';
import { openSettings } from './settings.js';
import { openAdmin } from './admin.js';
import { openTerminalPanel } from './terminal.js';
import { localTerminalAvailable, localTerminalStart } from '../localterm.js';
import { languageInstruction } from '../preferences.js';
import { applyTheme, currentTheme, normalizeTheme } from '../theme.js';
import { icon, LOGO_SVG } from '../icons.js';
import { avatarSvg } from '../avatars.js';
import { $, escapeHtml, uid, fmtTime, fmtNum, toast, confirmDialog } from '../util.js';

let abortCtrl = null;
let streaming = false;
let agentMode = false;
let workspacePath = '';

function shellHtml(user, admin) {
  const theme = currentTheme();
  const desktop = agentAvailable();
  const localTerm = localTerminalAvailable();
  return `
  <div class="shell" id="shell">
    <div class="nav-backdrop" id="nav-backdrop"></div>
    <aside class="sidebar">
      <div class="sidebar-head">
        <div class="logo-mark">${LOGO_SVG}</div>
        <div>
          <div class="brand-name">Code</div>
          <div class="brand-sub">AI 编程助手</div>
        </div>
      </div>
      <div class="sidebar-actions">
        <button class="btn new-chat-btn" id="new-chat" type="button">${icon('plus')} 新建对话</button>
      </div>
      <div class="chat-list" id="chat-list"></div>
      <div class="sidebar-foot">
        <div class="credit-mini"><span>本月已用 <b id="mini-tokens">0</b> 令牌</span><span>1 积分 = 10 令牌</span></div>
        <div class="user-card" style="margin-top:8px">
          <div class="avatar" id="user-avatar">?</div>
          <div class="user-meta">
            <div class="uname" id="user-name"></div>
            <div class="urole" id="user-role"></div>
          </div>
          <div class="user-tools">
            ${localTerm ? `<button class="icon-btn" id="terminal-btn" type="button" title="终端">${icon('terminal')}</button>` : ''}
            ${admin ? `<button class="icon-btn" id="admin-btn" type="button" title="管理后台">${icon('shield')}</button>` : ''}
            <button class="icon-btn" id="settings-btn" type="button" title="设置">${icon('settings')}</button>
            <button class="icon-btn" id="logout-btn" type="button" title="退出登录">${icon('logout')}</button>
          </div>
        </div>
      </div>
    </aside>

    <main class="main">
      <header class="topbar">
        <button class="icon-btn" id="menu-btn" type="button" title="菜单">${icon('menu')}</button>
        <div class="chat-title" id="chat-title">新对话</div>
        <span class="badge neutral model-badge" id="model-badge"></span>
        <button class="icon-btn" id="quick-theme" type="button" title="切换主题">${theme === 'cool' ? icon('sun') : icon('moon')}</button>
        <div class="credits-pill" id="credits-pill"><span class="dot"></span><b>—</b><span>积分</span></div>
      </header>

      <div class="messages" id="messages">
        <div class="msg-wrap" id="msg-wrap"></div>
      </div>

      <div class="composer-wrap">
        <div class="agent-bar" id="agent-bar" ${agentMode && desktop ? '' : 'hidden'}>
          <span class="agent-badge">${icon('zap')} AI 编程</span>
          <button class="agent-ws" id="agent-ws" type="button" title="选择工作区文件夹">未选择工作区</button>
          <span class="agent-hint">读写文件与执行命令前会先询问你</span>
        </div>
        <div class="composer">
          <textarea id="composer-input" rows="1" placeholder="询问编程问题，或粘贴代码让我分析…"></textarea>
          <button class="send-btn" id="send-btn" type="button" title="发送" disabled>${icon('send')}</button>
        </div>
        <div class="composer-foot">
          <span class="foot-left">
            ${desktop ? `<button class="agent-toggle ${agentMode ? 'active' : ''}" id="agent-toggle" type="button" title="让 AI 读写工作区文件并执行命令">${icon('code')} AI 编程</button>` : ''}
            <span class="foot-tip"><kbd>Enter</kbd> 发送 · <kbd>Shift</kbd> + <kbd>Enter</kbd> 换行</span>
          </span>
          <span id="composer-hint"></span>
        </div>
      </div>
    </main>
  </div>`;
}

export function renderChatApp(root, { onLoggedOut } = {}) {
  if (abortCtrl) { try { abortCtrl.abort(); } catch { /* ignore */ } abortCtrl = null; }
  streaming = false;

  const user = currentUser();
  if (!user) { onLoggedOut?.(); return; }
  const admin = isAdmin(user);
  const desktop = agentAvailable();
  agentMode = desktop && localStorage.getItem('code.agentMode') === '1';

  root.innerHTML = shellHtml(user, admin);

  const messagesEl = $('#messages');
  const listEl = $('#chat-list');
  const input = $('#composer-input');
  const sendBtn = $('#send-btn');
  const shell = $('#shell');

  const wrapEl = () => $('#msg-wrap');

  const scrollToBottom = (force = false) => {
    if (!messagesEl) return;
    if (force) messagesEl.scrollTop = messagesEl.scrollHeight;
    else {
      const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 220;
      if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  };

  const autoResize = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight || 24, 190) + 'px';
  };

  const updateSendState = () => {
    if (!sendBtn) return;
    if (streaming) {
      sendBtn.classList.add('stop');
      sendBtn.innerHTML = icon('stop');
      sendBtn.disabled = false;
      sendBtn.title = '停止生成';
    } else {
      sendBtn.classList.remove('stop');
      sendBtn.innerHTML = icon('send');
      sendBtn.disabled = !input.value.trim();
      sendBtn.title = '发送';
    }
  };

  const updateThemeIcon = () => {
    const btn = $('#quick-theme');
    if (btn) btn.innerHTML = normalizeTheme(currentTheme()) === 'cool' ? icon('sun') : icon('moon');
  };

  const refreshCredits = () => {
    const u = currentUser();
    if (!u) return;
    const un = isUnlimited(u);
    const left = un ? Infinity : remainingCredits(u);
    const pill = $('#credits-pill');
    if (pill) {
      pill.className = 'credits-pill' + (un ? '' : left <= 0 ? ' empty' : left <= 50 ? ' low' : '');
      const b = pill.querySelector('b');
      if (b) b.textContent = un ? '∞' : fmtNum(left);
    }
    const hint = $('#composer-hint');
    if (hint) hint.textContent = un ? '管理员 · 积分无上限' : `剩余 ${fmtNum(left)} 积分`;
    const mini = $('#mini-tokens');
    if (mini) mini.textContent = fmtNum(u.monthTokens || 0);
  };

  const refreshUserUi = () => {
    const u = currentUser();
    if (!u) return;
    const av = $('#user-avatar');
    if (av) av.innerHTML = avatarSvg(u.avatar);
    const name = $('#user-name');
    if (name) name.textContent = u.username;
    const role = $('#user-role');
    if (role) {
      const badge = u.role === 'admin'
        ? '<span class="badge admin">管理员</span>'
        : '<span class="badge neutral">用户</span>';
      role.innerHTML = badge;
    }
    const badge = $('#model-badge');
    if (badge) badge.textContent = modelBadgeText();
    refreshCredits();
  };

  const updateHeader = () => {
    const chat = getChat();
    const title = $('#chat-title');
    if (title) title.textContent = chat ? (chat.title || '新对话') : '新对话';
    const badge = $('#model-badge');
    if (badge) badge.textContent = modelBadgeText();
  };

  const modelBadgeText = () => {
    const m = effectiveModel();
    if (!m?.model) return '未配置模型';
    return m.source === 'custom' ? `${m.model} · 自定义` : m.model;
  };

  const renderChatList = () => {
    if (!listEl) return;
    if (!state.chats.length) {
      listEl.innerHTML = '<div class="chat-list-label">暂无对话</div>';
      return;
    }
    listEl.innerHTML = '<div class="chat-list-label">对话</div>' + state.chats.map(chat => `
      <div class="chat-item ${chat.id === state.currentChatId ? 'active' : ''}" data-chat="${chat.id}">
        <span class="ci-icon">${icon('chat')}</span>
        <span class="ci-title">${escapeHtml(chat.title || '新对话')}</span>
        <button class="ci-del" data-del="${chat.id}" type="button" title="删除对话">${icon('trash')}</button>
      </div>`).join('');
  };

  const welcomeHtml = () => {
    const u = currentUser();
    const name = escapeHtml(u?.username || '');
    return `
      <div class="welcome">
        <div class="w-logo">${LOGO_SVG}</div>
        <h2>今天想写点什么？</h2>
        <p>${name}，我是 Code，可以帮你写代码、读代码、排查 Bug、设计架构。</p>
        <div class="suggestions">
          <button class="sugg" data-sugg="用 Python 写一个爬虫，抓取指定网页的标题和正文，并保存为 Markdown 文件" type="button">
            <div class="s-title">写一个爬虫</div>
            <div class="s-sub">Python + requests + BeautifulSoup</div>
          </button>
          <button class="sugg" data-sugg="解释下面这段代码的执行流程、时间复杂度和潜在问题：\n\n" type="button">
            <div class="s-title">解释一段代码</div>
            <div class="s-sub">逐行分析逻辑与复杂度</div>
          </button>
          <button class="sugg" data-sugg="帮我把下面这段回调嵌套的 JavaScript 代码重构成 async/await，并补充错误处理：\n\n" type="button">
            <div class="s-title">重构代码</div>
            <div class="s-sub">回调地狱 → async/await</div>
          </button>
          <button class="sugg" data-sugg="为一个博客系统设计 MySQL 表结构，包含用户、文章、标签、评论，给出建表 SQL 和索引建议" type="button">
            <div class="s-title">设计数据库</div>
            <div class="s-sub">表结构、SQL 与索引建议</div>
          </button>
        </div>
      </div>`;
  };

  const renderMessageHtml = (m) => {
    const isUser = m.role === 'user';
    let body;
    if (isUser) {
      body = `<div class="bubble">${escapeHtml(m.content).replace(/\n/g, '<br>')}</div>`;
    } else {
      const hasText = !!m.content;
      const typing = m.streaming && !hasText;
      const toolsHtml = m.tools?.length ? `<div class="agent-log">${m.tools.map(t => `
        <div class="agent-step ${escapeHtml(t.status || '')}">
          <div class="as-head">
            <span class="as-dot"></span>
            <span class="as-label">${escapeHtml(t.label || t.name || '工具')}</span>
            <span class="as-status">${t.status === 'running' ? '执行中…' : t.status === 'error' ? '失败' : '完成'}</span>
          </div>
          ${t.output ? `<pre class="as-output">${escapeHtml(String(t.output).slice(-1200))}</pre>` : ''}
        </div>`).join('')}</div>` : '';
      body = `${toolsHtml}<div class="md">${typing
        ? '<span class="typing"><i></i><i></i><i></i></span>'
        : renderMarkdown(m.content || '')}</div>`;
    }

    const meta = [];
    if (!isUser) {
      if (m.error) meta.push('<span style="color:var(--danger)">生成失败</span>');
      else {
        if (m.tokens) meta.push(`<span>${fmtNum(m.tokens)} 令牌</span>`);
        if (m.cost) meta.push(`<span>≈ ${fmtNum(m.cost)} 积分</span>`);
        if (m.stopped) meta.push('<span>已停止</span>');
        if (m.streaming) meta.push('<span>生成中…</span>');
      }
      if (m.model) meta.push(`<span class="mono">${escapeHtml(m.model)}</span>`);
    }
    meta.push(`<span>${fmtTime(m.ts)}</span>`);

    return `<div class="msg ${isUser ? 'user' : 'ai'}" id="msg-${m.id}">
      <div class="msg-avatar">${isUser ? avatarSvg(currentUser()?.avatar) : 'AI'}</div>
      <div class="msg-body">${body}<div class="msg-meta">${meta.join('')}</div></div>
    </div>`;
  };

  const updateMessageNode = (m) => {
    const old = document.getElementById('msg-' + m.id);
    if (!old) { renderMessages(); return; }
    const tmp = document.createElement('div');
    tmp.innerHTML = renderMessageHtml(m);
    const node = tmp.firstElementChild;
    if (node) old.replaceWith(node);
  };

  const renderMessages = () => {
    const chat = getChat();
    const wrap = wrapEl();
    if (!wrap) return;
    if (!chat || !chat.messages.length) {
      wrap.innerHTML = welcomeHtml();
      return;
    }
    wrap.innerHTML = chat.messages.map(renderMessageHtml).join('');
    scrollToBottom(true);
  };

  const selectChat = (id) => {
    state.currentChatId = id;
    renderChatList();
    updateHeader();
    renderMessages();
    closeNav();
  };

  const openNav = () => shell.classList.add('nav-open');
  const closeNav = () => shell.classList.remove('nav-open');

  const focusComposer = () => { input.focus(); };

  const updateAgentUi = () => {
    const bar = $('#agent-bar');
    if (bar) bar.hidden = !(agentMode && desktop);
    const toggle = $('#agent-toggle');
    if (toggle) toggle.classList.toggle('active', agentMode);
    const ws = $('#agent-ws');
    if (ws) {
      ws.textContent = workspacePath || '未选择工作区';
      ws.title = workspacePath || '点击选择工作区文件夹';
    }
  };

  const setupTermux = async () => {
    const status = await termuxStatus();
    if (!status.installed) {
      const go = await agentConfirm({
        title: '需要安装 Termux',
        detail: '手机端执行命令需要 Termux（免费的 Linux 终端）。\n\n安装后先打开一次 Termux，等待初始化完成，再回到 Code 开启 AI 编程。',
        okText: '打开下载页',
      });
      if (go) await termuxOpenInstallPage();
      return false;
    }
    if (!status.permission) {
      const request = await agentConfirm({
        title: '需要 Termux 运行权限',
        detail: 'Code 需要「在 Termux 环境中运行命令」权限。\n\n点击下方按钮请求授权；如果没有弹出授权框，可到系统设置 → 应用 → Code → 权限 → 额外权限中手动允许。',
        okText: '请求授权',
      });
      if (!request) return false;
      const granted = await termuxRequestPermission();
      if (!granted) {
        const go = await agentConfirm({
          title: '权限尚未授予',
          detail: '请在系统设置中允许 Code「在 Termux 环境中运行命令」，然后再试一次。',
          okText: '打开应用设置',
        });
        if (go) await termuxOpenAppSettings();
        return false;
      }
    }

    toast('正在检测 Termux 环境…', 'info', 1800);
    const probe = await termuxProbe();
    if (!probe.ok) {
      const go = await agentConfirm({
        title: 'Termux 未允许外部命令',
        detail: `请打开 Termux 执行下面两行命令，完成后重试：\n\necho "allow-external-apps=true" >> ~/.termux/termux.properties\ntermux-reload-settings\n\n${probe.message || ''}`,
        okText: '打开 Termux',
      });
      if (go) await termuxOpenTermux();
      return false;
    }

    try {
      const ws = await prepareTermuxWorkspace();
      workspacePath = ws;
      updateAgentUi();
      toast(`Termux 环境已就绪：${ws}`, 'success', 3200);
      return true;
    } catch (err) {
      toast(err?.message || 'Termux 工作区创建失败', 'error', 3600);
      return false;
    }
  };

  const chooseWorkspace = async () => {
    if (!desktop) return false;
    if (window.codeAPI?.isDesktop) {
      try {
        const res = await window.codeAPI.pickWorkspace();
        if (res?.path) {
          workspacePath = res.path;
          updateAgentUi();
          toast(`工作区：${workspacePath}`, 'success', 3000);
          return true;
        }
        return false;
      } catch (err) {
        toast(err?.message || '选择工作区失败', 'error', 3600);
        return false;
      }
    }
    if (localTerminalAvailable()) {
      try {
        const info = await localTerminalStart();
        workspacePath = info.workspace;
        updateAgentUi();
        toast(`内置终端已就绪：${info.workspace}`, 'success', 3200);
        return true;
      } catch (err) {
        toast(err?.message || '内置终端启动失败', 'error', 3600);
        return false;
      }
    }
    if (termuxAvailable()) return setupTermux();
    return false;
  };

  const newChatAction = () => {
    const current = getChat();
    if (current && current.messages.length === 0) {
      focusComposer();
      closeNav();
      return;
    }
    const chat = createChat();
    state.currentChatId = chat.id;
    renderChatList();
    updateHeader();
    renderMessages();
    closeNav();
    focusComposer();
  };

  let rafPending = 0;
  let activeChat = null;
  let activeMsg = null;

  const scheduleStreamUpdate = () => {
    if (rafPending) return;
    rafPending = requestAnimationFrame(() => {
      rafPending = 0;
      if (activeMsg) updateMessageNode(activeMsg);
      scrollToBottom();
    });
  };

  const stopStreaming = () => {
    if (abortCtrl) {
      try { abortCtrl.abort(); } catch { /* ignore */ }
    }
  };

  const handleSend = async () => {
    if (streaming) return;
    const text = input.value.trim();
    if (!text) return;

    const user = currentUser();
    if (!user) { onLoggedOut?.(); return; }

    const model = effectiveModel(user);
    model.systemPrompt = `${String(model.systemPrompt || '').trim()}\n\n${languageInstruction()}`.trim();
    if (!model.baseUrl || !model.apiKey) {
      toast('尚未配置模型 API：普通用户默认使用管理员配置，也可在设置中自定义模型', 'error', 4200);
      return;
    }
    if (!isUnlimited(user) && remainingCredits(user) <= 0) {
      toast('积分已用完，请联系管理员增加积分，或等待下月 1 号刷新', 'error', 4200);
      return;
    }
    if (agentMode && desktop && !workspacePath) {
      const picked = await chooseWorkspace();
      if (!picked) {
        toast('AI 编程模式需要先选择工作区文件夹', 'error', 3600);
        return;
      }
    }

    let chat = getChat();
    if (!chat) {
      chat = createChat();
      state.currentChatId = chat.id;
    }

    input.value = '';
    autoResize();
    updateSendState();

    const userMsg = { id: uid('m'), role: 'user', content: text, ts: Date.now() };
    chat.messages.push(userMsg);
    if (chat.messages.filter(m => m.role === 'user').length === 1) {
      chat.title = text.replace(/\s+/g, ' ').slice(0, 26) || '新对话';
    }
    const aiMsg = {
      id: uid('m'), role: 'assistant', content: '', ts: Date.now(),
      model: model.model || '', streaming: true,
    };
    chat.messages.push(aiMsg);
    touchChat(chat);
    saveChats();
    renderChatList();
    updateHeader();
    renderMessages();
    scrollToBottom(true);

    activeChat = chat;
    activeMsg = aiMsg;
    streaming = true;
    updateSendState();

    abortCtrl = new AbortController();
    const history = chat.messages
      .filter(m => m.id !== aiMsg.id && (m.role === 'user' || (m.role === 'assistant' && m.content && !m.error)))
      .map(m => ({ role: m.role, content: m.content }));
    const useAgent = agentMode && desktop && !!workspacePath;

    let usageInfo = null;
    try {
      if (useAgent) {
        const logs = [];
        aiMsg.tools = logs;
        const res = await runAgent({
          model,
          history,
          workspace: workspacePath,
          signal: abortCtrl.signal,
          onText: (full) => {
            aiMsg.content = full;
            scheduleStreamUpdate();
          },
          onTool: (entry) => {
            if (!logs.includes(entry)) logs.push(entry);
            scheduleStreamUpdate();
          },
          requestConfirm: (opts) => agentConfirm(opts),
        });
        usageInfo = res.usage;
        if (!aiMsg.content) aiMsg.content = res.text || '';
      } else {
        const apiMessages = buildMessages(history, model.systemPrompt);
        const res = await chatStream({
          config: model,
          messages: apiMessages,
          signal: abortCtrl.signal,
          onDelta: (_delta, full) => {
            aiMsg.content = full;
            scheduleStreamUpdate();
          },
        });
        usageInfo = res.usage;
      }
      aiMsg.streaming = false;
      aiMsg.tokens = usageInfo.total_tokens;
      if (!aiMsg.content) aiMsg.content = '（模型没有返回内容）';
      const cost = await chargeTokens(usageInfo.total_tokens);
      aiMsg.cost = cost;
      if (cost > 0) {
        toast(`本次 ${fmtNum(usageInfo.total_tokens)} 令牌 ≈ ${fmtNum(cost)} 积分`, 'info', 2600);
      } else {
        toast(`本次 ${fmtNum(usageInfo.total_tokens)} 令牌（管理员不计积分）`, 'info', 2600);
      }
    } catch (err) {
      aiMsg.streaming = false;
      if (err.name === 'AbortError') {
        aiMsg.stopped = true;
        if (!aiMsg.content) aiMsg.content = '（已停止生成）';
      } else {
        aiMsg.error = true;
        aiMsg.content = `⚠️ ${err.message || '生成失败，请稍后重试'}`;
        toast(err.message || '生成失败', 'error', 4200);
      }
    } finally {
      if (rafPending) { cancelAnimationFrame(rafPending); rafPending = 0; }
      streaming = false;
      abortCtrl = null;
      if (activeChat) { touchChat(activeChat); saveChats(); }
      updateMessageNode(aiMsg);
      renderChatList();
      updateHeader();
      refreshUserUi();
      updateSendState();
      scrollToBottom();
      activeChat = null;
      activeMsg = null;
      input.focus();
    }
  };

  /* ---------- 事件绑定 ---------- */

  sendBtn.addEventListener('click', () => {
    if (streaming) stopStreaming();
    else handleSend();
  });

  input.addEventListener('input', () => { autoResize(); updateSendState(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!streaming) handleSend();
    }
  });
  autoResize();

  $('#new-chat').addEventListener('click', newChatAction);
  $('#menu-btn').addEventListener('click', () => { shell.classList.toggle('nav-open'); });
  $('#nav-backdrop').addEventListener('click', closeNav);

  $('#terminal-btn')?.addEventListener('click', () => openTerminalPanel());

  const agentToggle = $('#agent-toggle');
  if (agentToggle) {
    agentToggle.addEventListener('click', async () => {
      agentMode = !agentMode;
      localStorage.setItem('code.agentMode', agentMode ? '1' : '0');
      updateAgentUi();
      if (agentMode) {
        toast('AI 编程已开启：可读写工作区文件并执行命令，每次操作前会询问你', 'info', 4000);
        if (!workspacePath) {
          const ready = await chooseWorkspace();
          if (!ready) {
            agentMode = false;
            localStorage.setItem('code.agentMode', '0');
            updateAgentUi();
          }
        }
      } else {
        toast('已关闭 AI 编程模式', 'info', 1600);
      }
    });
  }
  const agentWsBtn = $('#agent-ws');
  if (agentWsBtn) agentWsBtn.addEventListener('click', chooseWorkspace);

  listEl.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      const chat = state.chats.find(c => c.id === del.dataset.del);
      const ok = await confirmDialog({
        title: '删除对话',
        message: `确定删除「${chat?.title || '该对话'}」吗？删除后不可恢复。`,
        danger: true,
        okText: '删除',
      });
      if (!ok) return;
      deleteChat(del.dataset.del);
      renderChatList();
      updateHeader();
      renderMessages();
      return;
    }
    const item = e.target.closest('[data-chat]');
    if (item) selectChat(item.dataset.chat);
  });

  messagesEl.addEventListener('click', (e) => {
    const s = e.target.closest('[data-sugg]');
    if (s) {
      input.value = s.dataset.sugg;
      autoResize();
      updateSendState();
      input.focus();
    }
  });

  $('#settings-btn').addEventListener('click', () => {
    openSettings(document.getElementById('overlay-root'), {
      onChanged: (info) => {
        refreshUserUi();
        renderChatList();
        updateHeader();
        if (info?.theme) updateThemeIcon();
      },
      onLogout: () => {
        logout();
        onLoggedOut?.();
      },
    });
  });

  const adminBtn = $('#admin-btn');
  if (adminBtn) {
    adminBtn.addEventListener('click', () => {
      openAdmin(document.getElementById('overlay-root'), {
        onChanged: () => {
          refreshUserUi();
          renderChatList();
          updateHeader();
          renderMessages();
        },
      });
    });
  }

  $('#logout-btn').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '退出登录',
      message: '确定要退出当前账号吗？',
      okText: '退出',
    });
    if (!ok) return;
    stopStreaming();
    logout();
    onLoggedOut?.();
  });

  $('#quick-theme').addEventListener('click', () => {
    const next = normalizeTheme(currentTheme()) === 'cool' ? 'plain' : 'cool';
    applyTheme(next);
    updateThemeIcon();
    toast(next === 'cool' ? '已切换为炫酷主题' : '已切换为简朴主题', 'success', 1600);
  });

  /* ---------- 初始化 ---------- */

  refreshUserUi();
  renderChatList();
  updateAgentUi();
  if (window.codeAPI?.isDesktop) {
    window.codeAPI.getWorkspace().then((res) => {
      if (res?.path) {
        workspacePath = res.path;
        updateAgentUi();
      }
    }).catch(() => {});
  }

  if (!state.currentChatId && state.chats.length) {
    state.currentChatId = state.chats[0].id;
  }
  if (state.chats.length) {
    updateHeader();
    renderMessages();
  } else {
    updateHeader();
    renderMessages();
  }
  updateSendState();
  setTimeout(() => input.focus(), 100);
}
