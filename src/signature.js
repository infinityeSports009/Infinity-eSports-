// Webhook signature check: HMAC-SHA256 of the RAW request body, keyed with TRANZUPI_WEBHOOK_SECRET.
//
// ASSUMPTION (confirm with the TranzUPI dashboard / docs before going live): the signature is the HMAC-SHA256 of the
// raw body, sent as hex (optionally prefixed "sha256=") or base64, in the header named by TRANZUPI_SIGNATURE_HEADER.
// The webhook is NEVER trusted on its own: deposits.js re-checks every order with check-order-status before crediting.
import { createHmac } from 'node:crypto';
import { safeEqual } from './util.js';

export const hmacHex = (rawBody, secret) => createHmac('sha256', secret).update(rawBody).digest('hex');
export const hmacBase64 = (rawBody, secret) => createHmac('sha256', secret).update(rawBody).digest('base64');

export function verifySignature({ rawBody, headerValue, secret }) {
  if (!secret || !headerValue || rawBody === undefined || rawBody === null) return false;
  const got = String(headerValue).trim().replace(/^sha256=/i, '');
  if (!got) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  return safeEqual(got.toLowerCase(), hmacHex(body, secret)) || safeEqual(got, hmacBase64(body, secret));
}
