// TranzUPI API client (server side only; the user_token never leaves the Cloud Functions).
//
// Endpoints used (from the TranzUPI documentation given by the site owner):
//   POST {base}/api/create-order        user_token, amount, order_id [, customer_mobile, redirect_url, remark1, remark2, verify_key]
//   POST {base}/api/check-order-status  user_token, order_id
// Both are application/x-www-form-urlencoded.
//
// The documentation lists the response FIELDS but not their exact nesting / value types, so the parsing below is
// deliberately tolerant (see pickOrder / isApiOk). Money is NEVER credited from create-order; only a SUCCESS from
// check-order-status (called by deposits.js) can credit a wallet.
import { AppError } from './util.js';

const TIMEOUT_MS = 15000;

async function postForm(url, fields, fetchImpl) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') body.append(k, String(v));
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal: ctl.signal
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
    return { ok: res.ok, httpStatus: res.status, json, text };
  } catch (x) {
    throw new AppError('unavailable', x.name === 'AbortError' ? 'TranzUPI did not answer in time.' : 'Could not reach TranzUPI.');
  } finally { clearTimeout(timer); }
}

// "status" in the create-order response: accept true / "success" / "ok" / 1 / 200 as success.
export function isApiOk(status) {
  if (status === true || status === 1 || status === 200) return true;
  return /^(true|1|200|success|ok)$/i.test(String(status ?? '').trim());
}

const httpsUrl = u => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : '');

export async function createOrder({ baseUrl, token, amount, orderId, customerMobile, redirectUrl, remark1, remark2, verifyKey, fetchImpl = fetch }) {
  if (!token) throw new AppError('failed-precondition', 'Payment gateway is not configured yet.');
  const r = await postForm(`${baseUrl}/api/create-order`, {
    user_token: token, amount: String(amount), order_id: orderId,
    customer_mobile: customerMobile, redirect_url: redirectUrl, remark1, remark2, verify_key: verifyKey
  }, fetchImpl);
  const j = r.json;
  const paymentUrl = httpsUrl(j?.result?.payment_url);
  if (!r.ok || !j || !isApiOk(j.status) || !paymentUrl) {
    throw new AppError('unavailable', `Payment could not be started${j?.message ? ': ' + String(j.message).slice(0, 120) : '.'}`);
  }
  return { paymentUrl, providerOrderId: String(j.result.orderId ?? ''), txnRemark: String(j.txn_remark ?? j.result.txn_remark ?? '') };
}

// The order fields may sit at the top level or inside "result". "status" is the PAYMENT status here.
export function pickOrder(json) {
  if (!json || typeof json !== 'object') return null;
  const r = json.result && typeof json.result === 'object' && !Array.isArray(json.result) ? json.result : null;
  return r && ('status' in r || 'orderId' in r || 'order_id' in r) ? r : json;
}

export function normalizeStatus(v) {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'SUCCESS') return 'SUCCESS';
  if (s === 'PENDING') return 'PENDING';
  if (s === 'FAILURE' || s === 'FAILED') return 'FAILURE';
  return 'UNKNOWN'; // never credited
}

export async function checkOrderStatus({ baseUrl, token, orderId, fetchImpl = fetch }) {
  if (!token) throw new AppError('failed-precondition', 'Payment gateway is not configured yet.');
  const r = await postForm(`${baseUrl}/api/check-order-status`, { user_token: token, order_id: orderId }, fetchImpl);
  const o = pickOrder(r.json);
  if (!r.ok || !o) throw new AppError('unavailable', 'Could not read the payment status from TranzUPI.');
  const returnedId = String(o.orderId ?? o.order_id ?? '');
  // If the gateway names an order, it must be OUR order. A mismatch is never trusted.
  if (returnedId && returnedId !== orderId) throw new AppError('data-loss', 'TranzUPI returned a different order.');
  return {
    orderId,
    amount: Number(o.amount),
    status: normalizeStatus(o.status),
    utr: String(o.utr ?? '').trim(),
    date: String(o.date ?? ''),
    txnRemark: String(o.txn_remark ?? '')
  };
}
