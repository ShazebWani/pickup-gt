// Court label A/B test (see server/src/services/experiment.ts).
// The server assigns A or B and stores it (Sprint 5). Moderators can override
// the variant and turn on session mode from Profile > Testing; both settings
// stay on the device only.
import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api';
import { auth } from './firebase';

export type LabelVariant = 'A' | 'B';
// off: real court data. reports / empty: fixed session screens (fresh and
// stale courts, or a gym with no reports) for moderated sessions.
export type SessionMode = 'off' | 'reports' | 'empty';

const OVERRIDE_KEY = 'pgt.labelVariantOverride';
const SESSION_KEY = 'pgt.sessionMode';

interface State {
  assigned: { uid: string; variant: LabelVariant; team: boolean } | null;
  override: LabelVariant | null;
  sessionMode: SessionMode;
}

let state: State = { assigned: null, override: null, sessionMode: 'off' };
const listeners = new Set<() => void>();
function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Same FNV-1a hash as the server, used only if the API can't be reached.
export function localVariantFor(uid: string): LabelVariant {
  let hash = 0x811c9dc5;
  for (let i = 0; i < uid.length; i++) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 2 === 0 ? 'A' : 'B';
}

let settingsLoaded = false;
let fetchingFor: string | null = null;
async function load() {
  if (!settingsLoaded) {
    settingsLoaded = true;
    try {
      const [o, s] = await Promise.all([AsyncStorage.getItem(OVERRIDE_KEY), AsyncStorage.getItem(SESSION_KEY)]);
      update({
        override: o === 'A' || o === 'B' ? o : null,
        sessionMode: s === 'reports' || s === 'empty' ? s : 'off',
      });
    } catch {
      // Storage is a convenience for moderators; defaults are fine.
    }
  }
  const uid = auth.currentUser?.uid;
  if (!uid || state.assigned?.uid === uid || fetchingFor === uid) return;
  fetchingFor = uid;
  try {
    const { variant, team } = await api.myVariant();
    update({ assigned: { uid, variant, team: !!team } });
  } catch {
    update({ assigned: { uid, variant: localVariantFor(uid), team: false } });
  } finally {
    fetchingFor = null;
  }
}

export async function setVariantOverride(override: LabelVariant | null) {
  update({ override });
  try {
    if (override) await AsyncStorage.setItem(OVERRIDE_KEY, override);
    else await AsyncStorage.removeItem(OVERRIDE_KEY);
  } catch { /* in-memory value still applies */ }
}

export async function setSessionMode(sessionMode: SessionMode) {
  update({ sessionMode });
  try {
    await AsyncStorage.setItem(SESSION_KEY, sessionMode);
  } catch { /* in-memory value still applies */ }
}

export function useLabelExperiment() {
  const s = useSyncExternalStore(subscribe, () => state);
  const uid = auth.currentUser?.uid ?? null;
  useEffect(() => { void load(); }, [uid]);
  const mine = s.assigned && s.assigned.uid === uid ? s.assigned : null;
  const assigned = mine ? mine.variant : uid ? localVariantFor(uid) : 'A';
  // Sprint 5: overrides and session screens only apply on team accounts, so
  // a real tester can never see a fixed screen or switch cards.
  const team = !!mine?.team;
  return {
    team,
    variant: ((team ? s.override : null) ?? assigned) as LabelVariant,
    assigned,
    override: team ? s.override : null,
    sessionMode: team ? s.sessionMode : 'off' as SessionMode,
  };
}
