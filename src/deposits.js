// Deposits: create a TranzUPI order, and (the only place where money is added) settle it.
//
// SAFETY RULES implemented here
//  1. A wallet is credited only after check-order-status says SUCCESS and the amount matches the order.
//  2. The credit runs in ONE Firestore transaction together with the deposit status change, the ledger row and the
//     UTR lock, so a webhook retry, a double click or the page polling can never credit twice.
//  3. The ledger row has a fixed id (dep_<orderId>) and the UTR is locked in depositUtr/<UTR>, so one order or one
//     UTR can be credited once whatever happens.
import { LIMITS } from './config.js';
import { AppError, amountsEqual, cleanUtr, ms, newOrderId, randomHex, wholeAmount } from './util.js';
import { checkOrderStatus, createOrder } from './tranzupi.js';

const col = (db, name) => db.collection(name);

// gateway = { baseUrl, token, siteUrl, fetchImpl? }
export async function createDeposit(ctx, { uid, amount, mobile }) {
  const { db, fv, gateway } = ctx;
  const amt = wholeAmount(amount, LIMITS.MIN_DEPOSIT, LIMITS.MAX_DEPOSIT);

  const userSnap = await col(db, 'users').doc(uid).get();
  if (!userSnap.exists) throw new AppError('failed-precondition', 'Complete your profile first.');

  // Anti-spam: at most N unpaid orders created within the last hour.
  const open = await col(db, 'deposits').where('uid', '==', uid).where('status', '==', 'pending').get();
  const recent = open.docs.filter(d => (ctx.now ?? Date.now)() - ms(d.data().at) < 36e5).length;
  if (recent >= LIMITS.MAX_PENDING_DEPOSITS) {
    throw new AppError('resource-exhausted', 'You have too many unpaid orders. Finish or wait for them first.');
  }

  const orderId = newOrderId((ctx.now ?? Date.now)());
  const verifyKey = randomHex(12);
  const depRef = col(db, 'deposits').doc(orderId);
  await depRef.set({
    orderId, uid, ign: String(userSnap.data().ign || '').slice(0, 100), amount: amt, status: 'pending',
    gateway: 'tranzupi', utr: '', flag: '', at: fv.serverTimestamp()
  });
  // The verify_key is kept where no browser can read it (rules deny the whole collection).
  await col(db, 'depositSecrets').doc(orderId).set({ uid, verifyKey, at: fv.serverTimestamp() });

  try {
    const redirectUrl = gateway.siteUrl ? `${gateway.siteUrl.replace(/\/+$/, '')}/#wallet` : undefined;
    const o = await createOrder({
      baseUrl: gateway.baseUrl, token: gateway.token, amount: amt, orderId, customerMobile: mobile,
      redirectUrl, remark1: uid, remark2: 'wallet_deposit', verifyKey, fetchImpl: gateway.fetchImpl
    });
    await depRef.update({ paymentUrl: o.paymentUrl, providerOrderId: o.providerOrderId, txnRemark: o.txnRemark });
    return { orderId, paymentUrl: o.paymentUrl };
  } catch (x) {
    await depRef.update({ status: 'failed', failReason: 'order_create_failed', failedAt: fv.serverTimestamp() }).catch(() => {});
    throw x;
  }
}

// order = result of checkOrderStatus(). Returns { result }, one of:
// credited | already_credited | failed | already_failed | pending | amount_mismatch | duplicate_utr | user_missing | unknown_order
export async function settleDeposit(ctx, { orderId, order, source }) {
  const { db, fv } = ctx;
  const depRef = col(db, 'deposits').doc(orderId);
  return db.runTransaction(async tx => {
    const snap = await tx.get(depRef);
    if (!snap.exists) return { result: 'unknown_order' };
    const dep = snap.data();
    if (dep.status === 'success') return { result: 'already_credited' };

    const stamp = { lastCheckedAt: fv.serverTimestamp(), providerStatus: order.status, source };

    if (order.status === 'FAILURE') {
      if (dep.status === 'failed') { tx.update(depRef, stamp); return { result: 'already_failed' }; }
      tx.update(depRef, { ...stamp, status: 'failed', failReason: 'provider_failure', failedAt: fv.serverTimestamp() });
      return { result: 'failed' };
    }
    if (order.status !== 'SUCCESS') { tx.update(depRef, stamp); return { result: 'pending' }; }

    // ---- SUCCESS: every read first, then the writes ----
    const userRef = col(db, 'users').doc(dep.uid);
    const ledgerRef = col(db, 'txns').doc(`dep_${orderId}`);
    const utr = cleanUtr(order.utr);
    const utrRef = utr ? col(db, 'depositUtr').doc(utr) : null;
    const [userSnap, ledgerSnap, utrSnap] = await Promise.all([tx.get(userRef), tx.get(ledgerRef), utrRef ? tx.get(utrRef) : null]);

    if (!amountsEqual(order.amount, dep.amount)) {
      tx.update(depRef, { ...stamp, flag: 'amount_mismatch', providerAmount: Number.isFinite(order.amount) ? order.amount : null });
      return { result: 'amount_mismatch' };
    }
    if (utrSnap?.exists && utrSnap.data().orderId !== orderId) {
      tx.update(depRef, { ...stamp, flag: 'duplicate_utr', utr });
      return { result: 'duplicate_utr' };
    }
    if (!userSnap.exists) {
      tx.update(depRef, { ...stamp, flag: 'user_missing' });
      return { result: 'user_missing' };
    }
    if (ledgerSnap.exists) {
      // Credited before (the ledger row is the proof) but the status was not updated: repair it, do not credit again.
      tx.update(depRef, { ...stamp, status: 'success', utr, flag: '' });
      return { result: 'already_credited' };
    }

    tx.update(userRef, { wallet: fv.increment(dep.amount) });
    tx.set(ledgerRef, {
      uid: dep.uid, ign: dep.ign || '', type: 'deposit', amt: dep.amount, status: 'approved',
      utr, orderId, note: 'tranzupi', v: 2, at: fv.serverTimestamp()
    });
    tx.update(depRef, {
      ...stamp, status: 'success', utr, flag: '', creditedAt: fv.serverTimestamp(),
      providerDate: order.date || '', txnRemark: order.txnRemark || dep.txnRemark || ''
    });
    if (utrRef) tx.set(utrRef, { orderId, uid: dep.uid, at: fv.serverTimestamp() });
    tx.set(col(db, 'notifs').doc(), { uid: dep.uid, at: (ctx.now ?? Date.now)(), k: 'txn', type: 'deposit', amt: dep.amount, st: 'approved' });
    return { result: 'credited' };
  });
}

// Re-verify one order with TranzUPI and settle it. Used by the wallet page, the admin "re-verify" button and the webhook.
export async function verifyDeposit(ctx, { orderId, source }) {
  const { gateway } = ctx;
  const order = await checkOrderStatus({ baseUrl: gateway.baseUrl, token: gateway.token, orderId, fetchImpl: gateway.fetchImpl });
  return settleDeposit(ctx, { orderId, order, source });
}
