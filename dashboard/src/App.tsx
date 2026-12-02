import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, google } from './firebase';
import { api, ApiError, type Overview } from './api';

const POLL_MS = 10_000;
const STATUS: Record<string, string> = {
  available: 'Available', busy: 'In use', reserved: 'Reserved / other', closed: 'Closed',
};
const pct = (x: number) => `${Math.round(x * 100)}%`;
const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
};
const time = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  if (user === undefined) return <div className="center muted">Checking sign-in…</div>;
  if (!user) return <SignIn />;
  return <Dashboard user={user} />;
}

function SignIn() {
  const [error, setError] = useState<string | null>(null);
  return <div className="center">
    <div className="signin">
      <div className="brand dark"><Logo /> <span>Pickup GT <b>Ops</b></span></div>
      <h1>Live view of the Sprint 5 field test</h1>
      <p className="muted">For the Pickup GT team. Sign in with the Google account on the admin list.</p>
      <button className="primary" onClick={() => signInWithPopup(auth, google).catch((e) => setError(e.message))}>Sign in with Google</button>
      {error && <p className="error">{error}</p>}
    </div>
  </div>;
}

function Dashboard({ user }: { user: User }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [includeTeam, setIncludeTeam] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setData(await api.overview(includeTeam));
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setForbidden(true);
      setError(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      inFlight.current = false;
    }
  }, [includeTeam]);

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try { await fn(); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Failed.'); } finally { setBusy(false); }
  }

  if (forbidden) return <div className="center"><div className="signin">
    <div className="brand dark"><Logo /> <span>Pickup GT <b>Ops</b></span></div>
    <p><b>{user.email}</b> is not on the admin list.</p>
    <p className="muted">Add it to ADMIN_EMAILS on the server, then sign in again.</p>
    <button onClick={() => signOut(auth)}>Sign out</button>
  </div></div>;

  const updated = data ? new Date(data.generatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : null;
  return <div className="page">
    <header className="top">
      <div className="brand"><Logo /> <span>Pickup GT <b>Ops</b></span></div>
      <div className="head-right">
        <span className={`live ${error ? 'off' : ''}`} role="status"><i aria-hidden />{error ? 'Not updating' : updated ? `Updated ${updated}` : 'Loading'}</span>
        <label className="switch"><input type="checkbox" checked={includeTeam} onChange={(e) => setIncludeTeam(e.target.checked)} /> Include team</label>
        <button className="ghost" onClick={() => signOut(auth)}>Sign out</button>
      </div>
    </header>
    {error && <div className="banner" role="alert">{error}{error.includes('(5') || error.includes('Could not') || error.includes('fetch') ? '. The API may be waking up after a quiet spell; it retries every 10 seconds.' : ''}</div>}
    {!data ? <div className="center muted">Loading the latest numbers…</div> : <Body data={data} busy={busy} act={act} />}
  </div>;
}

const STATUS_CLASS: Record<string, string> = { available: 'ok', busy: 'held', reserved: 'held', closed: 'shut' };
const age = (m: number) => m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 60 * 24 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 60 / 24)} d ago`;
const platformName = (k: string) => k === 'ios' ? 'iOS' : k === 'android' ? 'Android' : k === 'web' ? 'Web' : 'Older build';

export function Body({ data, busy, act }: { data: Overview; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const live = data.board.filter((c) => !c.stale);
  const top = Math.max(1, ...data.funnel.map((f) => f.users));
  const reports = data.recentReports.filter((r) => r.source !== 'session');
  const sinceDay = new Date(data.since).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const noActivity = data.funnel.every((f) => f.users === 0);
  return <main>
    <section className="scoreboard" aria-label="Key numbers">
      <p className="since">Since {sinceDay}. Counting {data.includeTeam ? 'everyone, team included' : 'testers only'}.</p>
      <div className="kpis">
        <Kpi label="Active people" value={data.accounts.activeSinceStart} sub={`${data.accounts.newSinceStart} new accounts`} />
        <Kpi label="Games hosted" value={data.activity.gamesCreated} sub={`${data.activity.joins} joins, ${data.activity.checkIns} check-ins`} />
        <Kpi label="Court reports" value={data.activity.courtReports} sub="from players at the gym" />
        <Kpi label="Live coverage" value={pct(data.coverage.share)} sub={`${data.coverage.coveredMinutes} of ${data.coverage.windowMinutes} min had a fresh report`} />
        <Kpi label="Courts fresh now" value={data.board.length ? `${live.length}/${data.board.length}` : '0'} sub={`fresh means under ${data.flags.staleCutoffMinutes} min old`} />
      </div>
    </section>

    <section className="panel board" aria-labelledby="board-h">
      <div className="panel-head">
        <h2 id="board-h">Courts right now</h2>
        <p>CRC Main Gym, with who posted each status</p>
      </div>
      {data.board.length === 0
        ? <Empty title={`No court reports since ${sinceDay}`} body="When a player posts a status from the court card, the court shows up here with who posted it." />
        : <ul className="courts">
          {data.board.map((c) => {
            const label = STATUS[c.status] ?? c.status;
            return <li key={c.courtId} className={`court ${c.stale ? 'stale' : STATUS_CLASS[c.status] ?? ''}`}>
              <div className="court-top"><span className="court-name">{c.courtLabel}</span><Badge role={c.role} /></div>
              <div className="court-status"><i aria-hidden />{c.stale ? 'No recent info' : label}</div>
              <div className="court-meta">{c.stale ? `Last: ${label.toLowerCase()}, ${age(c.ageMinutes)}` : age(c.ageMinutes)} by {c.reporter}</div>
            </li>;
          })}
        </ul>}
    </section>

    <div className="grid">
      <section className="panel">
        <div className="panel-head"><h2>Funnel</h2><p>Distinct people at each step</p></div>
        {noActivity ? <Empty title="No activity yet" body="Steps fill in as testers open the app, join games and report courts." /> :
          <div className="bars">{data.funnel.map((f) => <div key={f.key} className="brow">
            <span>{f.label}</span>
            <div className="bar"><div style={{ width: `${(f.users / top) * 100}%` }} /></div>
            <b>{f.users}</b>
          </div>)}</div>}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Court card A/B</h2><p>People who saw each card</p></div>
        <table className="ab">
          <thead><tr><th scope="col"><span className="sr">Measure</span></th><th scope="col">Card A</th><th scope="col">Card B</th></tr></thead>
          <tbody>
            <tr><th scope="row">Assigned</th><td>{data.ab.A.assigned}</td><td>{data.ab.B.assigned}</td></tr>
            <tr><th scope="row">Saw the card</th><td>{data.ab.A.sawCard}</td><td>{data.ab.B.sawCard}</td></tr>
            <tr><th scope="row">Tapped update</th><td>{data.ab.A.tapped} <span className="muted">{pct(data.ab.A.tapRate)}</span></td><td>{data.ab.B.tapped} <span className="muted">{pct(data.ab.B.tapRate)}</span></td></tr>
            <tr><th scope="row">Reported</th><td>{data.ab.A.reported} <span className="muted">{pct(data.ab.A.reportRate)}</span></td><td>{data.ab.B.reported} <span className="muted">{pct(data.ab.B.reportRate)}</span></td></tr>
            <tr><th scope="row">Median form time</th><td>{seconds(data.ab.A.medianFormSeconds)}</td><td>{seconds(data.ab.B.medianFormSeconds)}</td></tr>
          </tbody>
        </table>
        <dl className="cards-key">
          <div><dt>Card A</dt><dd>Plain status text for each court, with an "Update this court" link.</dd></div>
          <div><dt>Card B</dt><dd>A colored dot and the report's age up front, with a button to update out-of-date courts.</dd></div>
        </dl>
        <p className="note">Small samples: read these as a direction, not proof.</p>
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Platforms</h2><p>Active people</p></div>
        <Bars rows={Object.entries(data.platformUsers).sort((a, b) => b[1] - a[1]).map(([k, v]) => [platformName(k), v])} />
        <div className="panel-head sub"><h2>Daily active</h2></div>
        <Bars rows={data.dailyActive.map((d) => [new Date(`${d.day}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }), d.users])} />
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Experiment settings</h2></div>
        <label className="field">How new players get a card
          <select disabled={busy} value={data.flags.assignmentMode} onChange={(e) => act(() => api.setFlags({ assignmentMode: e.target.value as 'hash' | 'balance' }))}>
            <option value="balance">Even split (recommended)</option>
            <option value="hash">Random by user ID</option>
          </select>
        </label>
        <label className="field">A report goes stale after
          <select disabled={busy} value={data.flags.staleCutoffMinutes} onChange={(e) => act(() => api.setFlags({ staleCutoffMinutes: Number(e.target.value) }))}>
            {[15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </label>
        <p className="note">{data.flags.updatedAt ? `Changed ${ago(data.flags.updatedAt)} by ${data.flags.updatedBy}` : 'Using the defaults'}. Players who already have a card keep it.</p>
        <div className="panel-head sub"><h2>Export</h2><p>Testers appear as T01, T02 and so on</p></div>
        <div className="row">
          <button disabled={busy} onClick={() => act(() => api.download('events'))}>Download events CSV</button>
          <button disabled={busy} onClick={() => act(() => api.download('reports'))}>Download court reports CSV</button>
        </div>
      </section>
    </div>

    <section className="panel">
      <div className="panel-head"><h2>Recent court reports</h2><p>Newest first</p></div>
      {reports.length === 0 ? <Empty title="No court reports yet" body="Reports appear here as soon as a player saves one." /> : <div className="scroll"><table className="data">
        <thead><tr><th>When</th><th>Court</th><th>Status</th><th>Seen</th><th>By</th><th>Card</th><th>Platform</th><th className="num">Form</th></tr></thead>
        <tbody>{reports.map((r) => <tr key={r.id}>
          <td>{time(r.submittedAt)}</td><td className="strong">{r.courtLabel}</td>
          <td><span className={`pill ${STATUS_CLASS[r.status] ?? ''}`}>{STATUS[r.status] ?? r.status}</span></td>
          <td>{r.observedMinutesBefore === 0 ? 'At the court' : `${r.observedMinutesBefore} min before`}</td>
          <td>{r.reporter} <Badge role={r.role} /></td><td>{r.variant ?? '–'}</td>
          <td>{platformName(r.platform)}</td><td className="num">{r.formSeconds !== null ? `${r.formSeconds} s` : '–'}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>

    <section className="panel">
      <div className="panel-head"><h2>People</h2><p>Mark our own accounts as team so they drop out of the counts</p></div>
      {data.unresolvedTeamEntries.length > 0 && <p className="warn">Not found from TEAM_MEMBERS: {data.unresolvedTeamEntries.join(', ')}</p>}
      {data.people.length === 0 ? <Empty title="No accounts yet" body="People appear here after they sign up in the tester app." /> : <div className="scroll"><table className="data">
        <thead><tr><th>Person</th><th>Card</th><th className="num">Events</th><th>Last seen</th><th>Team</th></tr></thead>
        <tbody>{data.people.map((p) => <tr key={p.uid}>
          <td className="strong">{p.label}</td><td>{p.variant ?? '–'}</td><td className="num">{p.events}</td><td>{ago(p.lastSeen)}</td>
          <td><input type="checkbox" aria-label={`${p.label} is on the team`} disabled={busy} checked={p.role === 'team'} onChange={(e) => act(() => api.setTeam(p.uid, e.target.checked))} /></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </main>;
}

const seconds = (s: number | null) => s === null ? '–' : `${s} s`;

function Kpi({ label, value, sub }: { label: string; value: string | number; sub: string }) {
  return <div className="kpi"><span className="kpi-label">{label}</span><span className="kpi-value">{value}</span><span className="kpi-sub">{sub}</span></div>;
}
function Badge({ role }: { role: 'team' | 'tester' }) {
  return <span className={`badge ${role}`}>{role === 'team' ? 'Team' : 'Tester'}</span>;
}
function Empty({ title, body }: { title: string; body: string }) {
  return <div className="empty"><p className="empty-title">{title}</p><p>{body}</p></div>;
}
function Bars({ rows }: { rows: [string, number][] }) {
  if (rows.length === 0) return <Empty title="No activity yet" body="This fills in once testers start using the app." />;
  const top = Math.max(1, ...rows.map((r) => r[1]));
  return <div className="bars">{rows.map(([k, v]) => <div key={k} className="brow">
    <span>{k}</span><div className="bar"><div style={{ width: `${(v / top) * 100}%` }} /></div><b>{v}</b>
  </div>)}</div>;
}
function Logo() {
  return <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="7" fill="#0b1f3a" /><circle cx="16" cy="16" r="8" fill="none" stroke="#c9a94a" strokeWidth="2.5" /><path d="M8 16h16M16 8v16" stroke="#c9a94a" strokeWidth="2" /></svg>;
}
