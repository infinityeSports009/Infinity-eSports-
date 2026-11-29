// Firestore rules tests for Infinity Esports (177 tests: original 141 + 12 [NEW] avatar/cancel/scores + 24 [NEW] faqs/contacts/reports/reminders from social.js).
// STATUS: NOT RUN by the author - the environment it was edited in had no Firebase emulator and no network. Run it yourself before publishing.
// Run (needs Java + firebase-tools):   firebase emulators:exec --only firestore "node rules.test.mjs"
// Put this file next to firestore.rules. Any FAIL line means a rule must be fixed before publishing.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, addDoc, collection, query, where, writeBatch, increment, arrayUnion, arrayRemove, deleteField, serverTimestamp } from 'firebase/firestore';
import { readFileSync } from 'node:fs';

const env = await initializeTestEnvironment({ projectId: 'demo-infinity', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
const DAY = 864e5, now = Date.now();
let pass = 0, bad = 0;
const T = async (name, p) => { try { await p; pass++; console.log('ok  ', name); } catch (e) { bad++; console.log('FAIL', name, '-', String(e.message).split('\n')[0]); } };
const ok = assertSucceeds, no = assertFails;
const ts = () => serverTimestamp();

await env.withSecurityRulesDisabled(async c => {
  const d = c.firestore(), S = (p, v) => setDoc(doc(d, p), v);
  await S('users/admin1', { role: 'admin', ign: 'A' });
  await S('users/u1', { role: 'user', ign: 'P', ffuid: '123456789', wallet: 100, bonus: 4, streak: 2, checkins: 2, nextDaily: now - 1000, nextSpin: now - 1000 });
  await S('users/u2', { role: 'user', ign: 'Q', ffuid: '987654321' });
  await S('tournaments/tFree', { title: 'Free', fee: 0, slots: 10, filled: 0, done: false, start: now + 7 * DAY });
  await S('tournaments/tPaid', { title: 'Paid', fee: 20, slots: 10, filled: 1, done: false, start: now + 7 * DAY });
  await S('tournaments/tFull', { title: 'Full', fee: 0, slots: 1, filled: 1, done: false, start: now + 7 * DAY });
  await S('tournaments/tPast', { title: 'Past', fee: 0, slots: 10, filled: 0, done: false, start: now - DAY });
  await S('regs/tPaid_u2', { tid: 'tPaid', uid: 'u2', ign: 'Q', ffuid: '987654321', team: 'Bravo', utr: 'UTR00000001', status: 'approved', at: new Date() });
  await S('regs/tPast_u1', { tid: 'tPast', uid: 'u1', ign: 'P', ffuid: '123456789', team: 'Alpha', utr: 'FREE', status: 'rejected', at: new Date() });
  await S('rooms/tPaid', { rid: '12345678', pw: 'ABCDEF' });
  await S('rooms/tFree', { rid: '87654321', pw: 'ZXCVBN' });
  await S('codes/WELCOME50', { amt: 50, max: 2, used: 0, active: true });
  await S('codes/DEAD', { amt: 10, max: 2, used: 0, active: false });
  await S('codes/FULL', { amt: 10, max: 1, used: 1, active: true });
  await S('redeems/FULL_u2', { uid: 'u2', code: 'FULL', amt: 10, at: new Date() });
  await S('draws/dOpen', { title: 'Open', prize: 100, ends: now + DAY, status: 'open', created: now });
  await S('draws/dShut', { title: 'Shut', prize: 100, ends: now - DAY, status: 'open', created: now });
  await S('teams/tm1', { name: 'Bravo Team', tag: 'BRV', code: 'ABC123', owner: 'u2', members: ['u2'], names: { u2: 'Q' }, wins: 0, kills: 0 });
  await S('teams/tmFull', { name: 'Full Team', tag: 'FUL', code: 'FUL123', owner: 'u2', members: ['u2', 'a', 'b', 'c', 'd'], names: { u2: 'Q' }, wins: 0, kills: 0 });
  await S('refs/ABC123', { uid: 'u2' });
  await S('notifs/n1', { uid: 'u1', at: now, k: 'msg' });
  await S('notifs/n2', { uid: 'u2', at: now, k: 'msg' });
  await S('txns/x1', { uid: 'u1', type: 'deposit', amt: 10, status: 'approved', at: new Date() });
  await S('txns/x2', { uid: 'u2', type: 'deposit', amt: 10, status: 'approved', at: new Date() });
  await S('testimonials/u2', { uid: 'u2', ign: 'Q', text: 'Great tournaments here', rating: 5, approved: true, at: new Date() });
  await S('testimonials/u1', { uid: 'u1', ign: 'P', text: 'Pending review text', rating: 4, approved: false, at: new Date() });
  await S('scores/s1', { uid: 'u2', kills: 3, win: true, at: now });
  await S('stats/site', { visits: 5 });
  // [NEW] social.js seeds
  await S('faqs/f1', { q: 'How do I join?', a: 'Open a tournament.', q_hi: 'कैसे जुड़ें?', a_hi: 'टूर्नामेंट खोलें।', at: now });
  await S('contacts/c1', { uid: '', name: 'Visitor', email: 'visitor@mail.com', msg: 'Hello there, need some help', status: 'open', at: new Date() });
  await S('reports/r1', { uid: 'u2', ign: 'Q', target: 'SomePlayer', reason: 'hack', details: 'Used aimbot in the final match', proof: '', status: 'open', at: new Date() });
  // [NEW] cancel-window seeds (CANCEL_BEFORE_MIN = 30 min)
  await S('tournaments/tClose', { title: 'Starts in 20 min', fee: 0, slots: 10, filled: 1, done: false, start: now + 20 * 60000 });
  await S('tournaments/tLater', { title: 'Starts in 2 h', fee: 0, slots: 10, filled: 1, done: false, start: now + 2 * 3600e3 });
  await S('regs/tClose_u1', { tid: 'tClose', uid: 'u1', ign: 'P', ffuid: '123456789', team: 'Alpha', utr: 'FREE', status: 'pending', at: new Date() });
  await S('regs/tClose_u2', { tid: 'tClose', uid: 'u2', ign: 'Q', ffuid: '987654321', team: 'Bravo', utr: 'FREE', status: 'approved', at: new Date() });
  await S('regs/tLater_u1', { tid: 'tLater', uid: 'u1', ign: 'P', ffuid: '123456789', team: 'Alpha', utr: 'FREE', status: 'pending', at: new Date() });
});
const anon = env.unauthenticatedContext().firestore();
const u1 = env.authenticatedContext('u1').firestore(), u2 = env.authenticatedContext('u2').firestore(), adm = env.authenticatedContext('admin1').firestore();
const u3 = env.authenticatedContext('u3').firestore();
const D = (db, p) => doc(db, p);

console.log('--- existing rules (must be unchanged) ---');
await T('settings: public read', ok(getDoc(D(anon, 'settings/payment'))));
await T('settings: player write denied', no(setDoc(D(u1, 'settings/payment'), { upi: 'a@b' })));
await T('settings: admin write', ok(setDoc(D(adm, 'settings/payment'), { upi: 'a@b' })));
await T('posts: public read, player write denied', ok(getDoc(D(anon, 'posts/p1'))).then(() => no(setDoc(D(u1, 'posts/p1'), { t: 1 }))));
await T('announcements: admin write', ok(setDoc(D(adm, 'announcements/a1'), { t: 1 })));

console.log('--- users ---');
await T('signup ok', ok(setDoc(D(u3, 'users/u3'), { ign: 'N', ffuid: '', role: 'user', created: ts() })));
await T('signup with wallet denied', no(setDoc(D(env.authenticatedContext('u4').firestore(), 'users/u4'), { ign: 'N', ffuid: '', role: 'user', created: ts(), wallet: 500 })));
await T('signup as admin denied', no(setDoc(D(env.authenticatedContext('u5').firestore(), 'users/u5'), { ign: 'N', ffuid: '', role: 'admin', created: ts() })));
await T('profile edit ok', ok(updateDoc(D(u1, 'users/u1'), { ign: 'New', ffuid: '123456789' })));
await T('team field edit ok', ok(updateDoc(D(u1, 'users/u1'), { team: 'x' })));
await T('refCode edit ok', ok(updateDoc(D(u1, 'users/u1'), { refCode: 'U1U1U1' })));
await T('reminders/seenAt edit ok', ok(updateDoc(D(u1, 'users/u1'), { seenAt: now, reminders: arrayUnion('t1') })));
const AV = 'https://res.cloudinary.com/democloud/image/upload/v1/avatar.jpg';
await T('[NEW] avatar: Cloudinary https URL ok', ok(updateDoc(D(u1, 'users/u1'), { avatar: AV })));
await T('[NEW] avatar: javascript: URL denied', no(updateDoc(D(u1, 'users/u1'), { avatar: 'javascript:alert(1)' })));
await T('[NEW] avatar: non-Cloudinary http(s) URL denied', no(updateDoc(D(u1, 'users/u1'), { avatar: 'https://evil.example/x.png' })).then(() => no(updateDoc(D(u1, 'users/u1'), { avatar: 'http://res.cloudinary.com/x/y.png' }))));
await T('[NEW] avatar: over 500 chars denied', no(updateDoc(D(u1, 'users/u1'), { avatar: AV + 'a'.repeat(500) })));
await T('[NEW] avatar: non-string denied', no(updateDoc(D(u1, 'users/u1'), { avatar: 12345 })));
await T('[NEW] avatar: removal ok', ok(updateDoc(D(u1, 'users/u1'), { avatar: deleteField() })));
await T('[NEW] avatar together with wallet denied', no(updateDoc(D(u1, 'users/u1'), { avatar: AV, wallet: 99999 })));
await T('wallet set denied', no(updateDoc(D(u1, 'users/u1'), { wallet: 99999 })));
await T('wallet increment denied', no(updateDoc(D(u1, 'users/u1'), { wallet: increment(10) })));
await T('bonus set denied', no(updateDoc(D(u1, 'users/u1'), { bonus: 99999 })));
await T('wins/kills/refCount/drawWins denied', no(updateDoc(D(u1, 'users/u1'), { wins: 50 })).then(() => no(updateDoc(D(u1, 'users/u1'), { refCount: 9 }))).then(() => no(updateDoc(D(u1, 'users/u1'), { drawWins: 9 }))));
await T('role edit denied', no(updateDoc(D(u1, 'users/u1'), { role: 'admin' })));
await T('edit other user denied', no(updateDoc(D(u1, 'users/u2'), { ign: 'x' })));
await T('read own ok / other denied', ok(getDoc(D(u1, 'users/u1'))).then(() => no(getDoc(D(u1, 'users/u2')))));
await T('admin wallet credit ok', ok(updateDoc(D(adm, 'users/u1'), { wallet: increment(25) })));
await T('admin scoring stats ok', ok(updateDoc(D(adm, 'users/u2'), { wins: increment(1), kills: increment(3), matches: increment(1) })));

console.log('--- daily / spin (rewards.js: DAILY 2, DAY7 5, spin 0/1/2/3/5/10, 24h) ---');
const n = Date.now();
await T('daily +100 denied', no(updateDoc(D(u1, 'users/u1'), { bonus: increment(100), nextDaily: n + DAY, streak: 3, checkins: increment(1) })));
await T('daily honest (+2, streak 3)', ok(updateDoc(D(u1, 'users/u1'), { bonus: increment(2), nextDaily: n + DAY, streak: 3, checkins: increment(1) })));
await T('daily again same day denied', no(updateDoc(D(u1, 'users/u1'), { bonus: increment(2), nextDaily: n + DAY, streak: 4, checkins: increment(1) })));
await T('spin ₹100 denied', no(updateDoc(D(u1, 'users/u1'), { bonus: increment(100), nextSpin: n + DAY })));
await T('spin ₹4 denied', no(updateDoc(D(u1, 'users/u1'), { bonus: increment(4), nextSpin: n + DAY })));
await T('spin ₹10 ok', ok(updateDoc(D(u1, 'users/u1'), { bonus: increment(10), nextSpin: n + DAY })));
await T('spin again denied', no(updateDoc(D(u1, 'users/u1'), { bonus: increment(1), nextSpin: n + DAY })));

console.log('--- redeem code ---');
const redeem = (db, uid, code, amt, walletAdd = amt, bump = 1) => { const b = writeBatch(db);
  b.set(D(db, `redeems/${code}_${uid}`), { uid, code, amt, at: ts() });
  b.update(D(db, `codes/${code}`), { used: increment(bump) });
  b.update(D(db, `users/${uid}`), { wallet: increment(walletAdd), lastRedeem: code }); return b.commit(); };
await T('code lookup by player ok', ok(getDoc(D(u1, 'codes/WELCOME50'))));
await T('code list by player denied', no(getDocs(collection(u1, 'codes'))));
await T('redeem WELCOME50 (+50) ok', ok(redeem(u1, 'u1', 'WELCOME50', 50)));
await T('redeem same code twice denied', no(redeem(u1, 'u1', 'WELCOME50', 50)));
await T('redeem with inflated wallet (+5000) denied', no(redeem(u2, 'u2', 'WELCOME50', 50, 5000)));
await T('redeem with fake amt in redeems denied', no(redeem(u2, 'u2', 'WELCOME50', 5000)));
await T('redeem inactive code denied', no(redeem(u2, 'u2', 'DEAD', 10)));
await T('redeem exhausted code denied', no(redeem(u1, 'u1', 'FULL', 10)));
await T('redeem without counting use denied', no(redeem(u2, 'u2', 'WELCOME50', 50, 50, 0)));
await T('get own missing redeems doc is allowed (client checks exists)', ok(getDoc(D(u2, 'redeems/NOPE_u2'))));
await T('read other player redeem denied', no(getDoc(D(u1, 'redeems/FULL_u2'))));
await T('admin create/delete code', ok(setDoc(D(adm, 'codes/NEW1'), { amt: 5, max: 1, used: 0, active: true })).then(() => ok(deleteDoc(D(adm, 'codes/NEW1')))));
await T('player create code denied', no(setDoc(D(u1, 'codes/HACK'), { amt: 9999, max: 99, used: 0, active: true })));

console.log('--- tournaments / regs / rooms ---');
const reg = (db, uid, tid, o = {}) => setDoc(D(db, `regs/${tid}_${uid}`), { tid, uid, ign: 'P', ffuid: '123456789', team: 'Alpha', utr: 'FREE', status: 'pending', at: ts(), ...o });
await T('tournaments public read', ok(getDocs(collection(anon, 'tournaments'))));
await T('player edits tournament fee denied', no(updateDoc(D(u1, 'tournaments/tFree'), { fee: 0, slots: 9999 })));
await T('player filled+1 denied', no(updateDoc(D(u1, 'tournaments/tFree'), { filled: 1 })));
await T('admin creates/edits tournament', ok(addDoc(collection(adm, 'tournaments'), { title: 'X', fee: 0, slots: 5, start: now + DAY, filled: 0, done: false })).then(() => ok(updateDoc(D(adm, 'tournaments/tFree'), { filled: increment(1) }))));
await T('free join ok', ok(reg(u1, 'u1', 'tFree')));
await T('free join again (already pending) denied', no(reg(u1, 'u1', 'tFree')));
await T('join as someone else denied', no(reg(u1, 'u2', 'tFree')));
await T('join with status approved denied', no(reg(u2, 'u2', 'tFree', { status: 'approved' })));
await T('join full tournament denied', no(reg(u1, 'u1', 'tFull')));
await T('join started tournament: re-register after reject denied', no(reg(u1, 'u1', 'tPast')));
await T('join paid tournament without payment lock denied', no(reg(u1, 'u1', 'tPaid', { utr: 'UTR12345678' })));
await T('join paid tournament with FREE denied', no(reg(u1, 'u1', 'tPaid', { utr: 'FREE' })));
await T('join paid with payment lock in same batch ok', (async () => { const b = writeBatch(u1);
  b.set(D(u1, 'payUtr/UTR12345678'), { uid: 'u1', at: ts() });
  b.set(D(u1, 'payments/pp1'), { uid: 'u1', ign: 'P', kind: 'registration', tid: 'tPaid', title: 'Paid', regId: 'tPaid_u1', amt: 20, method: 'gpay', utr: 'UTR12345678', shotUrl: 'https://res.cloudinary.com/h7qgwwgc/image/upload/x.jpg', status: 'pending', at: ts() });
  b.set(D(u1, 'regs/tPaid_u1'), { tid: 'tPaid', uid: 'u1', ign: 'P', ffuid: '123456789', team: 'Alpha', utr: 'UTR12345678', status: 'pending', at: ts() });
  await ok(b.commit()); })());
await T('player reads own regs, not others', ok(getDocs(query(collection(u1, 'regs'), where('uid', '==', 'u1')))).then(() => no(getDoc(D(u1, 'regs/tPaid_u2')))));
await T('player cannot approve own reg', no(updateDoc(D(u1, 'regs/tFree_u1'), { status: 'approved' })));
await T('admin approves reg + filled', ok(updateDoc(D(adm, 'regs/tFree_u1'), { status: 'approved', fee: 0 })));
await T('cancel own PENDING reg ok', (async () => { await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'regs/tFree_u2'), { tid: 'tFree', uid: 'u2', ign: 'Q', ffuid: '987654321', team: 'B', utr: 'FREE', status: 'pending', at: new Date() })); await ok(updateDoc(D(u2, 'regs/tFree_u2'), { status: 'cancelled', cancelAt: ts() })); })());
await T('cancel APPROVED reg without freeing slot denied', no(updateDoc(D(u2, 'regs/tPaid_u2'), { status: 'cancelled', cancelAt: ts() })));
await T('cancel APPROVED reg + filled-1 in same batch ok', (async () => { const b = writeBatch(u2); b.update(D(u2, 'regs/tPaid_u2'), { status: 'cancelled', cancelAt: ts() }); b.update(D(u2, 'tournaments/tPaid'), { filled: 0 }); await ok(b.commit()); })());
await T('[NEW] cancel own PENDING reg 20 min before start denied (30-min limit)', no(updateDoc(D(u1, 'regs/tClose_u1'), { status: 'cancelled', cancelAt: ts() })));
await T('[NEW] cancel own APPROVED reg 20 min before start denied even with filled-1', (async () => { const b = writeBatch(u2); b.update(D(u2, 'regs/tClose_u2'), { status: 'cancelled', cancelAt: ts() }); b.update(D(u2, 'tournaments/tClose'), { filled: 0 }); await no(b.commit()); })());
await T('[NEW] cancel own PENDING reg 2 h before start ok', ok(updateDoc(D(u1, 'regs/tLater_u1'), { status: 'cancelled', cancelAt: ts() })));
await T('filled-1 without cancelling denied', no(updateDoc(D(u1, 'tournaments/tFree'), { filled: 0 })));
await T('re-register after cancel ok', ok(reg(u2, 'u2', 'tFree')));
await T('room: player with APPROVED reg ok (u1 approved on tFree above)', ok(getDoc(D(u1, 'rooms/tFree'))));
await T('room: player with only a PENDING reg denied', no(getDoc(D(u1, 'rooms/tPaid'))));
await T('room: pending/none player denied', no(getDoc(D(u3, 'rooms/tPaid'))));
await T('room: admin read + list', ok(getDoc(D(adm, 'rooms/tPaid'))).then(() => ok(getDocs(collection(adm, 'rooms')))));
await T('room: player list denied, write denied', no(getDocs(collection(u1, 'rooms'))).then(() => no(setDoc(D(u1, 'rooms/tFree'), { rid: '1', pw: '1' }))));

console.log('--- txns (wallet history / withdraw) ---');
const wd = (db, uid, o = {}) => addDoc(collection(db, 'txns'), { uid, ign: 'P', type: 'withdraw', amt: 50, status: 'pending', at: ts(), upi: 'me@bank', ...o });
await T('withdraw request ok', ok(wd(u1, 'u1')));
await T('withdraw more than wallet denied', no(wd(u1, 'u1', { amt: 50000 })));
await T('withdraw below ₹10 denied', no(wd(u1, 'u1', { amt: 5 })));
await T('withdraw status approved denied', no(wd(u1, 'u1', { status: 'approved' })));
await T('player-made deposit/bonus txn denied', no(wd(u1, 'u1', { type: 'deposit' })).then(() => no(wd(u1, 'u1', { type: 'bonus' }))));
await T('withdraw for someone else denied', no(wd(u1, 'u2')));
await T('withdraw bad UPI denied', no(wd(u1, 'u1', { upi: 'noatsign' })));
await T('own txns query ok', ok(getDocs(query(collection(u1, 'txns'), where('uid', '==', 'u1')))));
await T('all txns denied for player, ok for admin', no(getDocs(collection(u1, 'txns'))).then(() => ok(getDocs(collection(adm, 'txns')))));
await T('player cannot approve txn', no(updateDoc(D(u1, 'txns/x1'), { status: 'approved' })));
await T('admin writes txn', ok(addDoc(collection(adm, 'txns'), { uid: 'u1', type: 'prize', amt: 10, status: 'approved', at: ts() })));

console.log('--- teams ---');
const mk = (o = {}) => ({ name: 'My Team', tag: 'MYT', code: 'QWE123', owner: 'u1', members: ['u1'], names: { u1: 'P' }, wins: 0, kills: 0, created: ts(), ...o });
await T('create team ok', ok(setDoc(D(u1, 'teams/mine'), mk())));
await T('create team with wins 99 denied', no(setDoc(D(u1, 'teams/m2'), mk({ wins: 99 }))));
await T('create team owned by someone else denied', no(setDoc(D(u1, 'teams/m3'), mk({ owner: 'u2', members: ['u2'], names: { u2: 'Q' } }))));
await T('teams: read needs login', ok(getDocs(query(collection(u1, 'teams')))).then(() => no(getDocs(collection(anon, 'teams')))));
await T('join team ok', ok(updateDoc(D(u1, 'teams/tm1'), { members: arrayUnion('u1'), 'names.u1': 'P' })));
await T('join full team denied', no(updateDoc(D(u1, 'teams/tmFull'), { members: arrayUnion('u1'), 'names.u1': 'P' })));
await T('add someone else to team denied', no(updateDoc(D(u1, 'teams/tm1'), { members: arrayUnion('zzz'), 'names.zzz': 'Z' })));
await T('player edits team wins/owner denied', no(updateDoc(D(u1, 'teams/tm1'), { wins: increment(5) })).then(() => no(updateDoc(D(u1, 'teams/tm1'), { owner: 'u1' }))));
await T('leave team ok', ok(updateDoc(D(u1, 'teams/tm1'), { members: arrayRemove('u1'), 'names.u1': deleteField() })));
await T('remove another member denied', no(updateDoc(D(u1, 'teams/tm1'), { members: arrayRemove('u2'), 'names.u2': deleteField() })));
await T('non-owner delete denied, owner delete ok', no(deleteDoc(D(u2, 'teams/mine'))).then(() => ok(deleteDoc(D(u1, 'teams/mine')))));
await T('admin adds wins/kills and deletes', ok(updateDoc(D(adm, 'teams/tm1'), { wins: increment(1), kills: increment(4) })).then(() => ok(deleteDoc(D(adm, 'teams/tmFull')))));

console.log('--- scores ---');
await T('scores public read', ok(getDocs(query(collection(anon, 'scores'), where('win', '==', true)))));
await T('[NEW] scores by tid (tournament page, visitor) ok', ok(getDocs(query(collection(anon, 'scores'), where('tid', '==', 'tFree')))));
await T('[NEW] scores by uid (player stats) ok', ok(getDocs(query(collection(u1, 'scores'), where('uid', '==', 'u1')))));
await T('scores player write denied', no(setDoc(D(u1, 'scores/s9'), { uid: 'u1', kills: 99, win: true })));
await T('scores admin write', ok(setDoc(D(adm, 'scores/s9'), { uid: 'u1', kills: 2, win: false, at: now })));

console.log('--- refs / referrals ---');
await T('create own ref code ok', ok(setDoc(D(u1, 'refs/U1U1U1'), { uid: 'u1' })));
await T('overwrite existing ref code denied', no(setDoc(D(u1, 'refs/ABC123'), { uid: 'u1' })));
await T('ref code for another uid denied', no(setDoc(D(u1, 'refs/ZZZ999'), { uid: 'u2' })));
await T('lookup ref code needs login', ok(getDoc(D(u1, 'refs/ABC123'))).then(() => no(getDoc(D(anon, 'refs/ABC123')))));
await T('apply referral ok', ok(setDoc(D(u1, 'referrals/u1'), { by: 'u2', byCode: 'ABC123', ign: 'P', status: 'pending', at: ts() })));
await T('apply referral again denied', no(setDoc(D(u1, 'referrals/u1'), { by: 'u2', byCode: 'ABC123', ign: 'P', status: 'pending', at: ts() })));
await T('referral with fake referrer uid denied', no(setDoc(D(u3, 'referrals/u3'), { by: 'u1', byCode: 'ABC123', ign: 'N', status: 'pending', at: ts() })));
await T('self-referral denied', no(setDoc(D(u2, 'referrals/u2'), { by: 'u2', byCode: 'ABC123', ign: 'Q', status: 'pending', at: ts() })));
await T('referral status approved denied', no(setDoc(D(u3, 'referrals/u3'), { by: 'u2', byCode: 'ABC123', ign: 'N', status: 'approved', at: ts() })));
await T('read own referral ok, other denied', ok(getDoc(D(u1, 'referrals/u1'))).then(() => no(getDoc(D(u2, 'referrals/u1')))));
await T('admin approves referral + pays referrer', (async () => { const b = writeBatch(adm); b.update(D(adm, 'referrals/u1'), { status: 'approved', paidAt: now }); b.update(D(adm, 'users/u2'), { wallet: increment(10), refCount: increment(1) }); await ok(b.commit()); })());

console.log('--- draws / drawEntries ---');
await T('draws public read', ok(getDocs(collection(anon, 'draws'))));
await T('draws player write denied', no(updateDoc(D(u1, 'draws/dOpen'), { status: 'done' })));
await T('enter open draw ok', ok(setDoc(D(u1, 'drawEntries/dOpen_u1'), { draw: 'dOpen', uid: 'u1', ign: 'P', at: ts() })));
await T('enter twice denied', no(setDoc(D(u1, 'drawEntries/dOpen_u1'), { draw: 'dOpen', uid: 'u1', ign: 'P', at: ts() })));
await T('enter closed draw denied', no(setDoc(D(u1, 'drawEntries/dShut_u1'), { draw: 'dShut', uid: 'u1', ign: 'P', at: ts() })));
await T('enter as someone else denied', no(setDoc(D(u1, 'drawEntries/dOpen_u2'), { draw: 'dOpen', uid: 'u2', ign: 'Q', at: ts() })));
await T('own entries query ok, all denied', ok(getDocs(query(collection(u1, 'drawEntries'), where('uid', '==', 'u1')))).then(() => no(getDocs(collection(u1, 'drawEntries')))));
await T('admin reads all entries', ok(getDocs(collection(adm, 'drawEntries'))));
await T('admin picks winner (draw + wallet + txn + notif)', (async () => { const b = writeBatch(adm); b.update(D(adm, 'draws/dOpen'), { status: 'done', winner: { uid: 'u1', ign: 'P' } }); b.update(D(adm, 'users/u1'), { wallet: increment(100), drawWins: increment(1) }); await ok(b.commit()); })());

console.log('--- notifs ---');
await T('own notifs query ok', ok(getDocs(query(collection(u1, 'notifs'), where('uid', '==', 'u1')))));
await T('all notifs denied for player', no(getDocs(collection(u1, 'notifs'))));
await T('player create/edit notif denied', no(addDoc(collection(u1, 'notifs'), { uid: 'u1', at: now })).then(() => no(deleteDoc(D(u1, 'notifs/n1')))));
await T('admin writes notif', ok(addDoc(collection(adm, 'notifs'), { uid: 'u1', at: now, k: 'msg' })));

console.log('--- testimonials ---');
await T('approved list ok for anyone', ok(getDocs(query(collection(anon, 'testimonials'), where('approved', '==', true)))));
await T('unfiltered list denied for player', no(getDocs(collection(u1, 'testimonials'))));
await T('own doc get ok (even unapproved)', ok(getDoc(D(u1, 'testimonials/u1'))));
await T('other unapproved doc denied', no(getDoc(D(u2, 'testimonials/u1'))));
await T('missing own doc get ok', ok(getDoc(D(u3, 'testimonials/u3'))));
await T('write own testimonial ok', ok(setDoc(D(u1, 'testimonials/u1'), { uid: 'u1', ign: 'P', text: 'A fine experience overall', rating: 5, approved: false, at: ts() })));
await T('self-approve denied', no(setDoc(D(u1, 'testimonials/u1'), { uid: 'u1', ign: 'P', text: 'A fine experience overall', rating: 5, approved: true, at: ts() })));
await T('write for someone else denied', no(setDoc(D(u1, 'testimonials/u2'), { uid: 'u2', ign: 'Q', text: 'A fine experience overall', rating: 5, approved: false, at: ts() })));
await T('rating 99 / short text denied', no(setDoc(D(u1, 'testimonials/u1'), { uid: 'u1', ign: 'P', text: 'A fine experience overall', rating: 99, approved: false, at: ts() })).then(() => no(setDoc(D(u1, 'testimonials/u1'), { uid: 'u1', ign: 'P', text: 'short', rating: 5, approved: false, at: ts() }))));
await T('admin approves + deletes', ok(updateDoc(D(adm, 'testimonials/u1'), { approved: true })).then(() => ok(deleteDoc(D(adm, 'testimonials/u1')))));

console.log('--- stats (visit counter) ---');
await T('stats public read', ok(getDoc(D(anon, 'stats/site'))));
await T('visitor +1 on site ok', ok(setDoc(D(anon, 'stats/site'), { visits: increment(1) }, { merge: true })));
await T('visitor +1 on first-of-day doc ok', ok(setDoc(D(anon, 'stats/d_2026-11-29'), { visits: increment(1) }, { merge: true })));
await T('visitor +1000 denied', no(setDoc(D(anon, 'stats/site'), { visits: increment(1000) }, { merge: true })));
await T('visitor set visits=0 denied', no(setDoc(D(anon, 'stats/site'), { visits: 0 }, { merge: true })));
await T('visitor writes other stats doc denied', no(setDoc(D(anon, 'stats/other'), { visits: increment(1) }, { merge: true })));
await T('visitor adds extra field denied', no(setDoc(D(anon, 'stats/site'), { visits: increment(1), x: 1 }, { merge: true })));

console.log('--- payments (from the payment system) ---');
const pay = (db, uid, o = {}) => { const b = writeBatch(db), utr = o.utr || 'ABC12345678'; b.set(D(db, `payUtr/${utr}`), { uid, at: ts() });
  b.set(doc(collection(db, 'payments')), { uid, ign: 'P', kind: 'deposit', amt: 100, method: 'gpay', utr, shotUrl: 'https://res.cloudinary.com/h7qgwwgc/image/upload/x.jpg', status: 'pending', at: ts(), ...(o.extra || {}) }); return b.commit(); };
await T('deposit payment ok', ok(pay(u2, 'u2')));
await T('same transaction id again denied', no(pay(u1, 'u1')));
await T('payment as someone else denied', no(pay(u1, 'u2', { utr: 'ZZZ12345678' })));
await T('payment already approved denied', no(pay(u1, 'u1', { utr: 'QQQ12345678', extra: { status: 'approved' } })));
await T('deposit with tid denied', no(pay(u1, 'u1', { utr: 'RRR12345678', extra: { tid: 'tFree' } })));
await T('registration payment wrong fee denied', no(pay(u1, 'u1', { utr: 'SSS12345678', extra: { kind: 'registration', tid: 'tPaid', title: 'T', regId: 'tPaid_u1', amt: 5 } })));
await T('registration payment right fee ok', ok(pay(u1, 'u1', { utr: 'TTT12345678', extra: { kind: 'registration', tid: 'tPaid', title: 'T', regId: 'tPaid_u1', amt: 20 } })));


console.log('--- [NEW] social.js: reminders, faqs, contacts, reports ---');
await T('[NEW] reminders arrayRemove ok (social.js remind toggle)', ok(updateDoc(D(u1, 'users/u1'), { reminders: arrayRemove('t1') })));

await T('[NEW] faqs: visitor can read the whole collection', ok(getDocs(collection(anon, 'faqs'))));
await T('[NEW] faqs: player create/update/delete denied', no(setDoc(D(u1, 'faqs/x'), { q: 'q', a: 'a', at: now })).then(() => no(updateDoc(D(u1, 'faqs/f1'), { a: 'hacked' }))).then(() => no(deleteDoc(D(u1, 'faqs/f1')))));
await T('[NEW] faqs: admin create/update/delete ok', ok(setDoc(D(adm, 'faqs/f2'), { q: 'q', a: 'a', at: now })).then(() => ok(updateDoc(D(adm, 'faqs/f2'), { a: 'b' }))).then(() => ok(deleteDoc(D(adm, 'faqs/f2')))));

const contact = (db, o = {}) => addDoc(collection(db, 'contacts'), { uid: '', name: 'Rahul', email: 'rahul@mail.com', msg: 'Hello, I need some help please', status: 'open', at: ts(), ...o });
await T('[NEW] contact: visitor (logged out, uid empty) ok', ok(contact(anon)));
await T('[NEW] contact: logged-in player with own uid ok', ok(contact(u1, { uid: 'u1' })));
await T('[NEW] contact: logged-in player using someone else uid denied', no(contact(u1, { uid: 'u2' })));
await T('[NEW] contact: logged-in player with empty uid denied', no(contact(u1, { uid: '' })));
await T('[NEW] contact: visitor claiming a uid denied', no(contact(anon, { uid: 'u2' })));
await T('[NEW] contact: bad e-mail denied', no(contact(anon, { email: 'nope' })).then(() => no(contact(anon, { email: 'a@b' }))));
await T('[NEW] contact: 1-char name / short msg / 1001-char msg / 61-char name denied', no(contact(anon, { name: 'A' })).then(() => no(contact(anon, { msg: 'short' }))).then(() => no(contact(anon, { msg: 'x'.repeat(1001) }))).then(() => no(contact(anon, { name: 'x'.repeat(61) }))));
await T('[NEW] contact: status not open / extra field / wrong server time denied', no(contact(anon, { status: 'closed' })).then(() => no(contact(anon, { reply: 'x' }))).then(() => no(contact(anon, { at: new Date() }))));
await T('[NEW] contact: read denied for visitor and player (also list), admin read ok', no(getDoc(D(anon, 'contacts/c1'))).then(() => no(getDoc(D(u1, 'contacts/c1')))).then(() => no(getDocs(collection(u1, 'contacts')))).then(() => ok(getDocs(collection(adm, 'contacts')))));
await T('[NEW] contact: player update/delete denied, admin update ok', no(updateDoc(D(u1, 'contacts/c1'), { status: 'closed' })).then(() => no(deleteDoc(D(u1, 'contacts/c1')))).then(() => ok(updateDoc(D(adm, 'contacts/c1'), { status: 'closed' }))));

const rep = (db, o = {}) => addDoc(collection(db, 'reports'), { uid: 'u1', ign: 'P', target: 'SomePlayer', reason: 'hack', details: 'Used aimbot in the final match', proof: '', status: 'open', at: ts(), ...o });
await T('[NEW] report: player without proof ok', ok(rep(u1)));
await T('[NEW] report: with https proof link ok', ok(rep(u1, { proof: 'https://youtu.be/abc123?t=5' })));
await T('[NEW] report: proof typed as "Https://" (phone auto-capital, client accepts it) ok', ok(rep(u1, { proof: 'Https://example.com/clip' })));
await T('[NEW] report: http / javascript / spaced / over-300-char proof denied', no(rep(u1, { proof: 'http://example.com/a' })).then(() => no(rep(u1, { proof: 'javascript:alert(1)' }))).then(() => no(rep(u1, { proof: 'https://exa mple.com' }))).then(() => no(rep(u1, { proof: 'https://example.com/' + 'a'.repeat(300) }))));
await T('[NEW] report: all five reasons ok, unknown reason denied', Promise.all(['hack', 'teaming', 'abuse', 'fake', 'other'].map(k => ok(rep(u1, { reason: k })))).then(() => no(rep(u1, { reason: 'spam' }))));
await T('[NEW] report: as someone else / visitor denied', no(rep(u1, { uid: 'u2' })).then(() => no(rep(anon, { uid: '' }))).then(() => no(rep(anon, { uid: 'u1' }))));
await T('[NEW] report: 1-char target / short details / 1001-char details denied', no(rep(u1, { target: 'A' })).then(() => no(rep(u1, { details: 'short' }))).then(() => no(rep(u1, { details: 'x'.repeat(1001) }))));
await T('[NEW] report: status resolved / extra field / wrong server time denied', no(rep(u1, { status: 'resolved' })).then(() => no(rep(u1, { verdict: 'guilty' }))).then(() => no(rep(u1, { at: new Date() }))));
await T('[NEW] report: own reports query ok, list all denied, other player report denied', ok(getDocs(query(collection(u1, 'reports'), where('uid', '==', 'u1')))).then(() => no(getDocs(collection(u1, 'reports')))).then(() => no(getDoc(D(u1, 'reports/r1')))));
await T('[NEW] report: player update/delete denied, admin read all + update ok', no(updateDoc(D(u2, 'reports/r1'), { status: 'resolved' })).then(() => no(deleteDoc(D(u2, 'reports/r1')))).then(() => ok(getDocs(collection(adm, 'reports')))).then(() => ok(updateDoc(D(adm, 'reports/r1'), { status: 'resolved' }))));

console.log(`\n${pass + bad} tests, ${pass} passed, ${bad} failed`);
await env.cleanup(); process.exit(bad ? 1 : 0);
