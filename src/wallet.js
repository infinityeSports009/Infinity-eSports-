// Wallet operations that move money. All run on the server inside Firestore transactions:
// tournament entry fee, withdrawal request (balance hold), admin withdrawal decisions, admin manual credit/debit.
//
// There is NO automatic payout and NO automatic refund anywhere in this file. Withdrawals are paid by the admin by
// hand and then marked "paid" with the UTR. A rejected withdrawal only releases the balance that was put on hold.
import { LIMITS } from './config.js';
import { AppError, cleanUtr, wholeAmount } from './util.js';

const col = (db, name) => db.collection(name);
const FF_UID = /^\d{6,15}$/;
const UPI_RE = /^[A-Za-z0-9._-]{1,64}@[A-Za-z0-9.-]{2,32}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^\d{9,18}$/;
const note = (ctx, tx, uid, data) => tx.set(col(ctx.db, 'notifs').doc(), { uid, at: (ctx.now ?? Date.now)(), ...data });

/* ---------- Tournament entry fee ---------- */
export async function joinTournament(ctx, { uid, tid, team }) {
  const { db, fv } = ctx;
  const teamName = String(team ?? '').trim();
  if (typeof tid !== 'string' || !/^[\w-]{1,60}$/.test(tid)) throw new AppError('invalid-argument', 'Bad tournament.');
  if (teamName.length < 2 || teamName.length > 24) throw new AppError('invalid-argument', 'Team name must be 2 to 24 characters.');

  return db.runTransaction(async tx => {
    const tRef = col(db, 'tournaments').doc(tid), rRef = col(db, 'regs').doc(`${tid}_${uid}`), uRef = col(db, 'users').doc(uid);
    const [tSnap, rSnap, uSnap] = await Promise.all([tx.get(tRef), tx.get(rRef), tx.get(uRef)]);
    if (!tSnap.exists) throw new AppError('not-found', 'Tournament not found.');
    if (!uSnap.exists) throw new AppError('failed-precondition', 'Complete your profile first.');
    const t = tSnap.data(), u = uSnap.data(), now = (ctx.now ?? Date.now)();
    const fee = Number(t.fee) || 0;

    if (!Number.isInteger(fee) || fee < 0) throw new AppError('failed-precondition', 'This tournament has an invalid entry fee.');
    if (fee === 0) throw new AppError('failed-precondition', 'This tournament is free. Register without payment.');
    if (t.done || !(t.start > now)) throw new AppError('failed-precondition', 'Registration is closed for this tournament.');
    if ((t.filled || 0) >= t.slots) throw new AppError('failed-precondition', 'Slots are full.');
    if (rSnap.exists && ['pending', 'approved'].includes(rSnap.data().status)) throw new AppError('already-exists', 'You are already registered for this tournament.');
    const ign = String(u.ign || '').trim(), ffuid = String(u.ffuid || '').trim();
    if (!ign || !FF_UID.test(ffuid)) throw new AppError('failed-precondition', 'Add your in-game name and a valid Free Fire UID in Profile first.');

    // Not registered for another tournament within +-1 hour.
    const mine = await tx.get(col(db, 'regs').where('uid', '==', uid));
    const live = mine.docs.filter(d => d.id !== rRef.id && ['pending', 'approved'].includes(d.data().status));
    const others = live.length ? await tx.getAll(...live.map(d => col(db, 'tournaments').doc(d.data().tid))) : [];
    if (others.some(o => o.exists && Math.abs(o.data().start - t.start) < LIMITS.CLASH_MS)) {
      throw new AppError('failed-precondition', 'You are already registered for another tournament at about the same time.');
    }

    const balance = Number(u.wallet) || 0;
    if (balance < fee) throw new AppError('failed-precondition', `Not enough balance. Entry fee is ₹${fee}, your wallet has ₹${balance}.`);

    const ledgerRef = col(db, 'txns').doc();
    tx.update(uRef, { wallet: fv.increment(-fee) });
    tx.set(ledgerRef, { uid, ign, type: 'entry_fee', amt: fee, status: 'approved', tid, title: String(t.title || '').slice(0, 80), regId: rRef.id, v: 2, at: fv.serverTimestamp() });
    tx.set(rRef, { tid, uid, ign, ffuid, team: teamName, utr: 'WALLET', paid: fee, txnId: ledgerRef.id, status: 'pending', at: fv.serverTimestamp() });
    return { ok: true, regId: rRef.id, balance: balance - fee };
  });
}

/* ---------- Withdrawal request (the amount is put on hold at once) ---------- */
function readPayout(d) {
  const method = d.method;
  if (method === 'upi') {
    const upi = String(d.upi ?? '').trim();
    if (!UPI_RE.test(upi)) throw new AppError('invalid-argument', 'Enter a valid UPI ID (name@bank).');
    return { method, upi };
  }
  if (method === 'bank') {
    const b = d.bank || {};
    const holder = String(b.holder ?? '').trim(), account = String(b.account ?? '').replace(/\s+/g, ''), ifsc = String(b.ifsc ?? '').trim().toUpperCase(), bankName = String(b.bankName ?? '').trim();
    if (holder.length < 2 || holder.length > 60) throw new AppError('invalid-argument', 'Enter the account holder name.');
    if (!ACCOUNT_RE.test(account)) throw new AppError('invalid-argument', 'Enter a valid bank account number (9 to 18 digits).');
    if (!IFSC_RE.test(ifsc)) throw new AppError('invalid-argument', 'Enter a valid IFSC code.');
    if (bankName.length > 60) throw new AppError('invalid-argument', 'Bank name is too long.');
    return { method, bank: { holder, account, ifsc, bankName } };
  }
  throw new AppError('invalid-argument', 'Choose UPI or Bank.');
}

export async function requestWithdrawal(ctx, { uid, amount, ...rest }) {
  const { db, fv } = ctx;
  const amt = wholeAmount(amount, LIMITS.MIN_WITHDRAW, LIMITS.MAX_WITHDRAW);
  const payout = readPayout(rest);

  return db.runTransaction(async tx => {
    const uRef = col(db, 'users').doc(uid);
    const [uSnap, pend] = await Promise.all([tx.get(uRef), tx.get(col(db, 'withdrawals').where('uid', '==', uid).where('status', '==', 'pending'))]);
    if (!uSnap.exists) throw new AppError('failed-precondition', 'Complete your profile first.');
    if (pend.size >= LIMITS.MAX_PENDING_WITHDRAWALS) throw new AppError('resource-exhausted', 'You already have pending withdrawal requests. Wait for the admin.');
    const balance = Number(uSnap.data().wallet) || 0;
    if (balance < amt) throw new AppError('failed-precondition', `Not enough balance. Your wallet has ₹${balance}.`);
    const ign = String(uSnap.data().ign || '').slice(0, 100);

    const wRef = col(db, 'withdrawals').doc(), lRef = col(db, 'txns').doc(`wd_${wRef.id}`);
    tx.update(uRef, { wallet: fv.increment(-amt) });
    tx.set(wRef, { uid, ign, amount: amt, ...payout, status: 'pending', utr: '', reason: '', ledgerId: lRef.id, v: 2, at: fv.serverTimestamp() });
    tx.set(lRef, { uid, ign, type: 'withdraw', amt, status: 'pending', withdrawalId: wRef.id, v: 2, at: fv.serverTimestamp() });
    return { ok: true, id: wRef.id, balance: balance - amt };
  });
}

/* ---------- Admin: approve / reject / mark paid ---------- */
export async function decideWithdrawal(ctx, { adminUid, id, action, utr, reason }) {
  const { db, fv } = ctx;
  if (typeof id !== 'string' || !/^[\w-]{1,60}$/.test(id)) throw new AppError('invalid-argument', 'Bad request id.');
  if (!['approve', 'reject', 'paid'].includes(action)) throw new AppError('invalid-argument', 'Unknown action.');
  const cleanedUtr = cleanUtr(utr);
  if (action === 'paid' && cleanedUtr.length < 6) throw new AppError('invalid-argument', 'Enter the UTR / transaction ID of the payment you made (6 to 40 letters or numbers).');
  const why = String(reason ?? '').trim().slice(0, 120);

  return db.runTransaction(async tx => {
    const wRef = col(db, 'withdrawals').doc(id), wSnap = await tx.get(wRef);
    if (!wSnap.exists) throw new AppError('not-found', 'Request not found.');
    const w = wSnap.data();
    const uRef = col(db, 'users').doc(w.uid), lRef = col(db, 'txns').doc(w.ledgerId || `wd_${id}`);
    const [uSnap, lSnap] = await Promise.all([tx.get(uRef), tx.get(lRef)]);
    const setLedger = patch => { if (lSnap.exists) tx.update(lRef, patch); };
    const tell = st => note(ctx, tx, w.uid, { k: 'txn', type: 'withdraw', amt: w.amount, st });

    if (action === 'approve') {
      if (w.status !== 'pending') throw new AppError('failed-precondition', `This request is already ${w.status}.`);
      tx.update(wRef, { status: 'approved', approvedAt: fv.serverTimestamp(), by: adminUid });
      setLedger({ status: 'approved' }); tell('approved');
      return { result: 'approved' };
    }
    if (action === 'paid') {
      if (!['pending', 'approved'].includes(w.status)) throw new AppError('failed-precondition', `This request is already ${w.status}.`);
      tx.update(wRef, { status: 'paid', utr: cleanedUtr, paidAt: fv.serverTimestamp(), by: adminUid, ...(w.status === 'pending' ? { approvedAt: fv.serverTimestamp() } : {}) });
      setLedger({ status: 'paid', utr: cleanedUtr }); tell('paid');
      return { result: 'paid' };
    }
    // reject: only pending/approved requests; the held amount goes back to the player's wallet.
    if (!['pending', 'approved'].includes(w.status)) throw new AppError('failed-precondition', `This request is already ${w.status}.`);
    if (!uSnap.exists) throw new AppError('failed-precondition', 'The player account no longer exists.');
    tx.update(uRef, { wallet: fv.increment(w.amount) });
    tx.update(wRef, { status: 'rejected', reason: why, rejectedAt: fv.serverTimestamp(), by: adminUid });
    setLedger({ status: 'rejected', reason: why }); tell('rejected');
    return { result: 'rejected' };
  });
}

/* ---------- Admin: manual wallet credit / debit ---------- */
const CREDIT_TYPES = { prize: 'prize', bonus: 'bonus', adjustment: 'admin_credit' };

export async function adjustWallet(ctx, { adminUid, uid, direction, kind, amount, note: text }) {
  const { db, fv } = ctx;
  if (typeof uid !== 'string' || !/^[\w-]{1,128}$/.test(uid)) throw new AppError('invalid-argument', 'Enter the player UID.');
  if (!['credit', 'debit'].includes(direction)) throw new AppError('invalid-argument', 'Choose credit or debit.');
  const amt = wholeAmount(amount, 1, LIMITS.MAX_ADJUST);
  const why = String(text ?? '').trim();
  if (why.length < 3 || why.length > 120) throw new AppError('invalid-argument', 'Write a short reason (3 to 120 characters).');
  const type = direction === 'debit' ? 'admin_debit' : CREDIT_TYPES[kind || 'adjustment'];
  if (!type) throw new AppError('invalid-argument', 'Unknown credit type.');

  return db.runTransaction(async tx => {
    const uRef = col(db, 'users').doc(uid), uSnap = await tx.get(uRef);
    if (!uSnap.exists) throw new AppError('not-found', 'No player with this UID.');
    const balance = Number(uSnap.data().wallet) || 0;
    if (direction === 'debit' && balance < amt) throw new AppError('failed-precondition', `The wallet has only ₹${balance}. A wallet cannot go negative.`);
    tx.update(uRef, { wallet: fv.increment(direction === 'debit' ? -amt : amt) });
    tx.set(col(db, 'txns').doc(), { uid, ign: String(uSnap.data().ign || '').slice(0, 100), type, amt, status: 'approved', note: why, by: adminUid, manual: true, v: 2, at: fv.serverTimestamp() });
    note(ctx, tx, uid, { k: 'txn', type, amt, st: 'approved' });
    return { ok: true, balance: balance + (direction === 'debit' ? -amt : amt) };
  });
}
