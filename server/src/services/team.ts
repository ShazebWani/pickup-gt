import type { Firestore } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';

// Our own accounts (team members and test accounts). They use the app like
// anyone else; this list is only used to separate our activity from testers'
// in the dashboard and the export.
//
// Two sources, merged:
// - TEAM_MEMBERS env: comma-separated emails, in-app display names
//   (case-insensitive) or raw uids.
// - config/team.uids in Firestore: toggled from the operations dashboard.
export function parseTeamMembers(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const CACHE_MS = 5 * 60_000;
let cache: { uids: Set<string>; unresolved: string[]; at: number } | null = null;

export async function resolveTeam(
  db: Firestore,
  auth: Auth,
  entries = parseTeamMembers(process.env.TEAM_MEMBERS),
  now = Date.now()
): Promise<{ uids: Set<string>; unresolved: string[] }> {
  if (cache && now - cache.at < CACHE_MS) return cache;
  const uids = new Set<string>();
  const unresolved: string[] = [];
  let names: Map<string, string[]> | null = null;

  for (const entry of entries) {
    if (entry.includes('@')) {
      try {
        uids.add((await auth.getUserByEmail(entry)).uid);
      } catch {
        unresolved.push(entry);
      }
      continue;
    }
    const byId = await db.collection('users').doc(entry).get();
    if (byId.exists) {
      uids.add(entry);
      continue;
    }
    if (!names) {
      names = new Map();
      (await db.collection('users').get()).forEach((d) => {
        const name = String(d.data().displayName ?? '').trim().toLowerCase();
        if (!name) return;
        names!.set(name, [...(names!.get(name) ?? []), d.id]);
      });
    }
    const matches = names.get(entry.toLowerCase());
    if (matches?.length) matches.forEach((id) => uids.add(id));
    else unresolved.push(entry);
  }
  const doc = await db.collection('config').doc('team').get();
  for (const id of (doc.data()?.uids as string[] | undefined) ?? []) uids.add(id);
  cache = { uids, unresolved, at: now };
  return cache;
}

export async function setTeamMember(db: Firestore, uid: string, on: boolean) {
  const { FieldValue } = await import('firebase-admin/firestore');
  await db.collection('config').doc('team').set(
    { uids: on ? FieldValue.arrayUnion(uid) : FieldValue.arrayRemove(uid) },
    { merge: true }
  );
  cache = null;
}

export function resetTeamCache() {
  cache = null;
}
