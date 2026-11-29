import { bytesToB64, b64ToBytes } from './util.js';

const DEFAULT_ITERATIONS = 150000;

export function randomSalt() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return bytesToB64(bytes);
}

export async function hashPassword(password, saltB64, iterations = DEFAULT_ITERATIONS) {
  if (!crypto.subtle) {
    throw new Error('当前环境不支持 Web Crypto，请通过 HTTPS 或 localhost 访问。');
  }
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: b64ToBytes(saltB64), iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return bytesToB64(bits);
}

export async function makePasswordRecord(password) {
  const salt = randomSalt();
  const hash = await hashPassword(password, salt);
  return { salt, passwordHash: hash, iterations: DEFAULT_ITERATIONS };
}

export async function verifyPassword(password, user) {
  if (!user || !user.salt || !user.passwordHash) return false;
  const hash = await hashPassword(password, user.salt, user.iterations || DEFAULT_ITERATIONS);
  return hash === user.passwordHash;
}
