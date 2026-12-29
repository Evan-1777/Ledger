import { Preferences } from '@capacitor/preferences';
import { isMyGoPlatform } from './mygo';
import { isNativePlatform } from './platform';

function shouldUseCapacitorPrefs(): boolean {
  return !isMyGoPlatform() && isNativePlatform();
}

const TOKEN_KEY = 'ledger_token';
const SERVER_URL_KEY = 'ledger_server_url';

export const kvStorage = {
  async get(key: string): Promise<string | null> {
    if (shouldUseCapacitorPrefs()) {
      const res = await Preferences.get({ key });
      return res.value ?? null;
    }
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  async set(key: string, value: string): Promise<void> {
    if (shouldUseCapacitorPrefs()) {
      await Preferences.set({ key, value });
      return;
    }
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore quota or privacy mode errors
    }
  },

  async remove(key: string): Promise<void> {
    if (shouldUseCapacitorPrefs()) {
      await Preferences.remove({ key });
      return;
    }
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage access errors
    }
  },
};

export const tokenStorage = {
  getToken: () => kvStorage.get(TOKEN_KEY),
  setToken: (token: string) => kvStorage.set(TOKEN_KEY, token),
  removeToken: () => kvStorage.remove(TOKEN_KEY),
};

export const serverUrlStorage = {
  getServerUrl: () => kvStorage.get(SERVER_URL_KEY),
  setServerUrl: (url: string) => kvStorage.set(SERVER_URL_KEY, url),
  removeServerUrl: () => kvStorage.remove(SERVER_URL_KEY),
};
