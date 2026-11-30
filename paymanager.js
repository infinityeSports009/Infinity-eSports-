// Admin Payment Manager (opens at #paymgr): deposits, withdrawals, manual wallet credit/debit, player-wise history,
// UTR / Order ID search, reports, merchant features, and the read-only records of the old payment system.
// All money-moving buttons call Cloud Functions (see /functions); nothing here writes to a wallet directly.
import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, where } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, copy, download, online, toast, when } from './core.js';
import * as api from './tranzupi-client.js';
import { merchantPanel } from './merchants.js';
import { STATUS_LABEL, TYPE_LABEL, buildReport, cleanUtr, isCredit, label, ms, startOfDay, statusClass, summarize, toCsv } from './walletlib.js';

const PM = {
  tab: 'deposits', df: 'pending', wf: 'pending', rdays: 7,
  dep: [], depPend: [], wd: [], wdPend: [], lpay: [], ltx: [],
  q: '', found: null, searching: false, player: null,
  manual: [], manualLoaded: false, report: null, busy: new Set(), sig: {}
};
const lang = () => C.lang;
const lab = st => label(STATUS_LABEL, st, lang());
const newest = (a, b) => (ms(b.at) || Date.now()) - (ms(a.at) || Date.now());
const sum = (list, f) => list.reduce((n, x) => n + (Number(f(x)) || 0), 0);
const merge = (...lists) => [...new Map(lists.flat().map(x => [x.id, x])).values()].sort(newest);
const idRe = /^[\w-]{1,128}$/;

/* ---------- Live data ---------- */
export function watch(uid, isAdmin, unsubs) {
  Object.assign(PM, { dep: [], depPend: [], wd: [], wdPend: [], lpay: [], ltx: [], sig: {}, found: null, player: null, report: null, manualLoaded: false, manual: [] });
  if (!uid || !isAdmin) return;
  const live = (key, q, sig) => unsubs.push(onSnapshot(q, s => {
    PM[key] = s.docs.map(d => ({ id: d.id, ...d.data() })).sort(newest);
    const k = JSON.stringify(PM[key].map(sig));
    if (PM.sig[key] !== k) { PM.sig[key] = k; C.render(); }
  }, () => {}));
  const db = C.db;
  live('dep', query(collection(db, 'deposits'), orderBy('at', 'desc'), limit(300)), d => [d.id, d.status, d.flag, d.utr]);
  live('depPend', query(collection(db, 'deposits'), where('status', '==', 'pending')), d => [d.id]);
  live('wd', query(collection(db, 'withdrawals'), orderBy('at', 'desc'), limit(300)), w => [w.id, w.status, w.utr]);
  live('wdPend', query(collection(db, 'withdrawals'), where('status', '==', 'pending')), w => [w.id]);
  // Old payment system: read-only, only to show what is still open there.
  live('lpay', query(collection(db, 'payments'), where('status', '==', 'pending')), p => [p.id]);
  live('ltx', query(collection(db, 'txns'), where('status', '==', 'pending')), t => [t.id, t.v]);
}
const allDeps = () => merge(PM.dep, PM.depPend);
const allWds = () => merge(PM.wd, PM.wdPend);
const legacyTx = () => PM.ltx.filter(t => !t.v);

/* ---------- Entry card on the Admin page ---------- */
export function entryCard() {
  return `<div class="card"><h3>💳 ${L('Payment Manager', 'पेमेंट मैनेजर')}</h3>
  <p class="mut">${L('Pending deposits', 'लंबित डिपॉज़िट')}: <b>${PM.depPend.length}</b> • ${L('Pending withdrawals', 'लंबित निकासी')}: <b>${PM.wdPend.length}</b> (${C.fmt(sum(PM.wdPend, w => w.amount))})</p>
  <a class="btn c" href="#paymgr">${L('Open Payment Manager', 'पेमेंट मैनेजर खोलें')}</a></div>`;
}

/* ---------- Small renderers ---------- */
const chips = (items, cur, act) => `<div class="row">${items.map(([k, en, hi, n]) => `<button type="button" class="${cur === k ? 'c' : 's'}" style="padding:6px 10px" data-act="${act}" data-id="${k}">${L(en, hi)}${n === undefined ? '' : ` (${n})`}</button>`).join('')}</div>`;
const copyBtn = v => (v ? `<button type="button" class="s" style="padding:2px 8px;margin:0" data-act="pmCopy" data-id="${e(v)}">📋</button>` : '');
const who = x => `${e(x.ign || '')} • <span class="mut">UID</span> ${e(x.uid || '')} ${copyBtn(x.uid)}`;
const FLAGS = {
  amount_mismatch: ['The amount TranzUPI reports differs from the order. NOT credited. Check TranzUPI, then use Manual credit if the money really arrived.', 'TranzUPI की राशि ऑर्डर से अलग है। क्रेडिट नहीं हुआ। TranzUPI में जाँचें, पैसे सच में आए हों तो Manual credit करें।'],
  duplicate_utr: ['This UTR was already used for another order. NOT credited.', 'यह UTR पहले दूसरे ऑर्डर में इस्तेमाल हो चुका है। क्रेडिट नहीं हुआ।'],
  user_missing: ['The player account was not found. NOT credited.', 'प्लेयर अकाउंट नहीं मिला। क्रेडिट नहीं हुआ।']
};
const block = (head, body) => `<div class="line"><div class="row between">${head}</div>${body ? `<div class="mut" style="margin-top:4px">${body}</div>` : ''}</div>`;

function depositRow(d) {
  const flag = FLAGS[d.flag] ? `<br><span class="no">⚠️ ${L(...FLAGS[d.flag])}</span>` : '';
  const fail = d.failReason === 'order_create_failed' ? `<br><span class="no">${L('TranzUPI could not create this order.', 'TranzUPI यह ऑर्डर नहीं बना सका।')}</span>` : '';
  const pend = d.status === 'pending' || d.flag || d.status === 'failed';
  return block(`<b>${C.fmt(d.amount)}</b><span class="${statusClass(d.status)}">${e(lab(d.status))}</span>`,
    `${who(d)}<br>${d.at ? when(ms(d.at)) : '...'}<br>${L('Order', 'ऑर्डर')}: <b>${e(d.id)}</b> ${copyBtn(d.id)}${d.utr ? `<br>UTR: <b>${e(d.utr)}</b> ${copyBtn(d.utr)}` : ''}${d.providerStatus ? `<br>TranzUPI: ${e(d.providerStatus)}` : ''}${flag}${fail}
    ${pend && d.paymentUrl ? `<div class="row" style="margin-top:4px"><button type="button" class="s" style="padding:6px 10px" data-act="pmVerify" data-id="${e(d.id)}">🔄 ${L('Re-verify with TranzUPI', 'TranzUPI से दोबारा जाँचें')}</button></div>` : ''}`);
}

function payoutText(w) {
  if (w.method === 'bank') {
    const b = w.bank || {};
    return `🏦 ${e(b.holder)} • ${L('A/C', 'खाता')} <b>${e(b.account)}</b> ${copyBtn(b.account)} • IFSC <b>${e(b.ifsc)}</b> ${copyBtn(b.ifsc)}${b.bankName ? ` • ${e(b.bankName)}` : ''}`;
  }
  return `UPI <b>${e(w.upi)}</b> ${copyBtn(w.upi)}`;
}
function withdrawalRow(w) {
  const open = w.status === 'pending' || w.status === 'approved', busy = PM.busy.has(w.id);
  const btn = (act, cls, text) => `<button type="button" class="${cls}" style="padding:6px 10px" data-act="pmWd" data-id="${act}:${e(w.id)}" ${busy ? 'disabled' : ''}>${text}</button>`;
  return block(`<b>${C.fmt(w.amount)}</b><span class="${statusClass(w.status)}">${e(lab(w.status))}</span>`,
    `${who(w)}<br>${w.at ? when(ms(w.at)) : '...'}<br>${payoutText(w)}${w.utr ? `<br>UTR: <b>${e(w.utr)}</b>` : ''}${w.reason ? `<br><span class="no">${e(w.reason)}</span>` : ''}
    ${open ? `<div class="row" style="margin-top:4px">${w.status === 'pending' ? btn('approve', '', L('Approve', 'अप्रूव')) : ''}${btn('paid', 'c', '✅ ' + L('Mark as Paid', 'पेड मार्क करें'))}${btn('reject', 'd', L('Reject', 'रिजेक्ट'))}</div>` : ''}`);
}
function ledgerRow(t) {
  const credit = isCredit(t.type), dead = ['rejected', 'failed', 'cancelled'].includes(t.status);
  return block(`<span>${e(label(TYPE_LABEL, t.type, lang()))}${t.note ? ` • ${e(t.note)}` : ''}${t.title ? ` • ${e(t.title)}` : ''}</span><b class="${dead ? 'mut' : credit ? 'ok' : 'no'}">${credit ? '+' : '-'}${C.fmt(t.amt)}</b>`,
    `${who(t)} • ${t.at ? when(ms(t.at)) : '...'} • <span class="${statusClass(t.status)}">${e(lab(t.status))}</span>${t.utr ? ` • UTR ${e(t.utr)}` : ''}${t.orderId ? ` • ${e(t.orderId)}` : ''}${t.by ? ` • ${L('by admin', 'एडमिन द्वारा')}` : ''}`);
}
const empty = en => `<p class="mut">${en}</p>`;
const list = (items, fn, none) => (items.length ? items.slice(0, 100).map(fn).join('') : empty(none)) + (items.length > 100 ? empty(L('Showing the latest 100. Use search for others.', 'सबसे नए 100 दिखाए गए हैं। बाकी के लिए सर्च करें।')) : '');

/* ---------- Page ---------- */
export function page() {
  if (!C.isAdmin()) { C.A.innerHTML = `<div class="card no">${L('Admins only.', 'सिर्फ़ एडमिन के लिए।')}</div>`; return; }
  const ds = allDeps(), today = startOfDay();
  const tab = [['deposits', '⬇️ Deposits', '⬇️ डिपॉज़िट', PM.depPend.length], ['withdrawals', '⬆️ Withdrawals', '⬆️ निकासी', PM.wdPend.length], ['wallet', '👛 Wallet', '👛 वॉलेट'], ['reports', '📈 Reports', '📈 रिपोर्ट'], ['merchants', '🔌 Merchants', '🔌 मर्चेंट'], ['legacy', '🗂️ Old records', '🗂️ पुराने रिकॉर्ड', PM.lpay.length + legacyTx().length]];
  C.A.innerHTML = `<h2>💳 ${L('Payment Manager', 'पेमेंट मैनेजर')}</h2><a class="btn s" href="#admin">← ${L('Admin Panel', 'एडमिन पैनल')}</a>
  <div class="tiles"><div class="card tile"><span class="mut">${L('Pending deposits', 'लंबित डिपॉज़िट')}</span><b>${PM.depPend.length}</b><span class="mut">${C.fmt(sum(PM.depPend, d => d.amount))}</span></div>
  <div class="card tile"><span class="mut">${L('Pending withdrawals', 'लंबित निकासी')}</span><b>${PM.wdPend.length}</b><span class="mut">${C.fmt(sum(PM.wdPend, w => w.amount))}</span></div>
  <div class="card tile"><span class="mut">${L("Today's deposits", 'आज के डिपॉज़िट')}</span><b>${C.fmt(sum(ds.filter(d => d.status === 'success' && ms(d.at) >= today), d => d.amount))}</b></div></div>
  <div class="card"><div class="row"><input id="pm-q" class="grow" value="${e(PM.q)}" autocomplete="off" placeholder="${L('Order ID / UTR / Player UID / IGN', 'ऑर्डर ID / UTR / प्लेयर UID / IGN')}"><button data-act="pmSearch">🔍 ${L('Search', 'खोजें')}</button></div></div>
  ${found()}${chips(tab, PM.tab, 'pmTab')}${body()}`;
  if (PM.tab === 'wallet' && !PM.manualLoaded) loadManual();
  if (PM.tab === 'reports' && !PM.report) loadReport(PM.rdays);
}

function body() {
  if (PM.tab === 'withdrawals') {
    const ws = allWds(), by = s => ws.filter(w => w.status === s);
    const f = PM.wf, items = f === 'all' ? ws : by(f);
    return `<div class="card"><h3>⬆️ ${L('Withdrawal Requests', 'निकासी रिक्वेस्ट')}</h3>${chips([['pending', 'Pending', 'लंबित', PM.wdPend.length], ['approved', 'Approved', 'अप्रूव्ड', by('approved').length], ['paid', 'Paid', 'पेड', by('paid').length], ['rejected', 'Rejected', 'रिजेक्ट', by('rejected').length], ['all', 'All', 'सभी']], f, 'pmWf')}
    <p class="mut">${L('You pay the player yourself (UPI / bank), then press Mark as Paid and enter the UTR.', 'प्लेयर को पेमेंट आप खुद (UPI / बैंक) करें, फिर Mark as Paid दबाकर UTR डालें।')}</p>${list(items, withdrawalRow, L('Nothing here.', 'यहाँ कुछ नहीं।'))}</div>`;
  }
  if (PM.tab === 'wallet') return walletTab();
  if (PM.tab === 'reports') return reportTab();
  if (PM.tab === 'merchants') return merchantPanel();
  if (PM.tab === 'legacy') return legacyTab();
  const ds = allDeps(), by = s => ds.filter(d => d.status === s), f = PM.df, items = f === 'all' ? ds : f === 'pending' ? PM.depPend.slice().sort(newest) : by(f);
  return `<div class="card"><h3>⬇️ ${L('Deposits', 'डिपॉज़िट')}</h3>${chips([['pending', 'Pending', 'लंबित', PM.depPend.length], ['success', 'Successful', 'सफल', by('success').length], ['failed', 'Failed', 'असफल', by('failed').length], ['all', 'All', 'सभी']], f, 'pmDf')}
  <p class="mut">${L('Deposits are credited automatically after TranzUPI confirms the payment. You never approve them by hand.', 'TranzUPI के कन्फर्म करने पर डिपॉज़िट अपने-आप क्रेडिट होते हैं। इन्हें हाथ से अप्रूव नहीं करना पड़ता।')}</p>${list(items, depositRow, L('Nothing here.', 'यहाँ कुछ नहीं।'))}</div>`;
}

function walletTab() {
  const p = PM.player;
  return `<div class="card"><h3>👛 ${L('Manual Wallet Credit / Debit', 'मैन्युअल वॉलेट क्रेडिट / डेबिट')}</h3>
  <p class="mut">${L('Every manual change needs a reason and is saved in the transaction history.', 'हर मैन्युअल बदलाव का कारण देना होता है और वह ट्रांज़ैक्शन हिस्ट्री में सेव होता है।')}</p>
  <div class="row"><button data-act="pmAdjust" data-id="credit:">➕ ${L('Credit', 'क्रेडिट')}</button><button class="d" data-act="pmAdjust" data-id="debit:">➖ ${L('Debit', 'डेबिट')}</button></div></div>
  ${p ? playerCard(p) : `<div class="card"><p class="mut">${L('Search a player UID or IGN above to see the player-wise transaction history.', 'प्लेयर की ट्रांज़ैक्शन हिस्ट्री देखने के लिए ऊपर UID या IGN सर्च करें।')}</p></div>`}
  <div class="card"><h3>📒 ${L('Wallet Records (manual changes)', 'वॉलेट रिकॉर्ड (मैन्युअल बदलाव)')}</h3>${list(PM.manual, ledgerRow, L('No manual changes yet.', 'अभी कोई मैन्युअल बदलाव नहीं।'))}</div>`;
}
function playerCard(p) {
  const t = summarize(p.ledger || []);
  return `<div class="card"><h3>👤 ${e(p.ign || '')}</h3><p class="mut">UID ${e(p.id)} ${copyBtn(p.id)}</p>
  <p>${L('Balance', 'बैलेंस')}: <b style="color:var(--gold)">${C.fmt(p.wallet)}</b> • 🎁 ${C.fmt(p.bonus)}</p>
  <p class="mut">${L('Deposit', 'डिपॉज़िट')} ${C.fmt(t.deposit)} • ${L('Winning', 'इनाम')} ${C.fmt(t.winning)} • ${L('Entry fees', 'एंट्री फ़ीस')} ${C.fmt(t.entryFees)} • ${L('Withdrawn', 'निकासी')} ${C.fmt(t.withdrawn)}${t.onHold ? ` • ${L('On hold', 'होल्ड')} ${C.fmt(t.onHold)}` : ''}</p>
  <div class="row"><button data-act="pmAdjust" data-id="credit:${e(p.id)}">➕ ${L('Credit', 'क्रेडिट')}</button><button class="d" data-act="pmAdjust" data-id="debit:${e(p.id)}">➖ ${L('Debit', 'डेबिट')}</button></div>
  <details open><summary>${L('Transaction history', 'ट्रांज़ैक्शन हिस्ट्री')} (${(p.ledger || []).length})</summary>${p.loading ? empty(L('Loading…', 'लोड हो रहा है…')) : list(p.ledger || [], ledgerRow, L('No transactions.', 'कोई ट्रांज़ैक्शन नहीं।'))}</details>
  <details><summary>${L('Deposits', 'डिपॉज़िट')} (${(p.deps || []).length})</summary>${list(p.deps || [], depositRow, L('None.', 'कोई नहीं।'))}</details>
  <details><summary>${L('Withdrawals', 'निकासी')} (${(p.wds || []).length})</summary>${list(p.wds || [], withdrawalRow, L('None.', 'कोई नहीं।'))}</details></div>`;
}

function legacyTab() {
  const pays = PM.lpay, txs = legacyTx();
  return `<div class="card"><h3>🗂️ ${L('Old payment system (read-only)', 'पुराना पेमेंट सिस्टम (सिर्फ़ देखने के लिए)')}</h3>
  <p class="mut">${L('These records come from the old QR / screenshot payment system. They are kept untouched and cannot be approved here any more. If a player really paid and is still waiting, settle it with Manual credit and a note.', 'ये रिकॉर्ड पुराने QR / स्क्रीनशॉट पेमेंट सिस्टम के हैं। इन्हें छुआ नहीं गया है और अब यहाँ अप्रूव नहीं हो सकते। प्लेयर ने सच में पेमेंट किया हो तो Manual credit (कारण के साथ) से निपटाएँ।')}</p>
  <h4>${L('Old payments still pending', 'पुराने पेमेंट जो लंबित हैं')} (${pays.length})</h4>
  ${pays.length ? pays.map(p => block(`<b>${C.fmt(p.amt)}</b><span class="wt">${e(p.kind || '')}</span>`, `${e(p.ign || '')} • UID ${e(p.uid || '')} ${copyBtn(p.uid)}<br>UTR <b>${e(p.utr || '')}</b> ${copyBtn(p.utr)} • ${p.at ? when(ms(p.at)) : ''}${p.title ? `<br>${e(p.title)}` : ''}`)).join('') : empty(L('None.', 'कोई नहीं।'))}
  <h4>${L('Old wallet requests still pending', 'पुराने वॉलेट रिक्वेस्ट जो लंबित हैं')} (${txs.length})</h4>
  ${txs.length ? txs.map(t => block(`<b>${e(label(TYPE_LABEL, t.type, lang()))} ${C.fmt(t.amt)}</b><span class="wt">${e(lab(t.status))}</span>`, `${e(t.ign || '')} • UID ${e(t.uid || '')} ${copyBtn(t.uid)}${t.upi ? `<br>UPI <b>${e(t.upi)}</b> ${copyBtn(t.upi)}` : ''}${t.utr ? `<br>UTR <b>${e(t.utr)}</b>` : ''}`)).join('') : empty(L('None.', 'कोई नहीं।'))}</div>`;
}

/* ---------- Search ---------- */
function found() {
  const f = PM.found;
  if (PM.searching) return `<div class="card">${empty(L('Searching…', 'खोज रहे हैं…'))}</div>`;
  if (!f) return '';
  const n = f.deposits.length + f.withdrawals.length + f.ledger.length + (f.user ? 1 : 0);
  return `<div class="card"><h3>🔍 ${e(PM.q)} <button type="button" class="s" style="padding:2px 10px" data-act="pmClear">✕</button></h3>
  ${n ? '' : empty(L('Nothing found.', 'कुछ नहीं मिला।'))}
  ${f.user ? block(`<b>👤 ${e(f.user.ign || '')}</b><span>${C.fmt(f.user.wallet)}</span>`, `UID ${e(f.user.id)} ${copyBtn(f.user.id)} • <a href="#paymgr" data-act="pmTab" data-id="wallet">${L('Open wallet history', 'वॉलेट हिस्ट्री खोलें')}</a>`) : ''}
  ${f.deposits.length ? `<h4>${L('Deposits', 'डिपॉज़िट')}</h4>${f.deposits.slice(0, 20).map(depositRow).join('')}` : ''}
  ${f.withdrawals.length ? `<h4>${L('Withdrawals', 'निकासी')}</h4>${f.withdrawals.slice(0, 20).map(withdrawalRow).join('')}` : ''}
  ${f.ledger.length ? `<h4>${L('Transactions', 'ट्रांज़ैक्शन')}</h4>${f.ledger.slice(0, 20).map(ledgerRow).join('')}` : ''}</div>`;
}
const one = (name, id) => getDoc(doc(C.db, name, id)).then(s => (s.exists() ? [{ id: s.id, ...s.data() }] : [])).catch(() => []);
const where1 = (name, field, v) => getDocs(query(collection(C.db, name), where(field, '==', v), limit(50))).then(s => s.docs.map(d => ({ id: d.id, ...d.data() }))).catch(() => []);
// Newest-first history of one player. Uses the composite index (firestore.indexes.json); without it falls back to an unordered read.
async function byUid(name, uid) {
  const read = q => getDocs(q).then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  try { return await read(query(collection(C.db, name), where('uid', '==', uid), orderBy('at', 'desc'), limit(200))); }
  catch (_) { return (await read(query(collection(C.db, name), where('uid', '==', uid), limit(500)))).sort(newest); }
}
async function loadPlayer(u) {
  PM.player = { ...u, ledger: [], deps: [], wds: [], loading: true };
  C.render();
  const [ledger, deps, wds] = await Promise.all([byUid('txns', u.id), byUid('deposits', u.id), byUid('withdrawals', u.id)].map(p => p.catch(() => [])));
  if (PM.player?.id === u.id) { Object.assign(PM.player, { ledger, deps, wds, loading: false }); C.render(); }
}
async function loadManual() {
  PM.manualLoaded = true;
  PM.manual = (await where1('txns', 'manual', true)).sort(newest);
  C.render();
}
actions.pmSearch = async () => {
  const q = (document.getElementById('pm-q')?.value || '').trim();
  PM.q = q;
  if (!q) { PM.found = null; return C.render(); }
  if (!online()) return;
  PM.searching = true; C.render();
  const up = cleanUtr(q), safe = idRe.test(q);
  try {
    const [d1, w1, u1, d2, w2, t2, d3, w3, u2] = await Promise.all([
      safe ? one('deposits', q) : [], safe ? one('withdrawals', q) : [], safe ? one('users', q) : [],
      up ? where1('deposits', 'utr', up) : [], up ? where1('withdrawals', 'utr', up) : [], up ? where1('txns', 'utr', up) : [],
      safe ? where1('deposits', 'uid', q) : [], safe ? where1('withdrawals', 'uid', q) : [], where1('users', 'ign', q)
    ]);
    const users = [...u1, ...u2];
    PM.found = { deposits: merge(d1, d2, d3), withdrawals: merge(w1, w2, w3), ledger: merge(t2), user: users[0] || null };
    if (users.length === 1) await loadPlayer(users[0]);
  } finally { PM.searching = false; C.render(); }
};
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target?.id === 'pm-q') actions.pmSearch(); });
actions.pmClear = () => { PM.q = ''; PM.found = null; C.render(); };

/* ---------- Tabs and filters ---------- */
actions.pmTab = id => { PM.tab = id; C.render(); };
actions.pmDf = id => { PM.df = id; C.render(); };
actions.pmWf = id => { PM.wf = id; C.render(); };
actions.pmCopy = id => copy(id);

/* ---------- Deposits: re-verify ---------- */
actions.pmVerify = async id => {
  if (PM.busy.has(id) || !online()) return;
  PM.busy.add(id);
  try {
    const r = await api.verifyDeposit(id);
    toast(({ credited: L('Credited ✅ The payment succeeded.', 'क्रेडिट हो गया ✅ पेमेंट सफल था।'), already_credited: L('Already credited.', 'पहले ही क्रेडिट हो चुका है।'), pending: L('TranzUPI says the payment is still pending.', 'TranzUPI के अनुसार पेमेंट अभी लंबित है।'), failed: L('TranzUPI says the payment failed.', 'TranzUPI के अनुसार पेमेंट असफल रहा।'), already_failed: L('TranzUPI says the payment failed.', 'TranzUPI के अनुसार पेमेंट असफल रहा।'), amount_mismatch: L('Amount differs from the order. Not credited.', 'राशि ऑर्डर से अलग है। क्रेडिट नहीं हुआ।'), duplicate_utr: L('This UTR is already used. Not credited.', 'यह UTR पहले इस्तेमाल हो चुका है। क्रेडिट नहीं हुआ।') })[r.result] || r.result);
  } catch (x) { toast(api.errText(x)); } finally { PM.busy.delete(id); }
};

/* ---------- Withdrawals: approve / reject / mark paid ---------- */
actions.pmWd = async v => {
  const [action, id] = String(v).split(':'), w = allWds().find(x => x.id === id);
  if (!w || PM.busy.has(id) || !online()) return;
  const extra = {};
  if (action === 'approve') {
    if (!confirm(L(`Approve ${C.fmt(w.amount)} for ${w.ign}? You still have to pay them yourself.`, `${w.ign} के ${C.fmt(w.amount)} अप्रूव करें? पेमेंट आपको खुद करना होगा।`))) return;
  } else if (action === 'paid') {
    const utr = prompt(L(`Enter the UTR / transaction ID of the ${C.fmt(w.amount)} you paid to ${w.ign}:`, `${w.ign} को दिए ${C.fmt(w.amount)} का UTR / ट्रांज़ैक्शन ID डालें:`), '');
    if (utr === null) return;
    extra.utr = cleanUtr(utr);
    if (extra.utr.length < 6) return toast(L('Enter a valid UTR (6 to 40 letters or numbers).', 'सही UTR डालें (6 से 40 अक्षर/अंक)।'));
  } else if (action === 'reject') {
    const r = prompt(L('Reason for rejecting (the player sees it). The held amount returns to their wallet.', 'रिजेक्ट का कारण (प्लेयर को दिखेगा)। रोकी गई राशि उनके वॉलेट में लौट जाएगी।'), '');
    if (r === null) return;
    extra.reason = r.trim().slice(0, 120);
  } else return;
  PM.busy.add(id); C.render();
  try {
    await api.decideWithdrawal(id, action, extra);
    toast(action === 'paid' ? L('Marked as paid ✅', 'पेड मार्क हो गया ✅') : action === 'approve' ? L('Approved ✅ Now pay the player and press Mark as Paid.', 'अप्रूव हो गया ✅ अब प्लेयर को पेमेंट करके Mark as Paid दबाएँ।') : L('Rejected. The amount went back to the wallet.', 'रिजेक्ट हो गया। राशि वॉलेट में लौट गई।'));
  } catch (x) { toast(api.errText(x)); } finally { PM.busy.delete(id); C.render(); }
};

/* ---------- Manual wallet credit / debit ---------- */
export function openAdjust(direction = 'credit', uid = '') {
  if (!C.isAdmin()) return;
  const credit = direction === 'credit';
  C.dlg.innerHTML = `<h3>${credit ? '➕ ' + L('Manual wallet credit', 'मैन्युअल वॉलेट क्रेडिट') : '➖ ' + L('Manual wallet debit', 'मैन्युअल वॉलेट डेबिट')}</h3>
  <input id="pa-uid" autocomplete="off" placeholder="${L('Player UID (Firestore users id)', 'प्लेयर UID (Firestore users id)')}" value="${e(uid)}">
  <input id="pa-amt" type="number" inputmode="numeric" min="1" placeholder="${L('Amount ₹', 'राशि ₹')}">
  ${credit ? `<select id="pa-kind"><option value="prize">🏆 ${L('Prize / winning', 'इनाम / जीत')}</option><option value="bonus">🎁 ${L('Bonus', 'बोनस')}</option><option value="adjustment">↩️ ${L('Adjustment / refund', 'एडजस्टमेंट / रिफ़ंड')}</option></select>` : ''}
  <input id="pa-note" maxlength="120" autocomplete="off" placeholder="${L('Reason (required)', 'कारण (ज़रूरी)')}">
  <p id="pe" class="no" role="alert"></p>
  <div class="row"><button id="pa-go" class="${credit ? '' : 'd'}" data-act="pmAdjustGo" data-id="${direction}">${L('Confirm', 'पक्का करें')}</button><button class="s" data-act="close">${L('Cancel', 'रद्द करें')}</button></div>`;
  if (!C.dlg.open) C.dlg.showModal();
}
actions.pmAdjust = v => { const [dir, uid] = String(v).split(':'); openAdjust(dir, uid || ''); };
actions.pmAdjustGo = async (direction, btn) => {
  const uid = (document.getElementById('pa-uid')?.value || '').trim(), amount = Number(document.getElementById('pa-amt')?.value), note = (document.getElementById('pa-note')?.value || '').trim();
  const kind = document.getElementById('pa-kind')?.value || 'adjustment';
  const say = t => { const el = document.getElementById('pe'); if (el) el.textContent = t; };
  if (!idRe.test(uid)) return say(L('Enter the player UID.', 'प्लेयर UID डालें।'));
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) return say(L('Amount must be a whole number from ₹1 to ₹1,00,000.', 'राशि ₹1 से ₹1,00,000 के बीच पूरी संख्या हो।'));
  if (note.length < 3) return say(L('Write a short reason.', 'छोटा कारण लिखें।'));
  if (!online() || !confirm(L(`${direction === 'credit' ? 'Credit' : 'Debit'} ${C.fmt(amount)} ${direction === 'credit' ? 'to' : 'from'} this wallet?`, `इस वॉलेट ${direction === 'credit' ? 'में' : 'से'} ${C.fmt(amount)} ${direction === 'credit' ? 'जोड़ें' : 'घटाएँ'}?`))) return;
  btn.disabled = true;
  try {
    await api.adjustWallet({ uid, direction, kind, amount, note });
    C.dlg.close(); toast(L('Done ✅ Saved in the wallet records.', 'हो गया ✅ वॉलेट रिकॉर्ड में सेव है।'));
    PM.manualLoaded = false;
    if (PM.player?.id === uid) { const u = await one('users', uid); if (u[0]) loadPlayer(u[0]); }
  } catch (x) { say(api.errText(x)); btn.disabled = false; }
};

/* ---------- Reports ---------- */
async function loadReport(days) {
  PM.rdays = days; PM.report = { loading: true }; C.render();
  const since = days ? startOfDay(days - 1) : 0, range = since ? [where('at', '>=', new Date(since))] : [];
  const read = q => getDocs(q).then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  try {
    const [deposits, withdrawals, fees, prizes] = await Promise.all([
      read(query(collection(C.db, 'deposits'), ...range, orderBy('at', 'desc'), limit(2000))),
      read(query(collection(C.db, 'withdrawals'), ...range, orderBy('at', 'desc'), limit(2000))),
      read(query(collection(C.db, 'txns'), where('type', '==', 'entry_fee'), limit(2000))),
      read(query(collection(C.db, 'txns'), where('type', '==', 'prize'), limit(2000)))
    ]);
    PM.report = { days, since, deposits, withdrawals, summary: buildReport({ deposits, withdrawals, fees, prizes, since }), capped: [deposits, withdrawals, fees, prizes].some(x => x.length >= 2000) };
  } catch (x) { PM.report = { error: x.message }; }
  C.render();
}
actions.pmReport = id => loadReport(Number(id));
function reportTab() {
  const r = PM.report, rng = [['1', 'Today', 'आज'], ['7', '7 days', '7 दिन'], ['30', '30 days', '30 दिन'], ['0', 'All time', 'सभी']];
  const head = `<div class="card"><h3>📈 ${L('Payment Reports', 'पेमेंट रिपोर्ट')}</h3>${chips(rng, String(PM.rdays), 'pmReport')}`;
  if (!r || r.loading) return `${head}${empty(L('Loading…', 'लोड हो रहा है…'))}</div>`;
  if (r.error) return `${head}<p class="no">${e(r.error)}</p></div>`;
  const s = r.summary, tile = (t, v, sub = '') => `<div class="card tile"><span class="mut">${t}</span><b>${v}</b>${sub ? `<span class="mut">${sub}</span>` : ''}</div>`;
  return `${head}<div class="tiles">${tile(L('Deposits (success)', 'डिपॉज़िट (सफल)'), C.fmt(s.depositTotal), `${s.depositCount} ${L('payments', 'पेमेंट')}`)}${tile(L('Failed payments', 'असफल पेमेंट'), s.failedCount)}${tile(L('Pending payments', 'लंबित पेमेंट'), s.pendingCount, C.fmt(s.pendingAmount))}
  ${tile(L('Withdrawals paid', 'निकासी पेड'), C.fmt(s.withdrawPaid), `${s.withdrawPaidCount} ${L('payouts', 'भुगतान')}`)}${tile(L('Withdrawals waiting', 'निकासी बाकी'), C.fmt(s.withdrawPending))}${tile(L('Entry fees (wallet)', 'एंट्री फ़ीस (वॉलेट)'), C.fmt(s.entryFees))}${tile(L('Prizes credited', 'इनाम क्रेडिट'), C.fmt(s.prizes))}</div>
  ${r.capped ? `<p class="no">${L('Very large range: only the latest 2,000 records of each kind were read.', 'बहुत बड़ी रेंज: हर तरह के सबसे नए 2,000 रिकॉर्ड ही पढ़े गए।')}</p>` : ''}
  <h4>${L('Day by day', 'दिन-दर-दिन')}</h4>${s.days.map(d => `<div class="row between line"><span>${e(d.day)}</span><span class="mut">⬇️ ${C.fmt(d.deposits)} (${d.depositCount}) • ⬆️ ${C.fmt(d.withdrawn)}</span></div>`).join('') || empty(L('No data.', 'कोई डेटा नहीं।'))}
  <div class="row" style="margin-top:8px"><button class="s" data-act="pmCsv" data-id="deposits">⬇️ ${L('Deposits CSV', 'डिपॉज़िट CSV')}</button><button class="s" data-act="pmCsv" data-id="withdrawals">⬆️ ${L('Withdrawals CSV', 'निकासी CSV')}</button></div></div>`;
}
const iso = v => (ms(v) ? new Date(ms(v)).toISOString() : '');
actions.pmCsv = id => {
  const r = PM.report; if (!r?.deposits) return;
  const csv = id === 'deposits'
    ? toCsv(['Order ID', 'Player UID', 'IGN', 'Amount', 'Status', 'UTR', 'Flag', 'Created', 'Credited'], r.deposits.map(d => [d.id, d.uid, d.ign, d.amount, d.status, d.utr, d.flag, iso(d.at), iso(d.creditedAt)]))
    : toCsv(['Request ID', 'Player UID', 'IGN', 'Amount', 'Method', 'Payout details', 'Status', 'UTR', 'Created', 'Paid'], r.withdrawals.map(w => [w.id, w.uid, w.ign, w.amount, w.method, w.method === 'bank' ? `${w.bank?.holder} ${w.bank?.account} ${w.bank?.ifsc}` : w.upi, w.status, w.utr, iso(w.at), iso(w.paidAt)]));
  download(`${id}-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
};
