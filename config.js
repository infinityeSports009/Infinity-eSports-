// Services you can switch on later. Everything else works without editing this file.

// Phone OTP: Firebase Console > Authentication > Sign-in method > Phone (enable),
// add your domain under Authorized domains, then set this to true.
export const PHONE_OTP_ENABLED = true;

// Avatar upload: create an *unsigned* upload preset in Cloudinary
// (limit it to images and a small max file size), then fill both values.
export const CLOUDINARY = { cloudName: '', uploadPreset: '' };

// Match reminder: how many minutes before start the user is alerted.
export const REMIND_MIN = 15;

// A registration can be cancelled until this many minutes before the start.
// Keep in sync with the 1800000 (ms) in firestore.rules.
export const CANCEL_BEFORE_MIN = 30;

// Room ID/password are auto-created this many minutes before start (while an admin has the site open).
export const ROOM_AUTO_MIN = 30;

// ---- Payments (TranzUPI) ----
// Region of the Cloud Functions in /functions (must match REGION in functions/src/config.js).
export const FUNCTIONS_REGION = 'asia-south1';

// Amount limits shown in the app. The server enforces the same numbers (functions/src/config.js LIMITS).
export const PAY = {
  MIN_DEPOSIT: 10, MAX_DEPOSIT: 50000,
  MIN_WITHDRAW: 10, MAX_WITHDRAW: 50000,
  QUICK_AMOUNTS: [50, 100, 200, 500]
};
