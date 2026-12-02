import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth';
import { assignVariant } from '../services/experiment';
import { auth, db } from '../services/firestore';
import { getFlags } from '../services/flags';
import { resolveTeam } from '../services/team';

const router = Router();
router.use(requireAuth);
// The app asks once per launch which court card this player sees.
// Sprint 5: the variant is stored on first assignment (see assignVariant).
router.get('/variant', async (req: AuthedRequest, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const flags = await getFlags(db);
    const [variant, team] = await Promise.all([
      assignVariant(db, req.uid!, flags.assignmentMode),
      resolveTeam(db, auth).catch(() => ({ uids: new Set<string>() })),
    ]);
    res.json({ variant, staleCutoffMinutes: flags.staleCutoffMinutes, team: team.uids.has(req.uid!) });
  } catch {
    res.status(503).json({ error: 'Could not load your settings. Please try again.' });
  }
});
export default router;
