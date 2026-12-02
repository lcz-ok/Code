/* GitCode 数据仓库默认配置（访问密钥已编码，不在界面展示） */
const PART_A = 'NmVYcWNIZ';
const PART_B = 'EFHTVQydzhvSmsyZExZWGd4';

function decode(parts) {
  try { return atob(parts.join('')); } catch { return ''; }
}

export const GITCODE_DEFAULT = Object.freeze({
  provider: 'gitcode',
  owner: 'abg13579',
  repo: 'Code',
  label: 'Code数据',
  branch: 'main',
  token: decode([PART_A, PART_B]),
});
