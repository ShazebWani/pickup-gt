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
  if (user === undefined) return <div className="center muted">Loading…</div>;
  if (!user) return <SignIn />;
  return <Dashboard user={user} />;
}

function SignIn() {
  const [error, setError] = useState<string | null>(null);
  return <div className="center">
    <div className="signin">
      <div className="brand"><Logo /> <span>Pickup GT <b>Ops</b></span></div>
      <p className="muted">Team-only operations dashboard. Sign in with an admin Google account.</p>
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
    <p><b>{user.email}</b> is not an admin.</p>
    <p className="muted">Add it to ADMIN_EMAILS on the server.</p>
    <button onClick={() => signOut(auth)}>Sign out</button>
  </div></div>;

  return <div className="page">
    <header>
      <div className="brand"><Logo /> <span>Pickup GT <b>Ops</b></span></div>
      <div className="head-right">
        <span className={`live ${error ? 'off' : ''}`}><i />{error ? 'Not updating' : data ? `Updated ${new Date(data.generatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'Loading'}</span>
        <label className="switch"><input type="checkbox" checked={includeTeam} onChange={(e) => setIncludeTeam(e.target.checked)} /> Include team activity</label>
        <button className="ghost" onClick={() => signOut(auth)}>Sign out</button>
      </div>
    </header>
    {error && <div className="banner">{error}{error.includes('(5') || error.includes('Could not') ? ' The API may be waking up (Render free tier). It retries every 10 s.' : ''}</div>}
    {!data ? <div className="center muted">Loading…</div> : <Body data={data} busy={busy} act={act} />}
  </div>;
}

export function Body({ data, busy, act }: { data: Overview; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const scope = data.includeTeam ? 'everyone' : 'testers only';
  const live = data.board.filter((c) => !c.stale);
  const top = Math.max(1, ...data.funnel.map((f) => f.users));
  return <main>
    <p className="since">Since {new Date(data.since).toLocaleDateString([], { month: 'short', day: 'numeric' })} · counts are <b>{scope}</b></p>

    <section className="kpis">
      <Kpi label="Active people" value={data.accounts.activeSinceStart} sub={`${data.accounts.newSinceStart} new accounts`} />
      <Kpi label="Games hosted" value={data.activity.gamesCreated} sub={`${data.activity.joins} joins · ${data.activity.checkIns} check-ins`} />
      <Kpi label="Court reports" value={data.activity.courtReports} sub="live, not session" />
      <Kpi label="Live coverage" value={pct(data.coverage.share)} sub={`${data.coverage.coveredMinutes} of ${data.coverage.windowMinutes} min had a fresh report`} />
      <Kpi label="Courts fresh now" value={`${live.length}/${data.board.length}`} sub={`fresh = under ${data.flags.staleCutoffMinutes} min`} />
    </section>

    <div className="grid">
      <section className="card span2">
        <h2>Live court board <small>CRC Main Gym · who posted each status</small></h2>
        {data.board.length === 0 ? <p className="muted">No live reports yet.</p> : <div className="courts">
          {data.board.map((c) => <div key={c.courtId} className={`court ${c.stale ? 'stale' : c.status}`}>
            <div className="court-top"><b>{c.courtLabel}</b><Badge role={c.role} /></div>
            <div className="court-status"><i />{c.stale ? 'No recent info' : STATUS[c.status] ?? c.status}</div>
            <div className="muted small">{c.stale ? `Last: ${(STATUS[c.status] ?? c.status).toLowerCase()}, ` : ''}{c.ageMinutes < 1 ? 'just now' : c.ageMinutes < 600 ? `${c.ageMinutes} min ago` : `${Math.round(c.ageMinutes / 60 / 24)} d ago`} · {c.reporter}{c.before ? ' · before Sprint 5' : ''}</div>
          </div>)}
        </div>}
      </section>

      <section className="card">
        <h2>Funnel <small>distinct people</small></h2>
        <div className="funnel">{data.funnel.map((f) => <div key={f.key} className="frow">
          <span>{f.label}</span>
          <div className="bar"><div style={{ width: `${(f.users / top) * 100}%` }} /></div>
          <b>{f.users}</b>
        </div>)}</div>
      </section>

      <section className="card">
        <h2>Court card A/B <small>live views only</small></h2>
        <table className="ab">
          <thead><tr><th /><th>A · Sprint 3 card</th><th>B · new wording</th></tr></thead>
          <tbody>
            <tr><td>Assigned</td><td>{data.ab.A.assigned}</td><td>{data.ab.B.assigned}</td></tr>
            <tr><td>Saw the card</td><td>{data.ab.A.sawCard}</td><td>{data.ab.B.sawCard}</td></tr>
            <tr><td>Tapped update</td><td>{data.ab.A.tapped} <span className="muted">({pct(data.ab.A.tapRate)})</span></td><td>{data.ab.B.tapped} <span className="muted">({pct(data.ab.B.tapRate)})</span></td></tr>
            <tr><td>Reported</td><td>{data.ab.A.reported} <span className="muted">({pct(data.ab.A.reportRate)})</span></td><td>{data.ab.B.reported} <span className="muted">({pct(data.ab.B.reportRate)})</span></td></tr>
            <tr><td>Median form time</td><td>{data.ab.A.medianFormSeconds ?? '–'}{data.ab.A.medianFormSeconds !== null && ' s'}</td><td>{data.ab.B.medianFormSeconds ?? '–'}{data.ab.B.medianFormSeconds !== null && ' s'}</td></tr>
          </tbody>
        </table>
        <p className="muted small">Small samples: read these as directions, not proof.</p>
      </section>

      <section className="card">
        <h2>Platforms <small>active people</small></h2>
        <Bars rows={Object.entries(data.platformUsers).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k === 'ios' ? 'iOS' : k === 'android' ? 'Android' : k === 'web' ? 'Web' : 'Older build', v])} />
        <h2 className="mt">Daily active</h2>
        <Bars rows={data.dailyActive.map((d) => [new Date(`${d.day}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }), d.users])} />
      </section>

      <section className="card">
        <h2>Experiment settings</h2>
        <label className="field">A/B assignment for new players
          <select disabled={busy} value={data.flags.assignmentMode} onChange={(e) => act(() => api.setFlags({ assignmentMode: e.target.value as 'hash' | 'balance' }))}>
            <option value="hash">Hash of user id (Sprint 4)</option>
            <option value="balance">Balance groups (fill the smaller one)</option>
          </select>
        </label>
        <label className="field">Report goes stale after
          <select disabled={busy} value={data.flags.staleCutoffMinutes} onChange={(e) => act(() => api.setFlags({ staleCutoffMinutes: Number(e.target.value) }))}>
            {[15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </label>
        <p className="muted small">{data.flags.updatedAt ? `Changed ${ago(data.flags.updatedAt)} by ${data.flags.updatedBy}` : 'Defaults (never changed)'}. Players already assigned keep their card.</p>
        <h2 className="mt">Export <small>testers as T01, T02…</small></h2>
        <div className="row">
          <button disabled={busy} onClick={() => act(() => api.download('events'))}>Events CSV</button>
          <button disabled={busy} onClick={() => act(() => api.download('reports'))}>Court reports CSV</button>
        </div>
      </section>

      <section className="card span3">
        <h2>Recent court reports</h2>
        {data.recentReports.length === 0 ? <p className="muted">None yet.</p> : <div className="scroll"><table>
          <thead><tr><th>When</th><th>Court</th><th>Status</th><th>Seen</th><th>By</th><th>Card</th><th>Platform</th><th>Form</th></tr></thead>
          <tbody>{data.recentReports.map((r) => <tr key={r.id} className={r.source === 'session' ? 'dim' : ''}>
            <td>{time(r.submittedAt)}</td><td>{r.courtLabel}</td><td>{STATUS[r.status] ?? r.status}</td>
            <td>{r.observedMinutesBefore === 0 ? 'at court' : `${r.observedMinutesBefore} min before`}</td>
            <td>{r.reporter} <Badge role={r.role} /></td><td>{r.variant ?? '–'}{r.source === 'session' ? ' (session)' : ''}</td>
            <td>{r.platform}</td><td>{r.formSeconds !== null ? `${r.formSeconds} s` : '–'}</td>
          </tr>)}</tbody>
        </table></div>}
      </section>

      <section className="card span3">
        <h2>People <small>mark our own accounts as team so they drop out of the counts</small></h2>
        {data.unresolvedTeamEntries.length > 0 && <p className="warn small">Not found from TEAM_MEMBERS: {data.unresolvedTeamEntries.join(', ')}</p>}
        <div className="scroll"><table>
          <thead><tr><th>Person</th><th>Card</th><th>Events</th><th>Last seen</th><th>Team?</th></tr></thead>
          <tbody>{data.people.map((p) => <tr key={p.uid}>
            <td>{p.label}</td><td>{p.variant ?? '–'}</td><td>{p.events}</td><td>{ago(p.lastSeen)}</td>
            <td><input type="checkbox" aria-label={`${p.label} is on the team`} disabled={busy} checked={p.role === 'team'} onChange={(e) => act(() => api.setTeam(p.uid, e.target.checked))} /></td>
          </tr>)}</tbody>
        </table></div>
      </section>
    </div>
  </main>;
}

function Kpi({ label, value, sub }: { label: string; value: string | number; sub: string }) {
  return <div className="kpi"><span>{label}</span><b>{value}</b><small>{sub}</small></div>;
}
function Badge({ role }: { role: 'team' | 'tester' }) {
  return <span className={`badge ${role}`}>{role === 'team' ? 'Team' : 'Tester'}</span>;
}
function Bars({ rows }: { rows: [string, number][] }) {
  if (rows.length === 0) return <p className="muted">No activity yet.</p>;
  const top = Math.max(1, ...rows.map((r) => r[1]));
  return <div className="funnel">{rows.map(([k, v]) => <div key={k} className="frow">
    <span>{k}</span><div className="bar"><div style={{ width: `${(v / top) * 100}%` }} /></div><b>{v}</b>
  </div>)}</div>;
}
function Logo() {
  return <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="7" fill="#0b1f3a" /><circle cx="16" cy="16" r="8" fill="none" stroke="#c9a94a" strokeWidth="2.5" /><path d="M8 16h16M16 8v16" stroke="#c9a94a" strokeWidth="2" /></svg>;
}
