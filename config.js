// Services you can switch on later. Everything else works without editing this file.

// Phone OTP: Firebase Console > Authentication > Sign-in method > Phone (enable),
// add your domain under Authorized domains, then set this to true.
export const PHONE_OTP_ENABLED = false;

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
