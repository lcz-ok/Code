import { LOGO_SVG } from '../icons.js';
import { applyTheme, currentTheme } from '../theme.js';
import { getPreferences, savePreferences, applyDocumentLanguage } from '../preferences.js';

export function renderOnboarding(root, { onComplete } = {}) {
  const prefs = getPreferences();
  let language = prefs.language;
  let theme = currentTheme();

  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-card setup-card">
        <div class="auth-brand">
          <div class="logo-mark">${LOGO_SVG}</div>
          <div>
            <h1>Code</h1>
            <p>AI 编程助手 · AI Coding Assistant</p>
          </div>
        </div>
        <p class="auth-sub">首次使用，请选择语言与界面风格。默认「自动」会跟随你输入的语言回复。保存后不再提示，之后可在设置中修改。<br/>Choose your AI language and theme. "Auto" replies in the language you type. You can change them later in Settings.</p>

        <div class="setup-block">
          <div class="setup-label">AI 回复语言 / AI response language</div>
          <div class="language-grid" id="setup-languages">
            <button class="language-option ${language === 'auto' ? 'active' : ''}" data-language="auto" type="button">
              <strong>自动</strong><span>跟随输入 / Auto</span>
            </button>
            <button class="language-option ${language === 'zh-CN' ? 'active' : ''}" data-language="zh-CN" type="button">
              <strong>简体中文</strong><span>Simplified Chinese</span>
            </button>
            <button class="language-option ${language === 'en-US' ? 'active' : ''}" data-language="en-US" type="button">
              <strong>English</strong><span>English</span>
            </button>
          </div>
        </div>

        <div class="setup-block">
          <div class="setup-label">界面风格 / Interface theme</div>
          <div class="theme-grid" id="setup-themes">
            <button class="theme-card ${theme === 'cool' ? 'active' : ''}" data-setup-theme="cool" type="button">
              <div class="theme-preview cool"></div>
              <div class="t-name">炫酷 / Aurora <span class="check">✓</span></div>
              <div class="t-desc">动态极光、网格与玻璃拟态</div>
            </button>
            <button class="theme-card ${theme === 'plain' ? 'active' : ''}" data-setup-theme="plain" type="button">
              <div class="theme-preview plain"></div>
              <div class="t-name">简朴 / Minimal <span class="check">✓</span></div>
              <div class="t-desc">浅色、克制、专注阅读</div>
            </button>
          </div>
        </div>

        <button class="btn primary block" id="setup-save" type="button">保存并开始 / Save & continue</button>
      </div>
    </div>`;

  root.querySelector('#setup-languages').addEventListener('click', (event) => {
    const button = event.target.closest('[data-language]');
    if (!button) return;
    language = button.dataset.language;
    root.querySelectorAll('[data-language]').forEach(item => item.classList.toggle('active', item === button));
  });

  root.querySelector('#setup-themes').addEventListener('click', (event) => {
    const button = event.target.closest('[data-setup-theme]');
    if (!button) return;
    theme = applyTheme(button.dataset.setupTheme);
    root.querySelectorAll('[data-setup-theme]').forEach(item => {
      item.classList.toggle('active', item.dataset.setupTheme === theme);
    });
  });

  root.querySelector('#setup-save').addEventListener('click', () => {
    applyTheme(theme);
    savePreferences({ onboarded: true, language, theme });
    applyDocumentLanguage();
    onComplete?.();
  });
}
