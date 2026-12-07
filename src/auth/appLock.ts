import { useSyncExternalStore } from 'react';

let unlockedUser: string | null = null;
let generation = 0;
const listeners = new Set<() => void>();
function publish() { listeners.forEach(listener => listener()); }
export function lockApp() { generation++; unlockedUser = null; publish(); }
export const lockGeneration = () => generation;
export function unlockApp(userId: string, expectedGeneration: number) {
  if (generation !== expectedGeneration) return false;
  unlockedUser = userId;
  publish();
  return true;
}
export const unlockedAccount = () => unlockedUser;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useUnlockedAccount = () => useSyncExternalStore(subscribe, unlockedAccount, () => null);
