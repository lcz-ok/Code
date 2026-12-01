import { initDB, state, currentUser } from './db.js';
import { renderAuth } from './views/auth.js';
import { renderChatApp } from './views/chat.js';
import { renderOnboarding } from './views/onboarding.js';
import { applyTheme } from './theme.js';
import { getPreferences, hasCompletedSetup, applyDocumentLanguage } from './preferences.js';
import { copyText, toast } from './util.js';
import { autoCheckUpdate } from './update.js';

const app = document.getElementById('app');

function route() {
  if (!hasCompletedSetup()) {
    renderOnboarding(app, { onComplete: () => route() });
    return;
  }
  if (currentUser()) {
    renderChatApp(app, { onLoggedOut: () => route() });
  } else {
    renderAuth(app, { onSuccess: () => route() });
  }
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.cb-copy');
  if (!btn) return;
  const code = btn.closest('.codeblock')?.querySelector('code')?.textContent || '';
  const ok = await copyText(code);
  if (ok) {
    const old = btn.textContent;
    btn.textContent = '已复制';
    setTimeout(() => { btn.textContent = old; }, 1200);
  } else {
    toast('复制失败，请手动选择文本复制', 'error');
  }
});

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (!location.protocol.startsWith('http')) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* ignore */ });
  });
}

async function boot() {
  const prefs = getPreferences();
  applyTheme(prefs.onboarded ? prefs.theme : (localStorage.getItem('code.theme') || 'cool'));
  applyDocumentLanguage();
  try {
    await initDB();
  } catch (err) {
    console.error(err);
    toast(`初始化失败：${err.message}`, 'error', 6000);
  }
  if (!localStorage.getItem('code.theme') && state.config?.defaultTheme) {
    applyTheme(state.config.defaultTheme);
  }
  route();
  registerSW();
  autoCheckUpdate();
}

boot();
