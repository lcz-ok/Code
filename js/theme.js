export function normalizeTheme(theme) {
  return theme === 'plain' ? 'plain' : 'cool';
}

export function currentTheme() {
  return normalizeTheme(localStorage.getItem('code.theme') || 'cool');
}

export function applyTheme(theme) {
  const t = normalizeTheme(theme);
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'plain' ? '#f4f6fb' : '#05060a');
  localStorage.setItem('code.theme', t);
  return t;
}
