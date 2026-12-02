// Sprint 4 court label A/B test.
// Variant A is the Sprint 3 court card; Variant B is the new wording.
// Assignment is a stable hash of the uid so a player always sees the same
// card. Moderated sessions override it on the device (Profile > Testing).

export const LABEL_VARIANTS = ['A', 'B'] as const;
export type LabelVariant = (typeof LABEL_VARIANTS)[number];

// Where a report was started from: B's button on a stale or empty card,
// the "Update this court" link on a court row, or the general report button.
export const REPORT_TRIGGERS = ['cta', 'row', 'menu'] as const;
export type ReportTrigger = (typeof REPORT_TRIGGERS)[number];

// "session" reports come from moderated test sessions on fixture data. They
// are kept for analysis but never change the live court status.
export const REPORT_CONTEXTS = ['live', 'session'] as const;
export type ReportContext = (typeof REPORT_CONTEXTS)[number];

// 32-bit FNV-1a. Deterministic and well spread for Firebase uids.
export function variantFor(uid: string): LabelVariant {
  let hash = 0x811c9dc5;
  for (let i = 0; i < uid.length; i++) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 2 === 0 ? 'A' : 'B';
}

// Sprint 5: variants are stored in assignments/{uid} the first time they are assigned
// (a separate collection so it never races the client's one-time users/{uid} create),
// so the split can be balanced and audited.
// - A player who already has a stored variant keeps it.
// - A player who saw a court card before Sprint 5 (an event carries their
//   hash variant) keeps the hash variant, so nobody switches cards mid-test.
// - Otherwise: hash mode uses the hash; balance mode picks the smaller group.
export function pickBalanced(counts: Record<LabelVariant, number>, uid: string): LabelVariant {
  if (counts.A < counts.B) return 'A';
  if (counts.B < counts.A) return 'B';
  return variantFor(uid);
}

export async function assignVariant(
  db: FirebaseFirestore.Firestore,
  uid: string,
  mode: 'hash' | 'balance'
): Promise<LabelVariant> {
  const ref = db.collection('assignments').doc(uid);
  const existing = await ref.get();
  const stored = existing.data()?.variant;
  if (stored === 'A' || stored === 'B') return stored;

  let variant = variantFor(uid);
  let assignedBy: 'hash' | 'balance' | 'prior' = 'hash';
  if (mode === 'balance') {
    const prior = await db.collection('events')
      .where('uid', '==', uid).where('type', '==', 'court_card_viewed').limit(1).get();
    if (!prior.empty) {
      assignedBy = 'prior';
    } else {
      const [a, b] = await Promise.all(
        (['A', 'B'] as const).map((v) => db.collection('assignments').where('variant', '==', v).count().get())
      );
      variant = pickBalanced({ A: a.data().count, B: b.data().count }, uid);
      assignedBy = 'balance';
    }
  }
  await ref.set({ uid, variant, assignedBy, assignedAt: new Date().toISOString() });
  return variant;
}
