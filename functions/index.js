// Cloud Functions entry point. Deploy with:  firebase deploy --only functions
//
// Secrets (never in GitHub, set once with `firebase functions:secrets:set NAME`):
//   TRANZUPI_USER_TOKEN       your TranzUPI user_token
//   TRANZUPI_WEBHOOK_SECRET   the key used to sign webhook calls (HMAC-SHA256)
// Plain settings (see .env.example): SITE_URL, TRANZUPI_SIGNATURE_HEADER, TRANZUPI_BASE_URL
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { DEFAULT_BASE_URL, REGION } from './src/config.js';
import { AppError, ORDER_ID_RE, isAdmin, needAdmin, needAuth } from './src/util.js';
import { createDeposit, verifyDeposit } from './src/deposits.js';
import { handleWebhook } from './src/webhook.js';
import { adjustWallet, decideWithdrawal, joinTournament, requestWithdrawal as startWithdrawal } from './src/wallet.js';

initializeApp();
const db = getFirestore();

const USER_TOKEN = defineSecret('TRANZUPI_USER_TOKEN');
const WEBHOOK_SECRET = defineSecret('TRANZUPI_WEBHOOK_SECRET');
const SITE_URL = defineString('SITE_URL', { default: '' });
const SIGNATURE_HEADER = defineString('TRANZUPI_SIGNATURE_HEADER', { default: 'x-signature' });
const BASE_URL = defineString('TRANZUPI_BASE_URL', { default: DEFAULT_BASE_URL });

const base = { region: REGION, maxInstances: 10 };
const ctx = () => ({ db, fv: FieldValue, now: Date.now });
const gatewayCtx = () => ({ ...ctx(), gateway: { baseUrl: BASE_URL.value().replace(/\/+$/, ''), token: USER_TOKEN.value(), siteUrl: SITE_URL.value() } });

// Turns our AppError into the error the browser receives; anything unexpected is logged and hidden.
async function run(fn) {
  try { return await fn(); }
  catch (x) {
    if (x instanceof AppError) throw new HttpsError(x.code, x.message);
    if (x instanceof HttpsError) throw x;
    logger.error('unexpected', x);
    throw new HttpsError('internal', 'Something went wrong. Please try again.');
  }
}

/* ---------- Player: add money ---------- */
export const createDepositOrder = onCall({ ...base, secrets: [USER_TOKEN] }, req => run(async () => {
  const uid = needAuth(req.auth);
  const mobile = String(req.auth.token?.phone_number || '').replace(/\D/g, '').slice(-10) || undefined;
  return createDeposit(gatewayCtx(), { uid, amount: req.data?.amount, mobile });
}));

// Player (own orders) or admin (any order): ask TranzUPI for the real status and credit once if it is SUCCESS.
export const verifyDepositOrder = onCall({ ...base, secrets: [USER_TOKEN] }, req => run(async () => {
  const uid = needAuth(req.auth);
  const orderId = String(req.data?.orderId ?? '');
  if (!ORDER_ID_RE.test(orderId)) throw new AppError('invalid-argument', 'Bad order id.');
  const snap = await db.collection('deposits').doc(orderId).get();
  if (!snap.exists) throw new AppError('not-found', 'Order not found.');
  const admin = await isAdmin(db, uid);
  if (snap.data().uid !== uid && !admin) throw new AppError('permission-denied', 'This is not your order.');
  const d = snap.data();
  // A finished order does not need the gateway again (an admin may still force a re-check of a failed one).
  if (d.status === 'success' || (d.status === 'failed' && !admin)) return { status: d.status, result: d.status === 'success' ? 'already_credited' : 'already_failed' };
  const out = await verifyDeposit(gatewayCtx(), { orderId, source: admin && snap.data().uid !== uid ? 'admin' : 'verify' });
  const after = await db.collection('deposits').doc(orderId).get();
  return { status: after.data().status, result: out.result };
}));

/* ---------- Webhook (called by TranzUPI) ---------- */
export const tranzupiWebhook = onRequest({ ...base, secrets: [USER_TOKEN, WEBHOOK_SECRET], invoker: 'public' }, async (req, res) => {
  try {
    const out = await handleWebhook(
      { ...gatewayCtx(), webhookSecret: WEBHOOK_SECRET.value(), signatureHeader: SIGNATURE_HEADER.value() },
      { method: req.method, headers: req.headers, rawBody: req.rawBody, body: req.body }
    );
    res.status(out.status).json(out.body);
  } catch (x) {
    logger.error('webhook failed', x instanceof AppError ? x.message : x);
    res.status(500).json({ ok: false, error: 'try_again' }); // the gateway retries
  }
});

/* ---------- Player: tournament entry from the wallet, withdrawal request ---------- */
export const joinPaidTournament = onCall(base, req => run(async () => {
  const uid = needAuth(req.auth);
  return joinTournament(ctx(), { uid, tid: req.data?.tid, team: req.data?.team });
}));

export const requestWithdrawal = onCall(base, req => run(async () => {
  const uid = needAuth(req.auth);
  const d = req.data || {};
  return startWithdrawal(ctx(), { uid, amount: d.amount, method: d.method, upi: d.upi, bank: d.bank });
}));

/* ---------- Admin ---------- */
export const adminDecideWithdrawal = onCall(base, req => run(async () => {
  const adminUid = await needAdmin(db, req.auth);
  const d = req.data || {};
  return decideWithdrawal(ctx(), { adminUid, id: d.id, action: d.action, utr: d.utr, reason: d.reason });
}));

export const adminAdjustWallet = onCall(base, req => run(async () => {
  const adminUid = await needAdmin(db, req.auth);
  const d = req.data || {};
  return adjustWallet(ctx(), { adminUid, uid: d.uid, direction: d.direction, kind: d.kind, amount: d.amount, note: d.note });
}));
