import { APP_VERSION, REPO_OWNER, REPO_NAME } from './db.js';
import { escapeHtml, toast } from './util.js';
import { icon } from './icons.js';

const RELEASES_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const CHECK_INTERVAL = 6 * 60 * 60 * 1000; // 自动检测至少间隔 6 小时
const LS_LAST = 'code.update.lastCheck';
const LS_SKIP = 'code.update.skip';

function parseVersion(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
}

export function isNewerVersion(latest, current = APP_VERSION) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function platformKey() {
  const cap = window.Capacitor;
  try {
    if (cap?.isNativePlatform?.()) return cap.getPlatform();
  } catch { /* ignore */ }
  if (/windows/i.test(navigator.userAgent)) return 'windows';
  if (/android/i.test(navigator.userAgent)) return 'android';
  return 'other';
}

function pickAsset(release) {
  const assets = release.assets || [];
  const platform = platformKey();
  let match = null;
  if (platform === 'android') match = assets.find(a => /\.apk$/i.test(a.name));
  else if (platform === 'windows') match = assets.find(a => /windows.*\.zip$/i.test(a.name));
  return match ? { name: match.name, url: match.browser_download_url } : null;
}

export async function fetchLatestRelease() {
  const res = await fetch(RELEASES_URL, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (res.status === 404) throw new Error('还没有发布任何版本');
  if (!res.ok) throw new Error(`检测失败（HTTP ${res.status}），请稍后再试`);
  const release = await res.json();
  const latest = String(release.tag_name || release.name || '').replace(/^v/i, '');
  if (!parseVersion(latest)) throw new Error('无法识别最新版本号');
  return {
    version: latest,
    name: release.name || `v${latest}`,
    notes: release.body || '',
    pageUrl: release.html_url || RELEASES_PAGE,
    asset: pickAsset(release),
    hasUpdate: isNewerVersion(latest),
  };
}

export async function openExternal(url) {
  const cap = window.Capacitor;
  try {
    if (cap?.isNativePlatform?.() && cap.Plugins?.AppLauncher) {
      await cap.Plugins.AppLauncher.openUrl({ url });
      return;
    }
  } catch { /* fall through */ }
  window.open(url, '_blank', 'noopener');
}

function showUpdateDialog(info) {
  document.querySelector('.update-backdrop')?.remove();
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop update-backdrop';
  const notes = info.notes.trim();
  wrap.innerHTML = `
    <div class="modal" style="width:min(520px,100%)">
      <div class="modal-head">
        <h2>发现新版本 ${escapeHtml(info.name)}</h2>
        <button class="icon-btn" data-close title="关闭">${icon('close')}</button>
      </div>
      <div class="modal-body">
        <p class="section-desc" style="margin-top:0">当前版本 v${escapeHtml(APP_VERSION)} → 最新版本 v${escapeHtml(info.version)}</p>
        ${notes ? `<pre class="update-notes">${escapeHtml(notes.length > 1200 ? `${notes.slice(0, 1200)}…` : notes)}</pre>` : ''}
        <div class="form-actions" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
          <button class="btn sm" data-skip type="button">跳过此版本</button>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn sm" data-page type="button">${icon('external')} 查看详情</button>
            ${info.asset ? `<button class="btn sm primary" data-download type="button">${icon('download')} 下载更新</button>` : ''}
          </div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close]')) { close(); return; }
    if (e.target.closest('[data-skip]')) {
      localStorage.setItem(LS_SKIP, info.version);
      close();
      return;
    }
    if (e.target.closest('[data-page]')) { openExternal(info.pageUrl); return; }
    if (e.target.closest('[data-download]')) {
      openExternal(info.asset.url);
      toast('已调起浏览器下载，下载完成后安装即可覆盖更新', 'success', 5000);
    }
  });
}

export async function manualCheckUpdate() {
  toast('正在检测更新…', 'info', 1500);
  try {
    const info = await fetchLatestRelease();
    localStorage.setItem(LS_LAST, String(Date.now()));
    if (info.hasUpdate) {
      showUpdateDialog(info);
    } else {
      toast(`当前已是最新版本（v${APP_VERSION}）`, 'success');
    }
    return info;
  } catch (err) {
    toast(err.message || '检测更新失败，请检查网络', 'error');
    return null;
  }
}

export function autoCheckUpdate() {
  const run = async () => {
    try {
      const last = Number(localStorage.getItem(LS_LAST) || 0);
      if (Date.now() - last < CHECK_INTERVAL) return;
      const info = await fetchLatestRelease();
      localStorage.setItem(LS_LAST, String(Date.now()));
      if (!info.hasUpdate) return;
      if (localStorage.getItem(LS_SKIP) === info.version) return;
      showUpdateDialog(info);
    } catch { /* 自动检测失败时保持静默 */ }
  };
  // 稍等应用完成启动，避免与初始化抢占网络
  setTimeout(run, 2500);
}
