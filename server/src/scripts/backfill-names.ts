// One-time fix: games created by accounts without a users/{uid} record were
// saved with "Player" as the host or player name. Re-resolve those names the
// same way the API now does. Dry run by default; pass --apply to write.
import 'dotenv/config';
import { db, auth } from '../services/firestore';
import { pickDisplayName } from '../services/names';

const apply = process.argv.includes('--apply');
const cache = new Map<string, string>();
async function nameFor(uid: string): Promise<string> {
  if (cache.has(uid)) return cache.get(uid)!;
  const doc = await db.collection('users').doc(uid).get();
  let authName: string | undefined; let email: string | undefined;
  try { const u = await auth.getUser(uid); authName = u.displayName; email = u.email; } catch { /* deleted account */ }
  const name = pickDisplayName(doc.data()?.displayName, authName, email);
  cache.set(uid, name);
  return name;
}
const stale = (n: unknown) => typeof n !== 'string' || !n.trim() || n === 'Player';

async function main() {
let games = 0, hosts = 0, players = 0;
for (const g of (await db.collection('games').get()).docs) {
  const data = g.data();
  const patch: Record<string, unknown> = {};
  if (stale(data.hostName) && data.hostUid) {
    const n = await nameFor(data.hostUid);
    if (n !== data.hostName) { patch.hostName = n; hosts++; }
  }
  const list = (data.players ?? []) as Array<{ uid: string; displayName?: string }>;
  let changed = false;
  const next = [];
  for (const p of list) {
    if (stale(p.displayName)) {
      const n = await nameFor(p.uid);
      if (n !== p.displayName) { next.push({ ...p, displayName: n }); players++; changed = true; continue; }
    }
    next.push(p);
  }
  if (changed) patch.players = next;
  if (Object.keys(patch).length) { games++; if (apply) await g.ref.update(patch); }
}
console.log(`${apply ? 'Updated' : 'Would update'} ${games} games: ${hosts} host names, ${players} player names.`);
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
