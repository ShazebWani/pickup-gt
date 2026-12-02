import { Router, type NextFunction, type Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth';
import { auth, db } from '../services/firestore';
import { getFlags, parseFlagsUpdate, setFlags } from '../services/flags';
import { resolveTeam, resetTeamCache, setTeamMember } from '../services/team';
import { buildOverview, exportRows, isAdmin, loadSnapshot, sprintStart } from '../services/admin';

// Operations dashboard API (Sprint 5). Admins only: ADMIN_EMAILS (verified
// Google or email accounts) or ADMIN_UIDS on the server.
const router = Router();
router.use(requireAuth);
router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
  if (!isAdmin({ uid: req.uid, email: req.email, emailVerified: req.emailVerified })) {
    res.status(403).json({ error: 'This account is not an admin.' });
    return;
  }
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/overview', async (req: AuthedRequest, res) => {
  try {
    const now = Date.now();
    const [snap, team, flags] = await Promise.all([loadSnapshot(db, now), resolveTeam(db, auth), getFlags(db)]);
    const overview = buildOverview(snap, {
      team: team.uids, now, since: sprintStart(), staleCutoffMinutes: flags.staleCutoffMinutes,
      includeTeam: req.query.includeTeam === '1',
    });
    res.json({ ...overview, flags, unresolvedTeamEntries: team.unresolved });
  } catch (err) {
    console.error('admin overview failed', err);
    res.status(503).json({ error: 'Could not load the overview.' });
  }
});

router.put('/flags', async (req: AuthedRequest, res) => {
  const update = parseFlagsUpdate(req.body);
  if (typeof update === 'string') { res.status(400).json({ error: update }); return; }
  try {
    res.json(await setFlags(db, update, req.email ?? req.uid!));
  } catch {
    res.status(503).json({ error: 'Could not save the settings.' });
  }
});

router.put('/team/:uid', async (req: AuthedRequest, res) => {
  const on = req.body?.team;
  if (typeof on !== 'boolean') { res.status(400).json({ error: 'Expected {"team": true|false}.' }); return; }
  try {
    await setTeamMember(db, req.params.uid, on);
    resetTeamCache();
    res.json({ uid: req.params.uid, team: on });
  } catch {
    res.status(503).json({ error: 'Could not update the team list.' });
  }
});

router.get('/export/:kind', async (req: AuthedRequest, res) => {
  const kind = req.params.kind;
  if (kind !== 'events' && kind !== 'reports') { res.status(404).json({ error: 'Unknown export.' }); return; }
  try {
    const [snap, team] = await Promise.all([loadSnapshot(db), resolveTeam(db, auth)]);
    res.type('text/csv').attachment(`pickup-gt-sprint5-${kind}.csv`).send(exportRows(kind, snap, team.uids, sprintStart()));
  } catch {
    res.status(503).json({ error: 'Could not build the export.' });
  }
});

export default router;
