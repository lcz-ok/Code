const VARIANTS = [
  { id: 'a1', name: '蓝脉冲', c1: '#1e3a8a', c2: '#0891b2', accent: '#22d3ee', eyes: 'visor', antenna: 'both', mouth: 'line' },
  { id: 'a2', name: '紫夜', c1: '#4c1d95', c2: '#a21caf', accent: '#e879f9', eyes: 'dots', antenna: 'both', mouth: 'line' },
  { id: 'a3', name: '翡翠', c1: '#065f46', c2: '#0d9488', accent: '#34d399', eyes: 'squares', antenna: 'right', mouth: 'grille' },
  { id: 'a4', name: '熔岩', c1: '#9a3412', c2: '#b91c1c', accent: '#fb923c', eyes: 'cyclops', antenna: 'left', mouth: 'line' },
  { id: 'a5', name: '靛青', c1: '#312e81', c2: '#4338ca', accent: '#818cf8', eyes: 'dots', antenna: 'both', mouth: 'grille' },
  { id: 'a6', name: '霓虹粉', c1: '#831843', c2: '#be185d', accent: '#f472b6', eyes: 'visor', antenna: 'none', mouth: 'line' },
  { id: 'a7', name: '琥珀', c1: '#78350f', c2: '#b45309', accent: '#fbbf24', eyes: 'squares', antenna: 'both', mouth: 'line' },
  { id: 'a8', name: '深空', c1: '#0f172a', c2: '#1e293b', accent: '#38bdf8', eyes: 'scan', antenna: 'left', mouth: 'grille' },
  { id: 'a9', name: '青碧', c1: '#134e4a', c2: '#0f766e', accent: '#2dd4bf', eyes: 'dots', antenna: 'none', mouth: 'line' },
  { id: 'a10', name: '电紫', c1: '#581c87', c2: '#7e22ce', accent: '#c084fc', eyes: 'cyclops', antenna: 'both', mouth: 'line' },
  { id: 'a11', name: '柠绿', c1: '#365314', c2: '#4d7c0f', accent: '#a3e635', eyes: 'visor', antenna: 'right', mouth: 'grille' },
  { id: 'a12', name: '赤霞', c1: '#7f1d1d', c2: '#9f1239', accent: '#fb7185', eyes: 'squares', antenna: 'none', mouth: 'line' },
];

function eyeSvg(type, accent) {
  switch (type) {
    case 'dots':
      return `<circle cx="38" cy="46" r="4.6" fill="${accent}"/><circle cx="58" cy="46" r="4.6" fill="${accent}"/>
        <circle cx="36.4" cy="44.4" r="1.5" fill="#fff" opacity=".85"/><circle cx="56.4" cy="44.4" r="1.5" fill="#fff" opacity=".85"/>`;
    case 'visor':
      return `<rect x="32" y="40.5" width="32" height="10.5" rx="5.2" fill="${accent}"/>
        <rect x="35" y="43" width="11" height="2.4" rx="1.2" fill="#fff" opacity=".6"/>`;
    case 'squares':
      return `<rect x="33.5" y="41.5" width="9" height="9" rx="2.2" fill="${accent}"/><rect x="53.5" y="41.5" width="9" height="9" rx="2.2" fill="${accent}"/>`;
    case 'cyclops':
      return `<circle cx="48" cy="46" r="8" fill="${accent}"/><circle cx="48" cy="46" r="3.4" fill="#0b1120"/>
        <circle cx="45.4" cy="43.4" r="1.6" fill="#fff" opacity=".75"/>`;
    case 'scan':
      return `<rect x="32" y="42" width="32" height="3.2" rx="1.6" fill="${accent}"/>
        <rect x="32" y="48.5" width="23" height="3.2" rx="1.6" fill="${accent}" opacity=".5"/>`;
    default:
      return '';
  }
}

function mouthSvg(type) {
  if (type === 'grille') {
    return `<rect x="42" y="56" width="12" height="2.4" rx="1.2" fill="#7c8aa3"/>
      <rect x="42" y="60" width="12" height="2.4" rx="1.2" fill="#7c8aa3"/>
      <rect x="45" y="64" width="6" height="2" rx="1" fill="#5b6880"/>`;
  }
  return `<rect x="41" y="57.5" width="14" height="3" rx="1.5" fill="#7c8aa3"/>`;
}

function antennaSvg(type, accent) {
  if (type === 'none') return '';
  const one = (x) => `<path d="M${x} 23V14" stroke="#0b1120" stroke-width="3.4" stroke-linecap="round"/>
    <circle cx="${x}" cy="12" r="3.6" fill="${accent}" stroke="#0b1120" stroke-width="1.6"/>`;
  if (type === 'both') return one(38) + one(58);
  if (type === 'left') return one(38);
  return one(58);
}

export function avatarSvg(id, cls = '') {
  const v = VARIANTS.find(x => x.id === id) || VARIANTS[0];
  return `<svg class="${cls}" viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${v.name}">
    <defs>
      <linearGradient id="av-${v.id}" x1="0" y1="0" x2="1" y2="1">
        <stop stop-color="${v.c1}"/><stop offset="1" stop-color="${v.c2}"/>
      </linearGradient>
    </defs>
    <rect width="96" height="96" fill="url(#av-${v.id})"/>
    <circle cx="16" cy="12" r="30" fill="#ffffff" opacity=".09"/>
    <circle cx="86" cy="92" r="36" fill="#000000" opacity=".14"/>
    ${antennaSvg(v.antenna, v.accent)}
    <rect x="12" y="42" width="8" height="18" rx="4" fill="#0b1120" opacity=".85"/>
    <rect x="76" y="42" width="8" height="18" rx="4" fill="#0b1120" opacity=".85"/>
    <rect x="20" y="22" width="56" height="56" rx="18" fill="#0e1729" stroke="#ffffff" stroke-opacity=".16" stroke-width="2"/>
    <rect x="27" y="32" width="42" height="34" rx="12" fill="#0a1322"/>
    ${eyeSvg(v.eyes, v.accent)}
    ${mouthSvg(v.mouth)}
    <path d="M28 35.5h8" stroke="#ffffff" stroke-opacity=".16" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}

export const AVATARS = VARIANTS.map(v => ({ id: v.id, name: v.name }));
export const AVATAR_IDS = VARIANTS.map(v => v.id);

export function avatarName(id) {
  return (VARIANTS.find(v => v.id === id) || VARIANTS[0]).name;
}

export function randomAvatarId() {
  return AVATAR_IDS[Math.floor(Math.random() * AVATAR_IDS.length)];
}
