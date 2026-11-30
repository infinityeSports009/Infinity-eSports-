import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// Error type used by the business logic. index.js converts it into a Firebase HttpsError.
export class AppError extends Error {
  constructor(code, message) { super(message); this.name = 'AppError'; this.code = code; }
}

export const sha256Hex = s => createHash('sha256').update(s).digest('hex');
export const randomHex = bytes => randomBytes(bytes).toString('hex');

// Constant-time string comparison (different lengths are simply "not equal").
export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''), 'utf8'), y = Buffer.from(String(b ?? ''), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

// Unique order id: IE + time (base36) + 10 random chars, upper-case letters/digits only, max 24 chars.
export function newOrderId(now = Date.now()) {
  const rand = randomBytes(8).toString('hex').toUpperCase().slice(0, 10);
  return `IE${now.toString(36).toUpperCase()}${rand}`;
}
export const ORDER_ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

// A whole-rupee amount inside [min, max]. Strings such as "100" are accepted, "100.5" and "1e3" are not.
export function wholeAmount(v, min, max) {
  const n = typeof v === 'string' && /^\d{1,7}$/.test(v.trim()) ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new AppError('invalid-argument', `Amount must be a whole number between ${min} and ${max}.`);
  }
  return n;
}

export const amountsEqual = (a, b) => Number.isFinite(+a) && Number.isFinite(+b) && Math.abs(+a - +b) < 0.005;

// UTR / bank reference: letters, digits, "-" and "_" only (it also becomes a Firestore document id).
export function cleanUtr(v) {
  const s = String(v ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return s.slice(0, 40);
}

export async function isAdmin(db, uid) {
  if (!uid) return false;
  const s = await db.collection('users').doc(uid).get();
  return s.exists && s.data().role === 'admin';
}

export function needAuth(auth) {
  if (!auth?.uid) throw new AppError('unauthenticated', 'Please log in first.');
  return auth.uid;
}
export async function needAdmin(db, auth) {
  const uid = needAuth(auth);
  if (!(await isAdmin(db, uid))) throw new AppError('permission-denied', 'Admins only.');
  return uid;
}

// Firestore Timestamp, Date or number -> milliseconds (0 when missing).
export function ms(v) {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  return Number(v) || 0;
}
