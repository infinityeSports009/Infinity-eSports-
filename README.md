# Infinity Esports (Round 3)

## Setup
1. Apna Firebase config `index.html` me daalo (pehle wali jagah par hi). Payment ke liye neeche "Payment System (TranzUPI)" aur checklist dekho. Purani UPI ID ab kahin nahi chahiye.
2. `firestore.rules` ka poora content Firebase Console > Firestore > Rules me paste karke **Publish** karo.
   Naye rules ke bina Round 3 ke features kaam nahi karenge.
3. Authentication me Email/Password aur Google enable karo.
4. Admin: `users/{tumhara uid}` me `role = "admin"`.
5. Domain: `node set-domain.mjs https://tumhari-site.com` (sirf ek baar). Node na ho to
   `index.html`, `robots.txt`, `sitemap.xml` me `https://YOUR-DOMAIN.example` ko find-replace karo.
6. **Poora folder** HTTPS hosting par upload karo (Firebase Hosting, Netlify, etc.). File par double-click karne se app nahi chalega.
   `robots.txt` aur `sitemap.xml` domain ke root par hone chahiye.
7. Baad me koi file badlo to `sw.js` me `VERSION` badha do.
8. Google Search Console me sitemap submit karo.

## Baad me (placeholders ready hain, `js/config.js`)
- **Phone OTP:** Firebase me Phone provider enable karo, domain authorize karo, `PHONE_OTP_ENABLED = true`.
- **Avatar:** Cloudinary me unsigned upload preset banao (sirf images, chhoti size limit), `cloudName` aur `uploadPreset` bharo.

## ⚠️ GitHub upload ka sahi tareeka (blank / skeleton screen se bachne ke liye)
ZIP ke **folders waise ke waise** upload karo (`functions/`, `docs/`, `tests/`, `.github/`). Files ko flat (sab root me) mat daalo.
`functions/src/config.js`, `functions/src/wallet.js`, `functions/src/merchants.js` ka naam root ki `config.js`, `wallet.js`, `merchants.js` jaisa hai. Root me overwrite ho gaye to website ke imports toot jate hain aur sirf skeleton dikhta hai.
GitHub par **Replace** purani files delete nahi karta. Ye files repo se khud delete karo (agar hain): `payments.js`, `assets/payment-logos/`, aur root me pade `util.js signature.js tranzupi.js webhook.js deposits.js index.js package.json mockdb.js payments.test.js walletlib.test.mjs .env.example .secret.local.example rules-test.yml functions-tests.yml TRANZUPI_MERCHANT_FEATURES.md`.
Upload ke baad phone me: site kholo > agar "App could not start" dikhe to "Clear cache & reload" dabao.

## 💳 Payment System (TranzUPI) - NAYA

Purana QR / screenshot / UTR-form payment system **poori tarah hata diya gaya hai**. Uski jagah:
- **Add Money:** player Wallet me amount dalta hai > TranzUPI ke secure page par pay karta hai > payment SUCCESS hote hi paisa **apne-aap** wallet me judta hai.
- **Wallet:** Available Balance, Total Deposit / Winning / Entry Fees / Withdrawal, Deposit History, Withdrawal History, Transaction History.
- **Entry fee wallet se katti hai** (server par, ek hi transaction me). Paid tournament me ab UTR nahi dena padta.
- **Withdrawal:** UPI ID ya Bank details se request. Amount turant **hold** ho jata hai. Admin approve karke paisa **khud** bhejta hai, phir **Mark as Paid** me UTR dalta hai. Reject hone par hold wapas wallet me aa jata hai. Koi automatic payout nahi.
- **Admin > 💳 Payment Manager** (`#paymgr`): Deposits (All/Pending/Successful/Failed), Withdrawals (Approve/Reject/Mark as Paid), Manual Wallet Credit/Debit, Player-wise history, Order ID / UTR / UID / IGN search, Reports + CSV, Merchant features, Purane records (read-only).
- **Koi automatic refund nahi.** Admin registration reject kare to entry fee wapas nahi hoti; Payment Manager > Wallet > Credit se (reason ke saath) wapas daalo.

### Security (kya kaise bachta hai)
- `user_token` aur webhook secret **sirf Firebase Secrets** me rehte hain. Browser / GitHub me kabhi nahi.
- Wallet sirf Cloud Functions badalte hain. `firestore.rules` browser ko wallet, deposits, withdrawals, ledger likhne nahi dete.
- Credit se pehle har order ko TranzUPI **Order Status API** se dobara verify kiya jata hai (webhook akela kaafi nahi). Amount match hona chahiye.
- Ek order ya ek UTR do baar credit nahi ho sakta (transaction + UTR lock + fixed ledger id). Duplicate webhook ignore hota hai.

## ✅ GitHub upload ke baad Firebase me kya karna hai (checklist)
Abhi ZIP me sirf source hai. Neeche ke kaam baad me, ek-ek karke:
1. **Dhyan:** Cloud Functions deploy karne ke liye Firebase **Blaze plan** chahiye. Blaze ke bina Add Money / Withdrawal / paid-tournament join kaam nahi karenge (baaki poori site chalegi). Free raasta alag se tay karna hoga.
2. Computer par `npm i -g firebase-tools`, `firebase login`, repo folder me: `cp .firebaserc.example .firebaserc` (project id check karo).
3. `cd functions && npm install && npm test` (tests pass hone chahiye), phir `cd ..`.
4. `cp functions/.env.example functions/.env` aur usme `SITE_URL` (aapki live site, bina `/` ke) bharo. `TRANZUPI_SIGNATURE_HEADER` TranzUPI docs se **confirm** karo.
5. Secrets set karo (value puchhega, kahin save mat karo):
   `firebase functions:secrets:set TRANZUPI_USER_TOKEN`
   `firebase functions:secrets:set TRANZUPI_WEBHOOK_SECRET`
6. Deploy: `firebase deploy --only firestore:rules,firestore:indexes,functions`
7. Deploy output me `tranzupiWebhook` ka URL aayega. Use TranzUPI dashboard me **Webhook URL** me daalo aur wahi secret (step 5) wahan signing key me daalo.
8. `config.js` me `FUNCTIONS_REGION` (`asia-south1`) functions ke region se match hona chahiye. Site ke domain ko Firebase Auth > Authorized domains me jodo (agar pehle nahi hai).
9. Test: pehle chhota deposit (₹10), webhook aaya ya nahi (Firebase Console > Functions > Logs), fir paid tournament join, fir withdrawal request > approve > paid. Ek admin aur ek normal account se.
10. **Purane pending records:** Payment Manager > 🗂️ Old records me dekho. Jis player ne sach me pay kiya ho use Manual Credit (reason ke saath) se nipta do. Purane records delete mat karo (rules bhi delete nahi hone dete). Firestore me purana `settings/payment` doc ab use nahi hota; chaho to baad me khud delete kar sakte ho.
11. Webhook signature agar TranzUPI alag tarah se banata hai to `functions/src/signature.js` badlo. Tab tak webhook 401 dega, lekin player ka "Check status" / auto-check wallet page par paisa credit kar deta hai.
12. (Optional) Firebase App Check on karo, functions par `enforceAppCheck: true` laga sakte ho.

### TranzUPI Merchant features
Connect Merchant, Smart Routing, Connected Merchant List, Merchant Active Status, Session Status, Manage: TranzUPI ne inki **API nahi di**, isliye website se control nahi hote aur koi nakli data nahi dikhta. Dashboard se hi use karo. Structure ke liye `functions/src/merchants.js`, `merchants.js`, `docs/TRANZUPI_MERCHANT_FEATURES.md` dekho.

### Naye / badle files
`functions/` (Cloud Functions + tests), `wallet.js`, `walletlib.js`, `tranzupi-client.js`, `paymanager.js`, `merchants.js`, `firestore.indexes.json`, `firebase.json`, `.gitignore`, `.firebaserc.example`, `.github/workflows/functions-tests.yml`, `tests/`. Hata: `payments.js`, `assets/payment-logos/`. Rakha: `qr.js` (Team / tournament share QR ke liye, payment ka nahi).

## Admin kaise use kare
- Content Manager: banner, sponsor, partner, winner/match photo, video, highlight, blog, patch notes, news (photo/video ke liye URL).
- Admin panel: announcement, FAQ, player reports, contact messages, testimonial approval. Analytics: `#analytics`.
- Tournament ke registration par **📊 Score**: player stats, match history, team wins/kills aur Winner badge apne-aap update hote hain.
  Usi match ke liye "Manual result" dobara mat daalo, warna team ka score double ho jayega.

## Registration, Cancel, Room, Results
- Registration band hoti hai tournament **start hote hi**, slots full hone par, ya dusre tournament (±1 ghanta) me registered hone par. Team name 2-24 akshar. Paid tournament me entry fee wallet se katti hai (balance kam ho to pehle Add Money); free tournament (fee 0) me kuch nahi lagta. Cancel par fee apne-aap wapas nahi hoti.
- Player start se **30 minute pehle tak** registration cancel kar sakta hai (`js/config.js` me `CANCEL_BEFORE_MIN`; `firestore.rules` me bhi 1800000 badlo). Approved cancel par slot khali ho jata hai. Entry fee wapas **admin manually** karta hai (UTR admin list me dikhta rahta hai).
- Rejected/cancelled player dobara register kar sakta hai.
- Approve ke time slots full ho to approve nahi hota (atomic check).
- Room ID/Password: admin **Set room** dabaye to ID aur password pehle se bhare milte hain (chahe to badlo). Admin ka site khula ho to tournament start se `ROOM_AUTO_MIN` (30) minute pehle room apne-aap ban jata hai aur approved players ko notification jata hai. Free Fire ka asli room ID game ke andar banta hai, isliye game wala room alag ho to Set room me wahi daalo.
- Match result: tournament detail page par sabko Match Results dikhte hain; player ki Match History Profile me.

## Leaderboard, Winner Badge, Ranking
- Leaderboard **live** hai: admin 📊 Score save karte hi Daily/Weekly/Monthly/All Time board sabke phone par apne-aap badal jata hai (Refresh dabana nahi padta). Page chhodte hi live feed band ho jati hai.
- Points = Wins×10 + Kills. Tie-break: zyada jeet, phir kam matches, phir naam. Jinke dono (points, kills) barabar hon unki rank same hoti hai (1, 1, 3). Login karne par "Your rank" line dikhti hai.
- Winner badge **total jeet** par hai (1 = 🏆 Winner, 5 = 💎 Champion, 10 = 👑 Legend), sirf us period ki jeet par nahi. Total jeet har naye score record me `totalWins` ke roop me save hoti hai; purane records me nahi hai, to unke liye us period ki jeet ginti hai.

## Rewards: Referral, Daily Check-in, Spin, Lucky Draw, Badges
- **Referral:** dost code lagata hai (pending). Dost ki **pehli approved registration** hote hi referrer ko ₹10 wallet me apne-aap mil jate hain (ek baar hi, transaction me). Admin ki Referrals list me ✅ "joined a tournament" dikhta hai; admin chahe to manual Approve/Reject bhi kar sakta hai (double-click se double paisa nahi jata). Reward badalna ho to `REFB` badlo.
- **Daily check-in:** har 24 ghante me ek baar. 7 din ki streak: din 1-6 = +₹2, din 7 = +₹5. Cooldown khatam hone ke 25 ghante ke andar claim karo to streak chalti hai, warna din 1 se shuru. Numbers `js/rewards.js` aur `firestore.rules` dono me hain, dono jagah saath badlo.
- **Spin:** din me ek baar, inam ₹0/1/2/3/5/10 ki chance 25/25/20/15/10/5 %. Result browser me banta hai (rules sirf max +₹10/din rokte hain). Bonus wallet withdraw nahi hota.
- **Lucky Draw:** Admin > Lucky Draw me title, inam (₹) aur end time dalo. Players Rewards page par mufat me ek baar judte hain. Admin "Draw winner" dabata hai to ek random entry chuni jati hai aur inam **main wallet** me jata hai (transaction me, notification ke saath). Admin ko draw khud dabana padta hai, apne-aap nahi hota.
- **Achievement badges:** ab daily check-in (1, 30), referral (1, 5) aur lucky draw jeet ke badge bhi hain.

## Is round me kya badla
- **Hall of Fame ab automatic hai:** jab bhi admin 📊 Score me jeet save karta hai, Hall of Fame page par "Legends (most wins)" (top 10, badge ke saath) aur "Recent winners" apne-aap badal jate hain. Admin ke manual Hall of Fame posts pehle ki tarah upar dikhte hain. "Coming soon" wala placeholder hata diya.
- **Payments:** purane UPI/QR/UTR system ki jagah TranzUPI wallet system (upar dekho).

## Limitations
- Match reminder aur announcement ke alert sirf **app khula/chal raha** hone par aate hain. App band hone par push ke liye FCM + Cloud Functions chahiye.
  Tab tak "Google Calendar / .ics" wala option use karo.
- Share kiye har link ka preview card same (site wala) dikhega, aur `#` wale pages Google me alag page nahi bante.
  Per-tournament preview/SEO ke liye server rendering chahiye.
- Offline me sirf pehle load hua data dikhta hai. Join, wallet, forms jaise actions ke liye internet chahiye.
- Visitor counter anumaan hai (har browser ki roz ek ginti; jaan-bujhkar badhaya ja sakta hai).
- Contact form par server-side spam limit nahi hai (30 sec ka cooldown sirf browser me hai). Firebase App Check lagana accha rahega.
- Spin wheel ka result browser me banta hai. Chalak user roz maximum ₹10 bonus le sakta hai (bonus withdraw nahi hota).
- Round 3 se pehle ke score records me team aur winner info nahi hai, isliye wo period team ranking aur winner list me nahi aayenge.
- Purane approved registrations ki earnings tournament ki current fee se ginti hai. Delete kiye tournament ki purani fee nahi ginti.
- Leaderboard har period ke latest 500 score records se banta hai.

## Testing status
Mobile size (360px) browser me **nakli in-memory Firebase** ke saath test hua hai.
Asli Firebase, **TranzUPI (asli API / webhook)**, Cloud Functions deploy, `firestore.rules` / `rules.test.mjs` (emulator me), Phone OTP, Cloudinary upload, asli phone par install/notification abhi test **nahi** hue.
Live karne se pehle ek admin aur ek normal account se har action ek baar chalao.

## 🆕 Premium UI + User Management + Login Analytics (naya)
- **Naye files:** `premium.css` (sirf look; hatana ho to `index.html` se uski `<link>` line hata do) aur `usermgmt.js`. Dono ko baaki files ke saath **root me upload** karo. `index.html` aur `sw.js` badle hain (`sw.js` VERSION badha diya gaya hai).
- **Admin Panel > 👥 User Management & Login Analytics:** Total Registered Users, Currently Online, Today's Logins, Last Login, aur sab users ki list (Name, Email, Free Fire UID, Registration date) search ke saath (naam / email / UID).
- **Firestore rules, Firebase config aur payment system me koi badlav nahi hua.** Naye fields (`email`, `lastLogin`, `lastSeen`, `loginMethod`, `loginDevice`) user apne hi `users/{uid}` document me likhta hai; ye rules me pehle se allowed hain.
- **Online** = pichhle 5 minute me site khuli thi (har 2 minute me `lastSeen` likha jata hai, `usermgmt.js` me `HEARTBEAT_MS`). **Today's Logins** me har player ek baar gina jata hai.
- Purane users ka email / last login tab bharta hai jab wo agli baar site kholte hain; tab tak list me email "—" dikhega.
- Free (Spark) plan par bhi chalta hai. Users collection ka live listener sirf tab shuru hota hai jab admin Admin Panel kholta hai.
