// Browser side of the payment system: thin wrappers around the Cloud Functions in /functions.
// The browser never sees the TranzUPI user_token; it only receives the hosted payment URL for one order.
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js';
import { C, L } from './core.js';
import { FUNCTIONS_REGION } from './config.js';

let fns;
const call = (name, data) => httpsCallable((fns ||= getFunctions(C.app, FUNCTIONS_REGION)), name)(data).then(r => r.data);

// Readable text for an error thrown by httpsCallable (business messages come from the server as they are).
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
