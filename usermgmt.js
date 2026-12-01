// User Management + Login Analytics.
//  - track(): runs for every signed-in user. Saves email, last login time/method/device and a "last seen" heartbeat
//    on the user's OWN users/{uid} document. These keys are not protected in firestore.rules, so no rules change is needed.
//  - watchUsers() / panel(): admin only. Lists all users, search, and the 4 login numbers.
import { doc, updateDoc, collection, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { C, L, e, actions, when, secs } from './core.js';

const HEARTBEAT_MS = 120000;   // a signed-in user with the site open writes "last seen" every 2 minutes
const ONLINE_MS = 5 * 60000;   // "online" = last seen within the last 5 minutes
const PAGE = 30;

/* ---------- Every signed-in user: save login info on their own profile ---------- */
const deviceName = () => (/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '') ? 'Mobile' : 'Desktop');
const methodName = u => {
  const id = u.providerData?.[0]?.providerId || '';
  return id === 'google.com' ? 'Google' : id === 'phone' ? 'Phone OTP' : id === 'password' ? 'Email' : id || 'Email';
};

export function track(u, prof, unsubs) {
  if (!u || !prof) return;                       // profile not readable yet: do nothing
  const ref = doc(C.db, 'users', u.uid);
  const patch = { lastSeen: Date.now() };
  if (u.email && prof.email !== u.email) patch.email = u.email;
  if (u.phoneNumber && prof.phone !== u.phoneNumber) patch.phone = u.phoneNumber;
  // metadata.lastSignInTime changes only on a real sign-in (not when an old session is restored on page load).
  const last = Date.parse(u.metadata?.lastSignInTime || '');
  if (last && prof.lastLogin !== last) Object.assign(patch, { lastLogin: last, loginMethod: methodName(u), loginDevice: deviceName() });
  updateDoc(ref, patch).catch(() => { /* never block the app because of analytics */ });

  const beat = () => {
    if (C.user?.uid !== u.uid || document.visibilityState !== 'visible' || !navigator.onLine) return;
    updateDoc(ref, { lastSeen: Date.now() }).catch(() => {});
  };
  const timer = setInterval(beat, HEARTBEAT_MS);
  document.addEventListener('visibilitychange', beat);
  unsubs.push(() => { clearInterval(timer); document.removeEventListener('visibilitychange', beat); });
}

/* ---------- Admin: live list of users ---------- */
const U = { list: [], loaded: false, err: '', q: '', shown: PAGE, unsubs: null, started: false, tick: 0 };

export function watchUsers(isAdmin, unsubs) {
  clearInterval(U.tick);
  Object.assign(U, { list: [], loaded: false, err: '', q: '', shown: PAGE, unsubs: isAdmin ? unsubs : null, started: false, tick: 0 });
}

// The listener starts the first time the admin opens the panel, so normal visitors and idle admins cost no reads.
function start() {
  if (U.started || !U.unsubs) return;
  U.started = true;
  U.unsubs.push(onSnapshot(collection(C.db, 'users'), q => {
    U.list = q.docs.map(d => ({ id: d.id, ...d.data() }));
    U.loaded = true; U.err = '';
    refresh();
  }, x => { U.err = x.message || String(x); U.loaded = true; refresh(); }));
  U.tick = setInterval(refresh, 30000);          // "online" changes with time, not only with data
  U.unsubs.push(() => clearInterval(U.tick));
}

const name = u => u.ign || (u.email ? u.email.split('@')[0] : '') || 'Player';
const emailOf = u => u.email || u.phone || '';
const created = u => secs(u.created);
const online = (u, now) => secs(u.lastSeen) > now - ONLINE_MS;
const ago = (ms, now) => {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return L('just now', 'अभी');
  if (s < 3600) return L(`${Math.round(s / 60)} min ago`, `${Math.round(s / 60)} मिनट पहले`);
  if (s < 86400) return L(`${Math.round(s / 3600)} h ago`, `${Math.round(s / 3600)} घंटे पहले`);
  return L(`${Math.round(s / 86400)} d ago`, `${Math.round(s / 86400)} दिन पहले`);
};

function stats(now = Date.now()) {
  const d = new Date(now); d.setHours(0, 0, 0, 0);
  const midnight = d.getTime();
  let on = 0, today = 0, latest = null;
  for (const u of U.list) {
    if (online(u, now)) on++;
    const l = secs(u.lastLogin);
    if (l >= midnight) today++;
    if (l && (!latest || l > secs(latest.lastLogin))) latest = u;
  }
  return { total: U.list.length, online: on, today, latest };
}

const tile = (icon, label, value, cls = '') => `<div class="um-tile ${cls}"><span class="um-ico">${icon}</span><b>${value}</b><span class="mut">${label}</span></div>`;

function statsHtml() {
  if (!U.loaded) return '<div class="sk"></div>';
  if (U.err) return `<p class="no">${e(U.err)}</p>`;
  const now = Date.now(), s = stats(now), l = s.latest;
  const last = l
    ? `<div class="um-last"><b>${e(name(l))}</b><span class="mut"> • ${e(emailOf(l) || '—')}</span><br>
       <span class="mut">${when(secs(l.lastLogin))} (${ago(secs(l.lastLogin), now)})${l.loginMethod ? ' • ' + e(l.loginMethod) : ''}${l.loginDevice ? ' • ' + e(l.loginDevice) : ''}</span></div>`
    : `<p class="mut">${L('No login recorded yet. It fills in automatically as players open the site.', 'अभी कोई लॉगिन रिकॉर्ड नहीं। प्लेयर्स के साइट खोलते ही यह अपने-आप भरेगा।')}</p>`;
  return `<div class="um-tiles">${tile('👥', L('Total Registered Users', 'कुल रजिस्टर्ड यूज़र'), s.total)}${tile('🟢', L('Currently Online', 'अभी ऑनलाइन'), s.online, 'on')}${tile('📅', L('Today\'s Logins', 'आज के लॉगिन'), s.today)}</div>
  <div class="um-lastbox"><h4>🕑 ${L('Last Login', 'आख़िरी लॉगिन')}</h4>${last}</div>
  <p class="mut um-note">${L('Online = site open in the last 5 minutes. Today\'s logins count each player once. Older accounts fill in when they next open the site.', 'ऑनलाइन = पिछले 5 मिनट में साइट खुली थी। आज के लॉगिन में हर प्लेयर एक बार गिना जाता है। पुराने अकाउंट की जानकारी उनके अगली बार साइट खोलने पर भरेगी।')}</p>`;
}

const match = (u, q) => !q || [name(u), u.email, u.phone, u.ffuid, u.id].some(v => String(v || '').toLowerCase().includes(q));

function listHtml() {
  if (!U.loaded) return '';
  if (U.err) return '';
  const q = U.q.trim().toLowerCase(), now = Date.now();
  const rows = U.list.filter(u => match(u, q)).sort((a, b) => created(b) - created(a));
  const cell = (label, v, cls = '') => `<div class="um-c ${cls}"><span class="um-l">${label}</span><span class="um-v">${v}</span></div>`;
  const day = ms => new Date(ms).toLocaleDateString(C.lang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium' });
  const body = rows.slice(0, U.shown).map(u => {
    const l = secs(u.lastLogin);
    return `<div class="um-row"><div class="um-c um-name"><span class="um-l">${L('Name', 'नाम')}</span><span class="um-v"><i class="um-dot${online(u, now) ? ' on' : ''}" title="${online(u, now) ? L('Online', 'ऑनलाइन') : L('Offline', 'ऑफ़लाइन')}"></i><b>${e(name(u))}</b>${u.role === 'admin' ? ' <span class="badge">admin</span>' : ''}</span>${l ? `<span class="mut um-sub">${L('Last login', 'आख़िरी लॉगिन')}: ${when(l)}</span>` : ''}</div>
      ${cell(L('Email', 'ईमेल'), e(emailOf(u)) || '<span class="mut">—</span>', 'um-mail')}
      ${cell('Free Fire UID', e(u.ffuid) || '<span class="mut">—</span>')}
      ${cell(L('Registered', 'रजिस्ट्रेशन तारीख़'), created(u) ? `<span title="${e(when(created(u)))}">${day(created(u))}</span>` : '<span class="mut">—</span>')}</div>`;
  }).join('');
  return `<p class="mut">${L('Showing', 'दिख रहे')} ${Math.min(U.shown, rows.length)} / ${rows.length}${q ? ` (${L('of', 'कुल')} ${U.list.length})` : ''}</p>
    ${body || `<p class="mut">${L('No users found.', 'कोई यूज़र नहीं मिला।')}</p>`}
    ${rows.length > U.shown ? `<button class="s" data-act="umMore">${L('Show more', 'और दिखाएँ')}</button>` : ''}`;
}

// Updates only the numbers and the list, so the search box keeps focus and the rest of the admin page is not redrawn.
function refresh() {
  const s = document.getElementById('umStats'), l = document.getElementById('umList');
  if (s) s.innerHTML = statsHtml();
  if (l) l.innerHTML = listHtml();
}

actions.umMore = () => { U.shown += PAGE; refresh(); };
document.addEventListener('input', ev => {
  if (ev.target.id !== 'umq') return;
  U.q = ev.target.value; U.shown = PAGE; refresh();
});

export function panel() {
  if (!C.isAdmin()) return '';
  start();
  return `<div class="card um" id="um"><h3>👥 ${L('User Management & Login Analytics', 'यूज़र मैनेजमेंट और लॉगिन एनालिटिक्स')}</h3>
  <div id="umStats">${statsHtml()}</div>
  <input id="umq" type="search" autocomplete="off" placeholder="🔍 ${L('Search name, email or Free Fire UID', 'नाम, ईमेल या Free Fire UID खोजें')}" value="${e(U.q)}">
  <div id="umList">${listHtml()}</div></div>`;
}
