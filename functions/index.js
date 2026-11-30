"use strict";
/**
 * Infinity eSports - TranzUPI payment backend (Firebase Cloud Functions v2)
 *
 * Functions:
 *   createOrder    (callable)  -> order बनाता है, TranzUPI hosted payment URL लौटाता है
 *   verifyOrder    (callable)  -> payment page से लौटने पर status check + wallet credit
 *   paymentWebhook (HTTPS)     -> TranzUPI webhook (HMAC + verify_key + status API check)
 *   mockPay        (HTTPS)     -> सिर्फ़ TEST के लिए (TRANZUPI_MODE=mock)
 *
 * API key / secrets सिर्फ़ यहीं (Secret Manager) रहते हैं, website में कभी नहीं।
 * TranzUPI के docs से जो बातें match करनी हैं, वो सब नीचे "ADAPTER" सेक्शन में हैं।
 */

const { setGlobalOptions } = require("firebase-functions/v2");
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const admin = require("firebase-admin");
const crypto = require("crypto");

admin.initializeApp();
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

setGlobalOptions({ region: "asia-south1", maxInstances: 10 });

// ---------- Secrets & params ----------
const API_KEY = defineSecret("TRANZUPI_API_KEY"); // user_token
const HMAC_SECRET = defineSecret("TRANZUPI_HMAC_SECRET"); // HMAC off हो तो कुछ भी डाल दें (जैसे "unused")
const VERIFY_KEY = defineSecret("TRANZUPI_VERIFY_KEY"); // webhook का verify_key

const MODE = defineString("TRANZUPI_MODE", { default: "live" }); // "live" | "mock"
const HMAC_ENABLED = defineString("HMAC_ENABLED", { default: "false" }); // "true" | "false"
const SITE_URL = defineString("SITE_URL", { default: "https://YOUR-USERNAME.github.io/YOUR-REPO" });

// ---------- Project config (अपने मौजूदा wallet के हिसाब से बदलें) ----------
const CFG = {
  USERS_COLLECTION: "users", // users/{uid}
  WALLET_FIELD: "walletBalance", // users/{uid}.walletBalance (number)
  TXN_COLLECTION: "transactions", // wallet history
  MIN_AMOUNT: 10, // ₹ (पूरे रुपये)
  MAX_AMOUNT: 5000,
  MAX_PENDING_ORDERS: 10,
};

// =====================================================================
// ADAPTER - TranzUPI docs के हिसाब से सिर्फ़ यही हिस्सा edit करना है
// नीचे की values UNVERIFIED हैं (docs नहीं मिले थे), इन्हें docs से मिलाएँ।
// =====================================================================
const GW = {
  CREATE_URL: "https://tranzupi.com/api/create-order", // TODO: docs से
  STATUS_URL: "https://tranzupi.com/api/check-order-status", // TODO: docs से
  BODY_FORMAT: "form", // "form" (x-www-form-urlencoded) या "json"
  TIMEOUT_MS: 15000,
  HMAC_HEADER: "x-signature", // TODO: signature किस header में आता है
};

function buildCreateBody({ order_id, amount, redirect_url, uid }) {
  return {
    user_token: API_KEY.value(),
    order_id,
    amount: String(amount),
    redirect_url,
    remark1: uid, // txn_remark में लौटेगा
    remark2: "wallet_deposit",
  };
}

function parseCreateResponse(json) {
  const ok = json && (json.status === true || json.status === "true");
  return {
    ok: !!ok,
    paymentUrl: json && json.result && (json.result.payment_url || json.result.url),
    message: (json && json.message) || (json && json.msg) || "",
  };
}

function buildStatusBody({ order_id }) {
  return { user_token: API_KEY.value(), order_id };
}

function parseStatusResponse(json) {
  const r = (json && json.result) || {};
  const found = !!(json && (json.status === true || json.status === "true") && json.result);
  return {
    found,
    status: String(r.status || r.txn_status || "").toUpperCase(), // result.status
    amount: Number(r.amount !== undefined ? r.amount : r.txn_amount),
    utr: r.utr || r.utr_number || "",
    txn_remark: r.remark1 || r.txn_remark || "",
    paymentTime: r.date || r.txn_date || r.payment_time || "",
  };
}

// webhook payload से order_id और verify_key निकालना
function extractWebhook(payload) {
  const p = payload || {};
  return {
    order_id: String(p.order_id || (p.result && p.result.order_id) || ""),
    verify_key: String(p.verify_key || (p.result && p.result.verify_key) || ""),
  };
}
// =====================================================================

const SUCCESS_SET = new Set(["SUCCESS"]);
const FAILED_SET = new Set(["FAILED", "FAILURE", "EXPIRED", "CANCELLED", "CANCELED"]);
const ORDER_ID_RE = /^[A-Z0-9]{8,40}$/;

// ---------- helpers ----------
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function verifyHmac(req) {
  if (HMAC_ENABLED.value() !== "true") return true;
  let sig = String(req.get(GW.HMAC_HEADER) || "").trim().toLowerCase();
  sig = sig.replace(/^sha256=/, "");
  if (!sig || !req.rawBody) return false;
  const calc = crypto.createHmac("sha256", HMAC_SECRET.value()).update(req.rawBody).digest("hex");
  return safeEqual(sig, calc);
}

async function postGateway(url, body) {
  const asJson = GW.BODY_FORMAT === "json";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GW.TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": asJson ? "application/json" : "application/x-www-form-urlencoded" },
      body: asJson ? JSON.stringify(body) : new URLSearchParams(body).toString(),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      json = { _raw: text.slice(0, 500) };
    }
    return { httpStatus: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

const isMock = () => MODE.value() === "mock";

function mockPayUrl(order_id) {
  return `https://asia-south1-${process.env.GCLOUD_PROJECT}.cloudfunctions.net/mockPay?order_id=${order_id}`;
}

// Gateway से order की असली status (Check Order Status API)
async function fetchGatewayStatus(order_id) {
  if (isMock()) {
    const m = await db.collection("mock_gateway").doc(order_id).get();
    if (!m.exists) return { found: false };
    const d = m.data();
    return { found: true, status: d.status, amount: d.amount, utr: d.utr, txn_remark: d.txn_remark, paymentTime: d.paymentTime };
  }
  const { json } = await postGateway(GW.STATUS_URL, buildStatusBody({ order_id }));
  const parsed = parseStatusResponse(json);
  parsed.raw = JSON.stringify(json).slice(0, 1500);
  return parsed;
}

// ---------- core: status check + एक ही बार wallet credit ----------
async function processOrder(order_id, source) {
  const ref = db.collection("orders").doc(order_id);
  const snap = await ref.get();
  if (!snap.exists) return { state: "UNKNOWN_ORDER" };
  const order = snap.data();

  if (order.credited === true) return { state: "ALREADY_CREDITED", amount: order.amount };

  const st = await fetchGatewayStatus(order_id);
  if (!st.found) return { state: "PENDING" };

  if (FAILED_SET.has(st.status)) {
    if (order.status === "PENDING") {
      await ref.update({ status: "FAILED", gatewayStatus: st.status, updatedAt: FieldValue.serverTimestamp() });
    }
    return { state: "FAILED" };
  }
  if (!SUCCESS_SET.has(st.status)) return { state: "PENDING" };

  // SUCCESS: amount server में saved amount से match होना चाहिए
  if (!Number.isFinite(st.amount) || Math.abs(st.amount - order.amount) > 0.001) {
    await ref.update({
      status: "REVIEW",
      reviewReason: "amount_mismatch_or_missing",
      gatewayAmount: Number.isFinite(st.amount) ? st.amount : null,
      gateway_last: st.raw || "",
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.error("AMOUNT MISMATCH", order_id, st.amount, order.amount);
    return { state: "REVIEW" };
  }

  const creditRef = db.collection("wallet_credits").doc(order_id);
  const userRef = db.collection(CFG.USERS_COLLECTION).doc(order.uid);
  const txnRef = db.collection(CFG.TXN_COLLECTION).doc("dep_" + order_id);

  const result = await db.runTransaction(async (t) => {
    const [c, o, u] = await Promise.all([t.get(creditRef), t.get(ref), t.get(userRef)]);
    if (c.exists || o.data().credited === true) return "ALREADY_CREDITED";
    if (!u.exists) throw new Error("user doc missing: " + order.uid);

    const before = Number(u.data()[CFG.WALLET_FIELD] || 0);
    const after = before + order.amount;

    t.update(userRef, { [CFG.WALLET_FIELD]: FieldValue.increment(order.amount) });
    t.set(creditRef, { order_id, uid: order.uid, amount: order.amount, source, at: FieldValue.serverTimestamp() });
    t.update(ref, {
      status: "SUCCESS",
      credited: true,
      utr: st.utr || "",
      txn_remark: st.txn_remark || "",
      paymentTime: st.paymentTime || "",
      paidAt: FieldValue.serverTimestamp(),
      gatewayStatus: st.status,
      gateway_last: st.raw || "",
      updatedAt: FieldValue.serverTimestamp(),
    });
    t.set(txnRef, {
      uid: order.uid,
      type: "deposit",
      method: "TranzUPI",
      amount: order.amount,
      order_id,
      utr: st.utr || "",
      status: "SUCCESS",
      balanceBefore: before,
      balanceAfter: after,
      createdAt: FieldValue.serverTimestamp(),
    });
    return "CREDITED";
  });

  return { state: result, amount: order.amount };
}

// ---------- 1) Create Order ----------
exports.createOrder = onCall({ secrets: [API_KEY] }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Login जरूरी है");
  const uid = req.auth.uid;
  const amount = Number(req.data && req.data.amount);
  if (!Number.isInteger(amount) || amount < CFG.MIN_AMOUNT || amount > CFG.MAX_AMOUNT) {
    throw new HttpsError("invalid-argument", `Amount ₹${CFG.MIN_AMOUNT} से ₹${CFG.MAX_AMOUNT} के बीच (पूरे रुपये) होना चाहिए`);
  }

  const pending = await db.collection("orders").where("uid", "==", uid).where("status", "==", "PENDING").limit(CFG.MAX_PENDING_ORDERS).get();
  if (pending.size >= CFG.MAX_PENDING_ORDERS) {
    throw new HttpsError("resource-exhausted", "बहुत सारे pending orders हैं, थोड़ी देर बाद कोशिश करें");
  }

  const order_id = "INF" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(4).toString("hex").toUpperCase();
  const site = SITE_URL.value().replace(/\/+$/, "");
  const redirect_url = `${site}/?payment=return&order_id=${order_id}`;
  const ref = db.collection("orders").doc(order_id);

  await ref.set({
    order_id, uid, amount,
    status: "PENDING", credited: false,
    redirect_url, mode: MODE.value(),
    createdAt: FieldValue.serverTimestamp(),
  });

  try {
    if (isMock()) {
      return { order_id, payment_url: mockPayUrl(order_id) };
    }
    const { json } = await postGateway(GW.CREATE_URL, buildCreateBody({ order_id, amount, redirect_url, uid }));
    const p = parseCreateResponse(json);
    if (!p.ok || !p.paymentUrl) {
      console.error("CreateOrder failed", JSON.stringify(json).slice(0, 500));
      await ref.update({ status: "FAILED", reviewReason: "create_failed", updatedAt: FieldValue.serverTimestamp() });
      throw new HttpsError("internal", "Payment शुरू नहीं हो सका: " + (p.message || "gateway error"));
    }
    await ref.update({ payment_url: p.paymentUrl });
    return { order_id, payment_url: p.paymentUrl };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    console.error("createOrder error", e);
    await ref.update({ status: "FAILED", reviewReason: "create_exception", updatedAt: FieldValue.serverTimestamp() });
    throw new HttpsError("internal", "Payment gateway से connect नहीं हो पाया");
  }
});

// ---------- 2) Verify (user payment page से वापस आए, या balance refresh) ----------
exports.verifyOrder = onCall({ secrets: [API_KEY] }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Login जरूरी है");
  const order_id = String((req.data && req.data.order_id) || "");
  if (!ORDER_ID_RE.test(order_id)) throw new HttpsError("invalid-argument", "Invalid order_id");
  const snap = await db.collection("orders").doc(order_id).get();
  if (!snap.exists || snap.data().uid !== req.auth.uid) throw new HttpsError("not-found", "Order नहीं मिला");
  const r = await processOrder(order_id, "verifyOrder");
  return { state: r.state, amount: r.amount || snap.data().amount };
});

// ---------- 3) Webhook ----------
exports.paymentWebhook = onRequest({ secrets: [API_KEY, HMAC_SECRET, VERIFY_KEY] }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("Method Not Allowed");

  const log = async (order_id, result) => {
    try {
      await db.collection("webhook_logs").add({ order_id: order_id || "", result, at: FieldValue.serverTimestamp() });
    } catch (e) { /* log fail से flow नहीं रुकना चाहिए */ }
  };

  try {
    if (!verifyHmac(req)) {
      await log("", "BAD_HMAC");
      return res.status(401).send("Invalid signature");
    }
    const { order_id, verify_key } = extractWebhook(req.body);
    if (!verify_key || !safeEqual(verify_key, VERIFY_KEY.value())) {
      await log(order_id, "BAD_VERIFY_KEY");
      return res.status(401).send("Invalid verify_key");
    }
    if (!ORDER_ID_RE.test(order_id)) {
      await log(order_id, "BAD_ORDER_ID");
      return res.status(400).send("Invalid order_id");
    }
    const r = await processOrder(order_id, "webhook");
    await log(order_id, r.state);
    return res.status(200).send("OK");
  } catch (e) {
    console.error("webhook error", e);
    await log("", "ERROR");
    return res.status(500).send("Error"); // gateway retry करेगा; duplicate credit नहीं होगा
  }
});

// ---------- 4) MOCK gateway (सिर्फ़ TRANZUPI_MODE=mock में) ----------
exports.mockPay = onRequest(async (req, res) => {
  if (!isMock()) return res.status(404).send("Not found");
  const order_id = String(req.query.order_id || "");
  if (!ORDER_ID_RE.test(order_id)) return res.status(400).send("bad order_id");
  const snap = await db.collection("orders").doc(order_id).get();
  if (!snap.exists) return res.status(404).send("order not found");
  const order = snap.data();
  const result = String(req.query.result || "");

  if (!result) {
    const base = `?order_id=${order_id}&result=`;
    return res.status(200).send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:sans-serif;background:#0B0F19;color:#fff;text-align:center;padding:40px">
<h2>TEST Payment (Mock)</h2><p>Order: ${order_id}<br>Amount: ₹${order.amount}</p>
<p><a style="color:#0B0F19;background:#00E5FF;padding:12px 24px;border-radius:8px;text-decoration:none" href="${base}success">Pay SUCCESS</a></p>
<p><a style="color:#fff;background:#b00020;padding:12px 24px;border-radius:8px;text-decoration:none" href="${base}fail">Pay FAIL</a></p></body>`);
  }

  await db.collection("mock_gateway").doc(order_id).set({
    status: result === "success" ? "SUCCESS" : "FAILED",
    amount: order.amount,
    utr: "MOCK" + Date.now(),
    txn_remark: order.uid,
    paymentTime: new Date().toISOString(),
  });
  if (result === "success") await processOrder(order_id, "mockWebhook");
  return res.redirect(302, order.redirect_url);
});
