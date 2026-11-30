# Infinity eSports - TranzUPI Backend: Deploy + Test

Project ID: `infinity-esports-4c08e` | Region: `asia-south1` (Mumbai)

## 0. ज़रूरी बातें
- Cloud Functions के लिए Firebase **Blaze plan** चाहिए (card जोड़ना पड़ता है; free quota के अंदर बिल ₹0)।
- जो API key chat में paste हुई थी, TranzUPI dashboard से **नई generate करें** और सिर्फ़ नीचे वाले `secrets:set` में डालें।
- Admin Panel और बाकी website को हाथ नहीं लगाया गया। सिर्फ़ 3 चीज़ें जुड़ती हैं: `functions/` folder, rules के कुछ नियम, और website में deposit button का छोटा snippet।

## 1. Files रखना
```
your-project/
  firebase.json          (नीचे वाला merge करें)
  functions/
    index.js
    package.json
    .env                 (step 3)
```

`firebase.json` में ये block होना चाहिए (पहले से फ़ाइल है तो सिर्फ़ `functions` जोड़ें):
```json
{ "functions": [ { "source": "functions", "codebase": "default" } ] }
```

## 2. Secrets (API key कोड में नहीं, Secret Manager में)
```
npm i -g firebase-tools
firebase login
firebase use infinity-esports-4c08e
firebase functions:secrets:set TRANZUPI_API_KEY
firebase functions:secrets:set TRANZUPI_VERIFY_KEY
firebase functions:secrets:set TRANZUPI_HMAC_SECRET
```
HMAC TranzUPI पर enabled नहीं है तो `TRANZUPI_HMAC_SECRET` में `unused` डाल दें।
हर command पर value पूछेगा, वहीं paste करें।

## 3. functions/.env
```
TRANZUPI_MODE=mock
HMAC_ENABLED=false
SITE_URL=https://YOUR-USERNAME.github.io/YOUR-REPO
```
पहले `mock` रखें (टेस्ट के लिए)। असली payment के लिए step 7 देखें।

## 4. Deploy
```
cd functions && npm install && cd ..
firebase deploy --only functions
```
Deploy के बाद `paymentWebhook` का URL print होगा। वह इस शक्ल का होगा:
`https://asia-south1-infinity-esports-4c08e.cloudfunctions.net/paymentWebhook`

## 5. Firestore rules (अपने मौजूदा rules में जोड़ें, बाकी न बदलें)
```
match /orders/{id} {
  allow read: if request.auth != null && resource.data.uid == request.auth.uid;
  allow write: if false;
}
match /wallet_credits/{id}  { allow read, write: if false; }
match /webhook_logs/{id}    { allow read, write: if false; }
match /mock_gateway/{id}    { allow read, write: if false; }
```
Admin SDK (functions) rules को bypass करता है, इसलिए server लिख पाएगा।

**बहुत ज़रूरी:** अपने मौजूदा rules चेक करें कि user अपने `users/{uid}.walletBalance` को खुद **write न कर सके**
(पुराने manual deposit flow में अक्सर यह खुला रहता है)। वरना कोई भी खुद का balance बढ़ा सकता है।
`transactions` collection में भी client का `create` बंद रखें, और अगर आपका wallet field या history
collection अलग नाम से है तो `index.js` के `CFG` में नाम बदलें।
Admin Panel के deposit approve जैसे हिस्से अगर balance client से लिखते हैं, तो वे वैसे ही चलते रहेंगे, बस नए `orders` से उनका कोई टकराव नहीं।

## 6. Website snippet (deposit button)
अपने मौजूदा Firebase app (`app`) के साथ, इसे अपनी HTML में जोड़ें:
```html
<script type="module">
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
// `app` = आपका पहले से initialized Firebase app
const fns = getFunctions(app, "asia-south1");
const createOrder = httpsCallable(fns, "createOrder");
const verifyOrder = httpsCallable(fns, "verifyOrder");

// Deposit button पर: startDeposit(40)
window.startDeposit = async (amount) => {
  try {
    const r = await createOrder({ amount: Number(amount) });
    window.location.href = r.data.payment_url; // TranzUPI hosted page पर redirect
  } catch (e) { alert(e.message); }
};

// payment से वापस आने पर (redirect_url = site/?payment=return&order_id=...)
(async () => {
  const q = new URLSearchParams(location.search);
  if (q.get("payment") !== "return") return;
  const id = q.get("order_id");
  history.replaceState({}, "", location.pathname);
  // login तैयार होने के बाद चलाएँ (auth.currentUser null न हो)
  try {
    const r = await verifyOrder({ order_id: id });
    if (r.data.state === "CREDITED" || r.data.state === "ALREADY_CREDITED") alert("₹" + r.data.amount + " wallet में जुड़ गए");
    else if (r.data.state === "PENDING") alert("Payment अभी pending है, थोड़ी देर में balance अपडेट होगा");
    else alert("Payment सफल नहीं हुआ (" + r.data.state + ")");
  } catch (e) { alert(e.message); }
})();
</script>
```
नोट: ऊपर वाला verify हिस्सा तभी चलाएँ जब user logged in हो (onAuthStateChanged के अंदर)।

## 7. TEST (mock mode में, असली पैसे के बिना)
1. Login करके `startDeposit(40)` चलाएँ। TEST payment page खुलेगा।
2. **Pay SUCCESS** दबाएँ। Website पर लौटेंगे और wallet में ₹40 दिखना चाहिए।
3. Firestore में देखें: `orders/{id}` में `status=SUCCESS, credited=true, utr`, `wallet_credits/{id}` बना, `transactions/dep_{id}` बना।
4. **Duplicate टेस्ट:** वही `?payment=return&order_id=...` URL दोबारा खोलें। state `ALREADY_CREDITED` आना चाहिए और balance दोबारा नहीं बढ़ेगा।
5. नया order बनाकर **Pay FAIL** दबाएँ। `orders` में `FAILED` होगा और balance नहीं बढ़ेगा।
6. Logs: `firebase functions:log`।

## 8. Live जाना (असली TranzUPI)
1. `index.js` में **ADAPTER सेक्शन** TranzUPI docs से मिलाएँ: `CREATE_URL`, `STATUS_URL`, `BODY_FORMAT`,
   `HMAC_HEADER`, और `buildCreateBody / parseCreateResponse / parseStatusResponse / extractWebhook`।
   ये values अभी अंदाज़े की हैं (UNVERIFIED)।
2. `.env` में `TRANZUPI_MODE=live` करें (HMAC चालू हो तो `HMAC_ENABLED=true`), फिर दोबारा `firebase deploy --only functions`।
   **live से पहले mock बंद करना ज़रूरी है**, mock में कोई भी बिना पैसे के balance बढ़ा सकता है।
3. TranzUPI dashboard में Webhook URL डालें (step 4 वाला `paymentWebhook` URL)।
4. पहले ₹10 का असली payment करके पूरा flow जाँचें, और `webhook_logs` / `orders` देखें।

## सुरक्षा का सार
- Wallet सिर्फ़ तब बढ़ता है जब server ने Check Order Status API से `SUCCESS` पाया और amount उसी order से मेल खाया जो server ने खुद बनाया था।
- Webhook या client की बताई amount या status पर कभी भरोसा नहीं किया जाता।
- Duplicate credit तीन जगह से रुकता है: `orders.credited`, `wallet_credits/{order_id}`, और Firestore transaction।
- Amount mismatch होने पर order `REVIEW` में चला जाता है और credit नहीं होता।
