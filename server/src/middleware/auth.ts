import { Request, Response, NextFunction } from 'express';
import { auth } from '../services/firestore';

export interface AuthedRequest extends Request {
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  platform?: ClientPlatform;
}

export const CLIENT_PLATFORMS = ['ios', 'android', 'web'] as const;
export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number] | 'unknown';

// The app sends X-Client-Platform on every API call (Sprint 5). Older builds
// do not, so their events are recorded as "unknown".
export function platformOf(req: Request): ClientPlatform {
  const value = String(req.headers['x-client-platform'] ?? '').toLowerCase();
  return (CLIENT_PLATFORMS as readonly string[]).includes(value) ? (value as ClientPlatform) : 'unknown';
}

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Authorization header.' });
    return;
  }

  const token = header.slice('Bearer '.length);
  try {
    const decoded = await auth.verifyIdToken(token);
    req.uid = decoded.uid;
    req.email = decoded.email;
    req.emailVerified = decoded.email_verified === true;
    req.platform = platformOf(req);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token.' });
  }
}
