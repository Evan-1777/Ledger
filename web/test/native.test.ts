import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  isPrivateOrLocalHost,
  normalizeServerUrl,
  validateServerUrlPolicy,
} from '../src/native/serverUrl';
import {
  ApiError,
  buildRequestUrl,
  httpRequest,
  onUnauthorized,
  parseResponsePayload,
  resetHttpRuntimeCache,
  setHttpAuthToken,
  setHttpServerUrl,
} from '../src/native/http';
import {
  CACHE_KEYS,
  CACHE_VERSION,
  readAllSnapshots,
  readSnapshot,
  writeSnapshot,
} from '../src/lib/cache';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
  CapacitorHttp: {
    request: vi.fn(),
  },
}));

describe('native/serverUrl policy', () => {
  test('recognizes localhost, RFC1918 and .local hosts as private', () => {
    expect(isPrivateOrLocalHost('localhost')).toBe(true);
    expect(isPrivateOrLocalHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('::1')).toBe(true);
    expect(isPrivateOrLocalHost('[::1]')).toBe(true);
    expect(isPrivateOrLocalHost('nas.local')).toBe(true);
    expect(isPrivateOrLocalHost('10.0.0.2')).toBe(true);
    expect(isPrivateOrLocalHost('172.16.5.1')).toBe(true);
    expect(isPrivateOrLocalHost('172.31.255.254')).toBe(true);
    expect(isPrivateOrLocalHost('192.168.1.10')).toBe(true);

    expect(isPrivateOrLocalHost('172.15.0.1')).toBe(false);
    expect(isPrivateOrLocalHost('172.32.0.1')).toBe(false);
    expect(isPrivateOrLocalHost('8.8.8.8')).toBe(false);
    expect(isPrivateOrLocalHost('ledger.example.com')).toBe(false);
  });

  test('normalizes missing protocol and strips trailing slashes', () => {
    expect(normalizeServerUrl('ledger.example.com/')).toBe('https://ledger.example.com');
    expect(normalizeServerUrl('192.168.1.10:8080///')).toBe('http://192.168.1.10:8080');
    expect(normalizeServerUrl('https://ledger.example.com/sub/')).toBe(
      'https://ledger.example.com/sub'
    );
  });

  test('rejects public HTTP while allowing LAN HTTP and public HTTPS', () => {
    expect(() => validateServerUrlPolicy('http://ledger.example.com')).toThrow(/HTTPS/);
    expect(validateServerUrlPolicy('https://ledger.example.com/')).toEqual({
      url: 'https://ledger.example.com',
      isInsecureLocalHttp: false,
    });
    expect(validateServerUrlPolicy('http://192.168.1.10:8080/')).toEqual({
      url: 'http://192.168.1.10:8080',
      isInsecureLocalHttp: true,
    });
    expect(validateServerUrlPolicy('http://localhost:8080')).toEqual({
      url: 'http://localhost:8080',
      isInsecureLocalHttp: true,
    });
  });
});

describe('native/http dual transport & error boundaries', () => {
  beforeEach(() => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    resetHttpRuntimeCache();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('encodes query parameters via URLSearchParams', () => {
    expect(
      buildRequestUrl('/api/transactions', {
        type: 'expense',
        q: '咖啡 拿铁',
        category_id: 3,
        empty: undefined,
      })
    ).toBe('/api/transactions?type=expense&q=%E5%92%96%E5%95%A1+%E6%8B%BF%E9%93%81&category_id=3');
  });

  test('login 401 does not send Bearer token and never fires global unauthorized callback', async () => {
    setHttpAuthToken('stale-token');
    const onExpired = vi.fn();
    const unsub = onUnauthorized(onExpired);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: '密码错误' }), { status: 401 })
    );

    await expect(
      httpRequest('/api/auth/login', {
        method: 'POST',
        body: { password: 'wrong' },
        auth: false,
        notifyOnUnauthorized: false,
      })
    ).rejects.toMatchObject({
      status: 401,
      isUnauthorized: true,
      message: '密码错误',
    });

    const calledInit = fetchSpy.mock.calls[0]?.[1];
    const headers = calledInit?.headers as Record<string, string>;
    expect(headers['Authorization']).toBeUndefined();
    expect(onExpired).not.toHaveBeenCalled();
    unsub();
  });

  test('protected endpoint 401 triggers unauthorized callback and 409 maps isConflict', async () => {
    setHttpAuthToken('valid-token');
    const onExpired = vi.fn();
    const unsub = onUnauthorized(onExpired);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'expired' }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: '分类存在关联账单' }), { status: 409 })
      );

    await expect(httpRequest('/api/categories')).rejects.toBeInstanceOf(ApiError);
    expect(onExpired).toHaveBeenCalledTimes(1);

    await expect(httpRequest('/api/categories/1', { method: 'DELETE' })).rejects.toMatchObject({
      status: 409,
      isConflict: true,
      message: '分类存在关联账单',
    });
    unsub();
  });

  test('CapacitorHttp handles object data, JSON string, HTML 502 error page, and timeout throw', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    setHttpServerUrl('http://192.168.1.10:8080');
    setHttpAuthToken('tok-1');

    // 1. Pre-parsed object
    vi.mocked(CapacitorHttp.request).mockResolvedValueOnce({
      status: 200,
      headers: {},
      url: 'http://192.168.1.10:8080/api/categories',
      data: [{ id: 1, name: '餐饮' }],
    });
    const objRes = await httpRequest<{ id: number; name: string }[]>('/api/categories');
    expect(objRes).toEqual([{ id: 1, name: '餐饮' }]);

    // 2. JSON string error
    vi.mocked(CapacitorHttp.request).mockResolvedValueOnce({
      status: 400,
      headers: {},
      url: '',
      data: JSON.stringify({ error: '金额必须大于 0' }),
    });
    await expect(httpRequest('/api/transactions', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 400,
      message: '金额必须大于 0',
    });

    // 3. 502 HTML response falls back cleanly to status message
    vi.mocked(CapacitorHttp.request).mockResolvedValueOnce({
      status: 502,
      headers: {},
      url: '',
      data: '<html><body>502 Bad Gateway</body></html>',
    });
    await expect(httpRequest('/api/stats/summary')).rejects.toMatchObject({
      status: 502,
      message: '请求失败 (502)',
    });

    // 4. Native timeout / network exception
    vi.mocked(CapacitorHttp.request).mockRejectedValueOnce(new Error('SocketTimeoutException'));
    await expect(httpRequest('/api/stats/summary')).rejects.toMatchObject({
      status: 0,
      isNetworkError: true,
    });
  });

  test('parseResponsePayload handles empty, object, valid JSON string, and invalid string', () => {
    expect(parseResponsePayload('')).toEqual({ parsed: null, isJson: false });
    expect(parseResponsePayload({ ok: true })).toEqual({ parsed: { ok: true }, isJson: true });
    expect(parseResponsePayload('{"a":1}')).toEqual({ parsed: { a: 1 }, isJson: true });
    expect(parseResponsePayload('<html>502</html>')).toEqual({ parsed: null, isJson: false });
  });
});

describe('lib/cache cold-start snapshot envelopes', () => {
  beforeEach(() => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    localStorage.clear();
  });

  test('validates server identity, version, and handles corrupted JSON silently', async () => {
    await writeSnapshot(CACHE_KEYS.transactions, 'https://a.example.com', [{ id: 1 }]);
    expect(await readSnapshot(CACHE_KEYS.transactions, 'https://a.example.com')).toEqual([{ id: 1 }]);
    // Cross-server isolation
    expect(await readSnapshot(CACHE_KEYS.transactions, 'https://b.example.com')).toBeNull();

    // Version mismatch
    localStorage.setItem(
      CACHE_KEYS.stats,
      JSON.stringify({ version: CACHE_VERSION + 1, server: 'same-origin', data: { x: 1 } })
    );
    expect(await readSnapshot(CACHE_KEYS.stats, 'same-origin')).toBeNull();

    // Corrupted JSON
    localStorage.setItem(CACHE_KEYS.config, '{broken-json');
    expect(await readSnapshot(CACHE_KEYS.config, 'same-origin')).toBeNull();
  });

  test('readAllSnapshots concurrently hydrates matching server domains', async () => {
    await writeSnapshot(CACHE_KEYS.config, 'same-origin', { categories: [], paymentMethods: [] });
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', []);
    const all = await readAllSnapshots('same-origin');
    expect(all.config).toEqual({ categories: [], paymentMethods: [] });
    expect(all.transactions).toEqual([]);
    expect(all.stats).toBeNull();
  });
});
