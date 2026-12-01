const PREFS_KEY = 'code.preferences';

export const LANGUAGES = [
  { id: 'zh-CN', label: '简体中文', english: 'Simplified Chinese' },
  { id: 'en-US', label: 'English', english: 'English' },
];

function normalizeLanguage(language) {
  return LANGUAGES.some(item => item.id === language) ? language : 'zh-CN';
}

export function getPreferences() {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
  } catch { /* ignore */ }
  return {
    onboarded: raw?.onboarded === true,
    language: normalizeLanguage(raw?.language),
    theme: raw?.theme === 'plain' ? 'plain' : 'cool',
  };
}

export function hasCompletedSetup() {
  return getPreferences().onboarded;
}

export function savePreferences(patch = {}) {
  const current = getPreferences();
  const next = {
    onboarded: patch.onboarded === undefined ? current.onboarded : patch.onboarded === true,
    language: normalizeLanguage(patch.language ?? current.language),
    theme: (patch.theme ?? current.theme) === 'plain' ? 'plain' : 'cool',
  };
  localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  return next;
}

export function currentLanguage() {
  return getPreferences().language;
}

export function applyDocumentLanguage() {
  const language = currentLanguage();
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  return language;
}

export function languageInstruction(language = currentLanguage()) {
  return normalizeLanguage(language) === 'en-US'
    ? '语言偏好：请始终使用自然、专业的 English 回复，即使用户使用其他语言。代码与命令保持原样。'
    : '语言偏好：请始终使用自然、专业的简体中文回复，即使用户使用其他语言。代码与命令保持原样。';
}
