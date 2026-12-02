// Navy and gold, matching the ops dashboard. Token names are unchanged, so
// every screen picks this up without per-screen edits.
export const colors = {
  bg: '#f3f5f8',
  surface: '#ffffff',
  border: '#e1e5ec',
  borderStrong: '#cdd4de',
  text: '#13233a',
  textMuted: '#5a6779',
  textFaint: '#939eae',
  primary: '#0b1f3a',
  primaryText: '#ffffff',
  accent: '#1f4f8f',
  gold: '#c9a94a',
  goldSoft: '#f5edd6',
  danger: '#c8243b',
  success: '#1d7f47',
  overlay: 'rgba(11,31,58,0.04)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const radius = {
  sm: 8,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999,
};

export const shadow = {
  card: {
    shadowColor: '#0b1f3a',
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  floating: {
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
};

/** Standard pressed-state opacity for Pressable style callbacks. */
export function pressedStyle(pressed: boolean) {
  return pressed ? { opacity: 0.7 } : undefined;
}
