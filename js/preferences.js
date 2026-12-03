const PREFS_KEY = 'code.preferences';

export const LANGUAGES = [
  { id: 'auto', label: '自动跟随输入', english: 'Auto' },
  { id: 'zh-CN', label: '简体中文', english: 'Simplified Chinese' },
  { id: 'en-US', label: 'English', english: 'English' },
];

const PREFS_VERSION = 2;

function normalizeLanguage(language) {
  return LANGUAGES.some(item => item.id === language) ? language : 'auto';
}

export function getPreferences() {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
  } catch { /* ignore */ }
  // v1 只能固定中文/英文；升级到 v2 后默认跟随用户输入语言，避免继续强制指定
  const migrated = raw?.v === PREFS_VERSION;
  return {
    onboarded: raw?.onboarded === true,
    language: migrated ? normalizeLanguage(raw?.language) : 'auto',
    theme: raw?.theme === 'plain' ? 'plain' : 'cool',
  };
}

export function hasCompletedSetup() {
  return getPreferences().onboarded;
}

export function savePreferences(patch = {}) {
  const current = getPreferences();
  const next = {
    v: PREFS_VERSION,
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
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language === 'en-US' ? 'en-US' : 'zh-CN';
  }
  return language;
}

export function languageInstruction(language = currentLanguage()) {
  const normalized = normalizeLanguage(language);
  if (normalized === 'en-US') {
    return '语言偏好：请始终使用自然、专业的 English 回复，即使用户使用其他语言。代码与命令保持原样。';
  }
  if (normalized === 'zh-CN') {
    return '语言偏好：请始终使用自然、专业的简体中文回复，即使用户使用其他语言。代码与命令保持原样。';
  }
  return '语言偏好：请使用与用户最新一条消息相同的语言回复（用户用中文就用中文，用英文就用英文，其他语言同理）。代码、命令与专有名词保持原样。';
}
