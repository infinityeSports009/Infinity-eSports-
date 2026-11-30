// Tests for the browser-side pure helpers. Run:  node --experimental-detect-module --test tests/walletlib.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, depositError, withdrawError, validUpi, validIfsc, validAccount, cleanUtr, buildReport, toCsv, startOfDay, dayKey, ms } from '../walletlib.js';

test('totals: deposits, winnings, entry fees; rejected / failed rows never count', () => {
  const t = summarize([
    { type: 'deposit', amt: 100, status: 'approved' }, { type: 'deposit', amt: 50, status: 'success' }, { type: 'deposit', amt: 999, status: 'failed' },
    { type: 'prize', amt: 70, status: 'approved' }, { type: 'prize', amt: 5, status: 'rejected' },
    { type: 'entry_fee', amt: 20, status: 'approved' }, { type: 'entry_fee', amt: 20, status: 'approved' },
    { type: 'bonus', amt: 10, status: 'approved' }
  ]);
  assert.deepEqual(t, { deposit: 150, winning: 70, entryFees: 40, withdrawn: 0, onHold: 0 });
});
test('totals: new withdrawals count when PAID; pending/approved are on hold; old approved ones count as withdrawn', () => {
  const t = summarize([
    { type: 'withdraw', amt: 100, status: 'paid', v: 2 }, { type: 'withdraw', amt: 40, status: 'pending', v: 2 }, { type: 'withdraw', amt: 30, status: 'approved', v: 2 },
    { type: 'withdraw', amt: 25, status: 'rejected', v: 2 }, { type: 'withdraw', amt: 60, status: 'approved' }
  ]);
  assert.equal(t.withdrawn, 160); assert.equal(t.onHold, 70);
});
test('amount validation matches the server limits', () => {
  assert.equal(depositError(10), ''); assert.equal(depositError(50000), '');
  for (const bad of [9, 50001, 10.5, NaN, -1]) assert.notEqual(depositError(bad), '');
  assert.equal(withdrawError(10), ''); assert.notEqual(withdrawError(9), '');
});
test('payout detail validation', () => {
  assert.ok(validUpi('name@okbank')); assert.ok(validUpi(' a.b-c_d@ybl ')); assert.ok(!validUpi('noatsign')); assert.ok(!validUpi('a@b'));
  assert.ok(validIfsc('sbin0001234')); assert.ok(!validIfsc('SBIN1001234')); assert.ok(!validIfsc('BAD'));
  assert.ok(validAccount('123456789012')); assert.ok(validAccount('1234 5678 9012')); assert.ok(!validAccount('12345')); assert.ok(!validAccount('12345678a'));
  assert.equal(cleanUtr(' 44/21 99x '), '4421'.concat('99X'));
});
test('report: success deposits, failed, pending and paid withdrawals are totalled per day', () => {
  const d = new Date(); d.setHours(12, 0, 0, 0); const today = d.getTime(), old = today - 40 * 864e5;
  const r = buildReport({
    deposits: [{ status: 'success', amount: 100, at: today }, { status: 'success', amount: 50, at: today }, { status: 'failed', amount: 70, at: today }, { status: 'pending', amount: 30, at: today }, { status: 'success', amount: 999, at: old }],
    withdrawals: [{ status: 'paid', amount: 40, at: today, paidAt: today }, { status: 'pending', amount: 25, at: today }, { status: 'rejected', amount: 9, at: today }],
    fees: [{ amt: 20, at: today }, { amt: 20, at: old }], prizes: [{ amt: 60, at: today }], since: startOfDay(6)
  });
  assert.deepEqual([r.depositTotal, r.depositCount, r.failedCount, r.pendingCount, r.pendingAmount], [150, 2, 1, 1, 30]);
  assert.deepEqual([r.withdrawPaid, r.withdrawPending, r.withdrawRejectedCount, r.entryFees, r.prizes], [40, 25, 1, 20, 60]);
  assert.equal(r.days.length, 1); assert.equal(r.days[0].day, dayKey(today)); assert.equal(r.days[0].deposits, 150);
});
test('CSV quotes commas and neutralises spreadsheet formulas', () => {
  const csv = toCsv(['a', 'b'], [['x,y', '=HYPERLINK("http://evil")'], ['+1', 'ok'], ['say "hi"', '@sum']]);
  assert.ok(csv.startsWith('\ufeff')); assert.ok(csv.includes('"x,y"')); assert.ok(csv.includes("'=HYPERLINK")); assert.ok(csv.includes("'+1")); assert.ok(csv.includes("'@sum")); assert.ok(csv.includes('"say ""hi"""'));
});
test('ms() understands Firestore timestamps, Dates and numbers', () => {
  assert.equal(ms({ seconds: 5 }), 5000); assert.equal(ms(new Date(7)), 7); assert.equal(ms(9), 9); assert.equal(ms(null), 0); assert.equal(ms({ toMillis: () => 3 }), 3);
});
