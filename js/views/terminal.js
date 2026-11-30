import {
  localTerminalAvailable, localTerminalStart, localTerminalExec,
  localTerminalInterrupt, localTerminalOnEvent,
} from '../localterm.js';
import { icon } from '../icons.js';
import { toast } from '../util.js';

/**
 * 打开内置终端面板（Android 原生 shell）。
 */
export function openTerminalPanel(root = document.getElementById('overlay-root') || document.body) {
  if (!localTerminalAvailable()) {
    toast('当前环境不支持内置终端', 'error');
    return;
  }
  const existing = document.getElementById('terminal-panel');
  if (existing) {
    existing.querySelector('#term-input')?.focus();
    return;
  }

  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.id = 'terminal-panel';
  wrap.innerHTML = `
    <div class="modal terminal-modal" style="width:min(880px,100%);max-height:none">
      <div class="modal-head">
        <h2>终端</h2>
        <button class="icon-btn" data-close title="关闭">${icon('close')}</button>
      </div>
      <div class="modal-body terminal-body">
        <div class="term-meta" id="term-meta">正在启动…</div>
        <pre class="term-out" id="term-out"></pre>
        <form class="term-form" id="term-form">
          <span class="term-prompt">$</span>
          <input class="term-input" id="term-input" autocomplete="off" autocapitalize="off"
            autocorrect="off" spellcheck="false" placeholder="输入命令，回车执行" />
          <button class="btn sm primary" type="submit" id="term-run">执行</button>
        </form>
        <div class="term-actions">
          <button class="btn sm" id="term-clear" type="button">清空</button>
          <button class="btn sm danger" id="term-stop" type="button">中断并重启</button>
        </div>
        <p class="tiny muted" style="margin:10px 0 0">
          内置终端使用 Android 自带 shell，无需下载；支持常用系统命令，不支持 vim/top 等全屏交互程序。
        </p>
      </div>
    </div>`;

  root.appendChild(wrap);

  const out = wrap.querySelector('#term-out');
  const meta = wrap.querySelector('#term-meta');
  const form = wrap.querySelector('#term-form');
  const input = wrap.querySelector('#term-input');
  const runBtn = wrap.querySelector('#term-run');

  let cwd = '';
  let busy = false;
  let closed = false;
  const history = [];
  let historyIndex = -1;

  const updateMeta = () => {
    meta.textContent = cwd ? `内置 shell · ${cwd}` : '内置 shell';
  };

  const append = (text) => {
    if (!text) return;
    const nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
    out.appendChild(document.createTextNode(text));
    while (out.childNodes.length > 4000) out.removeChild(out.firstChild);
    if (nearBottom) out.scrollTop = out.scrollHeight;
  };

  const setBusy = (value) => {
    busy = value;
    runBtn.disabled = value;
    runBtn.textContent = value ? '执行中…' : '执行';
  };

  const unsubscribe = localTerminalOnEvent((event) => {
    if (closed) return;
    if (event.type === 'stdout') {
      append(event.data || '');
    } else if (event.type === 'exit') {
      if (event.cwd) {
        cwd = event.cwd;
        updateMeta();
      }
      if (Number(event.code) !== 0) append(`\n[退出码 ${event.code}]\n`);
      setBusy(false);
      input.focus();
    }
  });

  const close = () => {
    closed = true;
    unsubscribe();
    wrap.remove();
  };

  wrap.querySelector('[data-close]').addEventListener('click', close);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) close();
  });
  wrap.querySelector('#term-clear').addEventListener('click', () => {
    out.textContent = '';
  });
  wrap.querySelector('#term-stop').addEventListener('click', async () => {
    append('\n[正在中断并重启终端…]\n');
    setBusy(false);
    await localTerminalInterrupt();
    try {
      const res = await localTerminalStart();
      cwd = res.cwd || res.home || '';
      updateMeta();
      append('[终端已重启]\n');
    } catch (err) {
      append(`[重启失败] ${err?.message || err}\n`);
    }
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!history.length) return;
      historyIndex = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
      input.value = history[historyIndex] || '';
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex < 0) return;
      historyIndex += 1;
      if (historyIndex >= history.length) {
        historyIndex = -1;
        input.value = '';
      } else {
        input.value = history[historyIndex] || '';
      }
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const command = input.value;
    if (!command.trim() || busy) return;
    history.push(command);
    historyIndex = -1;
    input.value = '';
    append(`$ ${command}\n`);
    setBusy(true);
    try {
      await localTerminalExec(command);
    } catch (err) {
      append(`[错误] ${err?.message || err}\n`);
      setBusy(false);
    }
  });

  localTerminalStart().then((res) => {
    if (closed) return;
    cwd = res.cwd || res.home || '';
    updateMeta();
    append(`Code 内置终端\n工作区：${res.workspace || ''}\n输入 help 或 ls 开始，命令在应用沙箱内运行。\n\n`);
    input.focus();
  }).catch((err) => {
    append(`[终端启动失败] ${err?.message || err}\n`);
    toast(err?.message || '终端启动失败', 'error');
  });
}
