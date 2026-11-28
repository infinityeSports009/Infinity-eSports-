// Tournament page, QR join, share, poster and calendar.
import { C, L, e, actions, put, dialog, copy, download, toast, when, appUrl, badge } from './core.js';
import { qrMatrix } from './qr.js';
import { collection, query, where, getDocs } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const find = id => C.tours.find(t => t.id === id);
export const status = t => (t.start > Date.now() ? 'Upcoming' : t.done ? 'Completed' : 'Live');
const tourUrl = id => appUrl('t/' + id);

export function drawQR(ctx, text, x, y, size) {
  const m = qrMatrix(text), n = m.length, quiet = 4, cell = Math.floor(size / (n + quiet * 2));
  const off = Math.floor((size - cell * n) / 2);
  ctx.fillStyle = '#fff'; ctx.fillRect(x, y, size, size);
  ctx.fillStyle = '#000';
  m.forEach((row, r) => row.forEach((on, c) => { if (on) ctx.fillRect(x + off + c * cell, y + off + r * cell, cell, cell); }));
}

export function showQR(title, url) {
  dialog(`<h3>${e(title)}</h3><canvas id="qrc" width="600" height="600" class="qr" role="img" aria-label="QR"></canvas>
  <p class="mut">${L('Scan with your phone camera to open and join.', 'खोलने और जुड़ने के लिए फ़ोन कैमरा से स्कैन करें।')}</p>
  <div class="row"><button data-act="qrSave">${L('Download QR', 'QR डाउनलोड करें')}</button><button class="c" data-act="copyText" data-id="${e(url)}">${L('Copy link', 'लिंक कॉपी करें')}</button></div>`);
  drawQR(document.getElementById('qrc').getContext('2d'), url, 0, 0, 600);
}
actions.copyText = text => copy(text);
actions.qrSave = () => document.getElementById('qrc').toBlob(b => download('infinity-qr.png', b));
actions.tqr = id => { const t = find(id); if (t) showQR(t.title, tourUrl(id)); };

/* ---------- Share ---------- */
const shareText = t => `🔥 ${t.title}\n🎮 ${t.game} • ${t.mode}\n🗓 ${when(t.start)}\n💰 ${L('Entry', 'एंट्री')} ₹${t.fee} • ${L('Prize', 'इनाम')} ₹${t.prize}`;
actions.share = async id => {
  const t = find(id); if (!t) return;
  const text = shareText(t), url = tourUrl(id);
  if (navigator.share) {
    try { await navigator.share({ title: t.title, text, url }); return; }
    catch (x) { if (x.name === 'AbortError') return; }
  }
  const full = encodeURIComponent(text + '\n' + url);
  dialog(`<h3>${L('Share tournament', 'टूर्नामेंट शेयर करें')}</h3><div class="row">
  <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${full}">WhatsApp</a>
  <a class="btn" target="_blank" rel="noopener" href="https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}">Telegram</a>
  <button class="c" data-act="copyText" data-id="${e(text + '\n' + url)}">${L('Copy', 'कॉपी करें')}</button></div>`);
};

/* ---------- Poster (1080x1350 PNG drawn on canvas) ---------- */
function wrap(ctx, text, maxW, maxLines) {
  const lines = [''];
  for (const word of String(text).split(/\s+/)) {
    const next = (lines.at(-1) + ' ' + word).trim();
    if (ctx.measureText(next).width <= maxW || !lines.at(-1)) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] += '…'; }
  return lines;
}
export function makePoster(t) {
  const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1350;
  const c = cv.getContext('2d'), font = (px, w = 700) => { c.font = `${w} ${px}px system-ui, sans-serif`; };
  const g = c.createLinearGradient(0, 0, 1080, 1350);
  g.addColorStop(0, '#0B0F19'); g.addColorStop(1, '#17233f');
  c.fillStyle = g; c.fillRect(0, 0, 1080, 1350);
  c.strokeStyle = '#FFB800'; c.lineWidth = 8; c.strokeRect(30, 30, 1020, 1290);
  c.textAlign = 'center';
  c.fillStyle = '#FFB800'; font(52, 800); c.fillText('♾️ INFINITY ESPORTS', 540, 140);
  c.fillStyle = '#00E5FF'; font(34); c.fillText(`${t.game} • ${t.mode}`, 540, 210);
  c.fillStyle = '#fff'; font(76, 800);
  wrap(c, t.title, 940, 3).forEach((line, i) => c.fillText(line, 540, 330 + i * 88, 960));
  font(40, 500); c.fillStyle = '#e8ecf5'; c.fillText('🗓 ' + when(t.start), 540, 630);
  [[L('ENTRY', 'एंट्री'), '₹' + t.fee], [L('PRIZE', 'इनाम'), '₹' + t.prize], [L('SLOTS', 'स्लॉट'), String(t.slots)]].forEach(([k, v], i) => {
    const x = 90 + i * 310;
    c.fillStyle = '#ffffff14'; c.fillRect(x, 690, 280, 170);
    c.fillStyle = '#8b94a8'; font(28); c.fillText(k, x + 140, 745);
    c.fillStyle = '#FFB800'; font(54, 800); c.fillText(v, x + 140, 825, 260);
  });
  drawQR(c, tourUrl(t.id), 360, 900, 360);
  c.fillStyle = '#fff'; font(34); c.fillText(L('Scan to join', 'जुड़ने के लिए स्कैन करें'), 540, 1290);
  return cv;
}
actions.poster = id => {
  const t = find(id); if (!t) return;
  makePoster(t).toBlob(blob => {
    if (!blob) return toast(L('Could not create the poster.', 'पोस्टर नहीं बन पाया।'));
    download(`infinity-${t.id}-poster.png`, blob);
  }, 'image/png');
};

/* ---------- Calendar export ---------- */
const utc = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, m => '\\' + m);
export function icsFor(list, alarmMin) {
  const events = list.map(t => ['BEGIN:VEVENT', `UID:${t.id}@infinity-esports`, `DTSTAMP:${utc(Date.now())}`, `DTSTART:${utc(t.start)}`, `DTEND:${utc(t.start + 36e5)}`,
    `SUMMARY:${icsText(t.title)}`, `DESCRIPTION:${icsText(shareText(t) + '\n' + tourUrl(t.id))}`, `URL:${tourUrl(t.id)}`,
    'BEGIN:VALARM', `TRIGGER:-PT${alarmMin}M`, 'ACTION:DISPLAY', `DESCRIPTION:${icsText(t.title)}`, 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Infinity Esports//EN', ...events, 'END:VCALENDAR'].join('\r\n');
}
actions.ics = id => { const t = find(id); if (t) download(`infinity-${id}.ics`, new Blob([icsFor([t], 15)], { type: 'text/calendar' })); };
const gcal = t => `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(t.title)}&dates=${utc(t.start)}/${utc(t.start + 36e5)}&details=${encodeURIComponent(tourUrl(t.id))}`;

/* ---------- Buttons shared by list cards and detail page ---------- */
export function tourTools(t) {
  const wins = t.winners?.length ? `<p>${badge(1)} <b>${t.winners.map(w => e(w.ign)).join(', ')}</b></p>` : '';
  const upcoming = t.start > Date.now(), on = C.prof?.reminders?.includes(t.id);
  return `${wins}<div class="row tools">
  <a class="btn s" href="#t/${e(t.id)}">${L('Details', 'विवरण')}</a>
  <button class="s" data-act="tqr" data-id="${e(t.id)}">▦ QR</button>
  <button class="s" data-act="share" data-id="${e(t.id)}">↗ ${L('Share', 'शेयर')}</button>
  <button class="s" data-act="poster" data-id="${e(t.id)}">⬇ ${L('Poster', 'पोस्टर')}</button>
  ${upcoming ? `<button class="${on ? 'c' : 's'}" data-act="remind" data-id="${e(t.id)}">${on ? '🔔 ' + L('Reminder on', 'रिमाइंडर चालू') : '🔕 ' + L('Remind me', 'याद दिलाएँ')}</button>` : ''}</div>`;
}

/* ---------- Match results (public: scores are readable by everyone) ---------- */
const RES = {}; // tournament id -> { rows, at }
function loadResults(id) {
  if (RES[id] && Date.now() - RES[id].at < 60000) return;
  RES[id] = { rows: RES[id]?.rows || null, at: Date.now() };
  getDocs(query(collection(C.db, 'scores'), where('tid', '==', id)))
    .then(q => { RES[id] = { rows: q.docs.map(d => d.data()), at: Date.now() }; C.render(); })
    .catch(() => { RES[id] = { rows: RES[id].rows || [], at: Date.now() }; });
}
function resultsCard(t) {
  loadResults(t.id);
  const rows = RES[t.id]?.rows;
  if (!rows || (!rows.length && !t.done)) return '';
  const list = [...rows].sort((a, b) => (b.win - a.win) || (b.kills - a.kills));
  const total = list.reduce((n, r) => n + (r.kills || 0), 0);
  return `<div class="card"><h3>🏁 ${L('Match Results', 'मैच रिज़ल्ट')}</h3>${list.map(r => `<p class="line">${r.win ? '🏆 ' : ''}<b>${e(r.ign)}</b>${r.teamName ? ' • ' + e(r.teamName) : ''}<br><span class="mut">${r.kills} ${L('kills', 'किल')}</span> ${r.win ? `<b class="ok">${L('WIN', 'जीत')}</b>` : ''}</p>`).join('') || `<p class="mut">${L('Results are not published yet.', 'रिज़ल्ट अभी जारी नहीं हुआ।')}</p>`}${list.length ? `<p class="mut">${L('Total kills', 'कुल किल')}: ${total}</p>` : ''}</div>`;
}

export function detailPage(id) {
  if (!C.loaded) return put('<div class="sk"></div>');
  const t = find(id);
  if (!t) return put(`<div class="card">${L('Tournament not found.', 'टूर्नामेंट नहीं मिला।')} <a href="#tournaments">${L('All tournaments', 'सभी टूर्नामेंट')}</a></div>`);
  put(`${C.tourCard(t)}${resultsCard(t)}<div class="card"><h3>${L('Add to calendar', 'कैलेंडर में जोड़ें')}</h3><div class="row">
  <a class="btn" target="_blank" rel="noopener" href="${gcal(t)}">Google Calendar</a>
  <button class="s" data-act="ics" data-id="${e(t.id)}">.ics ${L('file', 'फ़ाइल')}</button></div></div>`);
}

/* ---------- Month calendar ---------- */
const view = { y: new Date().getFullYear(), m: new Date().getMonth(), day: 0 };
const dayKey = d => new Date(d).toDateString();
actions.calMove = step => {
  const d = new Date(view.y, view.m + Number(step), 1);
  Object.assign(view, { y: d.getFullYear(), m: d.getMonth(), day: 0 }); C.render();
};
actions.calDay = d => { view.day = view.day === +d ? 0 : +d; C.render(); };
actions.icsMonth = () => {
  const list = monthList();
  if (!list.length) return toast(L('No tournaments this month.', 'इस महीने कोई टूर्नामेंट नहीं है।'));
  download('infinity-calendar.ics', new Blob([icsFor(list, 15)], { type: 'text/calendar' }));
};
const monthList = () => C.tours.filter(t => { const d = new Date(t.start); return d.getFullYear() === view.y && d.getMonth() === view.m; });

export function calendarPage() {
  if (!C.loaded) return put('<div class="sk"></div>');
  const locale = C.lang === 'hi' ? 'hi-IN' : 'en-IN', list = monthList();
  const first = new Date(view.y, view.m, 1).getDay(), days = new Date(view.y, view.m + 1, 0).getDate();
  const heads = [...Array(7)].map((_, i) => `<span class="mut">${new Date(2026, 1, 1 + i).toLocaleDateString(locale, { weekday: 'short' })}</span>`).join('');
  let cells = '<span></span>'.repeat(first);
  for (let d = 1; d <= days; d++) {
    const date = new Date(view.y, view.m, d), n = list.filter(t => dayKey(t.start) === date.toDateString()).length;
    cells += `<button class="day${n ? ' has' : ''}${view.day === d ? ' sel' : ''}${date.toDateString() === dayKey(Date.now()) ? ' today' : ''}" data-act="calDay" data-id="${d}">${d}${n ? `<i>${n}</i>` : ''}</button>`;
  }
  const shown = view.day ? list.filter(t => new Date(t.start).getDate() === view.day) : list;
  put(`<h2>📅 ${L('Tournament Calendar', 'टूर्नामेंट कैलेंडर')}</h2><div class="card">
  <div class="row between"><button class="s" data-act="calMove" data-id="-1" aria-label="previous">‹</button><b>${new Date(view.y, view.m).toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</b><button class="s" data-act="calMove" data-id="1" aria-label="next">›</button></div>
  <div class="cal">${heads}${cells}</div><button class="s" data-act="icsMonth">⬇ ${L('Export month (.ics)', 'महीना एक्सपोर्ट करें (.ics)')}</button></div>
  ${shown.map(t => `<a class="card item" href="#t/${e(t.id)}"><b>${e(t.title)}</b><br><span class="mut">${when(t.start)} • ${e(t.game)} • ${C.S(status(t))}</span></a>`).join('') || `<div class="card mut">${L('No tournaments on these dates.', 'इन तारीखों पर कोई टूर्नामेंट नहीं है।')}</div>`}`);
}
