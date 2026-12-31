import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  ApiError,
  buildRequestUrl,
  httpRequest,
  onUnauthorized,
  parseResponsePayload,
  resetHttpRuntimeCache,
  setHttpAuthToken,
} from '../src/native/http';
import {
  CACHE_KEYS,
  CACHE_VERSION,
  readAllSnapshots,
  readSnapshot,
  writeSnapshot,
} from '../src/lib/cache';
import { lifecycle } from '../src/native/lifecycle';
import { mygoBridge } from '../src/native/mygo';

describe('native/http transport & error boundaries', () => {
  beforeEach(() => {
    resetHttpRuntimeCache();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('encodes query parameters via URLSearchParams', () => {
    expect(buildRequestUrl('/api/transactions', { q: '咖啡 奶茶', limit: 20, empty: '' })).toBe(
      '/api/transactions?q=%E5%92%96%E5%95%A1+%E5%A5%B6%E8%8C%B6&limit=20'
    );
    expect(buildRequestUrl('api/health', { check: true })).toBe('/api/health?check=true');
  });

  test('login 401 does not send Bearer token and never fires global unauthorized callback', async () => {
    const unauthSpy = vi.fn();
    const unsub = onUnauthorized(unauthSpy);
    setHttpAuthToken('old-token');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid password' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    try {
      await expect(
        httpRequest('/api/auth/login', {
          method: 'POST',
          body: { password: 'wrong' },
          auth: false,
          notifyOnUnauthorized: false,
        })
      ).rejects.toMatchObject({
        name: 'ApiError',
        status: 401,
        isUnauthorized: true,
        message: 'invalid password',
      });

      const [, init] = fetchSpy.mock.calls[0]!;
      expect((init?.headers as Record<string, string>)['Authorization']).toBeUndefined();
      expect(unauthSpy).not.toHaveBeenCalled();
    } finally {
      unsub();
    }
  });

  test('protected endpoint 401 triggers unauthorized callback and 409 maps isConflict', async () => {
    const unauthSpy = vi.fn();
    const unsub = onUnauthorized(unauthSpy);
    setHttpAuthToken('live-token');

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{"error":"expired"}', { status: 401 }))
      .mockResolvedValueOnce(new Response('{"error":"有关联账单"}', { status: 409 }));

    try {
      await expect(httpRequest('/api/transactions')).rejects.toMatchObject({
        status: 401,
        isUnauthorized: true,
      });
      expect(unauthSpy).toHaveBeenCalledTimes(1);

      await expect(httpRequest('/api/categories/1', { method: 'DELETE' })).rejects.toBeInstanceOf(
        ApiError
      );
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('{"error":"有关联账单"}', { status: 409 })
      );
      await expect(httpRequest('/api/categories/1', { method: 'DELETE' })).rejects.toMatchObject({
        status: 409,
        isConflict: true,
        message: '有关联账单',
      });
    } finally {
      unsub();
    }
  });

  test('parseResponsePayload handles empty, object, valid JSON string, and invalid string', () => {
    expect(parseResponsePayload('')).toEqual({ parsed: null, isJson: false });
    expect(parseResponsePayload({ ok: true })).toEqual({ parsed: { ok: true }, isJson: true });
    expect(parseResponsePayload('  {"a":1} ')).toEqual({ parsed: { a: 1 }, isJson: true });
    expect(parseResponsePayload('<html>502</html>')).toEqual({ parsed: null, isJson: false });
  });
});

describe('lib/cache cold-start snapshot envelopes', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('validates server identity, version, and handles corrupted JSON silently', async () => {
    await writeSnapshot(CACHE_KEYS.stats, 'same-origin', { month_expense: 120 });
    expect(await readSnapshot(CACHE_KEYS.stats, 'same-origin')).toEqual({ month_expense: 120 });
    expect(await readSnapshot(CACHE_KEYS.stats, 'https://other.example')).toBeNull();

    localStorage.setItem(
      CACHE_KEYS.stats,
      JSON.stringify({ version: CACHE_VERSION + 1, server: 'same-origin', data: { x: 1 } })
    );
    expect(await readSnapshot(CACHE_KEYS.stats, 'same-origin')).toBeNull();

    localStorage.setItem(CACHE_KEYS.stats, '{broken-json');
    expect(await readSnapshot(CACHE_KEYS.stats, 'same-origin')).toBeNull();
  });

  test('drops only the legacy fixed-count transaction envelope', async () => {
    localStorage.setItem(
      CACHE_KEYS.transactions,
      JSON.stringify({ version: 1, server: 'same-origin', data: [{ id: 1 }] })
    );
    expect(await readSnapshot(CACHE_KEYS.transactions, 'same-origin')).toBeNull();
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [{ id: 2 }]);
    expect(await readSnapshot(CACHE_KEYS.transactions, 'same-origin')).toEqual([{ id: 2 }]);
  });

  test('readAllSnapshots concurrently hydrates matching server domains', async () => {
    await Promise.all([
      writeSnapshot(CACHE_KEYS.config, 'same-origin', { categories: [], paymentMethods: [] }),
      writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [{ id: 1 }]),
      writeSnapshot(CACHE_KEYS.stats, 'same-origin', { month_expense: 55 }),
    ]);

    const res = await readAllSnapshots('same-origin');
    expect(res.config).toEqual({ categories: [], paymentMethods: [] });
    expect(res.transactions).toEqual([{ id: 1 }]);
    expect(res.stats).toEqual({ month_expense: 55 });
  });
});

describe('native/lifecycle keyboard inset & MyGo bridge forwarding', () => {
  const originalVisualViewport = window.visualViewport;
  const originalInnerHeight = window.innerHeight;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete (window as unknown as { mygo?: unknown }).mygo;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: originalVisualViewport,
    });
    document.documentElement.style.removeProperty('--kb-inset');
    document.documentElement.style.removeProperty('--kb-top');
    delete document.documentElement.dataset.keyboardOpen;
  });

  test('visualViewport resize updates --kb-inset/--kb-top and clears on close', () => {
    const listeners = new Map<string, () => void>();
    const vv = {
      height: 844,
      offsetTop: 0,
      addEventListener: (event: string, fn: () => void) => listeners.set(event, fn),
      removeEventListener: (event: string) => listeners.delete(event),
    };
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });

    const cleanup = lifecycle.bindKeyboardInset();
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('false');

    vv.height = 524;
    vv.offsetTop = 20;
    listeners.get('resize')?.();
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('300px');
    expect(document.documentElement.style.getPropertyValue('--kb-top')).toBe('20px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('true');

    vv.height = 844;
    vv.offsetTop = 0;
    listeners.get('resize')?.();
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('false');

    cleanup();
  });

  test('impactLight and syncStatusBar stay silent on web and forward on MyGo', async () => {
    const callSpy = vi.fn().mockResolvedValue(undefined);
    lifecycle.impactLight();
    await lifecycle.syncStatusBar('dark');
    expect(callSpy).not.toHaveBeenCalled();

    (window as unknown as { mygo?: { call: typeof callSpy; on: () => () => void } }).mygo = {
      call: callSpy,
      on: () => () => {},
    };
    const lightSpy = vi.spyOn(mygoBridge, 'impactLight');
    const barSpy = vi.spyOn(mygoBridge, 'setStatusBar');
    lifecycle.impactLight();
    await lifecycle.syncStatusBar('light', 'top');
    await lifecycle.syncStatusBar('dark', 'both');
    expect(lightSpy).toHaveBeenCalledTimes(1);
    expect(barSpy).toHaveBeenNthCalledWith(1, 'light', 'top');
    expect(barSpy).toHaveBeenNthCalledWith(2, 'dark', 'both');
    expect(callSpy).toHaveBeenCalledWith('MobileBridge.SetStatusBar', 'light', 'top');
    expect(callSpy).toHaveBeenCalledWith('MobileBridge.SetStatusBar', 'dark', 'both');
  });
});
