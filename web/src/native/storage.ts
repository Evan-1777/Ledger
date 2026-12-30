const TOKEN_KEY = 'ledger_token';

export const kvStorage = {
  async get(key: string): Promise<string | null> {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },

  async set(key: string, value: string): Promise<void> {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore quota or privacy mode errors
    }
  },

  async remove(key: string): Promise<void> {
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
