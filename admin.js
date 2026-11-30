// Admin: analytics dashboard, announcements, FAQ editor and support inbox.
import { signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, getDoc, getDocFromServer, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, onSnapshot, query, where, getCountFromServer, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, put, toast, online, when, secs, safeUrl, links } from './core.js';
import { S, reasonText } from './social.js';
import * as pm from './paymanager.js';

const A = { contacts: [], reports: [], testi: [], ann: [], data: null, busy: false, error: '' };
export function watchAdmin(isAdmin, unsubs) {
  Object.assign(A, { contacts: [], reports: [], testi: [], ann: [], data: null, error: '' });
  if (!isAdmin) return;
  const watch = (name, key) => unsubs.push(onSnapshot(collection(C.db, name), q => { A[key] = q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => secs(b.at) - secs(a.at)); C.render(); }, () => {}));
  watch('contacts', 'contacts'); watch('reports', 'reports'); watch('testimonials', 'testi'); watch('announcements', 'ann');
}

/* ---------- Analytics ---------- */
const dayId = back => {
  const d = new Date(); d.setDate(d.getDate() - back);
  return { id: `d_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) };
};
const tstat = t => (t.done ? 'Completed' : t.start > Date.now() ? 'Upcoming' : 'Live');
const sum = (list, f) => list.reduce((n, x) => n + (Number(f(x)) || 0), 0);
export function money(regs, tours, txns, redeems) {
  const fees = sum(regs.filter(r => r.status === 'approved'), r => r.fee ?? tours.find(t => t.id === r.tid)?.fee);
  // A new-system withdrawal counts once it is PAID; an old-system one (no v) counted when approved.
  const done = x => x.type !== 'withdraw' || x.status === 'paid' || (x.status === 'approved' && !x.v);
  const of = type => sum(txns.filter(x => x.type === type && done(x)), x => x.amt);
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
      getDocs(query(collection(C.db, 'txns'), where('status', 'in', ['approved', 'paid']))), getDocs(collection(C.db, 'redeems')),
      getDoc(doc(C.db, 'stats', 'site')), ...days.map(d => getDoc(doc(C.db, 'stats', d.id)))]);
    const data = q => q.docs.map(d => d.data()), regList = data(regs);
    const tours = C.tours, counts = { Upcoming: 0, Live: 0, Completed: 0 };
    tours.forEach(t => { counts[tstat(t)]++; });
    const byTour = tours.map(t => {
      const rs = regList.filter(r => r.tid === t.id), ok = rs.filter(r => r.status === 'approved');
      return { title: t.title, st: tstat(t), slots: Number(t.slots) || 0, filled: Number(t.filled) || 0, approved: ok.length, pending: rs.filter(r => r.status === 'pending').length, fees: sum(ok, r => r.fee ?? t.fee) };
    }).slice(-15).reverse();
    const tour = { counts, slots: sum(tours, t => t.slots), filled: sum(tours, t => t.filled), byTour };
    A.data = {
      users, teams, scores, regs: regList.length, approved: regList.filter(r => r.status === 'approved').length, pending: regList.filter(r => r.status === 'pending').length, rejected: regList.filter(r => r.status === 'rejected').length, tour,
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
  <div class="card"><h3>🏆 ${L('Tournament statistics', 'टूर्नामेंट आँकड़े')}</h3><div class="tiles">${tile(L('Upcoming', 'आने वाले'), d.tour.counts.Upcoming)}${tile(L('Live', 'लाइव'), d.tour.counts.Live)}${tile(L('Completed', 'पूरे हुए'), d.tour.counts.Completed)}${tile(L('Slots filled', 'भरे स्लॉट'), `${d.tour.filled}/${d.tour.slots} (${d.tour.slots ? Math.round(d.tour.filled / d.tour.slots * 100) : 0}%)`)}${tile(L('Pending requests', 'लंबित रिक्वेस्ट'), d.pending)}${tile(L('Rejected', 'रिजेक्ट'), d.rejected)}</div>
  ${d.tour.byTour.map(t => `<div class="row between line"><span class="mut grow"><b>${e(t.title)}</b> • ${C.S(t.st)}</span><span class="mut">${t.filled}/${t.slots} • ✓ ${t.approved} • ⏳ ${t.pending} • ${C.fmt(t.fees)}</span></div>`).join('') || `<p class="mut">${L('No tournaments yet.', 'अभी कोई टूर्नामेंट नहीं।')}</p>`}
  <p class="mut">${L('Latest 15 tournaments. Fees count approved registrations only.', 'ताज़ा 15 टूर्नामेंट। फ़ीस में सिर्फ़ अप्रूव्ड रजिस्ट्रेशन गिने जाते हैं।')}</p></div>
  <div class="card"><h3>👁 ${L('Visits, last 7 days', 'पिछले 7 दिन की विज़िट')} (${d.daily.reduce((n, x) => n + x.n, 0)}) • ${L('Today', 'आज')}: ${d.daily[d.daily.length - 1].n}</h3>${d.daily.map(x => `<div class="hbar"><span class="mut">${x.label}</span><div><i style="width:${x.n / max * 100}%"></i></div><b>${x.n}</b></div>`).join('')}<p class="mut">${L('Counted once per browser per day. Treat it as an estimate.', 'हर ब्राउज़र की रोज़ एक गिनती। इसे अनुमान मानें।')}</p></div>`);
}

/* ---------- Panels added to the existing admin page ---------- */
const val = id => document.getElementById(id).value.trim();
const clear = ids => ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
async function save(job, ids = []) {
  if (!online()) return;
  try { await job(); clear(ids); toast(L('Saved ✅', 'सेव हो गया ✅')); } catch (x) { toast(x.message); }
}
actions.addFaq = () => {
  if (!val('fq') || !val('fa')) return toast(L('Enter a question and an answer.', 'सवाल और जवाब लिखें।'));
  save(() => addDoc(collection(C.db, 'faqs'), { q: val('fq'), a: val('fa'), q_hi: val('fqh'), a_hi: val('fah'), at: Date.now() }), ['fq', 'fa', 'fqh', 'fah']);
};
const COLLECTIONS = ['announcements', 'faqs', 'contacts', 'reports', 'testimonials'];
const DELETABLE = [...COLLECTIONS, 'posts'];
actions.adminDel = key => {
  const [col, id] = key.split('/');
  if (DELETABLE.includes(col) && confirm(L('Delete this?', 'इसे हटाएँ?'))) save(async () => { await deleteDoc(doc(C.db, col, id)); if (E.id === id) E.kind = ''; });
};
actions.resolve = key => { const [col, id] = key.split('/'); if (COLLECTIONS.includes(col)) save(() => updateDoc(doc(C.db, col, id), { status: 'resolved', resolvedAt: serverTimestamp() })); };
actions.approveTesti = id => save(() => updateDoc(doc(C.db, 'testimonials', id), { approved: true }));

const row = (text, col, id, extra = '') => `<div class="row between line"><span class="mut grow">${text}</span><span class="row">${extra}<button class="d" data-act="adminDel" data-id="${col}/${e(id)}" aria-label="delete">X</button></span></div>`;
const resolveBtn = (col, x) => (x.status === 'open' ? `<button data-act="resolve" data-id="${col}/${e(x.id)}">✓ ${L('Resolve', 'हल करें')}</button>` : `<span class="ok">${C.S(x.status)}</span>`);
export function adminPanels() {
  const open = list => list.filter(x => x.status === 'open').length, none = `<p class="mut">${L('Nothing yet.', 'अभी कुछ नहीं।')}</p>`;
  return `<details class="card"><summary>❓ ${L('FAQ editor', 'FAQ एडिटर')} (${S.faqs.length})</summary><p class="mut">${L('Once you add one FAQ, your list replaces the built-in questions.', 'एक भी FAQ जोड़ने पर आपकी सूची पहले से बने सवालों की जगह लेगी।')}</p><input id="fq" placeholder="Question (English)"><textarea id="fa" rows="2" placeholder="Answer (English)"></textarea><input id="fqh" placeholder="सवाल (हिंदी)"><textarea id="fah" rows="2" placeholder="जवाब (हिंदी)"></textarea><button data-act="addFaq">${L('Add', 'जोड़ें')}</button>${S.faqs.map(f => row(e(f.q), 'faqs', f.id)).join('')}</details>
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

/* ---------- Admin managers: Contact, Notifications, News & Events, Patch Notes, Gallery ---------- */
// Nothing here replaces data: edits use updateDoc/setDoc(merge) on the fields shown in the form, and a post/notification
// without a `published` field counts as published, so everything that exists today stays visible.
const PLATFORMS = {
  instagram: ['📸 Instagram', /(^|\.)instagram\.com$/],
  youtube: ['▶️ YouTube', /(^|\.)(youtube\.com|youtu\.be)$/],
  telegram: ['✈️ Telegram', /(^|\.)(t\.me|telegram\.me)$/],
  whatsapp: ['💬 WhatsApp', /(^|\.)(wa\.me|whatsapp\.com)$/]
};
const TYPE_NAME = { news: ['News', 'न्यूज़'], event: ['Event', 'इवेंट'], patch: ['Patch Notes', 'पैच नोट्स'], winner: ['Winner Gallery', 'विनर गैलरी'], match: ['Match Gallery', 'मैच गैलरी'], video: ['Video', 'वीडियो'], highlight: ['Highlight', 'हाइलाइट'] };
const GROUPS = {
  news: { title: ['📰 News & Events', '📰 न्यूज़ और इवेंट'], types: ['news', 'event'], fields: ['img', 'link'] },
  patch: { title: ['📝 Patch Notes', '📝 पैच नोट्स'], types: ['patch'], fields: ['img', 'link', 'version'] },
  gallery: { title: ['🖼️ Gallery Manager (Winner • Match • Video Highlights)', '🖼️ गैलरी मैनेजर (विनर • मैच • वीडियो हाइलाइट)'], types: ['winner', 'match', 'video', 'highlight'], fields: ['img', 'video', 'link'] }
};
const isLive = x => x.published !== false;
const E = { n: 0, kind: '', id: '', group: '', busy: false }; // inline add/edit form (E.n makes field ids unique per form)
const fid = k => `f${E.n}_${k}`;
const fval = k => { const el = document.getElementById(fid(k)); return el ? el.value.trim() : ''; };

export function contactManager() {
  return `<div class="card"><h3>📞 ${L('Contact Manager', 'कॉन्टैक्ट मैनेजर')}</h3><p class="mut">${L('Logos on the website open these links. Leave a box empty to keep the website\'s current link.', 'वेबसाइट के लोगो पर क्लिक करने से ये लिंक खुलेंगे। बॉक्स खाली छोड़ने पर वेबसाइट का मौजूदा लिंक ही चलेगा।')}</p>
  ${Object.entries(PLATFORMS).map(([k, [name]]) => `<label class="mut">${name}</label><input id="lk_${k}" maxlength="300" value="${e(links[k] || '')}" placeholder="https://...">`).join('')}
  <button data-act="saveLinks">${L('Save links', 'लिंक सेव करें')}</button></div>`;
}
actions.saveLinks = () => {
  const data = {};
  for (const [k, [name, host]] of Object.entries(PLATFORMS)) {
    const v = val('lk_' + k);
    if (v) {
      let u = null; try { u = new URL(v); } catch (_) { /* invalid */ }
      if (!u || u.protocol !== 'https:' || !host.test(u.hostname) || !safeUrl(v)) return toast(`${name}: ${L('enter a valid https:// link of this platform.', 'इस प्लेटफ़ॉर्म का सही https:// लिंक डालें।')}`);
    }
    data[k] = v;
  }
  save(() => setDoc(doc(C.db, 'settings', 'links'), { ...data, updatedAt: Date.now() }, { merge: true }));
};

const stateTag = x => (isLive(x) ? `<span class="ok">● ${L('Published', 'पब्लिश')}</span>` : `<span class="wt">● ${L('Draft (hidden)', 'ड्राफ़्ट (छिपा)')}</span>`);
const pubBtn = (col, x) => `<button class="s" data-act="togglePub" data-id="${col}/${e(x.id)}">${isLive(x) ? L('Unpublish', 'अनपब्लिश') : L('Publish', 'पब्लिश')}</button>`;
const editBtn = (col, x) => `<button class="s" data-act="editItem" data-id="${col}/${e(x.id)}">✏️ ${L('Edit', 'एडिट')}</button>`;
const inp = (k, v, ph, max = 300) => `<input id="${fid(k)}" maxlength="${max}" value="${e(v || '')}" placeholder="${ph}">`;
const area = (k, v, ph) => `<textarea id="${fid(k)}" rows="3" maxlength="2000" placeholder="${ph}">${e(v || '')}</textarea>`;
const pubSelect = x => `<select id="${fid('pub')}"><option value="1"${isLive(x) ? ' selected' : ''}>${L('Published', 'पब्लिश')}</option><option value="0"${isLive(x) ? '' : ' selected'}>${L('Draft (hidden)', 'ड्राफ़्ट (छिपा)')}</option></select>`;
const formWrap = (title, inner) => `<div style="border:1px solid #ffffff22;border-radius:10px;padding:10px;margin:8px 0"><b>${title}</b>${inner}<div class="row"><button data-act="saveItem">${L('Save', 'सेव करें')}</button><button class="s" data-act="cancelEdit">${L('Cancel', 'रद्द करें')}</button></div></div>`;

function postForm(gk) {
  const g = GROUPS[gk], p = E.id ? (C.allPosts || []).find(x => x.id === E.id) || {} : {};
  const typeSel = g.types.length > 1 ? `<select id="${fid('type')}">${g.types.map(t => `<option value="${t}"${t === (p.type || g.types[0]) ? ' selected' : ''}>${L(...TYPE_NAME[t])}</option>`).join('')}</select>` : '';
  return formWrap(E.id ? L('Edit', 'एडिट') : L('Add new', 'नया जोड़ें'),
    `${typeSel}${inp('title', p.title, L('Title', 'शीर्षक'), 150)}${area('body', p.body, L('Details', 'विवरण'))}${inp('title_hi', p.title_hi, 'शीर्षक (हिंदी, वैकल्पिक)', 150)}${area('body_hi', p.body_hi, 'विवरण (हिंदी, वैकल्पिक)')}`
    + (g.fields.includes('img') ? inp('img', p.img, L('Image URL (https://)', 'इमेज URL (https://)')) : '')
    + (g.fields.includes('video') ? inp('video', p.video, L('Video URL (YouTube or .mp4)', 'वीडियो URL (YouTube या .mp4)')) : '')
    + (g.fields.includes('link') ? inp('link', p.link, L('Click link (https://, optional)', 'क्लिक लिंक (https://, वैकल्पिक)')) : '')
    + (g.fields.includes('version') ? inp('version', p.version, L('Version, e.g. 3.0', 'वर्ज़न, जैसे 3.0'), 30) : '')
    + pubSelect(E.id ? p : {}));
}
function annForm() {
  const a = E.id ? A.ann.find(x => x.id === E.id) || {} : {};
  return formWrap(E.id ? L('Edit notification', 'नोटिफ़िकेशन एडिट') : L('New notification', 'नया नोटिफ़िकेशन'),
    `${inp('title', a.title, 'Title (English)', 100)}${area('body', a.body, 'Message (English)')}${inp('title_hi', a.title_hi, 'शीर्षक (हिंदी, वैकल्पिक)', 100)}${area('body_hi', a.body_hi, 'संदेश (हिंदी, वैकल्पिक)')}${pubSelect(E.id ? a : {})}`);
}
const when2 = x => (secs(x.at) ? when(secs(x.at)) : '');
function postManager(gk) {
  const g = GROUPS[gk], list = (C.allPosts || []).filter(p => g.types.includes(p.type));
  return `<div class="card"><h3>${L(...g.title)} (${list.length})</h3><button data-act="addItem" data-id="${gk}">+ ${L('Add', 'जोड़ें')}</button>
  ${E.kind === 'post' && E.group === gk ? postForm(gk) : ''}
  ${list.slice(0, 60).map(p => row(`<span class="tag">${e(L(...(TYPE_NAME[p.type] || [p.type, p.type])))}</span> <b>${e(p.title)}</b>${p.version ? ' v' + e(p.version) : ''}<br>${stateTag(p)} • ${when2(p)}`, 'posts', p.id, editBtn('posts', p) + pubBtn('posts', p))).join('') || `<p class="mut">${L('Nothing yet.', 'अभी कुछ नहीं।')}</p>`}</div>`;
}
function notificationManager() {
  return `<div class="card"><h3>🔔 ${L('Notification Manager', 'नोटिफ़िकेशन मैनेजर')} (${A.ann.length})</h3><p class="mut">${L('Announcements sent to all players.', 'सभी प्लेयर्स को भेजी जाने वाली घोषणाएँ।')}</p><button data-act="addItem" data-id="ann">+ ${L('Create', 'बनाएँ')}</button>
  ${E.kind === 'ann' ? annForm() : ''}
  ${A.ann.slice(0, 60).map(a => row(`<b>${e(a.title)}</b><br>${e(a.body || '')}<br>${stateTag(a)} • ${when2(a)}`, 'announcements', a.id, editBtn('announcements', a) + pubBtn('announcements', a))).join('') || `<p class="mut">${L('Nothing yet.', 'अभी कुछ नहीं।')}</p>`}</div>`;
}
export const adminManagers = () => pm.entryCard() + contactManager() + notificationManager() + postManager('news') + postManager('patch') + postManager('gallery');

actions.addItem = id => { E.n++; E.kind = id === 'ann' ? 'ann' : 'post'; E.group = id === 'ann' ? '' : id; E.id = ''; C.render(); };
actions.editItem = key => {
  const [col, id] = key.split('/');
  if (col === 'posts') {
    const p = (C.allPosts || []).find(x => x.id === id), gk = p && Object.keys(GROUPS).find(k => GROUPS[k].types.includes(p.type));
    if (!gk) return;
    E.kind = 'post'; E.group = gk;
  } else if (col === 'announcements' && A.ann.some(x => x.id === id)) { E.kind = 'ann'; E.group = ''; } else return;
  E.n++; E.id = id; C.render();
};
actions.cancelEdit = () => { E.kind = ''; E.id = ''; C.render(); };
actions.togglePub = key => {
  const [col, id] = key.split('/'), item = (col === 'posts' ? C.allPosts || [] : col === 'announcements' ? A.ann : []).find(x => x.id === id);
  if (item) save(() => updateDoc(doc(C.db, col, id), { published: !isLive(item), editedAt: Date.now() }));
};
actions.saveItem = async () => {
  if (E.busy || !E.kind || !online()) return;
  const title = fval('title'), published = fval('pub') !== '0';
  if (!title) return toast(L('Enter a title.', 'शीर्षक डालें।'));
  let col, data, create = {};
  if (E.kind === 'ann') {
    col = 'announcements';
    data = { title, body: fval('body'), title_hi: fval('title_hi'), body_hi: fval('body_hi'), published };
  } else {
    col = 'posts';
    const g = GROUPS[E.group], type = g.types.length > 1 ? fval('type') : g.types[0];
    if (!g.types.includes(type)) return;
    data = { type, title, body: fval('body'), title_hi: fval('title_hi'), body_hi: fval('body_hi'), published };
    g.fields.forEach(f => { data[f] = fval(f); });
    if ([data.img, data.video, data.link].some(u => u && !safeUrl(u))) return toast(L('Links must start with https://', 'लिंक https:// से शुरू होने चाहिए'));
    if (['winner', 'match'].includes(type) && !data.img) return toast(L('This type needs an image URL.', 'इसके लिए इमेज URL ज़रूरी है।'));
    if (['video', 'highlight'].includes(type) && !data.video) return toast(L('This type needs a video URL.', 'इसके लिए वीडियो URL ज़रूरी है।'));
    if (type === 'patch' && !data.version) return toast(L('Enter the version.', 'वर्ज़न डालें।'));
    create = { tid: '', version: data.version || '' };
  }
  E.busy = true;
  try {
    if (E.id) await updateDoc(doc(C.db, col, E.id), { ...data, editedAt: Date.now() });
    else await addDoc(collection(C.db, col), { ...create, ...data, at: Date.now() });
    E.kind = ''; E.id = ''; toast(L('Saved ✅', 'सेव हो गया ✅')); C.render();
  } catch (x) { toast(x.message); }
  E.busy = false;
};
