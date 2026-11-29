// Admin: analytics dashboard, announcements, FAQ editor and support inbox.
import { signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, getDoc, getDocFromServer, getDocs, addDoc, updateDoc, deleteDoc, collection, onSnapshot, query, where, getCountFromServer, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, put, toast, online, when, secs, safeUrl } from './core.js';
import { S, reasonText } from './social.js';

const A = { contacts: [], reports: [], testi: [], data: null, busy: false, error: '' };
export function watchAdmin(isAdmin, unsubs) {
  Object.assign(A, { contacts: [], reports: [], testi: [], data: null, error: '' });
  if (!isAdmin) return;
  const watch = (name, key) => unsubs.push(onSnapshot(collection(C.db, name), q => { A[key] = q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => secs(b.at) - secs(a.at)); C.render(); }, () => {}));
  watch('contacts', 'contacts'); watch('reports', 'reports'); watch('testimonials', 'testi');
}

/* ---------- Analytics ---------- */
const dayId = back => {
  const d = new Date(); d.setDate(d.getDate() - back);
  return { id: `d_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) };
};
const sum = (list, f) => list.reduce((n, x) => n + (Number(f(x)) || 0), 0);
export function money(regs, tours, txns, redeems) {
  const fees = sum(regs.filter(r => r.status === 'approved'), r => r.fee ?? tours.find(t => t.id === r.tid)?.fee);
  const of = type => sum(txns.filter(x => x.type === type), x => x.amt);
  const prizes = of('prize'), bonuses = of('bonus'), redeemed = sum(redeems, x => x.amt);
  return { fees, prizes, bonuses, redeemed, deposits: of('deposit'), withdrawals: of('withdraw'), net: fees - prizes - bonuses - redeemed };
}
async function loadAnalytics() {
  if (A.busy) return;
  A.busy = true; A.error = '';
  try {
    const count = name => getCountFromServer(collection(C.db, name)).then(s => s.data().count);
    const days = [6, 5, 4, 3, 2, 1, 0].map(dayId);
    const [users, teams, scores, regs, txns, redeems, site, ...daily] = await Promise.all([
      count('users'), count('teams'), count('scores'), getDocs(collection(C.db, 'regs')),
      getDocs(query(collection(C.db, 'txns'), where('status', '==', 'approved'))), getDocs(collection(C.db, 'redeems')),
      getDoc(doc(C.db, 'stats', 'site')), ...days.map(d => getDoc(doc(C.db, 'stats', d.id)))]);
    const data = q => q.docs.map(d => d.data()), regList = data(regs);
    A.data = {
      users, teams, scores, regs: regList.length, approved: regList.filter(r => r.status === 'approved').length,
      money: money(regList, C.tours, data(txns), data(redeems)), visits: site.exists() ? site.data().visits : 0,
      daily: days.map((d, i) => ({ label: d.label, n: daily[i].exists() ? daily[i].data().visits : 0 })), at: Date.now()
    };
  } catch (x) { A.error = x.message; }
  A.busy = false; C.render();
}
actions.reloadStats = () => { A.data = null; A.error = ''; C.render(); };
const tile = (label, value) => `<div class="card tile"><span class="mut">${label}</span><b>${value}</b></div>`;
export function analyticsPage() {
  if (!C.isAdmin()) return put(`<div class="card no">${L('Admins only.', 'सिर्फ़ एडमिन के लिए।')}</div>`);
  if (!A.data && !A.error) loadAnalytics();
  const d = A.data, title = `<h2>📊 ${L('Analytics', 'एनालिटिक्स')}</h2>`;
  if (!d) return put(title + (A.error ? `<div class="card no">${e(A.error)}<br><button data-act="reloadStats">${L('Retry', 'दोबारा')}</button></div>` : '<div class="sk"></div>'));
  const m = d.money, max = Math.max(1, ...d.daily.map(x => x.n)), done = C.tours.filter(t => t.done).length;
  put(`${title}<p class="mut">${L('Updated', 'अपडेट')}: ${when(d.at)} <button class="s" data-act="reloadStats">↻</button></p>
  <div class="tiles">${tile(L('Users', 'यूज़र'), d.users)}${tile(L('Teams', 'टीमें'), d.teams)}${tile(L('Tournaments', 'टूर्नामेंट'), C.tours.length)}${tile(L('Completed', 'पूरे हुए'), done)}${tile(L('Registrations', 'रजिस्ट्रेशन'), d.regs)}${tile(L('Approved', 'अप्रूव्ड'), d.approved)}${tile(L('Player match records', 'प्लेयर मैच रिकॉर्ड'), d.scores)}${tile(L('Total visits', 'कुल विज़िट'), d.visits)}</div>
  <div class="card"><h3>💰 ${L('Earnings', 'कमाई')}</h3><div class="tiles">${tile(L('Entry fees', 'एंट्री फ़ीस'), C.fmt(m.fees))}${tile(L('Prizes paid', 'दिए गए इनाम'), C.fmt(m.prizes))}${tile(L('Bonus credits', 'बोनस क्रेडिट'), C.fmt(m.bonuses))}${tile(L('Redeem codes', 'रिडीम कोड'), C.fmt(m.redeemed))}${tile(L('Net', 'शुद्ध'), `<span class="${m.net < 0 ? 'no' : 'ok'}">${C.fmt(m.net)}</span>`)}${tile(L('Deposits', 'डिपॉज़िट'), C.fmt(m.deposits))}${tile(L('Withdrawals', 'निकासी'), C.fmt(m.withdrawals))}</div>
  <p class="mut">${L('Net = entry fees − prizes − bonus credits − redeem codes. Deposits and withdrawals are wallet movement, not earnings.', 'शुद्ध = एंट्री फ़ीस − इनाम − बोनस क्रेडिट − रिडीम कोड। डिपॉज़िट और निकासी वॉलेट लेन-देन हैं, कमाई नहीं।')}</p></div>
  <div class="card"><h3>👁 ${L('Visits, last 7 days', 'पिछले 7 दिन की विज़िट')}</h3>${d.daily.map(x => `<div class="hbar"><span class="mut">${x.label}</span><div><i style="width:${x.n / max * 100}%"></i></div><b>${x.n}</b></div>`).join('')}<p class="mut">${L('Counted once per browser per day. Treat it as an estimate.', 'हर ब्राउज़र की रोज़ एक गिनती। इसे अनुमान मानें।')}</p></div>`);
}

/* ---------- Panels added to the existing admin page ---------- */
const val = id => document.getElementById(id).value.trim();
const clear = ids => ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
async function save(job, ids = []) {
  if (!online()) return;
  try { await job(); clear(ids); toast(L('Saved ✅', 'सेव हो गया ✅')); } catch (x) { toast(x.message); }
}
actions.addAnn = () => {
  if (!val('an')) return toast(L('Enter a title.', 'शीर्षक लिखें।'));
  save(() => addDoc(collection(C.db, 'announcements'), { title: val('an'), body: val('ab'), title_hi: val('anh'), body_hi: val('abh'), at: Date.now() }), ['an', 'ab', 'anh', 'abh']);
};
actions.addFaq = () => {
  if (!val('fq') || !val('fa')) return toast(L('Enter a question and an answer.', 'सवाल और जवाब लिखें।'));
  save(() => addDoc(collection(C.db, 'faqs'), { q: val('fq'), a: val('fa'), q_hi: val('fqh'), a_hi: val('fah'), at: Date.now() }), ['fq', 'fa', 'fqh', 'fah']);
};
const COLLECTIONS = ['announcements', 'faqs', 'contacts', 'reports', 'testimonials'];
actions.adminDel = key => {
  const [col, id] = key.split('/');
  if (COLLECTIONS.includes(col) && confirm(L('Delete this?', 'इसे हटाएँ?'))) save(() => deleteDoc(doc(C.db, col, id)));
};
actions.resolve = key => { const [col, id] = key.split('/'); if (COLLECTIONS.includes(col)) save(() => updateDoc(doc(C.db, col, id), { status: 'resolved', resolvedAt: serverTimestamp() })); };
actions.approveTesti = id => save(() => updateDoc(doc(C.db, 'testimonials', id), { approved: true }));

const row = (text, col, id, extra = '') => `<div class="row between line"><span class="mut grow">${text}</span><span class="row">${extra}<button class="d" data-act="adminDel" data-id="${col}/${e(id)}" aria-label="delete">X</button></span></div>`;
const resolveBtn = (col, x) => (x.status === 'open' ? `<button data-act="resolve" data-id="${col}/${e(x.id)}">✓ ${L('Resolve', 'हल करें')}</button>` : `<span class="ok">${C.S(x.status)}</span>`);
export function adminPanels() {
  const open = list => list.filter(x => x.status === 'open').length, none = `<p class="mut">${L('Nothing yet.', 'अभी कुछ नहीं।')}</p>`;
  return `<div class="card"><h3>📢 ${L('Announcement', 'घोषणा')}</h3><input id="an" maxlength="100" placeholder="Title (English)"><textarea id="ab" rows="2" maxlength="500" placeholder="Message (English)"></textarea><input id="anh" maxlength="100" placeholder="शीर्षक (हिंदी, वैकल्पिक)"><textarea id="abh" rows="2" maxlength="500" placeholder="संदेश (हिंदी, वैकल्पिक)"></textarea><button data-act="addAnn">${L('Send', 'भेजें')}</button>
  ${S.ann.map(a => row(e(a.title), 'announcements', a.id)).join('')}</div>
  <details class="card"><summary>❓ ${L('FAQ editor', 'FAQ एडिटर')} (${S.faqs.length})</summary><p class="mut">${L('Once you add one FAQ, your list replaces the built-in questions.', 'एक भी FAQ जोड़ने पर आपकी सूची पहले से बने सवालों की जगह लेगी।')}</p><input id="fq" placeholder="Question (English)"><textarea id="fa" rows="2" placeholder="Answer (English)"></textarea><input id="fqh" placeholder="सवाल (हिंदी)"><textarea id="fah" rows="2" placeholder="जवाब (हिंदी)"></textarea><button data-act="addFaq">${L('Add', 'जोड़ें')}</button>${S.faqs.map(f => row(e(f.q), 'faqs', f.id)).join('')}</details>
  <div class="card"><h3>🚩 ${L('Player reports', 'प्लेयर रिपोर्ट')} (${open(A.reports)})</h3>${A.reports.map(r => row(`<b>${e(r.target)}</b> • ${e(reasonText(r.reason))} • ${L('by', 'भेजने वाला')} ${e(r.ign)}<br>${e(r.details)} ${safeUrl(r.proof) ? `<a href="${e(r.proof)}" target="_blank" rel="noopener noreferrer">${L('Proof', 'प्रूफ़')}</a>` : ''}`, 'reports', r.id, resolveBtn('reports', r))).join('') || none}</div>
  <div class="card"><h3>✉️ ${L('Contact messages', 'संपर्क संदेश')} (${open(A.contacts)})</h3>${A.contacts.map(c => row(`<b>${e(c.name)}</b> • <a href="mailto:${e(encodeURIComponent(c.email).replace('%40', '@'))}">${e(c.email)}</a><br>${e(c.msg)}`, 'contacts', c.id, resolveBtn('contacts', c))).join('') || none}</div>
  <div class="card"><h3>💬 ${L('Testimonials', 'टेस्टिमोनियल')} (${A.testi.filter(t => !t.approved).length})</h3>${A.testi.map(t => row(`<b>${e(t.ign)}</b> ${'★'.repeat(t.rating)}<br>${e(t.text)}`, 'testimonials', t.id, t.approved ? '✅' : `<button data-act="approveTesti" data-id="${e(t.id)}">${L('Approve', 'अप्रूव')}</button>`)).join('') || none}</div>`;
}

/* ---------- Admin Login (separate from the normal user login) ---------- */
// Signs in with Firebase Auth, then requires users/{uid}.role === 'admin' (read from the server).
// Any other account is signed out again. Firestore rules remain the real protection for admin data.
const AL = { busy: false };
const sleep = ms => new Promise(r => setTimeout(r, ms));
export function adminLoginPage() {
  if (C.user && C.isAdmin()) { location.hash = 'admin'; return; }
  put(`<div class="card" style="max-width:380px;margin:30px auto">
  <div class="row"><button class="s" data-act="goUserLogin">👤 ${L('User Login', 'यूज़र लॉगिन')}</button><button class="c" data-act="noop">🛡️ ${L('Admin Login', 'एडमिन लॉगिन')}</button></div>
  <h2 style="margin-top:12px">🛡️ ${L('Admin Login', 'एडमिन लॉगिन')}</h2>
  <input id="aem" type="email" autocomplete="username" placeholder="${L('Admin email', 'एडमिन ईमेल')}"><input id="apw" type="password" autocomplete="current-password" placeholder="${L('Password', 'पासवर्ड')}">
  <button data-act="adminSignIn">${L('Login as Admin', 'एडमिन के रूप में लॉगिन')}</button>
  <p class="mut" style="margin-top:10px">${L('Only accounts approved as admin can enter.', 'सिर्फ़ एडमिन अकाउंट ही अंदर जा सकते हैं।')}</p></div>`);
}
actions.noop = () => {};
actions.goUserLogin = () => { location.hash = 'login'; };
actions.adminSignIn = async () => {
  if (AL.busy || !online()) return;
  const email = val('aem'), pw = document.getElementById('apw').value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast(L('Please enter a valid email address.', 'कृपया सही ईमेल पता डालें।'));
  if (pw.length < 6) return toast(L('Password must be at least 6 characters.', 'पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।'));
  AL.busy = true;
  try {
    const cred = await signInWithEmailAndPassword(C.auth, email, pw);
    let ok = false;
    try { const s = await getDocFromServer(doc(C.db, 'users', cred.user.uid)); ok = s.exists() && s.data().role === 'admin'; } catch (_) { /* treated as not admin */ }
    if (!ok) { await signOut(C.auth); toast(L('This account does not have admin access.', 'इस अकाउंट के पास एडमिन एक्सेस नहीं है।')); return; }
    for (let i = 0; i < 40 && !C.isAdmin(); i++) await sleep(100); // wait for the profile listener in index.html
    clear(['aem', 'apw']);
    location.hash = 'admin';
  } catch (x) {
    const bad = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials'];
    toast(bad.includes(x.code) ? L('Wrong email or password.', 'ईमेल या पासवर्ड गलत है।') : x.code === 'auth/too-many-requests' ? L('Too many attempts. Try again later.', 'बहुत ज़्यादा कोशिशें। बाद में दोबारा करें।') : x.message);
  } finally { AL.busy = false; }
};
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.target.id === 'aem' || ev.target.id === 'apw')) actions.adminSignIn(); });
