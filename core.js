// Shared context and helpers for the Round 3 modules.
export const C = {}; // filled by setup() with live getters from index.html

export const L = (en, hi) => C.L(en, hi);
export const e = s => C.e(s);
export const toast = m => C.toast(m);
export const safeUrl = u => (/^https:\/\/[^\s"'<>]+$/i.test(u || '') ? u : '');
export const loc = (o, k) => (C.lang === 'hi' && o[k + '_hi']) || o[k] || '';
export const when = ms => new Date(ms).toLocaleString(C.lang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export const secs = v => (v?.seconds ? v.seconds * 1000 : v || 0);
export const appUrl = hash => location.origin + location.pathname + '#' + hash;
export const store = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } }
};

export function online() {
  if (navigator.onLine) return true;
  toast(L('You are offline. Connect to the internet and try again.', 'आप ऑफ़लाइन हैं। इंटरनेट जोड़कर दोबारा कोशिश करें।'));
  return false;
}

// Writes HTML only when it changed, so videos and scroll positions survive snapshot re-renders.
let lastHtml = '', lastNode = null;
export function put(html) {
  if (html === lastHtml && lastNode && C.A.firstChild === lastNode) return false;
  C.A.innerHTML = html;
  lastHtml = html;
  lastNode = C.A.firstChild;
  return true;
}

// Click delegation: <button data-act="name" data-id="..."> avoids inline JS with user data.
export const actions = {};
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) { ev.preventDefault(); actions[el.dataset.act](el.dataset.id, el); }
});

export function dialog(html) {
  C.dlg.innerHTML = `${html}<div class="row"><button class="s" data-act="close">${L('Close', 'बंद करें')}</button></div>`;
  if (!C.dlg.open) C.dlg.showModal();
}
actions.close = () => C.dlg.close();

// Shows a message inside the open dialog (element id "pe"). Returns false so callers can `return dlgMsg(...)`.
export function dlgMsg(text, bad = true) {
  const el = document.getElementById('pe');
  if (el) { el.textContent = text; el.className = bad ? 'no' : 'mut'; }
  return false;
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast(L('Copied ✅', 'कॉपी हो गया ✅')); }
  catch (_) { prompt(L('Copy this:', 'इसे कॉपी करें:'), text); }
}

export function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const badge = wins => {
  if (wins >= 10) return `<span class="badge">👑 ${L('Legend', 'लीजेंड')}</span>`;
  if (wins >= 5) return `<span class="badge">💎 ${L('Champion', 'चैंपियन')}</span>`;
  return wins >= 1 ? `<span class="badge">🏆 ${L('Winner', 'विजेता')}</span>` : '';
};

// Social links saved by the admin (Firestore settings/links). index.html keeps this object up to date.
export const links = {};
export const setLinks = o => { Object.keys(links).forEach(k => delete links[k]); Object.assign(links, o || {}); };
// Saved link if the admin set one (https only), otherwise the fallback (the old hard-coded link).
export const socialHref = (key, fallback = '') => safeUrl(links[key]) || fallback;
// Any logo/button marked data-social="instagram|youtube|telegram|whatsapp" opens the saved link on click.
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-social]');
  if (!el) return;
  const url = socialHref(el.dataset.social, el.getAttribute('href') || '');
  if (!safeUrl(url)) return;
  ev.preventDefault();
  window.open(url, '_blank', 'noopener,noreferrer');
}, true);
