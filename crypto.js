// Chiffrement des statistiques par mot de passe : PBKDF2-SHA256 (600 000 tours) + AES-256-GCM.
// Fichier partagé par l'extension (chiffre) et le tableau de bord (déchiffre) : garder les deux copies identiques.

export const ITERATIONS = 600000;
const te = new TextEncoder();
const tdec = new TextDecoder();

export function toB64(bytes) {
  let s = '';
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(s) {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}

export function randomSalt() { return toB64(crypto.getRandomValues(new Uint8Array(16))); }

export async function deriveKey(password, saltB64, iterations = ITERATIONS, extractable = false) {
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations },
    base, { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'],
  );
}

export async function encryptJson(obj, key, saltB64, iterations = ITERATIONS) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
  return { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter: iterations, salt: saltB64, iv: toB64(iv), ct: toB64(ct) };
}

/** Lève une erreur si le mot de passe (la clé) est faux ou le fichier modifié. */
export async function decryptJson(env, key) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(env.iv) }, key, fromB64(env.ct));
  return JSON.parse(tdec.decode(pt));
}
