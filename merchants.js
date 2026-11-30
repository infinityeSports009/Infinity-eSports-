// TranzUPI merchant features: an honest status panel, NOT an integration.
// The TranzUPI documentation we have covers only create-order, check-order-status and the webhook. It documents no API
// for Connect Merchant, Smart Routing, Connected Merchant List, Merchant Active Status, Session Status or Manage, so
// this panel fetches nothing and shows no invented data. See functions/src/merchants.js and
// docs/TRANZUPI_MERCHANT_FEATURES.md for where to plug a real API in once TranzUPI provides one.
import { L, e } from './core.js';

export const PROVIDERS = ['Paytm for Business', 'BharatPe Merchant', 'PhonePe for Business', 'FamPay Personal UPI'];
export const FEATURES = [
  ['Connect Merchant', 'मर्चेंट कनेक्ट करना'], ['Smart Routing', 'स्मार्ट रूटिंग'], ['Connected Merchant List', 'कनेक्टेड मर्चेंट की सूची'],
  ['Merchant Active Status', 'मर्चेंट एक्टिव स्टेटस'], ['Session Status', 'सेशन स्टेटस'], ['Manage', 'मैनेज']
];
export const API_AVAILABLE = false;

export function merchantPanel() {
  return `<div class="card"><h3>🔌 ${L('TranzUPI Merchant Features', 'TranzUPI मर्चेंट फ़ीचर')}</h3>
  <p class="no">⚠️ ${L('No API available. TranzUPI has not provided an API for these features, so they cannot be controlled from this website. Use the TranzUPI dashboard.', 'API उपलब्ध नहीं है। TranzUPI ने इन फ़ीचर की API नहीं दी है, इसलिए इन्हें इस वेबसाइट से नहीं चलाया जा सकता। TranzUPI डैशबोर्ड इस्तेमाल करें।')}</p>
  ${FEATURES.map(([en, hi]) => `<div class="row between line"><span>${L(en, hi)}</span><span class="mut">${L('Dashboard only', 'सिर्फ़ डैशबोर्ड')}</span></div>`).join('')}
  <p class="mut" style="margin-top:10px">${L('Providers TranzUPI supports:', 'TranzUPI इन प्रोवाइडर को सपोर्ट करता है:')}</p>
  <ul class="mut" style="margin:4px 0 10px 18px">${PROVIDERS.map(p => `<li>${e(p)}</li>`).join('')}</ul>
  <a class="btn c" href="https://www.tranzupi.com" target="_blank" rel="noopener noreferrer">${L('Open TranzUPI', 'TranzUPI खोलें')}</a>
  <p class="mut">${L('Payments on this site (create order, status check, webhook) work independently of these features.', 'इस साइट के पेमेंट (ऑर्डर बनाना, स्टेटस जाँच, वेबहुक) इन फ़ीचर के बिना भी चलते हैं।')}</p></div>`;
}
