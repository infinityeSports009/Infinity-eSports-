// Payment Management System.
// Admin: entry fee per tournament, UPI ID, QR upload / change / delete, Payment Manager (approve / reject).
// Player: pays by QR or GPay / PhonePe / Paytm / other UPI, sends transaction ID + screenshot, sees the status.
// Images (QR, screenshots) are stored on Cloudinary (unsigned preset); only the https URL is saved in Firestore.
// Money moves only when the admin approves, and Firestore rules (see firestore.rules.payments-additions.txt) enforce that.
import { doc, getDoc, setDoc, updateDoc, getDocs, collection, onSnapshot, query, where, orderBy, limit, writeBatch, runTransaction, increment, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, toast, online, when, secs } from './core.js';

const CLOUD = 'h7qgwwgc', PRESET = 'infinity_esports';
const IMG_HOST = `https://res.cloudinary.com/${CLOUD}/`;
const METHODS = {
  gpay: { name: 'Google Pay', img: 'gpay.svg', scheme: 'tez://upi/pay' },
  phonepe: { name: 'PhonePe', img: 'phonepe.svg', scheme: 'phonepe://pay' },
  paytm: { name: 'Paytm', img: 'paytm.svg', scheme: 'paytmmp://pay' },
  other: { name: 'Other UPI', img: '', scheme: 'upi://pay' }
};
// Brand logos live in ./assets/payment-logos/ (resolved relative to this file, so they also work under a GitHub Pages /repo-name/ path).
const LOGO_DIR = new URL('./assets/payment-logos/', import.meta.url).href;
const LOGO_CSS = 'width:22px;height:22px;object-fit:contain;vertical-align:middle;margin-right:6px;flex:none';
const UPI_ICON = `<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" style="vertical-align:middle;margin-right:6px;flex:none" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M8 8h8M8 12h8M10.5 8c4.5 0 4.5 8 0 8"/></svg>`;
const ico = k => (METHODS[k].img ? `<img src="${LOGO_DIR}${METHODS[k].img}" alt="" width="22" height="22" style="${LOGO_CSS}" onerror="this.style.display='none'">` : UPI_ICON);
const KEYS = Object.keys(METHODS);
const P = { cfg: {}, mine: [], all: [], sel: 'phonepe', fixed: 0, busy: false, reason: '', sig: {} };

// Only Cloudinary https URLs of our own account are ever shown as images.
const okImg = u => (typeof u === 'string' && u.startsWith(IMG_HOST) && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : '');
const thumb = u => u.replace('/upload/', '/upload/w_240,c_limit,q_auto/');
const enabled = () => { const on = KEYS.filter(k => P.cfg.methods?.[k] !== false); return on.length ? on : KEYS; };
const upiId = () => String(P.cfg.upi || C.upi || '');
const cls = s => (s === 'approved' ? 'ok' : s === 'rejected' ? 'no' : 'wt');
const kindLabel = p => (p.kind === 'deposit' ? `⬇️ ${L('Deposit', 'डिपॉज़िट')}` : `🎮 ${e(p.title || L('Tournament entry', 'टूर्नामेंट एंट्री'))}`);
const changed = (key, data) => { const s = JSON.stringify(data); if (P.sig[key] === s) return false; P.sig[key] = s; return true; };
const list = q => q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (secs(b.at) || Date.now()) - (secs(a.at) || Date.now()));

/* ---------- Live data ---------- */
export function watchSettings() {
  onSnapshot(doc(C.db, 'settings', 'payment'), d => { P.cfg = d.exists() ? d.data() : {}; C.render(); }, () => {});
}
export function watch(uid, isAdmin, unsubs) {
  P.mine = []; P.all = []; P.sig = {};
  if (!uid) return;
  unsubs.push(onSnapshot(query(collection(C.db, 'payments'), where('uid', '==', uid)), q => {
    P.mine = list(q); if (changed('mine', P.mine.map(p => [p.id, p.status, p.reason]))) C.render();
  }, () => {}));
  if (isAdmin) unsubs.push(onSnapshot(query(collection(C.db, 'payments'), orderBy('at', 'desc'), limit(200)), q => {
    P.all = list(q); if (changed('all', P.all.map(p => [p.id, p.status]))) C.render();
  }, () => {}));
}

/* ---------- Cloudinary upload ---------- */
const loadImage = file => new Promise((res, rej) => {
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); res(img); };
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error(L('This image could not be read.', 'यह इमेज पढ़ी नहीं जा सकी।'))); };
  img.src = url;
});
async function shrink(file, max) {
  const img = await loadImage(file), k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Image compress failed'))), 'image/jpeg', 0.82));
}
// keep = QR code: send the original when it is small so the code stays sharp.
export async function uploadImage(file, keep = false) {
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) throw new Error(L('Only PNG, JPG or WEBP images are allowed.', 'सिर्फ़ PNG, JPG या WEBP इमेज चलेगी।'));
  if (file.size > 10 * 1024 * 1024) throw new Error(L('Image is too large (max 10 MB).', 'इमेज बहुत बड़ी है (अधिकतम 10 MB)।'));
  const body = keep && file.size <= 3 * 1024 * 1024 ? file : await shrink(file, keep ? 1600 : 1280);
  const fd = new FormData();
  fd.append('file', body); fd.append('upload_preset', PRESET);
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`, { method: 'POST', body: fd, signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !okImg(j.secure_url)) throw new Error(j.error?.message || L('Image upload failed.', 'इमेज अपलोड नहीं हुई।'));
    return j.secure_url;
  } catch (x) {
    throw x.name === 'AbortError' ? new Error(L('Upload timed out. Try again on a better connection.', 'अपलोड में बहुत देर लगी। बेहतर नेटवर्क पर दोबारा कोशिश करें।')) : x;
  } finally { clearTimeout(timer); }
}

/* ---------- Small UI helpers (the dialog must never be replaced by toast() while a form is open) ---------- */
export function msg(text, bad = true) {
  const el = document.getElementById('pe');
  if (el) { el.textContent = text; el.className = bad ? 'no' : 'mut'; }
  return false;
}
const busyUi = on => { const b = document.getElementById('pay-go') || document.getElementById('jb'); if (b) b.disabled = on; };
document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.type !== 'file' || !t.dataset.prev) return;
  const img = document.getElementById(t.dataset.prev), f = t.files?.[0];
  if (!img) return;
  if (f && /^image\//.test(f.type)) { img.src = URL.createObjectURL(f); img.hidden = false; img.onload = () => URL.revokeObjectURL(img.src); } else img.hidden = true;
});
const curAmt = () => P.fixed || +(document.getElementById('pa')?.value || 0);

/* ---------- Player: the payment box (used by tournament entry and wallet deposit) ---------- */
export function box(amt) {
  const on = enabled(), qr = okImg(P.cfg.qrUrl);
  P.fixed = amt; if (!on.includes(P.sel)) P.sel = on[0];
  return `<div id="pbx" style="border:1px solid #ffffff22;border-radius:12px;padding:12px;margin:10px 0">
  ${amt ? `<p>${L('Pay exactly', 'ठीक इतना भेजें')}: <b style="color:var(--gold);font-size:20px">${C.fmt(amt)}</b></p>` : ''}
  ${qr ? `<img src="${e(qr)}" alt="UPI QR" style="width:min(100%,220px);display:block;margin:8px auto;border-radius:10px;background:#fff">` : ''}
  <p class="mut">${L('UPI ID', 'UPI ID')}: <b>${e(upiId())}</b> <button type="button" class="s" data-act="payCopy" style="padding:4px 10px">${L('Copy', 'कॉपी')}</button></p>
  <div class="row">${on.map(k => `<button type="button" class="${k === P.sel ? 'c' : 's'}" data-act="payMethod" data-id="${k}">${ico(k)}${METHODS[k].name}</button>`).join('')}</div>
  <button type="button" class="s" data-act="payOpen" style="margin-top:6px">📲 ${L('Open the selected app to pay', 'चुना हुआ ऐप खोलकर पेमेंट करें')}</button>
  <p class="mut" style="margin-top:8px">${L('After paying, enter the transaction ID and attach the screenshot.', 'पेमेंट के बाद ट्रांज़ैक्शन ID डालें और स्क्रीनशॉट जोड़ें।')}</p>
  <input id="pu" maxlength="30" autocomplete="off" placeholder="${L('UTR / Transaction ID', 'UTR / ट्रांज़ैक्शन ID')}">
  <input id="ps" type="file" accept="image/png,image/jpeg,image/webp" data-prev="pp">
  <img id="pp" alt="" hidden style="max-width:100%;max-height:180px;border-radius:8px;margin-top:6px">
  <p id="pe" class="no" role="alert"></p></div>`;
}
actions.payMethod = id => {
  if (!METHODS[id]) return;
  P.sel = id;
  document.querySelectorAll('#pbx [data-act="payMethod"]').forEach(b => { b.className = b.dataset.id === id ? 'c' : 's'; });
};
actions.payCopy = async (_, btn) => {
  try { await navigator.clipboard.writeText(upiId()); const t = btn.textContent; btn.textContent = '✅'; setTimeout(() => { btn.textContent = t; }, 1500); }
  catch (_x) { msg(L('Copy failed. Select the UPI ID and copy it by hand.', 'कॉपी नहीं हुआ। UPI ID चुनकर हाथ से कॉपी करें।')); }
};
actions.payOpen = () => {
  const amt = curAmt();
  if (!(amt > 0)) return msg(L('Enter the amount first.', 'पहले राशि डालें।'));
  const q = { pa: upiId(), pn: P.cfg.name || 'Infinity Esports', am: String(amt), cu: 'INR', tn: 'Infinity Esports' };
  location.href = `${METHODS[P.sel].scheme}?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
};

// Validates the form, uploads the screenshot, then writes everything in ONE batch:
//   payUtr/{TXNID}  (a lock: the same transaction ID can never be submitted twice, enforced by the rules)
//   payments/{id}   (the payment record, status "pending")
//   + whatever `write(batch, utr)` adds (the tournament registration).
export async function submit({ kind, amt, tid = '', title = '', pre, write }) {
  if (P.busy) return false;
  if (!C.user || !C.prof) return msg(L('Please log in first.', 'पहले लॉगिन करें।'));
  if (!navigator.onLine) return msg(L('You are offline. Connect to the internet and try again.', 'आप ऑफ़लाइन हैं। इंटरनेट जोड़कर दोबारा कोशिश करें।'));
  const utr = (document.getElementById('pu')?.value || '').trim().toUpperCase(), file = document.getElementById('ps')?.files?.[0];
  if (!Number.isInteger(amt) || amt < 1 || amt > 50000) return msg(L('Amount must be a whole number between ₹1 and ₹50,000.', 'राशि ₹1 से ₹50,000 के बीच पूरी संख्या में हो।'));
  if (!/^[A-Z0-9]{8,30}$/.test(utr)) return msg(L('Enter a valid transaction ID (8 to 30 letters/numbers, no spaces).', 'सही ट्रांज़ैक्शन ID डालें (8 से 30 अक्षर/अंक, बिना स्पेस)।'));
  if (!file) return msg(L('Attach the payment screenshot.', 'पेमेंट का स्क्रीनशॉट जोड़ें।'));
  if (kind === 'registration' && P.mine.some(p => p.status === 'pending' && p.kind === kind && p.tid === tid)) return msg(L('You already have a pending payment for this tournament.', 'इस टूर्नामेंट का पेमेंट पहले से जाँच में है।'));
  P.busy = true; busyUi(true);
  try {
    if (pre) { const err = await pre(); if (err) return msg(err); }
    msg(L('Uploading the screenshot…', 'स्क्रीनशॉट अपलोड हो रहा है…'), false);
    const shotUrl = await uploadImage(file);
    const b = writeBatch(C.db), pr = doc(collection(C.db, 'payments'));
    b.set(doc(C.db, 'payUtr', utr), { uid: C.user.uid, at: serverTimestamp() });
    b.set(pr, {
      uid: C.user.uid, ign: String(C.prof.ign || '').slice(0, 40), kind, amt, method: P.sel, utr, shotUrl, status: 'pending', at: serverTimestamp(),
      ...(kind === 'registration' ? { tid, title: String(title).slice(0, 80), regId: `${tid}_${C.user.uid}` } : {})
    });
    if (write) write(b, utr);
    await b.commit();
    return true;
  } catch (x) {
    return msg(x.code === 'permission-denied'
      ? L('Not accepted. This transaction ID may already be used, or registration is closed, full or already submitted.', 'स्वीकार नहीं हुआ। यह ट्रांज़ैक्शन ID पहले इस्तेमाल हो चुकी होगी, या रजिस्ट्रेशन बंद/भरी हुई/पहले से जमा है।')
      : x.message);
  } finally { P.busy = false; busyUi(false); }
}

// Wallet deposit dialog.
actions.payDeposit = () => {
  if (!C.user) return C.needLogin('wallet');
  if (!C.prof) return;
  C.dlg.innerHTML = `<h3>⬇️ ${L('Add money to wallet', 'वॉलेट में पैसे जोड़ें')}</h3>
  <input id="pa" type="number" inputmode="numeric" min="10" max="50000" placeholder="${L('Amount (₹10 - ₹50,000)', 'राशि (₹10 - ₹50,000)')}">
  ${box(0)}
  <div class="row"><button id="pay-go" data-act="payDepositGo">${L('Submit payment', 'पेमेंट जमा करें')}</button><button class="s" data-act="close">${L('Cancel', 'रद्द करें')}</button></div>`;
  if (!C.dlg.open) C.dlg.showModal();
};
actions.payDepositGo = async () => {
  const amt = +document.getElementById('pa').value;
  if (!(Number.isInteger(amt) && amt >= 10 && amt <= 50000)) return msg(L('Amount must be a whole number between ₹10 and ₹50,000.', 'राशि ₹10 से ₹50,000 के बीच पूरी संख्या में रखें।'));
  if (await submit({ kind: 'deposit', amt })) { C.dlg.close(); toast(L('Payment sent! The admin will verify it and add the money.', 'पेमेंट भेज दिया! एडमिन जाँचकर पैसे जोड़ देगा।')); }
};

// "My payments" card shown on the wallet page.
export function myPayments() {
  if (!P.mine.length) return '';
  return `<div class="card"><h3>🧾 ${L('My payments', 'मेरे पेमेंट')}</h3>${P.mine.slice(0, 15).map(p => `<div class="row" style="justify-content:space-between;border-top:1px solid #ffffff14;padding:8px 0"><span>${kindLabel(p)}<br><span class="mut">${e(METHODS[p.method]?.name || '')} • ${e(p.utr)} • ${p.at ? when(secs(p.at)) : '...'}</span>${p.status === 'rejected' && p.reason ? `<br><span class="no">${e(p.reason)}</span>` : ''}</span><span style="text-align:right"><b>${C.fmt(p.amt)}</b><br><span class="${cls(p.status)}">${e(C.S(p.status))}</span></span></div>`).join('')}</div>`;
}

/* ---------- Admin: Payment Manager ---------- */
export function paymentManager() {
  const pend = P.all.filter(p => p.status === 'pending'), done = P.all.filter(p => p.status !== 'pending').slice(0, 15), qr = okImg(P.cfg.qrUrl);
  const feeNow = tid => C.tours.find(t => t.id === tid)?.fee;
  const shot = p => (okImg(p.shotUrl) ? `<a href="${e(p.shotUrl)}" target="_blank" rel="noopener noreferrer"><img src="${e(thumb(p.shotUrl))}" alt="payment screenshot" loading="lazy" style="max-width:120px;max-height:120px;border-radius:8px;margin-top:6px"></a>` : '');
  const head = p => `<b>${kindLabel(p)} ${C.fmt(p.amt)}</b> • ${e(p.ign)} • ${e(METHODS[p.method]?.name || '')}<br>${L('Txn ID', 'ट्रांज़ैक्शन ID')}: <b>${e(p.utr)}</b> • ${p.at ? when(secs(p.at)) : '...'}`;
  return `<div class="card"><h3>💳 ${L('Payment Manager', 'पेमेंट मैनेजर')} (${pend.length})</h3>
  <div class="row between"><span class="mut grow">UPI: <b>${e(upiId())}</b> • ${enabled().map(k => METHODS[k].name).join(', ')}<br>${qr ? `✅ ${L('QR uploaded', 'QR अपलोड है')}` : `⚠️ ${L('No QR uploaded', 'QR अपलोड नहीं है')}`}</span><button class="s" data-act="payCfg">⚙️ ${L('UPI & QR settings', 'UPI और QR सेटिंग')}</button></div>
  ${qr ? `<img src="${e(qr)}" alt="QR" style="max-width:140px;border-radius:8px;margin:6px 0;background:#fff">` : ''}
  <details><summary>🎟️ ${L('Entry fees', 'एंट्री फ़ीस')}</summary>${C.tours.map(t => `<div class="row between line" style="padding:6px 0"><span class="mut grow">${e(t.title)} • <b>${+t.fee > 0 ? C.fmt(t.fee) : L('Free', 'फ्री')}</b></span><button class="s" data-act="payFee" data-id="${e(t.id)}">${L('Set fee', 'फ़ीस बदलें')}</button></div>`).join('') || `<p class="mut">${L('No tournaments yet.', 'अभी कोई टूर्नामेंट नहीं।')}</p>`}</details>
  ${pend.map(p => `<div class="mut" style="border-top:1px solid #ffffff14;padding:8px 0">${head(p)}${p.kind === 'registration' && +feeNow(p.tid) !== p.amt ? `<br><span class="no">⚠️ ${L('Entry fee is now', 'एंट्री फ़ीस अब')} ${C.fmt(feeNow(p.tid))}</span>` : ''}<br>${shot(p)}<div class="row"><button data-act="payOk" data-id="${e(p.id)}">${L('Approve', 'अप्रूव')}</button><button class="d" data-act="payNo" data-id="${e(p.id)}">${L('Reject', 'रिजेक्ट')}</button></div></div>`).join('') || `<p class="mut">${L('No pending payments.', 'कोई पेमेंट लंबित नहीं।')}</p>`}
  ${done.length ? `<details><summary>${L('Recent decisions', 'हाल के फ़ैसले')}</summary>${done.map(p => `<div class="mut" style="border-top:1px solid #ffffff14;padding:8px 0">${head(p)} • <span class="${cls(p.status)}">${e(C.S(p.status))}</span>${p.reason ? ` • ${e(p.reason)}` : ''}<br>${shot(p)}</div>`).join('')}</details>` : ''}</div>`;
}

actions.payFee = async id => {
  const t = C.tours.find(x => x.id === id);
  if (!t || !online()) return;
  const v = prompt(L('Entry fee in ₹ (0 = free entry)', 'एंट्री फ़ीस ₹ में (0 = फ्री एंट्री)'), String(+t.fee || 0));
  if (v === null) return;
  const n = Number(v.trim());
  if (v.trim() === '' || !Number.isInteger(n) || n < 0 || n > 50000) return toast(L('Enter a whole number from 0 to 50,000.', '0 से 50,000 के बीच पूरी संख्या डालें।'));
  try { await updateDoc(doc(C.db, 'tournaments', id), { fee: n }); toast(L('Entry fee saved ✅', 'एंट्री फ़ीस सेव हो गई ✅')); } catch (x) { toast(x.message); }
};

// Settings dialog: UPI ID, payee name, enabled apps, QR upload / change / delete.
actions.payCfg = () => {
  if (!C.isAdmin()) return;
  const qr = okImg(P.cfg.qrUrl);
  C.dlg.innerHTML = `<h3>⚙️ ${L('UPI & QR settings', 'UPI और QR सेटिंग')}</h3>
  <label class="mut">UPI ID</label><input id="cu" maxlength="60" value="${e(upiId())}" placeholder="name@bank">
  <label class="mut">${L('Payee name (shown in the UPI app)', 'पाने वाले का नाम (UPI ऐप में दिखेगा)')}</label><input id="cn" maxlength="40" value="${e(P.cfg.name || '')}" placeholder="Infinity Esports">
  <p class="mut">${L('Payment options for players:', 'प्लेयर के लिए पेमेंट विकल्प:')}</p>
  ${KEYS.map(k => `<label class="row" style="gap:8px"><input type="checkbox" id="cm_${k}" style="width:auto" ${P.cfg.methods?.[k] !== false ? 'checked' : ''}> ${ico(k)}${METHODS[k].name}</label>`).join('')}
  <p class="mut" style="margin-top:8px">${L('UPI QR (upload a new image to change it)', 'UPI QR (बदलने के लिए नई इमेज अपलोड करें)')}</p>
  <img id="cq" alt="QR" ${qr ? `src="${e(qr)}"` : 'hidden'} style="max-width:200px;display:block;margin:6px 0;border-radius:8px;background:#fff">
  <input id="cf" type="file" accept="image/png,image/jpeg,image/webp" data-prev="cq">
  <p id="pe" class="no" role="alert"></p>
  <div class="row"><button id="pay-go" data-act="payCfgSave">${L('Save', 'सेव करें')}</button>${qr ? `<button class="d" data-act="payQrDel">${L('Delete QR', 'QR हटाएँ')}</button>` : ''}<button class="s" data-act="close">${L('Close', 'बंद करें')}</button></div>`;
  if (!C.dlg.open) C.dlg.showModal();
};
actions.payCfgSave = async () => {
  if (!C.isAdmin() || P.busy) return;
  const upi = document.getElementById('cu').value.trim(), name = document.getElementById('cn').value.trim(), file = document.getElementById('cf').files?.[0];
  const methods = Object.fromEntries(KEYS.map(k => [k, document.getElementById(`cm_${k}`).checked]));
  if (!/^[\w.\-]{2,}@[A-Za-z0-9.\-]{2,}$/.test(upi)) return msg(L('Enter a valid UPI ID (name@bank).', 'सही UPI ID डालें (name@bank)।'));
  if (!KEYS.some(k => methods[k])) return msg(L('Keep at least one payment option on.', 'कम से कम एक पेमेंट विकल्प चालू रखें।'));
  if (!navigator.onLine) return msg(L('You are offline.', 'आप ऑफ़लाइन हैं।'));
  P.busy = true; busyUi(true);
  try {
    const data = { upi, name, methods, updatedAt: Date.now() };
    if (file) { msg(L('Uploading the QR…', 'QR अपलोड हो रहा है…'), false); data.qrUrl = await uploadImage(file, true); }
    await setDoc(doc(C.db, 'settings', 'payment'), data, { merge: true });
    C.dlg.close(); toast(L('Payment settings saved ✅', 'पेमेंट सेटिंग सेव हो गई ✅'));
  } catch (x) { msg(x.message); } finally { P.busy = false; busyUi(false); }
};
actions.payQrDel = async () => {
  if (!C.isAdmin() || !confirm(L('Delete the QR? Players will no longer see it.', 'QR हटाएँ? प्लेयर को यह दिखना बंद हो जाएगा।'))) return;
  try { await setDoc(doc(C.db, 'settings', 'payment'), { qrUrl: '', updatedAt: Date.now() }, { merge: true }); C.dlg.close(); toast(L('QR deleted ✅', 'QR हट गया ✅')); } catch (x) { msg(x.message); }
};

// The same transaction ID must never be credited twice, whichever old or new flow it came through.
async function alreadyApproved(p) {
  const hit = async (name, extra = []) => (await getDocs(query(collection(C.db, name), where('utr', '==', p.utr), where('status', '==', 'approved'), limit(3)))).docs.some(d => !extra.includes(d.id));
  return (await hit('payments', [p.id])) || (await hit('txns')) || (await hit('regs', [p.regId || '']));
}

async function decide(id, ok, reason = '') {
  const p = P.all.find(x => x.id === id);
  if (!p || !C.isAdmin() || busyIds.has(id) || !online()) return;
  busyIds.add(id);
  try {
    if (ok && await alreadyApproved(p)) return toast(L('This transaction ID is already approved for another payment.', 'यह ट्रांज़ैक्शन ID पहले ही दूसरे पेमेंट में अप्रूव हो चुकी है।'));
    if (p.kind === 'registration') {
      // The existing registration approval (slots, referral bonus, notification) does the work; sync() then closes this payment.
      P.reason = reason;
      const res = await window.rv(p.regId, p.tid, ok ? 1 : 0);
      if (res === 'ok') return;
      P.reason = '';
      if (res !== 'done' && res !== 'noreg') return; // full, busy or offline: nothing was decided
      // Registration is no longer pending (cancelled, or already decided elsewhere) or missing: close the payment so it does not hang forever.
      const rs = await getDoc(doc(C.db, 'regs', p.regId)), rst = rs.exists() ? rs.data().status : 'missing';
      if (rst === 'approved') { await updateDoc(doc(C.db, 'payments', id), { status: 'approved', doneAt: serverTimestamp(), by: C.user.uid }); return toast(L('The registration was already approved. The payment is now marked approved.', 'रजिस्ट्रेशन पहले ही अप्रूव थी। पेमेंट अब अप्रूव्ड मार्क हो गया।')); }
      await updateDoc(doc(C.db, 'payments', id), { status: 'rejected', doneAt: serverTimestamp(), by: C.user.uid, reason: `Registration ${rst}. Refund manually if needed.` });
      return toast(L('The registration is not pending any more. The payment was marked rejected. Refund the player by hand if needed.', 'रजिस्ट्रेशन अब लंबित नहीं है। पेमेंट रिजेक्ट कर दिया गया। ज़रूरत हो तो प्लेयर को हाथ से रिफ़ंड करें।'));
    }
    const res = await runTransaction(C.db, async tx => {
      const pr = doc(C.db, 'payments', id), ps = await tx.get(pr);
      if (!ps.exists() || ps.data().status !== 'pending') return 'done';
      const d = ps.data(), ur = doc(C.db, 'users', d.uid);
      if (ok) {
        const us = await tx.get(ur);
        if (!us.exists() || d.kind !== 'deposit' || !(d.amt > 0)) return 'bad';
        tx.update(ur, { wallet: increment(d.amt) });
        tx.set(doc(collection(C.db, 'txns')), { uid: d.uid, ign: d.ign || '', type: 'deposit', amt: d.amt, status: 'approved', utr: d.utr, note: 'upi payment', payId: id, at: serverTimestamp() });
      }
      tx.update(pr, { status: ok ? 'approved' : 'rejected', doneAt: serverTimestamp(), by: C.user.uid, ...(!ok && reason ? { reason } : {}) });
      tx.set(doc(collection(C.db, 'notifs')), { uid: d.uid, at: Date.now(), k: 'txn', type: 'deposit', amt: d.amt, st: ok ? 'approved' : 'rejected' });
      return 'ok';
    });
    if (res === 'done') toast(L('This payment was already processed.', 'यह पेमेंट पहले ही प्रोसेस हो चुका है।'));
    else if (res === 'bad') toast(L('This payment is invalid.', 'यह पेमेंट सही नहीं है।'));
    else if (ok) toast(L('Approved. The money was added to the wallet ✅', 'अप्रूव हो गया। पैसे वॉलेट में जुड़ गए ✅'));
  } catch (x) { toast(x.message); } finally { busyIds.delete(id); }
}
const busyIds = new Set();
actions.payOk = id => {
  const p = P.all.find(x => x.id === id);
  if (p && confirm(L(`Approve ${C.fmt(p.amt)} from ${p.ign}? Check the screenshot and the transaction ID in your UPI app first.`, `${p.ign} का ${C.fmt(p.amt)} अप्रूव करें? पहले अपने UPI ऐप में स्क्रीनशॉट और ट्रांज़ैक्शन ID जाँच लें।`))) decide(id, true);
};
actions.payNo = id => {
  const r = prompt(L('Reason for rejecting (optional, the player will see it)', 'रिजेक्ट करने का कारण (वैकल्पिक, प्लेयर को दिखेगा)'), '');
  if (r !== null) decide(id, false, r.trim().slice(0, 120));
};

// Called by the existing registration approval (index.html `rv`) so a payment never stays "pending" after its registration is decided.
export async function sync(regId, st) {
  const reason = P.reason; P.reason = '';
  try {
    const q = await getDocs(query(collection(C.db, 'payments'), where('regId', '==', regId), where('status', '==', 'pending')));
    await Promise.all(q.docs.map(d => updateDoc(d.ref, { status: st, doneAt: serverTimestamp(), by: C.user.uid, ...(st === 'rejected' && reason ? { reason } : {}) })));
  } catch (_x) { /* the registration itself is already decided; the admin can still see the payment */ }
}
