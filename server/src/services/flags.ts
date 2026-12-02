import type { Firestore } from 'firebase-admin/firestore';

// Sprint 5 feature flags, stored in config/flags and changed from the
// operations dashboard. The app reads them through the API.
export const ASSIGNMENT_MODES = ['hash', 'balance'] as const;
export type AssignmentMode = (typeof ASSIGNMENT_MODES)[number];

export interface Flags {
  // hash: variant from a stable hash of the uid (Sprint 4 behavior).
  // balance: a player's first assignment goes to the variant with fewer players.
  assignmentMode: AssignmentMode;
  // A court report older than this counts as stale.
  staleCutoffMinutes: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const DEFAULT_FLAGS: Flags = {
  assignmentMode: 'hash',
  staleCutoffMinutes: 30,
  updatedAt: null,
  updatedBy: null,
};

export const MIN_STALE_CUTOFF = 5;
export const MAX_STALE_CUTOFF = 120;

const CACHE_MS = 10_000;
let cache: { flags: Flags; at: number } | null = null;

export function resetFlagsCache() {
  cache = null;
}

export async function getFlags(db: Firestore, now = Date.now()): Promise<Flags> {
  if (cache && now - cache.at < CACHE_MS) return cache.flags;
  const snap = await db.collection('config').doc('flags').get();
  const flags = { ...DEFAULT_FLAGS, ...(snap.exists ? (snap.data() as Partial<Flags>) : {}) };
  cache = { flags, at: now };
  return flags;
}

// Validates a partial update from the dashboard. Returns an error string or the clean update.
export function parseFlagsUpdate(body: unknown): Partial<Flags> | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Expected a JSON object.';
  const b = body as Record<string, unknown>;
  const update: Partial<Flags> = {};
  if (b.assignmentMode !== undefined) {
    if (!ASSIGNMENT_MODES.includes(b.assignmentMode as AssignmentMode)) return 'assignmentMode must be "hash" or "balance".';
    update.assignmentMode = b.assignmentMode as AssignmentMode;
  }
  if (b.staleCutoffMinutes !== undefined) {
    const n = b.staleCutoffMinutes;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < MIN_STALE_CUTOFF || n > MAX_STALE_CUTOFF) {
      return `staleCutoffMinutes must be a whole number from ${MIN_STALE_CUTOFF} to ${MAX_STALE_CUTOFF}.`;
    }
    update.staleCutoffMinutes = n;
  }
  if (Object.keys(update).length === 0) return 'Nothing to update.';
  return update;
}

export async function setFlags(db: Firestore, update: Partial<Flags>, by: string, now = Date.now()): Promise<Flags> {
  const ref = db.collection('config').doc('flags');
  await ref.set({ ...update, updatedAt: new Date(now).toISOString(), updatedBy: by }, { merge: true });
  cache = null;
  return getFlags(db, now);
}
