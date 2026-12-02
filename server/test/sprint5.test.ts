import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickBalanced } from '../src/services/experiment';
import { parseFlagsUpdate } from '../src/services/flags';
import { parseTeamMembers } from '../src/services/team';
import { parseReport } from '../src/services/courtReports';
import { abSummary, buildOverview, coverage, exportRows, funnel, isAdmin, testerLabels, type EventRow } from '../src/services/admin';

const MIN = 60_000;
const ev = (uid: string, type: string, at: number, metadata: Record<string, unknown> = {}, platform = 'web'): EventRow =>
  ({ id: `${uid}-${type}-${at}`, uid, type, at, platform, gameId: null, metadata });

test('team list parses emails, names and uids', () => {
  assert.deepEqual(parseTeamMembers(' shubhster, suyashb ,,a@b.com '), ['shubhster', 'suyashb', 'a@b.com']);
  assert.deepEqual(parseTeamMembers(undefined), []);
});

test('balance mode sends new players to the smaller group, hash on ties', () => {
  assert.equal(pickBalanced({ A: 5, B: 3 }, 'x'), 'B');
  assert.equal(pickBalanced({ A: 2, B: 3 }, 'x'), 'A');
  const tie = pickBalanced({ A: 4, B: 4 }, 'abc123');
  assert.ok(tie === 'A' || tie === 'B');
});

test('flag updates are validated', () => {
  assert.deepEqual(parseFlagsUpdate({ assignmentMode: 'balance' }), { assignmentMode: 'balance' });
  assert.deepEqual(parseFlagsUpdate({ staleCutoffMinutes: 45 }), { staleCutoffMinutes: 45 });
  assert.equal(typeof parseFlagsUpdate({ assignmentMode: 'random' }), 'string');
  assert.equal(typeof parseFlagsUpdate({ staleCutoffMinutes: 2 }), 'string');
  assert.equal(typeof parseFlagsUpdate({ staleCutoffMinutes: 30.5 }), 'string');
  assert.equal(typeof parseFlagsUpdate({}), 'string');
  assert.equal(typeof parseFlagsUpdate(null), 'string');
});

test('form time parses, is capped, and bad values are rejected', () => {
  const base = { courtLabel: 'Court 2', status: 'available', observedMinutesAgo: 0 };
  assert.equal(parseReport({ ...base, formMs: 8421.6 })!.formMs, 8422);
  assert.equal(parseReport({ ...base, formMs: 99 * 60 * MIN })!.formMs, 30 * MIN);
  assert.equal(parseReport({ ...base })!.formMs, null);
  assert.equal(parseReport({ ...base, formMs: -1 }), null);
  assert.equal(parseReport({ ...base, formMs: 'fast' }), null);
});

test('coverage merges overlapping fresh windows and ignores session reports', () => {
  const from = 0, to = 120 * MIN;
  const c = coverage([
    { observedAt: 0, source: 'player' },          // 0-30
    { observedAt: 20 * MIN, source: 'player' },   // 20-50, overlaps
    { observedAt: 90 * MIN, source: 'player' },   // 90-120
    { observedAt: 60 * MIN, source: 'session' },  // ignored
  ], from, to, 30);
  assert.equal(c.coveredMinutes, 80);
  assert.equal(c.windowMinutes, 120);
  assert.equal(coverage([], from, to, 30).share, 0);
});

test('funnel counts distinct people and can leave the team out', () => {
  const events = [
    ev('t1', 'app_opened', 1), ev('t1', 'app_opened', 2), ev('t2', 'app_opened', 3), ev('team1', 'app_opened', 4),
    ev('t1', 'game_viewed', 5), ev('t1', 'court_card_viewed', 6, { context: 'live', variant: 'A' }),
    ev('t2', 'court_card_viewed', 7, { context: 'session', variant: 'B' }),
  ];
  const testersOnly = funnel(events, (u) => u !== 'team1');
  assert.equal(testersOnly.find((s) => s.key === 'opened')!.users, 2);
  assert.equal(testersOnly.find((s) => s.key === 'saw_card')!.users, 1); // session view ignored
  assert.equal(funnel(events, () => true).find((s) => s.key === 'opened')!.users, 3);
});

test('A/B summary uses live events only and reports median form time', () => {
  const events = [
    ev('a1', 'court_card_viewed', 1, { variant: 'A', context: 'live' }),
    ev('a2', 'court_card_viewed', 1, { variant: 'A', context: 'live' }),
    ev('a1', 'court_update_tapped', 2, { variant: 'A', context: 'live' }),
    ev('a1', 'court_reported', 3, { variant: 'A', context: 'live', formMs: 10_000 }),
    ev('b1', 'court_card_viewed', 1, { variant: 'B', context: 'session' }),
  ];
  const ab = abSummary(events, [{ uid: 'a1', variant: 'A', assignedBy: 'hash', assignedAt: '' }], () => true);
  assert.equal(ab.A.assigned, 1);
  assert.equal(ab.A.sawCard, 2);
  assert.equal(ab.A.tapRate, 0.5);
  assert.equal(ab.A.medianFormSeconds, 10);
  assert.equal(ab.B.sawCard, 0);
});

test('testers get T-numbers in order of first activity; team keeps names', () => {
  const users = [
    { uid: 'late', displayName: 'Zed', createdAt: 50 },
    { uid: 'early', displayName: 'Amy', createdAt: 10 },
    { uid: 'shubh', displayName: 'shubhster', createdAt: 1 },
  ];
  const team = new Set(['shubh']);
  const labels = testerLabels(users, [], team);
  assert.equal(labels.get('early'), 'T01');
  assert.equal(labels.get('late'), 'T02');
  assert.equal(labels.has('shubh'), false);
  const csv = exportRows('events', { users, events: [ev('late', 'app_opened', 100), ev('shubh', 'app_opened', 101)], reports: [], statuses: [], assignments: [] }, team, 0);
  assert.match(csv, /T02,tester,web,app_opened/);
  assert.match(csv, /shubhster,team,web,app_opened/);
  assert.doesNotMatch(csv, /Zed/);
});

test('overview marks who posted each live court status', () => {
  const now = 100 * MIN;
  const o = buildOverview({
    users: [{ uid: 'shubh', displayName: 'shubhster', createdAt: 0 }, { uid: 't', displayName: 'Real Name', createdAt: 1 }],
    events: [], reports: [], assignments: [],
    statuses: [
      { courtId: 'c2', courtLabel: 'Court 2', status: 'available', observedAt: now - 10 * MIN, uid: 't', source: 'player' },
      { courtId: 'c1', courtLabel: 'Court 1', status: 'in_use', observedAt: now - 40 * MIN, uid: 'shubh', source: 'player' },
    ],
  }, { team: new Set(['shubh']), now, since: 0, staleCutoffMinutes: 30, includeTeam: false });
  assert.deepEqual(o.board.map((b) => [b.courtLabel, b.role, b.reporter, b.stale]), [
    ['Court 1', 'team', 'shubhster', true],
    ['Court 2', 'tester', 'T01', false],
  ]);
  assert.ok(!JSON.stringify(o).includes('Real Name'));
  assert.ok(o.board.every((b) => !('before' in b)));
});

test('court board leaves out statuses observed before the sprint started', () => {
  const since = 1_000 * MIN;
  const now = since + 60 * MIN;
  const status = (courtId: string, observedAt: number, source = 'player') =>
    ({ courtId, courtLabel: courtId, status: 'available', observedAt, uid: 't', source });
  const o = buildOverview({
    users: [], events: [], reports: [], assignments: [],
    statuses: [
      status('old', since - 1),            // a day before: left over from Sprint 4
      status('edge', since),               // exactly at the start: kept
      status('new', now - 5 * MIN),
      status('fixture', now - MIN, 'session'),
    ],
  }, { team: new Set(), now, since, staleCutoffMinutes: 30, includeTeam: false });
  assert.deepEqual(o.board.map((b) => b.courtId), ['edge', 'new']);
});

test('admin check needs a verified listed email or a listed uid', () => {
  const env = { ADMIN_EMAILS: 'Boss@Example.com', ADMIN_UIDS: 'u1' };
  assert.equal(isAdmin({ email: 'boss@example.com', emailVerified: true }, env), true);
  assert.equal(isAdmin({ email: 'boss@example.com', emailVerified: false }, env), false);
  assert.equal(isAdmin({ uid: 'u1' }, env), true);
  assert.equal(isAdmin({ uid: 'u2', email: 'x@y.com', emailVerified: true }, env), false);
  assert.equal(isAdmin({ email: 'boss@example.com', emailVerified: true }, {}), false);
});
