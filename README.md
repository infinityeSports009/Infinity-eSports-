# Infinity Esports (Round 3)

## Setup
1. Apna Firebase config aur UPI ID `index.html` me daalo (pehle wali jagah par hi).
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

## Admin kaise use kare
- Content Manager: banner, sponsor, partner, winner/match photo, video, highlight, blog, patch notes, news (photo/video ke liye URL).
- Admin panel: announcement, FAQ, player reports, contact messages, testimonial approval. Analytics: `#analytics`.
- Tournament ke registration par **📊 Score**: player stats, match history, team wins/kills aur Winner badge apne-aap update hote hain.
  Usi match ke liye "Manual result" dobara mat daalo, warna team ka score double ho jayega.

## Registration, Cancel, Room, Results
- Registration band hoti hai tournament **start hote hi**, slots full hone par, ya dusre tournament (±1 ghanta) me registered hone par. Team name 2-24 akshar, UTR 8-30 letters/numbers; free tournament (fee 0) me UTR nahi chahiye. Ek hi UTR do approved registrations me nahi chalta.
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
- **Admin wallet requests:** pending deposit/withdraw ab alag live query se aate hain, isliye purani pending request kabhi gayab nahi hoti (pehle sirf latest 100 transactions me se dikhti thi). Neeche ke 15 latest processed requests (approved/rejected) ki history bhi dikhti hai.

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
Asli Firebase, `firestore.rules`, Phone OTP, Cloudinary upload, asli phone par install/notification abhi test **nahi** hue.
Live karne se pehle ek admin aur ek normal account se har action ek baar chalao.
