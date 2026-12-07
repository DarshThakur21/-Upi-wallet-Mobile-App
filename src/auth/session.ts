import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { sessionStorage as SecureStore } from '../storage/deviceStorage';
import { useSyncExternalStore } from 'react';
import { lockApp, lockGeneration, unlockApp } from './appLock';

function developmentGateway() {
  const hostUri = Platform.OS === 'web' ? globalThis.location?.host : Constants.expoConfig?.hostUri;
  // Expo tunnel hostnames serve Metro only. Use a local address for the gateway.
  const host = hostUri?.match(/^(localhost|(?:\d{1,3}\.){3}\d{1,3}|\[[\da-f:]+\])(?::\d+)?$/i)?.[1];
  return host ? `http://${host}:8080` : undefined;
}

export const gateway = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') ||
  (__DEV__ ? developmentGateway() : undefined);
const tokenKey = 'upi.wallet.refresh';
type User = { id: string; name: string; username: string };
type Session = { user: User; accessToken: string; expiresAt: number };
let session: Session | null = null;
const listeners = new Set<() => void>();

export const currentSession = () => session;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useSession = () => useSyncExternalStore(subscribe, currentSession);

function publish(value: Session | null) {
  session = value;
  listeners.forEach(listener => listener());
}

class AuthError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function post(path: string, body: object, token?: string) {
  if (!gateway) throw new Error(__DEV__
    ? 'Open the app through Expo on your local network or set EXPO_PUBLIC_API_URL.'
    : 'The wallet gateway address is missing from this build.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(gateway + '/auth/' + path, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new AuthError(data?.message || 'Request failed (' + response.status + ').', response.status);
    return data;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new Error('Could not reach the wallet gateway. Make sure it is running and reachable from this device.');
  } finally { clearTimeout(timer); }
}

async function establish(path: string, values: object) {
  const started = Date.now();
  const data = await post(path, values);
  if (!data?.user?.id || !data.accessToken || !data.refreshToken) throw new Error('The gateway returned an incomplete session.');
  await SecureStore.setItemAsync(tokenKey, data.refreshToken);
  const lifetime = typeof data.expiresIn === 'number' && Number.isFinite(data.expiresIn) ? Math.max(0, data.expiresIn) : 0;
  publish({ user: data.user, accessToken: data.accessToken, expiresAt: started + lifetime * 1000 });
}

// Serialize secure-storage updates so a late refresh cannot undo sign-out.
let pending = Promise.resolve();
function serial(work: () => Promise<void>) {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

export function authenticate(path: 'login' | 'register', values: object) {
  const generation = lockGeneration();
  return serial(async () => {
    await establish(path, values);
    if (session) unlockApp(session.user.id, generation);
  });
}

export function refresh(expected: Session | null) {
  return serial(async () => {
    if (session !== expected) return;
    const token = await SecureStore.getItemAsync(tokenKey);
    if (!token) { lockApp(); publish(null); return; }
    try { await establish('refresh', { refreshToken: token }); }
    catch (error) {
      if (!(error instanceof AuthError && error.status === 401)) throw error;
      await SecureStore.deleteItemAsync(tokenKey);
      lockApp();
      publish(null);
    }
  });
}

export async function ensureFreshSession() {
  const expected = session;
  if (!expected) throw new Error('Your session has expired. Please sign in again.');
  if (expected.expiresAt <= Date.now() + 30_000) await refresh(expected);
}

export function signOut() {
  lockApp();
  return serial(async () => {
    const token = await SecureStore.getItemAsync(tokenKey);
    const access = session?.accessToken;
    await SecureStore.deleteItemAsync(tokenKey);
    publish(null);
    if (token) await post('logout', { refreshToken: token }, access).catch(() => {});
  });
}
