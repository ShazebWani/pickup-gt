import { auth } from './firebase';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Client-Platform': 'web', ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = (await res.json()).error ?? msg; } catch { /* not JSON */ }
    throw new ApiError(msg, res.status);
  }
  return res;
}

export type Role = 'team' | 'tester';
export interface Overview {
  generatedAt: string; since: string; includeTeam: boolean;
  accounts: { total: number; team: number; testers: number; newSinceStart: number; activeSinceStart: number };
  platformUsers: Record<string, number>;
  dailyActive: { day: string; users: number }[];
  activity: { gamesCreated: number; joins: number; checkIns: number; gameViews: number; courtReports: number };
  funnel: { key: string; label: string; users: number }[];
  ab: Record<'A' | 'B', { assigned: number; sawCard: number; tapped: number; reported: number; tapRate: number; reportRate: number; medianFormSeconds: number | null }>;
  coverage: { coveredMinutes: number; windowMinutes: number; share: number };
  board: { courtId: string; courtLabel: string; status: string; ageMinutes: number; stale: boolean; reporter: string; role: Role; before: boolean }[];
  recentReports: { id: string; submittedAt: string; courtLabel: string; status: string; observedMinutesBefore: number; source: string; variant: string | null; platform: string; reporter: string; role: Role; formSeconds: number | null }[];
  people: { uid: string; label: string; role: Role; events: number; lastSeen: string | null; variant: 'A' | 'B' | null }[];
  flags: { assignmentMode: 'hash' | 'balance'; staleCutoffMinutes: number; updatedAt: string | null; updatedBy: string | null };
  unresolvedTeamEntries: string[];
}

export const api = {
  overview: async (includeTeam: boolean): Promise<Overview> =>
    (await call(`/api/admin/overview${includeTeam ? '?includeTeam=1' : ''}`)).json(),
  setFlags: async (body: Partial<Overview['flags']>) =>
    (await call('/api/admin/flags', { method: 'PUT', body: JSON.stringify(body) })).json(),
  setTeam: async (uid: string, team: boolean) =>
    (await call(`/api/admin/team/${encodeURIComponent(uid)}`, { method: 'PUT', body: JSON.stringify({ team }) })).json(),
  download: async (kind: 'events' | 'reports') => {
    const blob = await (await call(`/api/admin/export/${kind}`)).blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pickup-gt-sprint5-${kind}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
};
