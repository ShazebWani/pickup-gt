// Name shown for a host or player on a game. Accounts made outside the app's
// sign-up screen (Google sign-in, the Firebase console) have no users/{uid}
// record, so fall back to the Auth profile name, then the part of the email
// before the @, and only then to "Player".
export function pickDisplayName(
  profileName: unknown,
  authName: string | undefined | null,
  email: string | undefined | null,
): string {
  for (const n of [profileName, authName]) {
    if (typeof n === 'string' && n.trim()) return n.trim();
  }
  const handle = email?.split('@')[0]?.trim();
  return handle || 'Player';
}
