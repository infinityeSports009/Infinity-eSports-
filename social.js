// Notification centre, match reminders, contact, FAQ, player reports, testimonials, visit counter.
import { doc, setDoc, addDoc, updateDoc, collection, onSnapshot, query, where, orderBy, limit, serverTimestamp, increment, arrayUnion, arrayRemove } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, put, toast, online, when, secs, loc, store, safeUrl, links } from './core.js';
import { REMIND_MIN } from './config.js';

export const S = { ann: [], faqs: [], tmon: [], notifs: [], myReports: [], myTesti: null, visits: null };
const rows = q => q.docs.map(d => ({ id: d.id, ...d.data() }));
const newest = (a, b) => secs(b.at) - secs(a.at);

/* ---------- Live data ---------- */
// Calls fn for documents added after the first server result (for pop-up alerts).
function onNew(fn) {
  let ready = false;
  return snap => {
    if (ready) snap.docChanges().filter(c => c.type === 'added').forEach(c => fn(c.doc.data()));
    if (!snap.metadata.fromCache) ready = true;
  };
}
export function watchPublic() {
  const alertAnn = onNew(a => notify('📢 ' + loc(a, 'title'), loc(a, 'body')));
  onSnapshot(query(collection(C.db, 'announcements'), orderBy('at', 'desc'), limit(30)), q => { alertAnn(q); S.ann = rows(q); C.render(); }, () => {});
  onSnapshot(collection(C.db, 'faqs'), q => { S.faqs = rows(q).sort((a, b) => a.at - b.at); C.render(); }, () => {});
  onSnapshot(query(collection(C.db, 'testimonials'), where('approved', '==', true), limit(30)), q => { S.tmon = rows(q).sort(newest); C.render(); }, () => {});
  onSnapshot(doc(C.db, 'stats', 'site'), d => { S.visits = d.exists() ? d.data().visits : null; C.render(); }, () => {});
}
export function watchUser(uid, unsubs) {
  Object.assign(S, { notifs: [], myReports: [], myTesti: null });
  if (!uid) return;
  const mine = name => query(collection(C.db, name), where('uid', '==', uid));
  const alertMine = onNew(n => notify(L('Infinity Esports', 'इन्फिनिटी ईस्पोर्ट्स'), notifText(n)));
  unsubs.push(onSnapshot(mine('notifs'), q => { alertMine(q); S.notifs = rows(q).sort(newest); C.render(); }, () => {}));
  unsubs.push(onSnapshot(mine('reports'), q => { S.myReports = rows(q).sort(newest); C.render(); }, () => {}));
  unsubs.push(onSnapshot(doc(C.db, 'testimonials', uid), d => { S.myTesti = d.exists() ? d.data() : null; C.render(); }, () => {}));
}

/* ---------- Alerts ---------- */
export async function notify(title, body) {
  const bar = document.getElementById('snack');
  bar.textContent = `${title} — ${body}`;
  bar.hidden = false;
  clearTimeout(bar.timer);
  bar.timer = setTimeout(() => { bar.hidden = true; }, 8000);
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opts = { body, icon: 'icons/icon-192.png', data: location.pathname + '#notifications' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, opts); else new Notification(title, opts);
  } catch (_) { /* the in-app bar is already visible */ }
}
actions.allowNotify = async () => {
  if (!('Notification' in window)) return toast(L('This browser does not support notifications.', 'यह ब्राउज़र नोटिफ़िकेशन सपोर्ट नहीं करता।'));
  await Notification.requestPermission();
  C.render();
};

/* ---------- Match reminders ---------- */
const reminded = () => C.tours.filter(t => C.prof?.reminders?.includes(t.id) || C.myRegs[t.id]?.status === 'approved');
export function checkReminders() {
  if (!C.user) return;
  for (const t of reminded()) {
    const ms = t.start - Date.now(), key = `rm_${C.user.uid}_${t.id}_${t.start}`;
    if (ms > 0 && ms <= REMIND_MIN * 6e4 && !store.get(key)) {
      store.set(key, '1');
      notify('⏰ ' + t.title, L(`Match starts in ${Math.ceil(ms / 6e4)} min`, `मैच ${Math.ceil(ms / 6e4)} मिनट में शुरू होगा`));
    }
  }
}
actions.remind = async id => {
  if (!C.user) return C.needLogin('t/' + id);
  if (!online()) return;
  const on = C.prof?.reminders?.includes(id);
  if (!on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  try {
    await updateDoc(doc(C.db, 'users', C.user.uid), { reminders: on ? arrayRemove(id) : arrayUnion(id) });
    if (!on) toast(L(`Reminder set. You get an alert ${REMIND_MIN} minutes before the match while the app is open. For an alert when it is closed, use "Add to calendar" on the tournament page.`,
      `रिमाइंडर लग गया। ऐप खुला होने पर मैच से ${REMIND_MIN} मिनट पहले अलर्ट मिलेगा। ऐप बंद होने पर अलर्ट के लिए टूर्नामेंट पेज से "कैलेंडर में जोड़ें" करें।`));
  } catch (x) { toast(x.message); }
};

/* ---------- Notification centre ---------- */
export function notifText(n) {
  const st = C.S(n.st);
  if (n.k === 'reg') return L(`Registration for "${n.title}": ${st}`, `"${n.title}" का रजिस्ट्रेशन: ${st}`);
  if (n.k === 'txn') return L(`${C.S(n.type)} of ₹${n.amt}: ${st}`, `₹${n.amt} ${C.S(n.type)}: ${st}`);
  return n.title || '';
}
const seenAt = () => (C.user ? C.prof?.seenAt || 0 : Number(store.get('seenAt')) || 0);
export const unread = () => [...S.ann, ...S.notifs].filter(n => secs(n.at) > seenAt()).length;
actions.markRead = async () => {
  const now = Date.now();
  if (!C.user) { store.set('seenAt', String(now)); return C.render(); }
  try { await updateDoc(doc(C.db, 'users', C.user.uid), { seenAt: now }); } catch (x) { toast(x.message); }
};
export function notificationsPage() {
  const since = seenAt();
  const items = [...S.ann.map(a => ({ at: secs(a.at), icon: '📢', title: loc(a, 'title'), body: loc(a, 'body') })),
    ...S.notifs.map(n => ({ at: secs(n.at), icon: n.k === 'txn' ? '💰' : '🎮', title: notifText(n), body: '' }))].sort((a, b) => b.at - a.at);
  const soon = C.user ? reminded().filter(t => t.start > Date.now()) : [];
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  put(`<h2>🔔 ${L('Notifications', 'नोटिफ़िकेशन')}</h2><div class="row">
  <button class="s" data-act="markRead">✓ ${L('Mark all read', 'सब पढ़ा हुआ करें')}</button>
  ${perm === 'default' ? `<button class="c" data-act="allowNotify">${L('Enable alerts', 'अलर्ट चालू करें')}</button>` : ''}
  ${perm === 'denied' ? `<span class="mut">${L('Alerts are blocked in browser settings.', 'ब्राउज़र सेटिंग में अलर्ट ब्लॉक हैं।')}</span>` : ''}</div>
  ${soon.length ? `<div class="card"><h3>⏰ ${L('Match reminders', 'मैच रिमाइंडर')}</h3>${soon.map(t => `<p class="line"><a href="#t/${e(t.id)}">${e(t.title)}</a><br><span class="mut">${when(t.start)}</span></p>`).join('')}</div>` : ''}
  ${items.map(i => `<div class="card${i.at > since ? ' new' : ''}"><b>${i.icon} ${e(i.title)}</b><p>${e(i.body)}</p><span class="mut">${when(i.at)}</span></div>`).join('') || `<div class="card mut">${L('No notifications yet.', 'अभी कोई नोटिफ़िकेशन नहीं है।')}</div>`}`);
}

/* ---------- Forms ---------- */
const val = id => document.getElementById(id).value.trim();
const reset = (...ids) => ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
let lastSent = 0;
async function send(job, ids, done) {
  if (!online()) return;
  if (Date.now() - lastSent < 30000) return toast(L('Please wait 30 seconds before sending again.', 'दोबारा भेजने से पहले 30 सेकंड रुकें।'));
  try { lastSent = Date.now(); await job(); reset(...ids); toast(done); }
  catch (x) { lastSent = 0; toast(L('Could not send: ', 'भेज नहीं पाए: ') + x.message); }
}

actions.sendContact = () => {
  const name = val('cn'), email = val('cm2'), msg = val('cg');
  if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email) || msg.length < 10) return toast(L('Enter your name, a valid email and a message of at least 10 characters.', 'नाम, सही ईमेल और कम से कम 10 अक्षर का संदेश लिखें।'));
  send(() => addDoc(collection(C.db, 'contacts'), { uid: C.user?.uid || '', name, email, msg, status: 'open', at: serverTimestamp() }), ['cg'],
    L('Message sent. The admin will reply by email.', 'संदेश भेज दिया। एडमिन ईमेल पर जवाब देगा।'));
};
// Social buttons for the links the admin saved in Contact Manager (shown only for links that are set).
const SOCIAL = [['instagram', '📸 Instagram'], ['youtube', '▶️ YouTube'], ['telegram', '✈️ Telegram'], ['whatsapp', '💬 WhatsApp']];
const socialButtons = () => {
  const list = SOCIAL.filter(([k]) => safeUrl(links[k]));
  return list.length ? `<div class="card"><h3>${L('Follow & chat with us', 'हमसे जुड़ें')}</h3><div class="row">${list.map(([k, n]) => `<a class="btn" data-social="${k}" href="${e(links[k])}" target="_blank" rel="noopener noreferrer">${n}</a>`).join('')}</div></div>` : '';
};
export function contactPage() {
  put(`<h2>✉️ ${L('Contact us', 'संपर्क करें')}</h2><div class="card">
  <input id="cn" maxlength="60" placeholder="${L('Your name', 'आपका नाम')}" value="${e(C.prof?.ign || '')}">
  <input id="cm2" type="email" maxlength="120" placeholder="${L('Email', 'ईमेल')}" value="${e(C.user?.email || '')}">
  <textarea id="cg" rows="5" maxlength="1000" placeholder="${L('Your message', 'आपका संदेश')}"></textarea>
  <button data-act="sendContact">${L('Send message', 'संदेश भेजें')}</button></div>
  ${socialButtons()}
  <p class="mut"><a href="#faq">${L('Read the FAQ', 'FAQ पढ़ें')}</a> • <a href="#report">${L('Report a player', 'प्लेयर की रिपोर्ट करें')}</a></p>`);
}

const REASONS = { hack: ['Hacking / cheating', 'हैकिंग / चीटिंग'], teaming: ['Teaming with opponents', 'विरोधियों से टीमिंग'], abuse: ['Abusive behaviour', 'गाली-गलौज / बुरा व्यवहार'], fake: ['Fake UID or payment proof', 'फ़र्ज़ी UID या पेमेंट प्रूफ़'], other: ['Other', 'अन्य'] };
export const reasonText = k => (REASONS[k] ? L(...REASONS[k]) : k);
actions.sendReport = () => {
  const target = val('rp'), reason = val('rr'), details = val('rd'), proof = val('rl');
  if (target.length < 2 || details.length < 10) return toast(L('Enter the player name or UID and at least 10 characters of detail.', 'प्लेयर का नाम या UID और कम से कम 10 अक्षर का विवरण लिखें।'));
  if (proof && !safeUrl(proof)) return toast(L('The proof link must start with https://', 'प्रूफ़ लिंक https:// से शुरू होना चाहिए'));
  send(() => addDoc(collection(C.db, 'reports'), { uid: C.user.uid, ign: C.prof?.ign || '', target, reason, details, proof, status: 'open', at: serverTimestamp() }), ['rp', 'rd', 'rl'],
    L('Report submitted. You can track its status on this page.', 'रिपोर्ट जमा हो गई। इसकी स्थिति इसी पेज पर देखें।'));
};
export function reportPage() {
  if (!C.user) return C.needLogin('report');
  put(`<h2>🚩 ${L('Report a player', 'प्लेयर की रिपोर्ट करें')}</h2><div class="card">
  <input id="rp" maxlength="60" placeholder="${L('Player IGN or Free Fire UID', 'प्लेयर का IGN या Free Fire UID')}">
  <select id="rr">${Object.keys(REASONS).map(k => `<option value="${k}">${reasonText(k)}</option>`).join('')}</select>
  <textarea id="rd" rows="4" maxlength="1000" placeholder="${L('What happened? Mention the match.', 'क्या हुआ? मैच का नाम लिखें।')}"></textarea>
  <input id="rl" maxlength="300" placeholder="${L('Proof link (optional, https://)', 'प्रूफ़ लिंक (वैकल्पिक, https://)')}">
  <button class="d" data-act="sendReport">${L('Submit report', 'रिपोर्ट भेजें')}</button></div>
  <div class="card"><h3>${L('My reports', 'मेरी रिपोर्ट')}</h3>${S.myReports.map(r => `<p class="line">${e(r.target)} • ${reasonText(r.reason)} • <b class="${r.status === 'open' ? 'wt' : 'ok'}">${C.S(r.status)}</b></p>`).join('') || `<p class="mut">${L('No reports yet.', 'अभी कोई रिपोर्ट नहीं।')}</p>`}</div>`);
}

const DEFAULT_FAQS = [
  ['How do I join a tournament?', 'Add your Free Fire UID in Profile, add money to your Wallet if the tournament has an entry fee, then open the tournament and register. The fee is taken from your Wallet and the admin confirms your slot.', 'टूर्नामेंट में कैसे जुड़ें?', 'प्रोफ़ाइल में Free Fire UID जोड़ें। एंट्री फ़ीस वाले टूर्नामेंट के लिए पहले वॉलेट में पैसे जोड़ें, फिर टूर्नामेंट खोलकर रजिस्टर करें। फ़ीस वॉलेट से कटती है और एडमिन आपका स्लॉट कन्फर्म करता है।'],
  ['How do I add money to my Wallet?', 'Open Wallet, enter an amount, tap "Pay with TranzUPI" and pay with any UPI app. The money is added automatically after the payment succeeds. If it is late, open Wallet and tap "Check status" on that deposit.', 'वॉलेट में पैसे कैसे जोड़ें?', 'वॉलेट खोलें, राशि डालें, "TranzUPI से पेमेंट करें" दबाएँ और किसी भी UPI ऐप से पेमेंट करें। पेमेंट सफल होते ही पैसे अपने-आप जुड़ जाते हैं। देर हो तो वॉलेट में उस डिपॉज़िट पर "स्टेटस जाँचें" दबाएँ।'],
  ['Where do I get the Room ID and password?', 'After your registration is approved, a "Room ID / Password" button appears on the tournament once the admin has added the details.', 'रूम ID और पासवर्ड कहाँ मिलेगा?', 'रजिस्ट्रेशन अप्रूव होने के बाद टूर्नामेंट पर "रूम ID / पासवर्ड" बटन दिखता है। विवरण एडमिन के जोड़ने पर मिलेगा।'],
  ['How does withdrawal work?', 'Send a withdrawal request from Wallet with your UPI ID or bank details. The amount is held at once. The admin approves it, sends the money by hand and adds the UTR. If it is rejected, the amount returns to your wallet. The bonus wallet cannot be withdrawn.', 'पैसे कैसे निकालें?', 'वॉलेट से अपने UPI ID या बैंक डिटेल के साथ रिक्वेस्ट भेजें। राशि तुरंत रोक ली जाती है। एडमिन अप्रूव करके खुद पैसे भेजता है और UTR डालता है। रिजेक्ट होने पर राशि वॉलेट में लौट आती है। बोनस वॉलेट निकाला नहीं जा सकता।'],
  ['How are points calculated?', 'Points = Wins × 10 + Kills.', 'पॉइंट्स कैसे गिने जाते हैं?', 'पॉइंट्स = जीत × 10 + किल्स।'],
  ['How do I install the app?', 'Open More and tap "Install app". On iPhone, use Safari: Share, then "Add to Home Screen".', 'ऐप कैसे इंस्टॉल करें?', '"और" खोलें और "ऐप इंस्टॉल करें" दबाएँ। iPhone पर Safari में Share, फिर "Add to Home Screen" चुनें।']
].map(([q, a, q_hi, a_hi]) => ({ q, a, q_hi, a_hi }));
export function faqPage() {
  put(`<h2>❓ FAQ</h2>${(S.faqs.length ? S.faqs : DEFAULT_FAQS).map(f => `<details class="card"><summary>${e(loc(f, 'q'))}</summary><p>${e(loc(f, 'a'))}</p></details>`).join('')}
  <p class="mut">${L('Still need help?', 'और मदद चाहिए?')} <a href="#contact">${L('Contact us', 'संपर्क करें')}</a></p>`);
}

/* ---------- Testimonials: written by players, shown after admin approval ---------- */
actions.sendTesti = () => {
  const text = val('tt'), rating = Number(val('tr'));
  if (text.length < 10) return toast(L('Write at least 10 characters.', 'कम से कम 10 अक्षर लिखें।'));
  send(() => setDoc(doc(C.db, 'testimonials', C.user.uid), { uid: C.user.uid, ign: C.prof.ign, text, rating, approved: false, at: serverTimestamp() }), ['tt'],
    L('Thank you! It will appear after admin approval.', 'धन्यवाद! एडमिन अप्रूवल के बाद दिखेगा।'));
};
export const testimonialForm = () => `<div class="card"><h3>💬 ${L('Share your experience', 'अपना अनुभव बताएँ')}</h3>
  ${S.myTesti ? `<p class="mut">“${e(S.myTesti.text)}” — ${S.myTesti.approved ? L('Published', 'प्रकाशित') : L('Waiting for approval', 'अप्रूवल बाकी')}</p>` : ''}
  <textarea id="tt" rows="2" maxlength="300" placeholder="${L('Your review', 'आपकी राय')}"></textarea>
  <select id="tr">${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select>
  <button data-act="sendTesti">${L('Submit', 'भेजें')}</button></div>`;

/* ---------- Visit counter: one count per browser per day ---------- */
export async function countVisit() {
  const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!navigator.onLine || store.get('visitDay') === day) return;
  store.set('visitDay', day);
  const bump = id => setDoc(doc(C.db, 'stats', id), { visits: increment(1) }, { merge: true });
  try { await Promise.all([bump('site'), bump('d_' + day)]); } catch (_) { /* counter is non-critical */ }
}
