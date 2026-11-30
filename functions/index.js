// Cloud Functions entry point. These names MUST match the browser (tranzupi-client.js):
//   createDepositOrder, verifyDepositOrder, joinPaidTournament, requestWithdrawal,
//   adminDecideWithdrawal, adminAdjustWallet, tranzupiWebhook
import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { REGION, DEFAULT_BASE_URL } from './src/config.js';
import { AppError, isAdmin, needAdmin, needAuth } from './src/util.js';
import { createDeposit, verifyDeposit } from './src/deposits.js';
import { joinTournament, requestWithdrawal as reqWithdraw, decideWithdrawal, adjustWallet as adjWallet } from './src/wallet.js';
import { handleWebhook } from './src/webhook.js';

initializeApp();
const db = getFirestore();
setGlobalOptions({ region: REGION, maxInstances: 10 });

const USER_TOKEN = defineSecret('TRANZUPI_USER_TOKEN');
const WEBHOOK_SECRET = defineSecret('TRANZUPI_WEBHOOK_SECRET');
const SITE_URL = defineString('SITE_URL', { default: '' });
const BASE_URL = defineString('TRANZUPI_BASE_URL', { default: DEFAULT_BASE_URL });
const SIG_HEADER = defineString('TRANZUPI_SIGNATURE_HEADER', { default: 'x-signature' });

const ctx = () => ({
  db, fv: FieldValue, now: Date.now,
  gateway: { baseUrl: BASE_URL.value(), token: USER_TOKEN.value(), siteUrl: SITE_URL.value() },
  webhookSecret: WEBHOOK_SECRET.value(), signatureHeader: SIG_HEADER.value()
});

// AppError -> HttpsError so the browser gets the readable message.
const wrap = fn => async req => {
  try { return await fn(req); }
  catch (x) {
    if (x instanceof AppError) throw new HttpsError(x.code, x.message);
    if (x instanceof HttpsError) throw x;
    console.error(x);
    throw new HttpsError('internal', 'Something went wrong. Please try again.');
  }
};
const opts = { secrets: [USER_TOKEN] };

export const createDepositOrder = onCall(opts, wrap(async req => {
  const uid = needAuth(req.auth);
  return createDeposit(ctx(), { uid, amount: req.data?.amount, mobile: req.data?.mobile });
}));

export const verifyDepositOrder = onCall(opts, wrap(async req => {
  const uid = needAuth(req.auth);
  const orderId = String(req.data?.orderId || '');
  const dep = await db.collection('deposits').doc(orderId).get();
  if (!dep.exists) throw new AppError('not-found', 'Order not found.');
  if (dep.data().uid !== uid && !(await isAdmin(db, uid))) throw new AppError('permission-denied', 'Not your order.');
  return verifyDeposit(ctx(), { orderId, source: 'client' });
}));

export const joinPaidTournament = onCall(wrap(async req => {
  const uid = needAuth(req.auth);
  return joinTournament(ctx(), { uid, tid: req.data?.tid, team: req.data?.team });
}));

export const requestWithdrawal = onCall(wrap(async req => {
  const uid = needAuth(req.auth);
  return reqWithdraw(ctx(), { uid, ...(req.data || {}) });
}));

export const adminDecideWithdrawal = onCall(wrap(async req => {
  const adminUid = await needAdmin(db, req.auth);
  const { id, action, utr, reason } = req.data || {};
  return decideWithdrawal(ctx(), { adminUid, id, action, utr, reason });
}));

export const adminAdjustWallet = onCall(wrap(async req => {
  const adminUid = await needAdmin(db, req.auth);
  return adjWallet(ctx(), { adminUid, ...(req.data || {}) });
}));

export const tranzupiWebhook = onRequest({ secrets: [USER_TOKEN, WEBHOOK_SECRET] }, async (req, res) => {
  try {
    const out = await handleWebhook(ctx(), { method: req.method, headers: req.headers, rawBody: req.rawBody, body: req.body });
    res.status(out.status).json(out.body);
  } catch (x) {
    console.error(x);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});
