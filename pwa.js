// Service worker, install prompt, offline banner and per-page titles.
import { C, L, actions, put, toast } from './core.js';

let installEvent = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function startPWA() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err));
  addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); installEvent = ev; C.render(); });
  addEventListener('appinstalled', () => { installEvent = null; C.render(); });
  const bar = () => { document.getElementById('offline').hidden = navigator.onLine; };
  addEventListener('online', bar);
  addEventListener('offline', bar);
  bar();
}
actions.install = async () => {
  if (installEvent) { installEvent.prompt(); await installEvent.userChoice; installEvent = null; return C.render(); }
  toast(/iphone|ipad|ipod/i.test(navigator.userAgent)
    ? L('In Safari tap Share, then "Add to Home Screen".', 'Safari में Share दबाएँ, फिर "Add to Home Screen" चुनें।')
    : L('Open the browser menu and choose "Install app" or "Add to Home screen".', 'ब्राउज़र मेनू खोलें और "Install app" या "Add to Home screen" चुनें।'));
};

const LINKS = [['calendar', '📅', 'Calendar', 'कैलेंडर'], ['notifications', '🔔', 'Notifications', 'नोटिफ़िकेशन'], ['gallery', '🖼', 'Gallery', 'गैलरी'], ['fame', '🏆', 'Hall of Fame', 'हॉल ऑफ फेम'], ['news', '📰', 'News & Events', 'न्यूज़ और इवेंट'], ['blog', '📝', 'Blog', 'ब्लॉग'], ['patch', '🛠', 'Patch Notes', 'पैच नोट्स'], ['faq', '❓', 'FAQ', 'FAQ'], ['contact', '✉️', 'Contact', 'संपर्क'], ['report', '🚩', 'Report Player', 'प्लेयर रिपोर्ट']];
export function morePage() {
  const extra = C.isAdmin() ? [['analytics', '📊', 'Analytics', 'एनालिटिक्स'], ['admin', '⚙️', 'Admin Panel', 'एडमिन पैनल']] : [];
  put(`<h2>${L('More', 'और')}</h2><div class="menu">${[...LINKS, ...extra].map(([h, icon, en, hi]) => `<a class="card item" href="#${h}"><b>${icon}</b>${L(en, hi)}</a>`).join('')}</div>
  ${standalone() ? '' : `<button data-act="install">📲 ${L('Install app', 'ऐप इंस्टॉल करें')}</button>`}`);
}

const TITLES = {
  home: ['Free Fire MAX Tournaments', 'Free Fire MAX टूर्नामेंट'], tournaments: ['Tournaments', 'टूर्नामेंट'], calendar: ['Tournament Calendar', 'टूर्नामेंट कैलेंडर'], board: ['Leaderboard', 'लीडरबोर्ड'], fame: ['Hall of Fame', 'हॉल ऑफ फेम'], news: ['News & Events', 'न्यूज़ और इवेंट'], gallery: ['Gallery', 'गैलरी'], blog: ['Blog', 'ब्लॉग'], patch: ['Patch Notes', 'पैच नोट्स'], faq: ['FAQ', 'FAQ'], contact: ['Contact', 'संपर्क'], report: ['Report Player', 'प्लेयर रिपोर्ट'], notifications: ['Notifications', 'नोटिफ़िकेशन']
};
export function updateMeta(page, id) {
  const record = page === 't' ? C.tours.find(t => t.id === id) : page === 'blog' && id ? C.posts.find(p => p.id === id) : null;
  const title = `${record?.title || L(...(TITLES[page] || ['Infinity Esports', 'इन्फिनिटी ईस्पोर्ट्स']))} | Infinity Esports`;
  if (document.title !== title) document.title = title;
  const desc = record
    ? (page === 't' ? `${record.title}: ${record.game} ${record.mode}. Entry ₹${record.fee}, prize ₹${record.prize}.` : String(record.body || record.title).slice(0, 155))
    : L('Join daily Free Fire MAX squad tournaments, track your stats and climb the leaderboard.', 'रोज़ के Free Fire MAX स्क्वाड टूर्नामेंट में जुड़ें, अपने स्टैट्स देखें और लीडरबोर्ड पर ऊपर आएँ।');
  document.querySelector('meta[name="description"]').content = desc;
}
