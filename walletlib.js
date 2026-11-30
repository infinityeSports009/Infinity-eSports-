// Pure helpers for the wallet and the Payment Manager (no DOM, no Firebase): totals, validation, reports, CSV.
import { PAY } from './config.js';

export const ms = v => (v?.seconds ? v.seconds * 1000 : typeof v?.toMillis === 'function' ? v.toMillis() : v instanceof Date ? v.getTime() : Number(v) || 0);

/* ---------- Labels (en, hi) ---------- */
export const STATUS_LABEL = {
  pending: ['Pending', 'लंबित'], success: ['Success', 'सफल'], failed: ['Failed', 'असफल'],
  approved: ['Approved', 'अप्रूव्ड'], rejected: ['Rejected', 'रिजेक्ट'], paid: ['Paid', 'भुगतान हो गया'], cancelled: ['Cancelled', 'रद्द']
};
export const TYPE_LABEL = {
  deposit: ['Deposit', 'डिपॉज़िट'], withdraw: ['Withdrawal', 'निकासी'], entry_fee: ['Entry fee', 'एंट्री फ़ीस'],
  prize: ['Winning', 'इनाम'], bonus: ['Bonus', 'बोनस'], admin_credit: ['Wallet credit (admin)', 'वॉलेट क्रेडिट (एडमिन)'], admin_debit: ['Wallet debit (admin)', 'वॉलेट डेबिट (एडमिन)']
};
export const label = (table, key, lang) => (table[key] || [key, key])[lang === 'hi' ? 1 : 0];
export const statusClass = st => (st === 'success' || st === 'paid' || st === 'approved' ? 'ok' : st === 'failed' || st === 'rejected' || st === 'cancelled' ? 'no' : 'wt');

export const CREDIT_TYPES = ['deposit', 'prize', 'bonus', 'admin_credit'];
export const DEBIT_TYPES = ['entry_fee', 'withdraw', 'admin_debit'];
export const isCredit = t => CREDIT_TYPES.includes(t);

// A ledger row that really moved money (a rejected / failed / cancelled row did not, or was given back).
export const counted = r => r.status === 'approved' || r.status === 'success' || r.status === 'paid';

/* ---------- Totals for the wallet screen ----------
   Ledger rows (txns): deposit, prize, bonus, entry_fee, withdraw, admin_credit, admin_debit.
   Withdrawals of the NEW system carry v:2 and are "withdrawn" only when paid; an approved one is still to be paid.
   Withdrawals of the OLD system (no v) were debited when approved, so approved counts as withdrawn. */
export function summarize(rows) {
  const t = { deposit: 0, winning: 0, entryFees: 0, withdrawn: 0, onHold: 0 };
  for (const r of rows) {
    const a = Number(r.amt) || 0;
    if (r.type === 'deposit' && counted(r)) t.deposit += a;
    else if (r.type === 'prize' && counted(r)) t.winning += a;
    else if (r.type === 'entry_fee' && counted(r)) t.entryFees += a;
    else if (r.type === 'withdraw') {
      if (r.status === 'paid' || (r.status === 'approved' && !r.v)) t.withdrawn += a;
      else if (r.v && (r.status === 'pending' || r.status === 'approved')) t.onHold += a;
    }
  }
  return t;
}

/* ---------- Validation (the server checks the same things again) ---------- */
export function amountError(n, min, max) {
  if (!Number.isInteger(n) || n < min || n > max) return `Amount must be a whole number between ₹${min} and ₹${max}.`;
  return '';
}
export const depositError = n => amountError(n, PAY.MIN_DEPOSIT, PAY.MAX_DEPOSIT);
export const withdrawError = n => amountError(n, PAY.MIN_WITHDRAW, PAY.MAX_WITHDRAW);
export const validUpi = s => /^[A-Za-z0-9._-]{1,64}@[A-Za-z0-9.-]{2,32}$/.test(String(s || '').trim());
export const validIfsc = s => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(s || '').trim().toUpperCase());
export const validAccount = s => /^\d{9,18}$/.test(String(s || '').replace(/\s+/g, ''));
export const cleanUtr = s => String(s ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);

/* ---------- Reports ---------- */
export const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const startOfDay = (back = 0, now = Date.now()) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };

// deposits: {status, amount, at}   withdrawals: {status, amount, at, paidAt}   fees / prizes: ledger rows {amt, at}
export function buildReport({ deposits = [], withdrawals = [], fees = [], prizes = [], since = 0 }) {
  const inRange = x => ms(x.at) >= since;
  const dep = deposits.filter(inRange), wd = withdrawals.filter(inRange);
  const sum = (list, f = x => x.amount) => list.reduce((n, x) => n + (Number(f(x)) || 0), 0);
  const ok = dep.filter(d => d.status === 'success'), bad = dep.filter(d => d.status === 'failed'), wait = dep.filter(d => d.status === 'pending');
  const paid = wd.filter(w => w.status === 'paid');
  const days = {};
  const slot = k => (days[k] ||= { day: k, deposits: 0, depositCount: 0, withdrawn: 0 });
  ok.forEach(d => { const s = slot(dayKey(ms(d.at))); s.deposits += d.amount; s.depositCount++; });
  paid.forEach(w => { slot(dayKey(ms(w.paidAt) || ms(w.at))).withdrawn += w.amount; });
  return {
    depositTotal: sum(ok), depositCount: ok.length, failedCount: bad.length, pendingCount: wait.length, pendingAmount: sum(wait),
    withdrawPaid: sum(paid), withdrawPaidCount: paid.length,
    withdrawPending: sum(wd.filter(w => w.status === 'pending' || w.status === 'approved')), withdrawRejectedCount: wd.filter(w => w.status === 'rejected').length,
    entryFees: sum(fees.filter(inRange), x => x.amt), prizes: sum(prizes.filter(inRange), x => x.amt),
    days: Object.values(days).sort((a, b) => (a.day < b.day ? 1 : -1))
  };
}

/* ---------- CSV (opens correctly in Excel; cells that start with = + - @ are neutralised) ---------- */
const cell = v => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (headers, rows) => '\ufeff' + [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
