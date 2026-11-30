// Shared constants for the payment / wallet Cloud Functions.
// Keep the amount limits in sync with ../../config.js (the browser shows the same limits).
export const REGION = 'asia-south1'; // Mumbai. Must match FUNCTIONS_REGION in ../../config.js

export const LIMITS = {
  MIN_DEPOSIT: 10,
  MAX_DEPOSIT: 50000,
  MIN_WITHDRAW: 10,
  MAX_WITHDRAW: 50000,
  MAX_ADJUST: 100000,          // one manual wallet credit/debit by the admin
  MAX_PENDING_DEPOSITS: 5,     // open (unpaid) orders one player may have at a time
  MAX_PENDING_WITHDRAWALS: 3,
  CLASH_MS: 36e5               // same rule as index.html joinBlock(): +-1 hour between two tournaments
};

export const DEFAULT_BASE_URL = 'https://www.tranzupi.com';
