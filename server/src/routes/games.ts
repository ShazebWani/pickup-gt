import { Router, Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db, auth } from '../services/firestore';
import { pickDisplayName } from '../services/names';
import { getWeatherAt } from '../services/weather';
import { requireAuth, AuthedRequest } from '../middleware/auth';
import type { CreateGameBody, EventType, Pace, Sport } from '../types';
import { COURT_VENUE_ID } from '../services/courtReports';

const router = Router();

const SPORTS: Sport[] = [
  'basketball',
  'soccer',
  'volleyball',
  'tennis',
  'football',
  'spikeball',
  'other',
];

const PACES: Pace[] = ['casual', 'moderate', 'competitive'];
const MAX_JOIN_INSTRUCTIONS = 200;

const BOUNDS = { minLat: 33.6, maxLat: 33.9, minLng: -84.6, maxLng: -84.2 };
const MAX_START_DAYS_OUT = 14;

function validateCreateGameBody(body: Partial<CreateGameBody>): string | null {
  if (!body.sport || !SPORTS.includes(body.sport)) {
    return `sport must be one of ${SPORTS.join(', ')}`;
  }
  if (
    typeof body.spotName !== 'string' ||
    body.spotName.length < 1 ||
    body.spotName.length > 60
  ) {
    return 'spotName must be 1 to 60 characters';
  }
  if (typeof body.lat !== 'number' || body.lat < BOUNDS.minLat || body.lat > BOUNDS.maxLat) {
    return `lat must be between ${BOUNDS.minLat} and ${BOUNDS.maxLat}`;
  }
  if (typeof body.lng !== 'number' || body.lng < BOUNDS.minLng || body.lng > BOUNDS.maxLng) {
    return `lng must be between ${BOUNDS.minLng} and ${BOUNDS.maxLng}`;
  }
  if (
    typeof body.durationMinutes !== 'number' ||
    body.durationMinutes < 15 ||
    body.durationMinutes > 300
  ) {
    return 'durationMinutes must be between 15 and 300';
  }
  if (
    typeof body.capacity !== 'number' ||
    body.capacity < 2 ||
    body.capacity > 30
  ) {
    return 'capacity must be between 2 and 30';
  }
  if (typeof body.startTime !== 'string' || Number.isNaN(Date.parse(body.startTime))) {
    return 'startTime must be a valid ISO date string';
  }
  const start = new Date(body.startTime);
  const now = new Date();
  const maxDate = new Date(now.getTime() + MAX_START_DAYS_OUT * 24 * 60 * 60 * 1000);
  if (start <= now) {
    return 'startTime must be in the future';
  }
  if (start > maxDate) {
    return `startTime must be within the next ${MAX_START_DAYS_OUT} days`;
  }
  // Newcomer fields are optional so older app builds keep working.
  if (body.pace !== undefined && !PACES.includes(body.pace)) {
    return `pace must be one of ${PACES.join(', ')}`;
  }
  if (body.newcomersWelcome !== undefined && typeof body.newcomersWelcome !== 'boolean') {
    return 'newcomersWelcome must be true or false';
  }
  if (
    body.joinInstructions !== undefined &&
    (typeof body.joinInstructions !== 'string' ||
      body.joinInstructions.trim().length > MAX_JOIN_INSTRUCTIONS)
  ) {
    return `joinInstructions must be at most ${MAX_JOIN_INSTRUCTIONS} characters`;
  }
  return null;
}

async function logEvent(
  req: AuthedRequest,
  type: EventType,
  gameId: string | null,
  metadata: Record<string, string | number> | null = null
) {
  await db.collection('events').add({
    uid: req.uid!,
    type,
    gameId,
    timestamp: FieldValue.serverTimestamp(),
    platform: req.platform ?? 'unknown',
    metadata,
  });
}

async function getDisplayName(uid: string): Promise<string> {
  const userDoc = await db.collection('users').doc(uid).get();
  const profileName = userDoc.data()?.displayName;
  if (typeof profileName === 'string' && profileName.trim()) return profileName.trim();
  try {
    const user = await auth.getUser(uid);
    return pickDisplayName(null, user.displayName, user.email);
  } catch {
    return 'Player';
  }
}

router.post('/', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.uid!;
  const body = req.body as Partial<CreateGameBody>;

  const validationError = validateCreateGameBody(body);
  if (validationError) {
    res.status(400).json({ error: validationError });
    return;
  }

  const hostName = await getDisplayName(uid);
  const startTime = new Date(body.startTime!);
  // Indoor CRC games do not need an external outdoor weather request.
  const weather = body.venueId === COURT_VENUE_ID
    ? null
    : await getWeatherAt(body.lat!, body.lng!, startTime);

  const pace = body.pace ?? null;
  const newcomersWelcome = body.newcomersWelcome ?? false;
  const joinInstructions = body.joinInstructions?.trim() ?? '';

  const gameRef = db.collection('games').doc();
  await gameRef.set({
    id: gameRef.id,
    sport: body.sport,
    spotName: body.spotName,
    venueId: body.venueId ?? null,
    lat: body.lat,
    lng: body.lng,
    startTime: Timestamp.fromDate(startTime),
    durationMinutes: body.durationMinutes,
    capacity: body.capacity,
    hostUid: uid,
    hostName,
    players: [],
    status: 'open',
    weather: weather
      ? { ...weather, fetchedAt: Timestamp.now() }
      : null,
    createdAt: FieldValue.serverTimestamp(),
    pace,
    newcomersWelcome,
    joinInstructions,
  });

  await logEvent(req, 'game_created', gameRef.id, {
    pace: pace ?? 'none',
    newcomersWelcome: newcomersWelcome ? 1 : 0,
    hasJoinInstructions: joinInstructions ? 1 : 0,
  });

  res.status(201).json({ id: gameRef.id });
});

router.post('/:id/join', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.uid!;
  const gameRef = db.collection('games').doc(req.params.id);
  const displayName = await getDisplayName(uid);

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(gameRef);
      if (!snap.exists) {
        throw { status: 404, message: 'Game not found.' };
      }
      const game = snap.data()!;

      if (game.status === 'cancelled') {
        throw { status: 409, message: 'This game was cancelled.' };
      }
      if (game.startTime.toDate() <= new Date()) {
        throw { status: 409, message: 'This game has already started.' };
      }
      const players: Array<{ uid: string }> = game.players ?? [];
      if (players.some((p) => p.uid === uid)) {
        throw { status: 409, message: 'You already joined this game.' };
      }
      if (players.length >= game.capacity) {
        throw { status: 409, message: 'This game is full.' };
      }

      const newPlayers = [
        ...players,
        { uid, displayName, joinedAt: Timestamp.now() },
      ];
      tx.update(gameRef, {
        players: newPlayers,
        status: newPlayers.length >= game.capacity ? 'full' : 'open',
      });
    });

    await logEvent(req, 'game_joined', req.params.id);
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.status) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to join game.' });
  }
});

router.post('/:id/leave', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.uid!;
  const gameRef = db.collection('games').doc(req.params.id);

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(gameRef);
      if (!snap.exists) {
        throw { status: 404, message: 'Game not found.' };
      }
      const game = snap.data()!;

      if (game.hostUid === uid) {
        throw { status: 403, message: 'The host cannot leave, cancel the game instead.' };
      }
      const players: Array<{ uid: string }> = game.players ?? [];
      if (!players.some((p) => p.uid === uid)) {
        throw { status: 409, message: 'You are not in this game.' };
      }

      const newPlayers = players.filter((p) => p.uid !== uid);
      tx.update(gameRef, {
        players: newPlayers,
        status: game.status === 'cancelled' ? 'cancelled' : 'open',
      });
    });

    await logEvent(req, 'game_left', req.params.id);
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.status) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to leave game.' });
  }
});

router.delete('/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.uid!;
  const gameRef = db.collection('games').doc(req.params.id);

  const snap = await gameRef.get();
  if (!snap.exists) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  const game = snap.data()!;
  if (game.hostUid !== uid) {
    res.status(403).json({ error: 'Only the host can cancel this game.' });
    return;
  }

  await gameRef.update({ status: 'cancelled' });
  await logEvent(req, 'game_cancelled', req.params.id, {
    playerCount: (game.players ?? []).length,
  });
  res.json({ ok: true });
});

// Players tap "I'm here" at the court. This is how Sprint 3 measures
// RSVP to arrival without asking the host to confirm attendance afterward.
const CHECKIN_OPENS_MINUTES_BEFORE = 30;

router.post('/:id/checkin', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.uid!;
  const gameRef = db.collection('games').doc(req.params.id);
  let minutesFromStart = 0;

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(gameRef);
      if (!snap.exists) {
        throw { status: 404, message: 'Game not found.' };
      }
      const game = snap.data()!;
      if (game.status === 'cancelled') {
        throw { status: 409, message: 'This game was cancelled.' };
      }

      const start: Date = game.startTime.toDate();
      const now = new Date();
      const opens = new Date(start.getTime() - CHECKIN_OPENS_MINUTES_BEFORE * 60 * 1000);
      const closes = new Date(start.getTime() + game.durationMinutes * 60 * 1000);
      if (now < opens) {
        throw {
          status: 409,
          message: `Check-in opens ${CHECKIN_OPENS_MINUTES_BEFORE} minutes before the game.`,
        };
      }
      if (now > closes) {
        throw { status: 409, message: 'This game has already ended.' };
      }

      const players: Array<{ uid: string; arrivedAt?: unknown }> = game.players ?? [];
      const index = players.findIndex((p) => p.uid === uid);
      if (index === -1) {
        throw { status: 409, message: 'Join the game before checking in.' };
      }
      if (players[index].arrivedAt) {
        throw { status: 409, message: 'You already checked in.' };
      }

      minutesFromStart = Math.round((now.getTime() - start.getTime()) / 60000);
      const newPlayers = players.map((p, i) =>
        i === index ? { ...p, arrivedAt: Timestamp.now() } : p
      );
      tx.update(gameRef, { players: newPlayers });
    });

    await logEvent(req, 'checked_in', req.params.id, { minutesFromStart });
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.status) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Failed to check in.' });
  }
});

router.post(
  '/:id/refresh-weather',
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    const gameRef = db.collection('games').doc(req.params.id);
    const snap = await gameRef.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }
    const game = snap.data()!;
    const weather = await getWeatherAt(game.lat, game.lng, game.startTime.toDate());
    if (!weather) {
      res.status(502).json({ error: 'Could not fetch weather right now.' });
      return;
    }
    await gameRef.update({
      weather: { ...weather, fetchedAt: Timestamp.now() },
    });
    res.json({ ok: true });
  }
);

export default router;
