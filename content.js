// Home sections, gallery, blogs, patch notes, player stats, achievements, team ranking, avatar, phone OTP.
import { doc, updateDoc, collection, onSnapshot, query, where } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { RecaptchaVerifier, signInWithPhoneNumber } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { C, L, e, actions, put, dialog, toast, online, when, loc, safeUrl, appUrl, copy, badge } from './core.js';
import { CLOUDINARY, PHONE_OTP_ENABLED } from './config.js';
import { S, testimonialForm } from './social.js';

const ofType = (...types) => C.posts.filter(p => types.includes(p.type));
const img = (src, alt, cls = '') => (safeUrl(src) ? `<img class="${cls}" src="${e(src)}" alt="${e(alt)}" loading="lazy">` : '');
const link = (href, inner, cls = '') => (safeUrl(href) ? `<a class="${cls}" href="${e(href)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="${cls}">${inner}</div>`);
const empty = text => `<div class="card mut">${text}</div>`;

/* ---------- Home: slider, winners, sponsors, partners, testimonials ---------- */
let slide = 0;
export function homeTop() {
  const banners = ofType('banner').filter(p => safeUrl(p.img));
  if (!banners.length) return '';
  return `<div class="slider" id="slider">${banners.map(p => link(p.link, `${img(p.img, loc(p, 'title'))}<span>${e(loc(p, 'title'))}</span>`, 'slide')).join('')}</div>
  <div class="dots">${banners.map((_, i) => `<button class="${i === slide ? 'on' : ''}" data-act="slide" data-id="${i}" aria-label="slide ${i + 1}"></button>`).join('')}</div>`;
}
function goSlide(i, smooth) {
  const el = document.getElementById('slider'); if (!el) return;
  slide = (i + el.children.length) % el.children.length;
  el.scrollTo({ left: slide * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  [...el.nextElementSibling.children].forEach((d, n) => d.classList.toggle('on', n === slide));
}
actions.slide = i => goSlide(+i, true);
export const restoreSlide = () => goSlide(slide, false);
setInterval(() => { if (!document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) goSlide(slide + 1, true); }, 5000);

export function homeBottom() {
  const done = C.tours.filter(t => t.winners?.length).sort((a, b) => b.start - a.start).slice(0, 3);
  const logos = (type, title) => {
    const list = ofType(type);
    return list.length ? `<h2>${title}</h2><div class="logos">${list.map(p => link(p.link, `${img(p.img, p.title)}<span>${e(loc(p, 'title'))}</span>`, 'card logo')).join('')}</div>` : '';
  };
  return `${done.length ? `<h2>${L('Latest winners', 'ताज़ा विजेता')}</h2><div class="grid">${done.map(t => `<a class="card item" href="#t/${e(t.id)}">${badge(1)} <b>${t.winners.map(w => e(w.ign)).join(', ')}</b><br><span class="mut">${e(t.title)}</span></a>`).join('')}</div>` : ''}
  ${logos('sponsor', L('Sponsors', 'स्पॉन्सर'))}${logos('partner', L('Partners', 'पार्टनर'))}
  ${S.tmon.length ? `<h2>${L('What players say', 'खिलाड़ी क्या कहते हैं')}</h2><div class="grid">${S.tmon.slice(0, 6).map(t => `<blockquote class="card"><p class="wt">${'★'.repeat(t.rating)}</p><p>“${e(t.text)}”</p><p class="mut">— ${e(t.ign)}</p></blockquote>`).join('')}</div>` : ''}
  ${C.user && C.prof ? testimonialForm() : ''}
  ${S.visits ? `<p class="mut center">👁 ${L('Visits', 'विज़िट')}: ${S.visits.toLocaleString('en-IN')}</p>` : ''}`;
}

/* ---------- Galleries ---------- */
const youtubeId = url => (/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/.exec(url || '') || [])[1];
function media(p) {
  const yt = youtubeId(p.video), title = loc(p, 'title');
  if (yt) return `<button class="thumb" data-act="play" data-id="${yt}" aria-label="${L('Play', 'चलाएँ')}: ${e(title)}"><img src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg" alt="" loading="lazy"><i>▶</i></button>`;
  if (safeUrl(p.video)) return /\.(mp4|webm)(\?|$)/i.test(p.video) ? `<video src="${e(p.video)}" controls preload="metadata" playsinline></video>` : link(p.video, '▶ ' + L('Watch video', 'वीडियो देखें'), 'btn');
  return safeUrl(p.img) ? `<button class="thumb" data-act="zoom" data-id="${e(p.id)}">${img(p.img, title)}</button>` : '';
}
actions.play = (id, el) => { el.outerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${e(id)}?autoplay=1" title="video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`; };
actions.zoom = id => { const p = C.posts.find(x => x.id === id); if (p) dialog(img(p.img, loc(p, 'title'), 'full') + `<p>${e(loc(p, 'title'))}</p>`); };

const TABS = { winner: ['Winners', 'विजेता'], match: ['Matches', 'मैच'], video: ['Videos', 'वीडियो'], highlight: ['Highlights', 'हाइलाइट्स'] };
export function galleryPage(tab) {
  const current = TABS[tab] ? tab : 'winner';
  const list = ofType(current);
  const winners = current === 'winner' ? C.tours.filter(t => t.winners?.length).sort((a, b) => b.start - a.start) : [];
  put(`<h2>🖼 ${L('Gallery', 'गैलरी')}</h2><div class="row">${Object.entries(TABS).map(([k, v]) => `<a class="btn ${k === current ? 'c' : 's'}" href="#gallery/${k}">${L(...v)}</a>`).join('')}</div>
  <div class="grid">${list.map(p => { const t = C.tours.find(x => x.id === p.tid); return `<div class="card">${media(p)}<h3>${e(loc(p, 'title'))}</h3><p>${e(loc(p, 'body'))}</p><p class="mut">${new Date(p.at).toLocaleDateString()}${t ? ` • <a href="#t/${e(t.id)}">${e(t.title)}</a>` : ''}</p></div>`; }).join('')}</div>
  ${winners.length ? `<div class="card"><h3>${L('Match winners', 'मैच विजेता')}</h3>${winners.map(t => `<p class="line">${badge(1)} <b>${t.winners.map(w => e(w.ign)).join(', ')}</b><br><span class="mut">${e(t.title)} • ${when(t.start)}</span></p>`).join('')}</div>` : ''}
  ${!list.length && !winners.length ? empty(L('Nothing here yet.', 'अभी यहाँ कुछ नहीं है।')) : ''}`);
}

/* ---------- Blogs and patch notes ---------- */
const byDate = (a, b) => b.at - a.at;
export function blogPage(id) {
  if (!id) {
    return put(`<h2>📝 ${L('Blog', 'ब्लॉग')}</h2><div class="grid">${ofType('blog').sort(byDate).map(p => { const body = loc(p, 'body'); return `<a class="card item" href="#blog/${e(p.id)}">${img(p.img, loc(p, 'title'), 'cover')}<h3>${e(loc(p, 'title'))}</h3><p class="mut">${e(body.slice(0, 120))}${body.length > 120 ? '…' : ''}</p><p class="mut">${new Date(p.at).toLocaleDateString()}</p></a>`; }).join('')}</div>${ofType('blog').length ? '' : empty(L('No blog posts yet.', 'अभी कोई ब्लॉग नहीं है।'))}`);
  }
  const p = ofType('blog').find(x => x.id === id);
  if (!p) return put(empty(`${L('Post not found.', 'पोस्ट नहीं मिली।')} <a href="#blog">${L('All posts', 'सभी पोस्ट')}</a>`));
  put(`<article class="card">${img(p.img, loc(p, 'title'), 'cover')}<h1>${e(loc(p, 'title'))}</h1><p class="mut">${new Date(p.at).toLocaleDateString()}</p><p class="pre">${e(loc(p, 'body'))}</p>
  <div class="row"><a class="btn s" href="#blog">‹ ${L('All posts', 'सभी पोस्ट')}</a><button data-act="sharePost" data-id="${e(p.id)}">↗ ${L('Share', 'शेयर')}</button></div></article>`);
}
actions.sharePost = id => {
  const p = C.posts.find(x => x.id === id), url = appUrl('blog/' + id);
  if (navigator.share) navigator.share({ title: loc(p, 'title'), url }).catch(() => {}); else copy(url);
};
export function patchPage() {
  put(`<h2>🛠 ${L('Patch Notes', 'पैच नोट्स')}</h2>${ofType('patch').sort(byDate).map(p => `<div class="card"><span class="tag">v${e(p.version || '')}</span><h3>${e(loc(p, 'title'))}</h3><p class="pre">${e(loc(p, 'body'))}</p><p class="mut">${new Date(p.at).toLocaleDateString()}</p></div>`).join('') || empty(L('No patch notes yet.', 'अभी कोई पैच नोट नहीं है।'))}`);
}

/* ---------- Player stats ---------- */
export const P = { scores: [] };
export function watchStats(uid, unsubs) {
  P.scores = [];
  if (uid) unsubs.push(onSnapshot(query(collection(C.db, 'scores'), where('uid', '==', uid)), q => { P.scores = q.docs.map(d => ({ id: d.id, ...d.data() })).sort(byDate); C.render(); }, () => {}));
}
export function achievements(prof, scores) {
  const matches = prof.matches || 0, wins = prof.wins || 0, kills = prof.kills || 0;
  const best = Math.max(0, ...scores.map(s => s.kills || 0));
  const checkins = prof.checkins || 0, refs = prof.refCount || 0, draws = prof.drawWins || 0;
  return [
    ['🎮', 'First match', 'पहला मैच', matches, 1], ['🔟', '10 matches', '10 मैच', matches, 10],
    ['🏆', 'First win', 'पहली जीत', wins, 1], ['💎', '5 wins', '5 जीत', wins, 5], ['👑', '10 wins', '10 जीत', wins, 10],
    ['🔫', '10 total kills', 'कुल 10 किल', kills, 10], ['⚔️', '50 total kills', 'कुल 50 किल', kills, 50], ['🔥', '100 total kills', 'कुल 100 किल', kills, 100],
    ['🎯', '10 kills in one match', 'एक मैच में 10 किल', best, 10],
    ['📅', 'First daily check-in', 'पहला डेली चेक-इन', checkins, 1], ['🗓️', '30 daily check-ins', '30 डेली चेक-इन', checkins, 30],
    ['🤝', 'First referral', 'पहला रेफ़रल', refs, 1], ['👥', '5 referrals', '5 रेफ़रल', refs, 5], ['🍀', 'Lucky Draw winner', 'लकी ड्रॉ विजेता', draws, 1]
  ].map(([icon, en, hi, have, need]) => ({ icon, name: L(en, hi), have: Math.min(have, need), need, done: have >= need }));
}
export function profileExtras() {
  const list = achievements(C.prof, P.scores);
  return `<div class="card"><h3>🏅 ${L('Achievements', 'उपलब्धियाँ')} (${list.filter(a => a.done).length}/${list.length})</h3><div class="achs">${list.map(a => `<div class="ach${a.done ? ' done' : ''}"><b>${a.icon}</b>${a.name}<br><span class="mut">${a.have}/${a.need}</span></div>`).join('')}</div></div>
  <div class="card"><h3>📜 ${L('Match History', 'मैच हिस्ट्री')}</h3>${P.scores.map(s => `<p class="line">${e(s.title || C.tours.find(t => t.id === s.tid)?.title || L('Tournament', 'टूर्नामेंट'))}<br><span class="mut">${when(s.at)}${s.teamName ? ' • ' + e(s.teamName) : ''} • ${s.kills} ${L('kills', 'किल')}</span> ${s.win ? `<b class="ok">${L('WIN', 'जीत')}</b>` : ''}</p>`).join('') || `<p class="mut">${L('No matches yet.', 'अभी कोई मैच नहीं।')}</p>`}</div>`;
}

/* ---------- Team ranking from match scores (a team win counts once per tournament) ---------- */
export function teamRanking(scores) {
  const teams = {};
  for (const s of [...scores].sort(byDate)) {
    if (!s.teamId) continue;
    const t = teams[s.teamId] || (teams[s.teamId] = { id: s.teamId, name: s.teamName || '?', kills: 0, won: new Set() });
    t.kills += s.kills || 0;
    if (s.win) t.won.add(s.tid);
  }
  return Object.values(teams).map(t => ({ id: t.id, name: t.name, kills: t.kills, wins: t.won.size }));
}

/* ---------- Avatar (Cloudinary) ---------- */
export const cloudReady = () => Boolean(CLOUDINARY.cloudName && CLOUDINARY.uploadPreset);
export function avatarBlock() {
  const url = safeUrl(C.prof.avatar);
  return `<div class="row">${url ? `<img class="avatar" src="${e(url)}" alt="avatar">` : `<span class="avatar">${e((C.prof.ign || '?')[0].toUpperCase())}</span>`}
  <div>${badge(C.prof.wins || 0)}<br>${cloudReady() ? `<label class="btn s">${L('Change photo', 'फ़ोटो बदलें')}<input type="file" id="avf" accept="image/png,image/jpeg,image/webp" hidden></label>`
    : `<button class="s" disabled>${L('Photo upload: coming soon', 'फ़ोटो अपलोड: जल्द आ रहा है')}</button>`}</div></div>`;
}
document.addEventListener('change', async ev => {
  if (ev.target.id !== 'avf' || !cloudReady() || !online()) return;
  const file = ev.target.files[0];
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 2 * 1024 * 1024) return toast(L('Choose a PNG, JPG or WebP image up to 2 MB.', '2 MB तक की PNG, JPG या WebP फ़ोटो चुनें।'));
  const form = new FormData();
  form.append('file', file);
  form.append('upload_preset', CLOUDINARY.uploadPreset);
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY.cloudName}/image/upload`, { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || res.status);
    await updateDoc(doc(C.db, 'users', C.user.uid), { avatar: data.secure_url });
    toast(L('Photo updated ✅', 'फ़ोटो बदल गई ✅'));
  } catch (x) { toast(L('Upload failed: ', 'अपलोड नहीं हुआ: ') + x.message); }
});

/* ---------- Phone OTP ---------- */
let otp = null, verifier = null;
export const otpBlock = () => `<hr><h3>📱 ${L('Phone login', 'फ़ोन लॉगिन')}</h3>${PHONE_OTP_ENABLED ? `
  <input id="ph" type="tel" placeholder="+91XXXXXXXXXX" autocomplete="tel"><button class="s" data-act="otpSend">${L('Send OTP', 'OTP भेजें')}</button>
  ${otp ? `<input id="otp" inputmode="numeric" maxlength="6" placeholder="OTP"><button data-act="otpCheck">${L('Verify', 'वेरिफ़ाई करें')}</button>` : ''}`
  : `<input type="tel" placeholder="+91XXXXXXXXXX" disabled><button class="s" disabled>${L('OTP login: coming soon', 'OTP लॉगिन: जल्द आ रहा है')}</button>`}`;
actions.otpSend = async () => {
  const phone = document.getElementById('ph').value.replace(/\s/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return toast(L('Enter the number with country code, e.g. +91…', 'कंट्री कोड के साथ नंबर लिखें, जैसे +91…'));
  if (!online()) return;
  try {
    verifier ||= new RecaptchaVerifier(C.auth, 'recaptcha', { size: 'invisible' });
    otp = await signInWithPhoneNumber(C.auth, phone, verifier);
    C.render();
  } catch (x) { verifier?.clear(); verifier = null; toast(x.message); }
};
actions.otpCheck = async () => {
  try { await otp.confirm(document.getElementById('otp').value.trim()); otp = null; location.hash = C.next(); }
  catch (x) { toast(x.message); }
};
