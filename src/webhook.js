// TranzUPI webhook. Pure function: index.js passes the request pieces in and sends back { status, body }.
//
// Order of checks:  method -> signature (HMAC-SHA256 of the raw body) -> fields -> duplicate -> known order ->
// verify_key -> (re-verify with check-order-status) -> credit once.
import { ORDER_ID_RE, safeEqual, sha256Hex } from './util.js';
import { verifySignature } from './signature.js';
import { verifyDeposit } from './deposits.js';

const str = v => (v === undefined || v === null ? '' : String(v));

// ctx = { db, fv, gateway, webhookSecret, signatureHeader }
export async function handleWebhook(ctx, { method, headers, rawBody, body }) {
  if (method !== 'POST') return { status: 405, body: { ok: false, error: 'method_not_allowed' } };
  if (!ctx.webhookSecret) return { status: 500, body: { ok: false, error: 'webhook_secret_not_configured' } }; // fail closed

  const sig = headers[String(ctx.signatureHeader || 'x-signature').toLowerCase()];
  if (!verifySignature({ rawBody, headerValue: sig, secret: ctx.webhookSecret })) {
    return { status: 401, body: { ok: false, error: 'bad_signature' } };
  }

  const b = body && typeof body === 'object' ? body : {};
  const orderId = str(b.order_id).trim();
  if (!ORDER_ID_RE.test(orderId)) return { status: 400, body: { ok: false, error: 'bad_order_id' } };

  // Duplicate-webhook protection: the same event (order + utr + time + amount) is processed once.
  const eventId = sha256Hex([orderId, str(b.utr), str(b.success_time), str(b.amount)].join('|'));
  const evRef = ctx.db.collection('webhookEvents').doc(eventId);
  const ev = await evRef.get();
  if (ev.exists && ev.data().processed === true) return { status: 200, body: { ok: true, duplicate: true } };

  const depSnap = await ctx.db.collection('deposits').doc(orderId).get();
  if (!depSnap.exists) {
    // Not our order (the gateway account may be shared). Acknowledge so it stops retrying, but keep a record.
    await evRef.set({ orderId, processed: true, result: 'unknown_order', at: ctx.fv.serverTimestamp() });
    return { status: 200, body: { ok: true, ignored: 'unknown_order' } };
  }

  // verify_key: sent by us in create-order and stored where browsers cannot read. If the webhook carries one, it must match.
  const given = str(b.verify_key);
  if (given) {
    const sec = await ctx.db.collection('depositSecrets').doc(orderId).get();
    if (!sec.exists || !safeEqual(sec.data().verifyKey, given)) {
      return { status: 401, body: { ok: false, error: 'bad_verify_key' } };
    }
  }

  // The webhook only says "look at this order". The real status always comes from check-order-status.
  const out = await verifyDeposit(ctx, { orderId, source: 'webhook' }); // throws (-> HTTP 500, gateway retries) if TranzUPI is unreachable
  await evRef.set({
    orderId, utr: str(b.utr).slice(0, 60), amount: str(b.amount).slice(0, 20), successTime: str(b.success_time).slice(0, 40),
    remark1: str(b.remark1).slice(0, 80), remark2: str(b.remark2).slice(0, 80), txnRemark: str(b.txn_remark).slice(0, 120),
    processed: true, result: out.result, at: ctx.fv.serverTimestamp()
  });
  return { status: 200, body: { ok: true, result: out.result } };
}
