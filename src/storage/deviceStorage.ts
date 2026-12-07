import { Platform } from 'react-native';

async function nativeStorage() {
  try {
    const storage = await import('expo-secure-store');
    if (await storage.isAvailableAsync()) return storage;
  } catch {
    // A stale native build may not include the installed JavaScript module.
  }
  throw new Error('Secure storage is unavailable in this app build. Update Expo Go to the matching SDK, or rebuild and reinstall the development app.');
}

function browserStorage(scope: 'session' | 'local'): Storage {
  try {
    return scope === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    throw new Error('Browser storage is blocked. Allow site storage for this app and try again.');
  }
}

function createStorage(scope: 'session' | 'local') {
  return {
    async getItemAsync(key: string): Promise<string | null> {
      if (Platform.OS !== 'web') return (await nativeStorage()).getItemAsync(key);
      if (typeof window === 'undefined') return null;
      return browserStorage(scope).getItem(key);
    },
    async setItemAsync(key: string, value: string): Promise<void> {
      if (Platform.OS !== 'web') return (await nativeStorage()).setItemAsync(key, value);
      browserStorage(scope).setItem(key, value);
    },
    async deleteItemAsync(key: string): Promise<void> {
      if (Platform.OS !== 'web') return (await nativeStorage()).deleteItemAsync(key);
      browserStorage(scope).removeItem(key);
    },
  };
}

// Payment retry IDs and appearance settings survive browser restarts.
export const deviceStorage = createStorage('local');
// Remember sign-in across browser restarts; native tokens still use SecureStore.
// Migrate the previous tab-scoped session once, and remove it on logout too.
export const sessionStorage = {
  async getItemAsync(key: string): Promise<string | null> {
    const saved = await deviceStorage.getItemAsync(key);
    if (Platform.OS !== 'web' || typeof window === 'undefined') return saved;
    const legacy = browserStorage('session');
    const token = saved ?? legacy.getItem(key);
    if (token && !saved) await deviceStorage.setItemAsync(key, token);
    legacy.removeItem(key);
    return token;
  },
  async setItemAsync(key: string, value: string): Promise<void> {
    await deviceStorage.setItemAsync(key, value);
    if (Platform.OS === 'web') browserStorage('session').removeItem(key);
  },
  async deleteItemAsync(key: string): Promise<void> {
    if (Platform.OS === 'web') browserStorage('session').removeItem(key);
    await deviceStorage.deleteItemAsync(key);
  },
};
