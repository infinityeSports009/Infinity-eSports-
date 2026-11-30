// TranzUPI merchant features: structure only, NO integration.
//
// The TranzUPI documentation supplied for this project contains only create-order, check-order-status and the
// webhook. It documents NO API for the dashboard features below, so nothing here calls TranzUPI and nothing
// pretends to. When TranzUPI publishes (and you receive) API documentation for them:
//   1. set `apiAvailable: true` for the feature,
//   2. implement the matching method of `merchantAdapter` below (the Admin UI in ../../merchants.js then calls it
//      through a new admin-only callable),
//   3. never send the user_token to the browser.
import { AppError } from './util.js';

export const PROVIDERS = [
  { id: 'paytm_business', name: 'Paytm for Business' },
  { id: 'bharatpe_merchant', name: 'BharatPe Merchant' },
  { id: 'phonepe_business', name: 'PhonePe for Business' },
  { id: 'fampay_personal_upi', name: 'FamPay Personal UPI' }
];

export const FEATURES = [
  { id: 'connect_merchant', name: 'Connect Merchant', apiAvailable: false },
  { id: 'smart_routing', name: 'Smart Routing', apiAvailable: false },
  { id: 'connected_merchant_list', name: 'Connected Merchant List', apiAvailable: false },
  { id: 'merchant_active_status', name: 'Merchant Active Status', apiAvailable: false },
  { id: 'session_status', name: 'Session Status', apiAvailable: false },
  { id: 'manage', name: 'Manage', apiAvailable: false }
];

const unavailable = feature => () => {
  throw new AppError('unimplemented', `${feature}: TranzUPI has not provided an API for this. Use the TranzUPI dashboard.`);
};

// One method per feature; every method refuses until a real, documented API exists.
export const merchantAdapter = Object.fromEntries(FEATURES.map(f => [f.id, unavailable(f.name)]));
