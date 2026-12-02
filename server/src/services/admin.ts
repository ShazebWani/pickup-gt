import type { Firestore } from 'firebase-admin/firestore';

// Operations dashboard data (Sprint 5). Everything here is read-only except
// the flag and team toggles in routes/admin.ts.
//
// Reads are incremental: after the first load, each refresh only fetches
// documents newer than the last one seen, so polling stays inside the
// Firestore free tier.

export type Role = 'team' | 'tester';

export interface UserRow { uid: string; displayName: string; createdAt: number | null }
export interface EventRow {
  id: string; uid: string; type: string; at: number; platform: string; gameId: string | null;
  metadata: Record<string, unknown>;
}
export interface ReportRow {
  id: string; uid: string; courtLabel: string; status: string; observedAt: number; submittedAt: number;
  source: string; variant: string | null; trigger: string | null; platform: string;
}
export interface StatusRow { courtId: string; courtLabel: string; status: string; observedAt: number; uid: string; source: string }
export interface AssignmentRow { uid: string; variant: 'A' | 'B'; assignedBy: string; assignedAt: string }

export interface Snapshot {
  users: UserRow[]; events: EventRow[]; reports: ReportRow[]; statuses: StatusRow[]; assignments: AssignmentRow[];
}

const ms = (v: any): number | null => {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
};

// ---------- incremental store ----------

const OVERLAP_MS = 2 * 60_000; // serverTimestamp writes can land slightly out of order
const USERS_EVERY_MS = 2 * 60_000;

class Store {
  events = new Map<string, EventRow>();
  reports = new Map<string, ReportRow>();
  assignments = new Map<string, AssignmentRow>();
  users: UserRow[] = [];
  usersAt = 0;
  lastEvent = 0;
  lastReport = 0;
  lastAssignment = '';
  since: number;
  constructor(since: number) { this.since = since; }

  async refresh(db: Firestore, now = Date.now()): Promise<Snapshot> {
    const { Timestamp } = await import('firebase-admin/firestore');
    const evFrom = Math.max(this.since, this.lastEvent - OVERLAP_MS);
    const repFrom = Math.max(this.since, this.lastReport - OVERLAP_MS);
    const [ev, rep, asg, st, us] = await Promise.all([
      db.collection('events').where('timestamp', '>=', Timestamp.fromMillis(evFrom)).get(),
      db.collection('courtReports').where('submittedAt', '>=', Timestamp.fromMillis(repFrom)).get(),
      db.collection('assignments').where('assignedAt', '>=', this.lastAssignment).get(),
      db.collection('courtStatuses').get(),
      now - this.usersAt > USERS_EVERY_MS || this.users.length === 0 ? db.collection('users').get() : null,
    ]);
    ev.forEach((d) => {
      const e = d.data();
      const at = ms(e.timestamp);
      if (at === null) return;
      this.events.set(d.id, {
        id: d.id, uid: String(e.uid ?? ''), type: String(e.type ?? ''), at,
        platform: String(e.platform ?? e.metadata?.platform ?? 'unknown'), gameId: e.gameId ?? null,
        metadata: e.metadata ?? {},
      });
      this.lastEvent = Math.max(this.lastEvent, at);
    });
    rep.forEach((d) => {
      const r = d.data();
      const submittedAt = ms(r.submittedAt) ?? 0;
      this.reports.set(d.id, {
        id: d.id, uid: String(r.uid ?? ''), courtLabel: String(r.courtLabel ?? ''), status: String(r.status ?? ''),
        observedAt: ms(r.observedAt) ?? submittedAt, submittedAt, source: String(r.source ?? 'player'),
        variant: r.variant ?? null, trigger: r.trigger ?? null, platform: String(r.platform ?? 'unknown'),
      });
      this.lastReport = Math.max(this.lastReport, submittedAt);
    });
    asg.forEach((d) => {
      const a = d.data() as AssignmentRow;
      this.assignments.set(d.id, { ...a, uid: d.id });
      if (a.assignedAt > this.lastAssignment) this.lastAssignment = a.assignedAt;
    });
    if (us) {
      this.users = us.docs.map((d) => ({
        uid: d.id, displayName: String(d.data().displayName ?? ''), createdAt: ms(d.data().createdAt),
      }));
      this.usersAt = now;
    }
    const statuses = st.docs.map((d) => {
      const s = d.data();
      return {
        courtId: d.id, courtLabel: String(s.courtLabel ?? ''), status: String(s.status ?? ''),
        observedAt: ms(s.observedAt) ?? 0, uid: String(s.uid ?? ''), source: String(s.source ?? 'player'),
      };
    });
    return {
      users: this.users, events: [...this.events.values()], reports: [...this.reports.values()],
      statuses, assignments: [...this.assignments.values()],
    };
  }
}

let store: Store | null = null;
export function sprintStart(): number {
  const t = new Date(process.env.SPRINT5_START ?? '2026-12-01T00:00:00-05:00').getTime();
  return Number.isNaN(t) ? 0 : t;
}
export async function loadSnapshot(db: Firestore, now = Date.now()): Promise<Snapshot> {
  if (!store) store = new Store(sprintStart());
  return store.refresh(db, now);
}

// ---------- pure computations (unit tested) ----------

// Minutes in [from, to] during which at least one court had a fresh live
// report (observed less than cutoff minutes earlier). Session reports are
// fixture data and never count.
export function coverage(reports: Pick<ReportRow, 'observedAt' | 'source'>[], from: number, to: number, cutoffMin: number) {
  const spans = reports
    .filter((r) => r.source !== 'session')
    .map((r) => [Math.max(from, r.observedAt), Math.min(to, r.observedAt + cutoffMin * 60_000)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let covered = 0;
  let curA = -1, curB = -1;
  for (const [a, b] of spans) {
    if (a > curB) { if (curB > curA) covered += curB - curA; curA = a; curB = b; }
    else curB = Math.max(curB, b);
  }
  if (curB > curA) covered += curB - curA;
  const total = Math.max(0, to - from);
  return { coveredMinutes: Math.round(covered / 60_000), windowMinutes: Math.round(total / 60_000), share: total ? covered / total : 0 };
}

export const FUNNEL_STEPS: { key: string; label: string; match: (e: EventRow) => boolean }[] = [
  { key: 'opened', label: 'Opened the app', match: (e) => e.type === 'app_opened' || e.type === 'signed_up' },
  { key: 'viewed_game', label: 'Viewed a game', match: (e) => e.type === 'game_viewed' },
  { key: 'joined', label: 'Joined or hosted a game', match: (e) => e.type === 'game_joined' || e.type === 'game_created' },
  { key: 'checked_in', label: 'Checked in at a game', match: (e) => e.type === 'checked_in' },
  { key: 'saw_card', label: 'Saw the court card', match: (e) => e.type === 'court_card_viewed' && e.metadata.context !== 'session' },
  { key: 'tapped', label: 'Tapped to update a court', match: (e) => e.type === 'court_update_tapped' && e.metadata.context !== 'session' },
  { key: 'reported', label: 'Sent a court report', match: (e) => e.type === 'court_reported' && e.metadata.context !== 'session' },
];

export function funnel(events: EventRow[], include: (uid: string) => boolean) {
  return FUNNEL_STEPS.map((s) => {
    const uids = new Set(events.filter((e) => include(e.uid) && s.match(e)).map((e) => e.uid));
    return { key: s.key, label: s.label, users: uids.size };
  });
}

export function abSummary(events: EventRow[], assignments: AssignmentRow[], include: (uid: string) => boolean) {
  const out = { A: blank(), B: blank() };
  function blank() { return { assigned: 0, sawCard: 0, tapped: 0, reported: 0, tapRate: 0, reportRate: 0, medianFormSeconds: null as number | null } }
  for (const a of assignments) if (include(a.uid)) out[a.variant].assigned++;
  const sets = { A: { saw: new Set<string>(), tap: new Set<string>(), rep: new Set<string>() }, B: { saw: new Set<string>(), tap: new Set<string>(), rep: new Set<string>() } };
  const formMs: Record<'A' | 'B', number[]> = { A: [], B: [] };
  for (const e of events) {
    if (!include(e.uid) || e.metadata.context === 'session') continue;
    const v = e.metadata.variant;
    if (v !== 'A' && v !== 'B') continue;
    if (e.type === 'court_card_viewed') sets[v].saw.add(e.uid);
    if (e.type === 'court_update_tapped') sets[v].tap.add(e.uid);
    if (e.type === 'court_reported') {
      sets[v].rep.add(e.uid);
      if (typeof e.metadata.formMs === 'number') formMs[v].push(e.metadata.formMs);
    }
  }
  for (const v of ['A', 'B'] as const) {
    const o = out[v];
    o.sawCard = sets[v].saw.size; o.tapped = sets[v].tap.size; o.reported = sets[v].rep.size;
    o.tapRate = o.sawCard ? o.tapped / o.sawCard : 0;
    o.reportRate = o.sawCard ? o.reported / o.sawCard : 0;
    o.medianFormSeconds = median(formMs[v]) === null ? null : Math.round(median(formMs[v])! / 100) / 10;
  }
  return out;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Testers get stable short labels (T01, T02...) in order of first activity,
// so exports and screenshots never need real names.
export function testerLabels(users: UserRow[], events: EventRow[], team: Set<string>) {
  const first = new Map<string, number>();
  for (const u of users) if (u.createdAt !== null) first.set(u.uid, u.createdAt);
  for (const e of events) if (!first.has(e.uid) || e.at < first.get(e.uid)!) first.set(e.uid, e.at);
  const ordered = [...first.entries()].filter(([uid]) => !team.has(uid)).sort((a, b) => a[1] - b[1]);
  return new Map(ordered.map(([uid], i) => [uid, `T${String(i + 1).padStart(2, '0')}`]));
}

export function buildOverview(snap: Snapshot, opts: {
  team: Set<string>; now: number; since: number; staleCutoffMinutes: number; includeTeam: boolean;
}) {
  const { team, now, since, staleCutoffMinutes } = opts;
  const role = (uid: string): Role => (team.has(uid) ? 'team' : 'tester');
  const include = (uid: string) => opts.includeTeam || !team.has(uid);
  const labels = testerLabels(snap.users, snap.events, team);
  const names = new Map(snap.users.map((u) => [u.uid, u.displayName]));
  const who = (uid: string) => (team.has(uid) ? names.get(uid) || 'Team' : labels.get(uid) ?? 'Tester');
  const events = snap.events.filter((e) => e.at >= since);
  const reports = snap.reports.filter((r) => r.submittedAt >= since);

  const active = new Map<string, Set<string>>();
  for (const e of events) {
    if (!include(e.uid)) continue;
    if (!active.has(e.uid)) active.set(e.uid, new Set());
    active.get(e.uid)!.add(e.platform);
  }
  const platformUsers: Record<string, number> = {};
  for (const ps of active.values()) for (const p of ps) platformUsers[p] = (platformUsers[p] ?? 0) + 1;

  const byDay = new Map<string, Set<string>>();
  for (const e of events) {
    if (!include(e.uid)) continue;
    const day = new Date(e.at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    if (!byDay.has(day)) byDay.set(day, new Set());
    byDay.get(day)!.add(e.uid);
  }

  const count = (t: string) => events.filter((e) => e.type === t && include(e.uid)).length;
  const liveReports = reports.filter((r) => r.source !== 'session');

  return {
    generatedAt: new Date(now).toISOString(),
    since: new Date(since).toISOString(),
    includeTeam: opts.includeTeam,
    accounts: {
      total: snap.users.length,
      team: snap.users.filter((u) => team.has(u.uid)).length,
      testers: snap.users.filter((u) => !team.has(u.uid)).length,
      newSinceStart: snap.users.filter((u) => (u.createdAt ?? 0) >= since && include(u.uid)).length,
      activeSinceStart: active.size,
    },
    platformUsers,
    dailyActive: [...byDay.entries()].sort().map(([day, s]) => ({ day, users: s.size })),
    activity: {
      gamesCreated: count('game_created'), joins: count('game_joined'), checkIns: count('checked_in'),
      gameViews: count('game_viewed'), courtReports: liveReports.filter((r) => include(r.uid)).length,
    },
    funnel: funnel(events, include),
    ab: abSummary(events, snap.assignments, include),
    coverage: coverage(liveReports.filter((r) => include(r.uid)), since, now, staleCutoffMinutes),
    // Only statuses observed during this sprint; older ones are left over
    // from earlier test rounds and would read as current.
    board: snap.statuses
      .filter((s) => s.source !== 'session' && s.observedAt >= since)
      .map((s) => {
        const ageMin = Math.floor((now - s.observedAt) / 60_000);
        return {
          courtId: s.courtId, courtLabel: s.courtLabel, status: s.status, ageMinutes: ageMin,
          stale: ageMin >= staleCutoffMinutes, reporter: who(s.uid), role: role(s.uid),
        };
      })
      .sort((a, b) => a.courtLabel.localeCompare(b.courtLabel, undefined, { numeric: true })),
    recentReports: [...reports].sort((a, b) => b.submittedAt - a.submittedAt).slice(0, 25).map((r) => {
      const ev = events.find((e) => e.type === 'court_reported' && e.metadata.reportId === r.id);
      return {
        id: r.id, submittedAt: new Date(r.submittedAt).toISOString(), courtLabel: r.courtLabel, status: r.status,
        observedMinutesBefore: Math.round((r.submittedAt - r.observedAt) / 60_000), source: r.source,
        variant: r.variant, platform: r.platform, reporter: who(r.uid), role: role(r.uid),
        formSeconds: typeof ev?.metadata.formMs === 'number' ? Math.round(ev.metadata.formMs / 1000) : null,
      };
    }),
    people: snap.users.map((u) => ({
      uid: u.uid, label: who(u.uid), role: role(u.uid),
      events: events.filter((e) => e.uid === u.uid).length,
      lastSeen: (() => { const t = Math.max(0, ...events.filter((e) => e.uid === u.uid).map((e) => e.at)); return t ? new Date(t).toISOString() : null; })(),
      variant: snap.assignments.find((a) => a.uid === u.uid)?.variant ?? null,
    })).sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '')),
  };
}

// ---------- CSV export ----------

export function toCsv(rows: Record<string, unknown>[], cols: string[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}

export function exportRows(kind: 'events' | 'reports', snap: Snapshot, team: Set<string>, since: number) {
  const labels = testerLabels(snap.users, snap.events, team);
  const names = new Map(snap.users.map((u) => [u.uid, u.displayName]));
  const who = (uid: string) => (team.has(uid) ? names.get(uid) || 'Team' : labels.get(uid) ?? 'Tester');
  const role = (uid: string) => (team.has(uid) ? 'team' : 'tester');
  if (kind === 'events') {
    const cols = ['timestamp', 'person', 'role', 'platform', 'type', 'gameId', 'variant', 'context', 'state', 'trigger', 'formMs', 'otherMetadata'];
    const known = new Set(['variant', 'context', 'state', 'trigger', 'formMs', 'gameId']);
    const rows = snap.events.filter((e) => e.at >= since).sort((a, b) => a.at - b.at).map((e) => ({
      timestamp: new Date(e.at).toISOString(), person: who(e.uid), role: role(e.uid), platform: e.platform, type: e.type,
      gameId: e.gameId ?? '', variant: e.metadata.variant, context: e.metadata.context, state: e.metadata.state,
      trigger: e.metadata.trigger, formMs: e.metadata.formMs,
      otherMetadata: Object.fromEntries(Object.entries(e.metadata).filter(([k]) => !known.has(k))),
    }));
    return toCsv(rows, cols);
  }
  const cols = ['submittedAt', 'observedAt', 'person', 'role', 'platform', 'source', 'variant', 'trigger', 'courtLabel', 'status', 'minutesBetweenObservedAndSubmitted'];
  const rows = snap.reports.filter((r) => r.submittedAt >= since).sort((a, b) => a.submittedAt - b.submittedAt).map((r) => ({
    submittedAt: new Date(r.submittedAt).toISOString(), observedAt: new Date(r.observedAt).toISOString(),
    person: who(r.uid), role: role(r.uid), platform: r.platform, source: r.source, variant: r.variant, trigger: r.trigger,
    courtLabel: r.courtLabel, status: r.status, minutesBetweenObservedAndSubmitted: Math.round((r.submittedAt - r.observedAt) / 60_000),
  }));
  return toCsv(rows, cols);
}

// ---------- admin check ----------

export function isAdmin(user: { uid?: string; email?: string; emailVerified?: boolean }, env = process.env) {
  const emails = (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const uids = (env.ADMIN_UIDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (user.uid && uids.includes(user.uid)) return true;
  return !!user.email && user.emailVerified === true && emails.includes(user.email.toLowerCase());
}
