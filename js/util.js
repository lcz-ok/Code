export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function uid(prefix = 'id') {
  const rand = (crypto.randomUUID && crypto.randomUUID()) ||
    (Date.now().toString(36) + Math.random().toString(36).slice(2));
  return `${prefix}_${rand.replace(/-/g, '').slice(0, 16)}`;
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' ' +
    d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function fmtNum(n) {
  if (n === Infinity) return '∞';
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e4) return (v / 1e3).toFixed(1) + 'k';
  return Math.round(v * 100) / 100 + '';
}

export function toast(message, type = 'info', duration = 3200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const div = document.createElement('div');
  div.className = `toast ${type}`;
  const icon = type === 'error' ? '⚠' : type === 'success' ? '✓' : 'ℹ';
  const span = document.createElement('span');
  span.textContent = message;
  const ic = document.createElement('span');
  ic.textContent = icon;
  ic.style.fontWeight = '700';
  div.append(ic, span);
  root.appendChild(div);
  setTimeout(() => {
    div.classList.add('out');
    setTimeout(() => div.remove(), 260);
  }, duration);
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fallthrough */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

export function confirmDialog({ title = '确认操作', message = '', danger = false, okText = '确定', cancelText = '取消' }) {
  return new Promise((resolve) => {
    const root = document.getElementById('overlay-root');
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal" style="width:min(420px,100%);max-height:none">
        <div class="modal-body">
          <h3 style="margin:0 0 8px;font-size:16px">${escapeHtml(title)}</h3>
          <p style="margin:0 0 20px;color:var(--muted);font-size:13.5px;line-height:1.6">${escapeHtml(message)}</p>
          <div class="form-actions" style="justify-content:flex-end">
            <button class="btn" data-no>${escapeHtml(cancelText)}</button>
            <button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${escapeHtml(okText)}</button>
          </div>
        </div>
      </div>`;
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) done(false);
      if (e.target.closest('[data-no]')) done(false);
      if (e.target.closest('[data-yes]')) done(true);
    });
    root.appendChild(wrap);
  });
}

export function isValidUsername(name) {
  return /^[A-Za-z0-9_\u4e00-\u9fa5]{3,20}$/.test(name);
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

export function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function nextMonthFirst(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1);
}

export function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

export function bytesToB64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export function b64ToBytes(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}
