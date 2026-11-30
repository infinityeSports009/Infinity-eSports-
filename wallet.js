// Player wallet: balance and totals, Add Money (TranzUPI), Deposit History, Withdrawal request + history,
// full Transaction History. Money only moves on the server (see /functions); this file only shows data and
// calls the Cloud Functions.
import { collection, onSnapshot, query, where } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, toast, online, when, store } from './core.js';
import { PAY } from './config.js';
import * as api from './tranzupi-client.js';
import { CREDIT_TYPES, STATUS_LABEL, TYPE_LABEL, depositError, label, ms, statusClass, summarize, validAccount, validIfsc, validUpi, withdrawError } from './walletlib.js';

const W = { ledger: [], deps: [], wds: [], filter: 'all', method: 'upi', busy: false, checked: {}, sweeping: false, sig: {}, timer: null, poll: null };
const lang = () => C.lang;
const lab = (st) => label(STATUS_LABEL, st, lang());
const newest = (a, b) => (ms(b.at) || Date.now()) - (ms(a.at) || Date.now());
const changed = (key, data) => { const s = JSON.stringify(data); if (W.sig[key] === s) return false; W.sig[key] = s; return true; };

/* ---------- Live data (called from index.html on login / logout) ---------- */
export function watch(uid, unsubs) {
  W.ledger = []; W.deps = []; W.wds = []; W.sig = {}; W.checked = {};
  if (!uid) return;
  const live = (name, key, sig) => unsubs.push(onSnapshot(query(collection(C.db, name), where('uid', '==', uid)), q => {
    W[key] = q.docs.map(d => ({ id: d.id, ...d.data() })).sort(newest);
    if (changed(key, W[key].map(sig))) C.render();
  }, () => {}));
  live('txns', 'ledger', r => [r.id, r.status, r.utr]);
  live('deposits', 'deps', d => [d.id, d.status, d.utr, d.flag]);
  live('withdrawals', 'wds', w => [w.id, w.status, w.utr, w.reason]);
  // While the wallet page is open, keep asking about unpaid orders (the webhook usually credits first).
  clearInterval(W.poll);
  W.poll = setInterval(() => { if (location.hash.slice(1).split('/')[0] === 'wallet') sweep(); }, 20000);
  unsubs.push(() => clearInterval(W.poll));
}
export const totals = () => summarize(W.ledger);
export const pendingCount = () => W.deps.filter(d => d.status === 'pending' && d.paymentUrl).length;

/* ---------- Re-verify unpaid orders with TranzUPI (server asks the gateway, credits at most once) ---------- */
async function sweep() {
  if (W.sweeping || !C.user || !navigator.onLine) return;
  const now = Date.now();
  const due = W.deps.filter(d => d.status === 'pending' && d.paymentUrl && now - ms(d.at) < 864e5 && now - (W.checked[d.id] || 0) > 20000).slice(0, 3);
  if (!due.length) return;
  W.sweeping = true;
  try {
    for (const d of due) {
      W.checked[d.id] = Date.now();
      try {
        const r = await api.verifyDeposit(d.id);
        if (r.result === 'credited') toast(L(`₹${d.amount} added to your wallet ✅`, `₹${d.amount} वॉलेट में जुड़ गए ✅`));
      } catch (_) { /* try again later */ }
    }
  } finally { W.sweeping = false; }
}
// Called after the wallet page is drawn (right after returning from the payment page this credits the money).
export function afterRender() { clearTimeout(W.timer); W.timer = setTimeout(sweep, 700); }

/* ---------- Cards ---------- */
const tile = (t, v) => `<div class="card tile"><span class="mut">${t}</span><b>${C.fmt(v)}</b></div>`;

export function summaryCard(prof) {
  const t = totals();
  return `<div class="card" style="text-align:center"><p class="mut">${L('Available Balance', 'उपलब्ध बैलेंस')}</p><h1 style="color:var(--gold);font-size:38px">${C.fmt(prof.wallet)}</h1>
  <p class="mut">🎁 ${L('Bonus', 'बोनस')}: ${C.fmt(prof.bonus)}${t.onHold ? ` • ⏳ ${L('On hold for withdrawal', 'निकासी के लिए रोका')}: ${C.fmt(t.onHold)}` : ''}</p></div>
  <div class="tiles">${tile(L('Total Deposit', 'कुल डिपॉज़िट'), t.deposit)}${tile(L('Total Winning', 'कुल इनाम'), t.winning)}${tile(L('Total Entry Fees', 'कुल एंट्री फ़ीस'), t.entryFees)}${tile(L('Total Withdrawal', 'कुल निकासी'), t.withdrawn)}</div>`;
}

export function addMoneyCard() {
  return `<div class="card"><h3>⬇️ ${L('Add Money', 'पैसे जोड़ें')}</h3>
  <p class="mut">${L('Pay with any UPI app on the secure TranzUPI page. The money is added to your wallet automatically after the payment succeeds.', 'TranzUPI के सुरक्षित पेज पर किसी भी UPI ऐप से पेमेंट करें। पेमेंट सफल होते ही पैसे अपने-आप वॉलेट में जुड़ जाते हैं।')}</p>
  <input id="wl-amt" type="number" inputmode="numeric" min="${PAY.MIN_DEPOSIT}" max="${PAY.MAX_DEPOSIT}" placeholder="${L('Amount', 'राशि')} (₹${PAY.MIN_DEPOSIT} - ₹${PAY.MAX_DEPOSIT.toLocaleString('en-IN')})">
  <div class="row">${PAY.QUICK_AMOUNTS.map(a => `<button type="button" class="s" data-act="wlQuick" data-id="${a}">₹${a}</button>`).join('')}</div>
  <button data-act="wlDeposit" style="margin-top:8px">💳 ${L('Pay with TranzUPI', 'TranzUPI से पेमेंट करें')}</button></div>`;
}

export function withdrawCard() {
  const upi = W.method === 'upi';
  return `<div class="card"><h3>⬆️ ${L('Withdraw', 'निकासी')}</h3>
  <p class="mut">${L('The amount is held at once. The admin approves and sends the money by hand, then adds the UTR here. If rejected, the amount comes back to your wallet.', 'राशि तुरंत रोक ली जाती है। एडमिन अप्रूव करके खुद पैसे भेजता है और यहाँ UTR डालता है। रिजेक्ट होने पर राशि वॉलेट में लौट आती है।')} ${L('Bonus cannot be withdrawn.', 'बोनस की निकासी नहीं होती।')}</p>
  <input id="wl-wamt" type="number" inputmode="numeric" min="${PAY.MIN_WITHDRAW}" max="${PAY.MAX_WITHDRAW}" placeholder="${L('Amount', 'राशि')} (₹${PAY.MIN_WITHDRAW}+)">
  <div class="row"><button type="button" class="${upi ? 'c' : 's'}" data-act="wlMethod" data-id="upi">UPI ID</button><button type="button" class="${upi ? 's' : 'c'}" data-act="wlMethod" data-id="bank">🏦 ${L('Bank', 'बैंक')}</button></div>
  ${upi ? `<input id="wl-upi" autocomplete="off" placeholder="${L('Your UPI ID (name@bank)', 'आपका UPI ID (name@bank)')}">`
    : `<input id="wl-holder" autocomplete="off" placeholder="${L('Account holder name', 'खाताधारक का नाम')}"><input id="wl-acc" inputmode="numeric" autocomplete="off" placeholder="${L('Account number', 'खाता संख्या')}"><input id="wl-ifsc" autocomplete="off" style="text-transform:uppercase" placeholder="IFSC"><input id="wl-bank" autocomplete="off" placeholder="${L('Bank name (optional)', 'बैंक का नाम (वैकल्पिक)')}">`}
  <button class="c" data-act="wlWithdraw">${L('Withdrawal Request', 'निकासी रिक्वेस्ट')}</button></div>`;
}

const row = (left, right) => `<div class="row between line"><span class="grow">${left}</span><span style="text-align:right">${right}</span></div>`;

function depositRow(d) {
  const st = d.status, pend = st === 'pending';
  const warn = d.flag ? `<br><span class="no">⚠️ ${L('Under review by the admin. Contact support with this order ID.', 'एडमिन जाँच रहा है। सपोर्ट को यह ऑर्डर ID बताएँ।')}</span>` : '';
  return row(
    `⬇️ ${L('Deposit', 'डिपॉज़िट')}<br><span class="mut">${d.at ? when(ms(d.at)) : '...'}<br>${L('Order', 'ऑर्डर')}: ${e(d.id)}${d.utr ? `<br>UTR: ${e(d.utr)}` : ''}</span>${warn}
     ${pend ? `<div class="row" style="margin-top:4px"><button type="button" class="s" style="padding:6px 10px" data-act="wlCheck" data-id="${e(d.id)}">🔄 ${L('Check status', 'स्टेटस जाँचें')}</button>${d.paymentUrl ? `<button type="button" class="s" style="padding:6px 10px" data-act="wlResume" data-id="${e(d.id)}">${L('Continue payment', 'पेमेंट जारी रखें')}</button>` : ''}</div>` : ''}`,
    `<b>${C.fmt(d.amount)}</b><br><span class="${statusClass(st)}">${e(lab(st))}</span>`);
}
function withdrawRow(w) {
  const where = w.method === 'bank' ? `${e(w.bank?.bankName || 'Bank')} ••${e(String(w.bank?.account || '').slice(-4))}` : e(w.upi || '');
  return row(
    `⬆️ ${L('Withdrawal', 'निकासी')}<br><span class="mut">${w.at ? when(ms(w.at)) : '...'} • ${where}${w.status === 'paid' && w.utr ? `<br>UTR: ${e(w.utr)}` : ''}</span>${w.status === 'rejected' && w.reason ? `<br><span class="no">${e(w.reason)}</span>` : ''}`,
    `<b>${C.fmt(w.amount)}</b><br><span class="${statusClass(w.status)}">${e(lab(w.status))}</span>`);
}

const FILTERS = [['all', 'All', 'सभी'], ['deposit', 'Deposits', 'डिपॉज़िट'], ['withdraw', 'Withdrawals', 'निकासी'], ['entry_fee', 'Entry fees', 'एंट्री फ़ीस'], ['prize', 'Winnings', 'इनाम']];
function ledgerRow(t) {
  const credit = CREDIT_TYPES.includes(t.type), dead = ['rejected', 'failed', 'cancelled'].includes(t.status);
  const name = label(TYPE_LABEL, t.type, lang()), extra = t.type === 'entry_fee' && t.title ? ` • ${e(t.title)}` : t.note && t.manual ? ` • ${e(t.note)}` : '';
  return row(`${e(name)}${extra}<br><span class="mut">${t.at ? when(ms(t.at)) : '...'}${t.utr ? ` • UTR ${e(t.utr)}` : ''}</span>`,
    `<b class="${dead ? 'mut' : credit ? 'ok' : 'no'}" ${dead ? 'style="text-decoration:line-through"' : ''}>${credit ? '+' : '-'}${C.fmt(t.amt)}</b><br><span class="${statusClass(t.status)}">${e(lab(t.status === 'approved' && t.type === 'deposit' ? 'success' : t.status))}</span>`);
}

export function historyCards() {
  const tx = W.ledger.filter(t => W.filter === 'all' || t.type === W.filter);
  return `<div class="card"><h3>🧾 ${L('Deposit History', 'डिपॉज़िट हिस्ट्री')}</h3>${W.deps.slice(0, 20).map(depositRow).join('') || `<p class="mut">${L('No deposits yet.', 'अभी कोई डिपॉज़िट नहीं।')}</p>`}</div>
  <div class="card"><h3>📤 ${L('Withdrawal History', 'निकासी हिस्ट्री')}</h3>${W.wds.slice(0, 20).map(withdrawRow).join('') || `<p class="mut">${L('No withdrawals yet.', 'अभी कोई निकासी नहीं।')}</p>`}</div>
  <div class="card"><h3>${L('Transaction History', 'लेन-देन का इतिहास')}</h3>
  <div class="row">${FILTERS.map(([k, en, hi]) => `<button type="button" class="${W.filter === k ? 'c' : 's'}" style="padding:6px 10px" data-act="wlFilter" data-id="${k}">${L(en, hi)}</button>`).join('')}</div>
  ${tx.slice(0, 50).map(ledgerRow).join('') || `<p class="mut">${L('No transactions yet.', 'अभी कोई लेन-देन नहीं।')}</p>`}</div>`;
}

/* ---------- Actions ---------- */
const val = id => document.getElementById(id)?.value ?? '';
actions.wlQuick = id => { const el = document.getElementById('wl-amt'); if (el) { el.value = id; el.focus(); } };
actions.wlFilter = id => { W.filter = id; C.render(); };
actions.wlMethod = id => { if (id === 'upi' || id === 'bank') { W.method = id; C.render(); } };

actions.wlDeposit = async (_, btn) => {
  if (W.busy) return;
  if (!C.user) return C.needLogin('wallet');
  const amt = Number(val('wl-amt'));
  const err = depositError(amt);
  if (err) return toast(L(err, `राशि ₹${PAY.MIN_DEPOSIT} से ₹${PAY.MAX_DEPOSIT} के बीच पूरी संख्या में रखें।`));
  if (!online()) return;
  W.busy = true; if (btn) btn.disabled = true;
  try {
    const r = await api.createDeposit(amt);
    store.set('wl-order', r.orderId);
    location.href = r.paymentUrl; // hosted TranzUPI payment page; the player returns to the wallet afterwards
  } catch (x) { toast(api.errText(x)); }
  finally { W.busy = false; if (btn) btn.disabled = false; }
};
actions.wlResume = id => { const d = W.deps.find(x => x.id === id); if (d && /^https:\/\//i.test(d.paymentUrl || '')) location.href = d.paymentUrl; };
actions.wlCheck = async (id, btn) => {
  if (W.busy || !online()) return;
  W.busy = true; if (btn) btn.disabled = true;
  try {
    const r = await api.verifyDeposit(id);
    toast(r.result === 'credited' || r.status === 'success' ? L('Payment successful. Money added ✅', 'पेमेंट सफल। पैसे जुड़ गए ✅')
      : r.status === 'failed' ? L('This payment failed.', 'यह पेमेंट असफल रहा।') : L('Payment not received yet. If you have paid, wait a minute and check again.', 'पेमेंट अभी नहीं मिला। पेमेंट कर चुके हैं तो एक मिनट रुककर फिर जाँचें।'));
  } catch (x) { toast(api.errText(x)); }
  finally { W.busy = false; if (btn) btn.disabled = false; }
};

actions.wlWithdraw = async (_, btn) => {
  if (W.busy || !C.user) return;
  const amt = Number(val('wl-wamt')), err = withdrawError(amt);
  if (err) return toast(L(err, `राशि ₹${PAY.MIN_WITHDRAW} से ₹${PAY.MAX_WITHDRAW} के बीच पूरी संख्या में रखें।`));
  const data = { amount: amt, method: W.method };
  if (W.method === 'upi') {
    data.upi = val('wl-upi').trim();
    if (!validUpi(data.upi)) return toast(L('Enter a valid UPI ID (name@bank).', 'सही UPI ID डालें (name@bank)।'));
  } else {
    data.bank = { holder: val('wl-holder').trim(), account: val('wl-acc').replace(/\s+/g, ''), ifsc: val('wl-ifsc').trim().toUpperCase(), bankName: val('wl-bank').trim() };
    if (data.bank.holder.length < 2) return toast(L('Enter the account holder name.', 'खाताधारक का नाम डालें।'));
    if (!validAccount(data.bank.account)) return toast(L('Enter a valid account number (9 to 18 digits).', 'सही खाता संख्या डालें (9 से 18 अंक)।'));
    if (!validIfsc(data.bank.ifsc)) return toast(L('Enter a valid IFSC code.', 'सही IFSC कोड डालें।'));
  }
  if (C.prof && amt > (C.prof.wallet || 0)) return toast(L('Not enough balance.', 'बैलेंस कम है।'));
  if (!online()) return;
  W.busy = true; if (btn) btn.disabled = true;
  try {
    await api.requestWithdrawal(data);
    ['wl-wamt', 'wl-upi', 'wl-holder', 'wl-acc', 'wl-ifsc', 'wl-bank'].forEach(i => { const el = document.getElementById(i); if (el) el.value = ''; });
    toast(L('Request sent! The amount is on hold until the admin pays you.', 'रिक्वेस्ट भेज दी! एडमिन के भुगतान तक राशि रोकी गई है।'));
  } catch (x) { toast(api.errText(x)); }
  finally { W.busy = false; if (btn) btn.disabled = false; }
};
