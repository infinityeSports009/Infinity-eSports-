# TranzUPI merchant features - status

TranzUPI ke dashboard me ye features hain: **Connect Merchant, Smart Routing, Connected Merchant List, Merchant Active Status, Session Status, Manage**. Supported providers: Paytm for Business, BharatPe Merchant, PhonePe for Business, FamPay Personal UPI.

**Abhi inki koi API available nahi hai** (jo documentation mili usme sirf `create-order`, `check-order-status` aur webhook hain). Isliye:
- website inhe control nahi karti aur koi data nahi dikhati; Admin > Payment Manager > Merchants me sirf yahi baat likhi hai;
- koi nakli / dummy integration nahi banaya gaya.

## Jab TranzUPI in features ki API de
1. `functions/src/merchants.js` me us feature ka `apiAvailable: true` karo aur `merchantAdapter.<feature>` me asli API call likho (user_token sirf server par, `defineSecret` se).
2. `functions/index.js` me ek **admin-only** callable jodo jo adapter ko chalaye (`needAdmin` se check).
3. `tranzupi-client.js` me wrapper aur `merchants.js` (browser) me list / status / buttons jodo. `API_AVAILABLE` ko true karo.
4. `functions/test/` me us API ke tests likho.
Payment (create-order, status check, webhook) in features se alag chalta rehta hai.
