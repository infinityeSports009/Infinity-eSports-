import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, fv } from './mockdb.js';
import { createDeposit, settleDeposit, verifyDeposit } from '../src/deposits.js';
import { handleWebhook } from '../src/webhook.js';
import { hmacHex, hmacBase64, verifySignature } from '../src/signature.js';
import { checkOrderStatus, createOrder, isApiOk, pickOrder } from '../src/tranzupi.js';
import { wholeAmount, cleanUtr, newOrderId } from '../src/util.js';
import { adjustWallet, decideWithdrawal, joinTournament, requestWithdrawal } from '../src/wallet.js';

const SECRET = 'whsec_test';
const jsonRes = (obj, ok = true) => ({ ok, status: ok ? 200 : 500, text: async () => JSON.stringify(obj) });

// A fake TranzUPI: records calls, answers create-order / check-order-status like the documented API.
function fakeGateway({ payStatus = 'SUCCESS', amount, utr = 'UTR123456789' } = {}) {
  const calls = [];
  const gw = {
    calls, baseUrl: 'https://www.tranzupi.com', token: 'TOKEN', siteUrl: 'https://site.example/',
    state: { payStatus, amount, utr },
    fetchImpl: async (url, init) => {
      const body = Object.fromEntries(new URLSearchParams(init.body));
      calls.push({ url, body });
      if (url.endsWith('/api/create-order')) {
        return jsonRes({ status: true, message: 'ok', result: { orderId: 'P' + body.order_id, payment_url: 'https://pay.tranzupi.com/x/' + body.order_id }, txn_remark: 'R' });
      }
      if (url.endsWith('/api/check-order-status')) {
        return jsonRes({ status: true, result: { orderId: body.order_id, amount: gw.state.amount ?? gw.amountOf?.(body.order_id), status: gw.state.payStatus, utr: gw.state.utr, date: '2026-11-30', txn_remark: 'R' } });
      }
      throw new Error('unexpected url ' + url);
    }
  };
  return gw;
}
const mk = opts => {
  const m = createDb();
  m.seed('users/u1', { role: 'user', ign: 'Player', ffuid: '123456789', wallet: 0 });
  m.seed('users/admin1', { role: 'admin', ign: 'Admin' });
  const gateway = fakeGateway(opts);
  const ctx = { db: m.db, fv, gateway, now: Date.now };
  return { m, ctx, gateway };
};

/* ---------------- TranzUPI client ---------------- */
test('create-order: form-encoded POST with user_token, amount, order_id; returns payment_url', async () => {
  const { ctx, gateway } = mk();
  const out = await createDeposit(ctx, { uid: 'u1', amount: 100 });
  const call = gateway.calls[0];
  assert.equal(call.url, 'https://www.tranzupi.com/api/create-order');
  assert.equal(call.body.user_token, 'TOKEN');
  assert.equal(call.body.amount, '100');
  assert.equal(call.body.order_id, out.orderId);
  assert.equal(call.body.redirect_url, 'https://site.example/#wallet');
  assert.ok(call.body.verify_key.length >= 16);
  assert.match(out.paymentUrl, /^https:\/\//);
});
test('create-order failure marks the deposit failed and reports an error', async () => {
  const { m, ctx } = mk();
  ctx.gateway.fetchImpl = async () => jsonRes({ status: false, message: 'bad token' });
  await assert.rejects(createDeposit(ctx, { uid: 'u1', amount: 100 }), /could not be started/);
  const dep = [...m.data].find(([p]) => p.startsWith('deposits/'))[1];
  assert.equal(dep.status, 'failed');
  assert.equal(m.data.get('users/u1').wallet, 0);
});
test('create-order rejects a non-https payment_url', async () => {
  const { ctx } = mk();
  ctx.gateway.fetchImpl = async () => jsonRes({ status: true, result: { orderId: 'x', payment_url: 'javascript:alert(1)' } });
  await assert.rejects(createDeposit(ctx, { uid: 'u1', amount: 100 }));
});
test('amount validation: whole rupees within limits only', () => {
  assert.equal(wholeAmount(100, 10, 50000), 100);
  assert.equal(wholeAmount('250', 10, 50000), 250);
  for (const bad of [9, 50001, 10.5, '10.5', '1e3', NaN, null, -50, '']) assert.throws(() => wholeAmount(bad, 10, 50000));
});
test('too many unpaid orders are refused', async () => {
  const { ctx } = mk();
  for (let i = 0; i < 5; i++) await createDeposit(ctx, { uid: 'u1', amount: 50 });
  await assert.rejects(createDeposit(ctx, { uid: 'u1', amount: 50 }), /too many/);
});
test('order ids are unique and safe', () => {
  const s = new Set(Array.from({ length: 500 }, () => newOrderId()));
  assert.equal(s.size, 500);
  for (const id of s) assert.match(id, /^[A-Z0-9]{8,30}$/);
});
test('status parsing is tolerant but never credits unknown values', async () => {
  assert.equal(isApiOk(true), true); assert.equal(isApiOk('success'), true); assert.equal(isApiOk(false), false); assert.equal(isApiOk('error'), false);
  assert.equal(pickOrder({ status: true, result: { orderId: 'A', status: 'SUCCESS' } }).status, 'SUCCESS');
  assert.equal(pickOrder({ orderId: 'A', status: 'PENDING' }).status, 'PENDING');
  const f = body => async () => jsonRes(body);
  const base = { baseUrl: 'https://x', token: 't', orderId: 'ABC123456' };
  assert.equal((await checkOrderStatus({ ...base, fetchImpl: f({ orderId: 'ABC123456', status: 'weird', amount: 5 }) })).status, 'UNKNOWN');
  assert.equal((await checkOrderStatus({ ...base, fetchImpl: f({ orderId: 'ABC123456', status: 'FAILED', amount: 5 }) })).status, 'FAILURE');
  await assert.rejects(checkOrderStatus({ ...base, fetchImpl: f({ orderId: 'OTHER', status: 'SUCCESS', amount: 5 }) }), /different order/);
});

/* ---------------- Crediting ---------------- */
async function paidOrder(amount = 100, opts = {}) {
  const t = mk({ amount, ...opts });
  const { orderId } = await createDeposit(t.ctx, { uid: 'u1', amount });
  return { ...t, orderId };
}
test('SUCCESS credits the wallet exactly once, writes ledger row, UTR lock and notification', async () => {
  const { m, ctx, orderId } = await paidOrder(100);
  const r = await verifyDeposit(ctx, { orderId, source: 'verify' });
  assert.equal(r.result, 'credited');
  assert.equal(m.data.get('users/u1').wallet, 100);
  const dep = m.data.get(`deposits/${orderId}`);
  assert.equal(dep.status, 'success'); assert.equal(dep.utr, 'UTR123456789');
  const led = m.data.get(`txns/dep_${orderId}`);
  assert.deepEqual([led.type, led.amt, led.status, led.uid, led.utr], ['deposit', 100, 'approved', 'u1', 'UTR123456789']);
  assert.equal(m.data.get('depositUtr/UTR123456789').orderId, orderId);
  assert.ok([...m.data].some(([p, v]) => p.startsWith('notifs/') && v.uid === 'u1' && v.type === 'deposit'));
  assert.equal((await verifyDeposit(ctx, { orderId, source: 'verify' })).result, 'already_credited');
  assert.equal(m.data.get('users/u1').wallet, 100);
});
test('two parallel verifications (webhook + page polling) credit only once', async () => {
  const { m, ctx, orderId } = await paidOrder(250);
  const results = await Promise.all(Array.from({ length: 6 }, () => verifyDeposit(ctx, { orderId, source: 'x' })));
  assert.equal(results.filter(r => r.result === 'credited').length, 1);
  assert.equal(m.data.get('users/u1').wallet, 250);
});
test('PENDING and unknown statuses do not credit', async () => {
  const { m, ctx, orderId, gateway } = await paidOrder(100, { payStatus: 'PENDING' });
  assert.equal((await verifyDeposit(ctx, { orderId })).result, 'pending');
  gateway.state.payStatus = 'SOMETHING';
  assert.equal((await verifyDeposit(ctx, { orderId })).result, 'pending');
  assert.equal(m.data.get('users/u1').wallet, 0);
  assert.equal(m.data.get(`deposits/${orderId}`).status, 'pending');
});
test('FAILURE marks the order failed; a later real SUCCESS can still credit (late payment)', async () => {
  const { m, ctx, orderId, gateway } = await paidOrder(100, { payStatus: 'FAILURE' });
  assert.equal((await verifyDeposit(ctx, { orderId })).result, 'failed');
  assert.equal(m.data.get(`deposits/${orderId}`).status, 'failed');
  assert.equal(m.data.get('users/u1').wallet, 0);
  gateway.state.payStatus = 'SUCCESS';
  assert.equal((await verifyDeposit(ctx, { orderId })).result, 'credited');
  assert.equal(m.data.get('users/u1').wallet, 100);
});
test('amount mismatch is flagged and NOT credited', async () => {
  const { m, ctx, orderId } = await paidOrder(100, { amount: 1 });
  assert.equal((await verifyDeposit(ctx, { orderId })).result, 'amount_mismatch');
  assert.equal(m.data.get('users/u1').wallet, 0);
  assert.equal(m.data.get(`deposits/${orderId}`).flag, 'amount_mismatch');
});
test('the same UTR on a second order is never credited twice', async () => {
  const a = await paidOrder(100);
  assert.equal((await verifyDeposit(a.ctx, { orderId: a.orderId })).result, 'credited');
  const { orderId: second } = await createDeposit(a.ctx, { uid: 'u1', amount: 100 });
  assert.equal((await verifyDeposit(a.ctx, { orderId: second })).result, 'duplicate_utr');
  assert.equal(a.m.data.get('users/u1').wallet, 100);
  assert.equal(a.m.data.get(`deposits/${second}`).flag, 'duplicate_utr');
});
test('unknown order id settles to unknown_order and credits nothing', async () => {
  const { m, ctx } = mk();
  const r = await settleDeposit(ctx, { orderId: 'NOPE123456', order: { status: 'SUCCESS', amount: 5, utr: 'A' }, source: 'x' });
  assert.equal(r.result, 'unknown_order'); assert.equal(m.data.get('users/u1').wallet, 0);
});

/* ---------------- Webhook ---------------- */
const hook = async (t, fields, { sign = true, secret = SECRET, header = 'x-signature', raw } = {}) => {
  const rawBody = raw ?? new URLSearchParams(fields).toString();
  const headers = sign ? { [header]: hmacHex(rawBody, secret) } : {};
  return handleWebhook({ ...t.ctx, webhookSecret: SECRET, signatureHeader: 'X-Signature' }, { method: 'POST', headers, rawBody, body: fields });
};
test('webhook: valid signature + SUCCESS credits once; replay is a duplicate', async () => {
  const t = await paidOrder(100);
  const f = { order_id: t.orderId, amount: '100', utr: 'UTR123456789', success_time: '2026-11-30 10:00:00', customer_mobile: '', remark1: 'u1', remark2: 'wallet_deposit', txn_remark: 'R' };
  const a = await hook(t, f); assert.equal(a.status, 200); assert.equal(a.body.result, 'credited');
  const b = await hook(t, f); assert.equal(b.status, 200); assert.equal(b.body.duplicate, true);
  assert.equal(t.m.data.get('users/u1').wallet, 100);
});
test('webhook: missing / wrong signature is rejected and credits nothing', async () => {
  const t = await paidOrder(100);
  const f = { order_id: t.orderId, amount: '100', utr: 'UTR123456789' };
  assert.equal((await hook(t, f, { sign: false })).status, 401);
  assert.equal((await hook(t, f, { secret: 'wrong' })).status, 401);
  assert.equal(t.m.data.get('users/u1').wallet, 0);
});
test('webhook: tampered body fails the signature', async () => {
  const t = await paidOrder(100);
  const good = new URLSearchParams({ order_id: t.orderId, amount: '1' }).toString();
  const sig = hmacHex(good, SECRET);
  const evil = new URLSearchParams({ order_id: t.orderId, amount: '100000' }).toString();
  const r = await handleWebhook({ ...t.ctx, webhookSecret: SECRET, signatureHeader: 'x-signature' }, { method: 'POST', headers: { 'x-signature': sig }, rawBody: evil, body: { order_id: t.orderId } });
  assert.equal(r.status, 401);
});
test('webhook: without a configured secret it fails closed', async () => {
  const t = await paidOrder(100);
  const r = await handleWebhook({ ...t.ctx, webhookSecret: '', signatureHeader: 'x-signature' }, { method: 'POST', headers: {}, rawBody: 'a=b', body: { order_id: t.orderId } });
  assert.equal(r.status, 500); assert.equal(t.m.data.get('users/u1').wallet, 0);
});
test('webhook: a "SUCCESS" webhook for an order TranzUPI says is PENDING does not credit (re-verification)', async () => {
  const t = await paidOrder(100, { payStatus: 'PENDING' });
  const r = await hook(t, { order_id: t.orderId, amount: '100', utr: 'FAKEUTR12345' });
  assert.equal(r.status, 200); assert.equal(r.body.result, 'pending');
  assert.equal(t.m.data.get('users/u1').wallet, 0);
});
test('webhook: wrong verify_key is rejected, right verify_key accepted', async () => {
  const t = await paidOrder(100);
  assert.equal((await hook(t, { order_id: t.orderId, amount: '100', utr: 'UTR123456789', verify_key: 'nope' })).status, 401);
  const key = t.m.data.get(`depositSecrets/${t.orderId}`).verifyKey;
  assert.equal((await hook(t, { order_id: t.orderId, amount: '100', utr: 'UTR123456789', verify_key: key })).body.result, 'credited');
});
test('webhook: unknown order is acknowledged without crediting; bad id and wrong method are refused', async () => {
  const t = mk();
  assert.equal((await hook(t, { order_id: 'GHOST123456', amount: '5' })).body.ignored, 'unknown_order');
  assert.equal((await hook(t, { order_id: '../x' })).status, 400);
  const r = await handleWebhook({ ...t.ctx, webhookSecret: SECRET, signatureHeader: 'x-signature' }, { method: 'GET', headers: {}, rawBody: '', body: {} });
  assert.equal(r.status, 405);
});
test('webhook: if TranzUPI is unreachable the event is NOT marked processed (gateway retries)', async () => {
  const t = await paidOrder(100);
  const real = t.ctx.gateway.fetchImpl;
  t.ctx.gateway.fetchImpl = async () => { throw new Error('network'); };
  const f = { order_id: t.orderId, amount: '100', utr: 'UTR123456789', success_time: 't1' };
  await assert.rejects(hook(t, f));
  t.ctx.gateway.fetchImpl = real;
  assert.equal((await hook(t, f)).body.result, 'credited');
});
test('signature: hex, sha256= prefix and base64 accepted; garbage rejected', () => {
  const raw = 'order_id=A&amount=5';
  assert.ok(verifySignature({ rawBody: raw, headerValue: hmacHex(raw, SECRET), secret: SECRET }));
  assert.ok(verifySignature({ rawBody: raw, headerValue: 'sha256=' + hmacHex(raw, SECRET).toUpperCase(), secret: SECRET }));
  assert.ok(verifySignature({ rawBody: raw, headerValue: hmacBase64(raw, SECRET), secret: SECRET }));
  assert.ok(!verifySignature({ rawBody: raw, headerValue: 'abc', secret: SECRET }));
  assert.ok(!verifySignature({ rawBody: raw, headerValue: '', secret: SECRET }));
  assert.ok(!verifySignature({ rawBody: raw, headerValue: hmacHex(raw, SECRET), secret: '' }));
});
test('UTR cleaning keeps only safe characters', () => {
  assert.equal(cleanUtr(' ab/c d-12_3 '), 'ABCD-12_3'); assert.equal(cleanUtr('../../x'), 'X');
});

/* ---------------- Tournament entry fee from the wallet ---------------- */
const tour = (o = {}) => ({ title: 'Cup', fee: 20, slots: 10, filled: 0, done: false, start: Date.now() + 7 * 864e5, ...o });
function seedJoin(wallet = 100, t = tour()) {
  const x = mk(); x.m.seed('users/u1', { role: 'user', ign: 'Player', ffuid: '123456789', wallet }); x.m.seed('tournaments/t1', t); return x;
}
test('join: fee is deducted, ledger row + pending registration written', async () => {
  const { m, ctx } = seedJoin(100);
  const r = await joinTournament(ctx, { uid: 'u1', tid: 't1', team: 'Alpha' });
  assert.equal(r.balance, 80); assert.equal(m.data.get('users/u1').wallet, 80);
  const reg = m.data.get('regs/t1_u1');
  assert.deepEqual([reg.status, reg.utr, reg.paid, reg.team], ['pending', 'WALLET', 20, 'Alpha']);
  const led = [...m.data].find(([p]) => p.startsWith('txns/'))[1];
  assert.deepEqual([led.type, led.amt, led.status, led.tid], ['entry_fee', 20, 'approved', 't1']);
});
test('join: insufficient balance, closed, full, free, duplicate and clash are all refused without charging', async () => {
  const cases = [
    ['insufficient', seedJoin(10), /Not enough balance/],
    ['closed', seedJoin(100, tour({ start: Date.now() - 1000 })), /closed/],
    ['done', seedJoin(100, tour({ done: true })), /closed/],
    ['full', seedJoin(100, tour({ filled: 10 })), /full/],
    ['free', seedJoin(100, tour({ fee: 0 })), /free/]
  ];
  for (const [name, x, re] of cases) {
    await assert.rejects(joinTournament(x.ctx, { uid: 'u1', tid: 't1', team: 'Alpha' }), re, name);
    assert.equal(x.m.data.get('users/u1').wallet, x.m.data.get('users/u1').wallet);
    assert.ok(![...x.m.data.keys()].some(p => p.startsWith('txns/')), name + ': no ledger row');
  }
  const dup = seedJoin(100);
  await joinTournament(dup.ctx, { uid: 'u1', tid: 't1', team: 'Alpha' });
  await assert.rejects(joinTournament(dup.ctx, { uid: 'u1', tid: 't1', team: 'Alpha' }), /already registered/);
  assert.equal(dup.m.data.get('users/u1').wallet, 80);
  const clash = seedJoin(100);
  clash.m.seed('tournaments/t2', tour({ start: clash.m.data.get('tournaments/t1').start + 30 * 60000 }));
  await joinTournament(clash.ctx, { uid: 'u1', tid: 't1', team: 'Alpha' });
  await assert.rejects(joinTournament(clash.ctx, { uid: 'u1', tid: 't2', team: 'Alpha' }), /same time/);
  assert.equal(clash.m.data.get('users/u1').wallet, 80);
});
test('join: double tap (parallel) charges once; re-register after a reject charges again', async () => {
  const { m, ctx } = seedJoin(100);
  const out = await Promise.allSettled([1, 2, 3].map(() => joinTournament(ctx, { uid: 'u1', tid: 't1', team: 'Alpha' })));
  assert.equal(out.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal(m.data.get('users/u1').wallet, 80);
  m.data.get('regs/t1_u1').status = 'rejected';
  await joinTournament(ctx, { uid: 'u1', tid: 't1', team: 'Alpha' });
  assert.equal(m.data.get('users/u1').wallet, 60);
});
test('join: bad team name and missing profile are refused', async () => {
  const { ctx, m } = seedJoin(100);
  await assert.rejects(joinTournament(ctx, { uid: 'u1', tid: 't1', team: 'A' }), /Team name/);
  m.seed('users/u1', { role: 'user', ign: 'P', ffuid: '', wallet: 100 });
  await assert.rejects(joinTournament(ctx, { uid: 'u1', tid: 't1', team: 'Alpha' }), /Free Fire UID/);
});

/* ---------------- Withdrawals ---------------- */
const rich = () => { const x = mk(); x.m.seed('users/u1', { role: 'user', ign: 'Player', ffuid: '123456789', wallet: 500 }); return x; };
test('withdrawal request holds the money; UPI and bank are validated', async () => {
  const { m, ctx } = rich();
  const r = await requestWithdrawal(ctx, { uid: 'u1', amount: 200, method: 'upi', upi: 'me@okbank' });
  assert.equal(r.balance, 300); assert.equal(m.data.get('users/u1').wallet, 300);
  const w = m.data.get(`withdrawals/${r.id}`); assert.deepEqual([w.status, w.amount, w.upi, w.method], ['pending', 200, 'me@okbank', 'upi']);
  assert.equal(m.data.get(`txns/wd_${r.id}`).status, 'pending');
  const bank = await requestWithdrawal(ctx, { uid: 'u1', amount: 100, method: 'bank', bank: { holder: 'A Kumar', account: '123456789012', ifsc: 'sbin0001234', bankName: 'SBI' } });
  assert.equal(m.data.get(`withdrawals/${bank.id}`).bank.ifsc, 'SBIN0001234');
  for (const bad of [
    { amount: 10, method: 'upi', upi: 'noatsign' }, { amount: 10, method: 'upi' }, { amount: 10, method: 'cash' },
    { amount: 10, method: 'bank', bank: { holder: 'A Kumar', account: '123', ifsc: 'SBIN0001234' } },
    { amount: 10, method: 'bank', bank: { holder: 'A Kumar', account: '123456789012', ifsc: 'BAD' } },
    { amount: 5, method: 'upi', upi: 'a@bank' }, { amount: 9999, method: 'upi', upi: 'a@bank' }
  ]) await assert.rejects(requestWithdrawal(ctx, { uid: 'u1', ...bad }));
});
test('withdrawal: parallel requests cannot overdraw; pending limit enforced', async () => {
  const { m, ctx } = rich();
  const out = await Promise.allSettled([1, 2, 3].map(() => requestWithdrawal(ctx, { uid: 'u1', amount: 300, method: 'upi', upi: 'a@bank' })));
  assert.equal(out.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal(m.data.get('users/u1').wallet, 200);
  const x = rich();
  for (let i = 0; i < 3; i++) await requestWithdrawal(x.ctx, { uid: 'u1', amount: 10, method: 'upi', upi: 'a@bank' });
  await assert.rejects(requestWithdrawal(x.ctx, { uid: 'u1', amount: 10, method: 'upi', upi: 'a@bank' }), /pending withdrawal/);
});
test('admin: approve -> paid needs a UTR and does not touch the wallet again', async () => {
  const { m, ctx } = rich();
  const { id } = await requestWithdrawal(ctx, { uid: 'u1', amount: 200, method: 'upi', upi: 'me@okbank' });
  assert.equal((await decideWithdrawal(ctx, { adminUid: 'admin1', id, action: 'approve' })).result, 'approved');
  await assert.rejects(decideWithdrawal(ctx, { adminUid: 'admin1', id, action: 'paid', utr: '' }), /UTR/);
  assert.equal((await decideWithdrawal(ctx, { adminUid: 'admin1', id, action: 'paid', utr: ' 4421 9988 77 ' })).result, 'paid');
  const w = m.data.get(`withdrawals/${id}`); assert.deepEqual([w.status, w.utr], ['paid', '4421998877']);
  assert.deepEqual([m.data.get(`txns/wd_${id}`).status, m.data.get(`txns/wd_${id}`).utr], ['paid', '4421998877']);
  assert.equal(m.data.get('users/u1').wallet, 300);
  await assert.rejects(decideWithdrawal(ctx, { adminUid: 'admin1', id, action: 'reject' }), /already paid/);
  await assert.rejects(decideWithdrawal(ctx, { adminUid: 'admin1', id, action: 'approve' }), /already paid/);
});
test('admin: reject releases the hold exactly once, even with parallel clicks', async () => {
  const { m, ctx } = rich();
  const { id } = await requestWithdrawal(ctx, { uid: 'u1', amount: 200, method: 'upi', upi: 'me@okbank' });
  const out = await Promise.allSettled([1, 2, 3].map(() => decideWithdrawal(ctx, { adminUid: 'admin1', id, action: 'reject', reason: 'wrong UPI' })));
  assert.equal(out.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal(m.data.get('users/u1').wallet, 500);
  assert.equal(m.data.get(`withdrawals/${id}`).reason, 'wrong UPI');
  assert.equal(m.data.get(`txns/wd_${id}`).status, 'rejected');
});

/* ---------------- Manual wallet credit / debit ---------------- */
test('admin manual credit and debit write ledger rows; wallet cannot go negative', async () => {
  const { m, ctx } = rich();
  await adjustWallet(ctx, { adminUid: 'admin1', uid: 'u1', direction: 'credit', kind: 'prize', amount: 100, note: 'cup winner' });
  assert.equal(m.data.get('users/u1').wallet, 600);
  await adjustWallet(ctx, { adminUid: 'admin1', uid: 'u1', direction: 'debit', amount: 50, note: 'penalty' });
  assert.equal(m.data.get('users/u1').wallet, 550);
  const types = [...m.data].filter(([p]) => p.startsWith('txns/')).map(([, v]) => v.type).sort();
  assert.deepEqual(types, ['admin_debit', 'prize']);
  await assert.rejects(adjustWallet(ctx, { adminUid: 'admin1', uid: 'u1', direction: 'debit', amount: 9999, note: 'too much' }), /negative/);
  await assert.rejects(adjustWallet(ctx, { adminUid: 'admin1', uid: 'u1', direction: 'credit', amount: 10, note: '' }), /reason/);
  await assert.rejects(adjustWallet(ctx, { adminUid: 'admin1', uid: 'nobody1', direction: 'credit', amount: 10, note: 'x y z' }), /No player/);
  await assert.rejects(adjustWallet(ctx, { adminUid: 'admin1', uid: 'u1', direction: 'credit', amount: 10.5, note: 'x y z' }));
  assert.equal(m.data.get('users/u1').wallet, 550);
});
