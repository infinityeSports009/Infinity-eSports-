// Browser side of the payment system: thin wrappers around the payment API (the Cloudflare Worker in /worker).
// The browser never sees the TranzUPI user_token; it only receives the hosted payment URL for one order.
import { C, L } from './core.js';

// >>> PASTE YOUR CLOUDFLARE WORKER URL HERE (no slash at the end), e.g. 'https://infinity-pay.yourname.workers.dev'
export const API_BASE = 'https://infinity-pay.himanshubhai9682.workers.dev';

const call = async (name, data) => {
  const user = C.auth?.currentUser;
  if (!user) throw Object.assign(new Error(L('Please log in first.', 'पहले लॉगिन करें।')), { code: 'unauthenticated' });
  if (!/^https:\/\//i.test(API_BASE)) throw Object.assign(new Error('Failed to fetch'), { code: 'unavailable' }); // not set up yet
  let res;
  try {
    res = await fetch(`${API_BASE.replace(/\/+$/, '')}/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (await user.getIdToken()) },
      body: JSON.stringify(data || {})
    });
  } catch { throw Object.assign(new Error('Failed to fetch'), { code: 'unavailable' }); }
  let j = null; try { j = await res.json(); } catch { /* not JSON */ }
  if (res.ok && j?.ok) return j.data;
  throw Object.assign(new Error(j?.message || 'internal'), { code: j?.code || 'internal' });
};

// Readable text for an error thrown by call() (business messages come from the server as they are).
export function errText(x) {
  const code = String(x?.code || '').replace('functions/', '');
  if ((code === 'not-found' && /^not[_ ]?found$/i.test(String(x?.message || '').trim())) || /^(internal|failed to fetch|load failed)$/i.test(String(x?.message || '').trim())) return L('The payment service is not live yet. Please try later.', 'पेमेंट सर्विस अभी चालू नहीं है। बाद में कोशिश करें।');
  if (code === 'internal' || code === 'unknown' || code === 'unavailable' && !x?.message) return L('Something went wrong. Please try again.', 'कुछ गड़बड़ हो गई। दोबारा कोशिश करें।');
  return x?.message || L('Something went wrong. Please try again.', 'कुछ गड़बड़ हो गई। दोबारा कोशिश करें।');
}

// Player
export const createDeposit = amount => call('createDepositOrder', { amount });
export const verifyDeposit = orderId => call('verifyDepositOrder', { orderId });
export const joinPaidTournament = (tid, team) => call('joinPaidTournament', { tid, team });
export const requestWithdrawal = data => call('requestWithdrawal', data);
// Admin
export const decideWithdrawal = (id, action, extra = {}) => call('adminDecideWithdrawal', { id, action, ...extra });
export const adjustWallet = data => call('adminAdjustWallet', data);
