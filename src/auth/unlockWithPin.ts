import { currentSession, ensureFreshSession } from './session';
import { lockGeneration, unlockApp } from './appLock';
import { api } from '../services/accountApi';
import { store } from '../store/wallet';

export async function unlockWithPin(pin: string) {
  if (!/^\d{6}$/.test(pin)) throw new Error('Enter your six-digit UPI PIN.');
  const session = currentSession();
  const generation = lockGeneration();
  if (!session) throw new Error('Your session has expired. Please sign in again.');
  const unchanged = () => currentSession()?.user.id === session.user.id && lockGeneration() === generation;
  // Renew only near expiry; never replay a wrong PIN as a token error.
  await ensureFreshSession();
  if (!unchanged()) throw new Error('Your session changed. Please try again.');
  const verification = store.dispatch(api.endpoints.verifyPin.initiate(pin));
  try {
    const result = await verification.unwrap();
    if (result.verified !== true) throw new Error('Could not verify your UPI PIN.');
    if (!unchanged() || !unlockApp(session.user.id, generation))
      throw new Error('App was locked during verification. Try again.');
  } finally {
    verification.reset();
  }
}
