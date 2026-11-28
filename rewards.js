// Pure reward rules (no Firebase) shared by the Rewards page and tests.
// Keep the numbers in sync with the Daily reward rule in firestore.rules.
export const DAILY = 2;            // bonus on days 1-6 of the streak
export const DAILY_DAY7 = 5;       // bonus on day 7 of the streak
export const STREAK_GRACE_MS = 90000000; // streak continues if you claim within 25h after the cooldown ends
export const SPIN = [0, 1, 2, 3, 5, 10];        // prize per wheel segment (order = wheel colours)
export const SPIN_W = [25, 25, 20, 15, 10, 5];  // chance (%) of each segment

// Position in the 7-day cycle this claim will have. Claim late (or first time) = back to day 1.
export function nextStreak(prof, now) {
  const due = prof?.nextDaily || 0;
  return due && now <= due + STREAK_GRACE_MS ? ((prof.streak || 0) % 7) + 1 : 1;
}
export const dailyReward = streak => (streak === 7 ? DAILY_DAY7 : DAILY);

// rnd01: a random number in [0,1). Returns the index of the chosen weight.
export function pickWeighted(weights, rnd01) {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = rnd01 * total;
  for (let i = 0; i < weights.length; i++) { if (x < weights[i]) return i; x -= weights[i]; }
  return weights.length - 1;
}
export const rnd01 = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
