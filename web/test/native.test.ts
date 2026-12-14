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
import { Keyboard } from '@capacitor/keyboard';
import { Haptics } from '@capacitor/haptics';
import { StatusBar } from '@capacitor/status-bar';
import { computeResidualKeyboardInset, lifecycle } from '../src/native/lifecycle';

const appListeners = new Map<string, (state: { isActive: boolean }) => void>();
const keyboardListeners = new Map<string, (info?: { keyboardHeight: number }) => void>();

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
  },
  CapacitorHttp: {
    request: vi.fn(),
  },
}));

vi.mock('@capacitor/keyboard', () => ({
  Keyboard: {
    addListener: vi.fn(async (eventName: string, cb: (info?: { keyboardHeight: number }) => void) => {
      keyboardListeners.set(eventName, cb);
      return {
        remove: vi.fn(async () => {
          keyboardListeners.delete(eventName);
        }),
      };
    }),
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (name: string, cb: (state: { isActive: boolean }) => void) => {
      appListeners.set(name, cb);
      return { remove: vi.fn(async () => { appListeners.delete(name); }) };
    }),
    exitApp: vi.fn(),
  },
}));

vi.mock('@capacitor/status-bar', () => ({
  StatusBar: {
    setStyle: vi.fn(async () => {}),
    setBackgroundColor: vi.fn(async () => {}),
  },
  Style: { Dark: 'DARK', Light: 'LIGHT' },
}));

vi.mock('@capacitor/haptics', () => ({
  Haptics: { impact: vi.fn(async () => {}) },
  ImpactStyle: { Light: 'LIGHT' },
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

  test('drops only the legacy fixed-count transaction envelope', async () => {
    const config = { categories: [], paymentMethods: [] };
    localStorage.setItem(CACHE_KEYS.config, JSON.stringify({ version: CACHE_VERSION, server: 'same-origin', data: config }));
    localStorage.setItem(CACHE_KEYS.transactions, JSON.stringify({ version: CACHE_VERSION, server: 'same-origin', data: [{ id: 1 }] }));
    expect(await readAllSnapshots('same-origin')).toEqual({ config, transactions: null, stats: null });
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

describe('native/lifecycle keyboard inset reconciliation & baseline protection', () => {
  const originalInnerHeight = window.innerHeight;
  const originalInnerWidth = window.innerWidth;
  const originalVisualViewport = window.visualViewport;

  let vvHeight = 840;
  let vvOffsetTop = 0;
  const vvListeners = new Map<string, Set<() => void>>();

  const setViewport = (innerH: number, nextVvH = innerH, innerW = 390) => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: innerH });
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: innerW });
    vvHeight = nextVvH;
    vvOffsetTop = 0;
  };

  const emitVv = (type: 'resize' | 'scroll') => {
    vvListeners.get(type)?.forEach((fn) => fn());
  };

  beforeEach(() => {
    vi.useFakeTimers();
    keyboardListeners.clear();
    appListeners.clear();
    vvListeners.clear();
    setViewport(840, 840, 390);
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      writable: true,
      value: {
        get height() {
          return vvHeight;
        },
        get offsetTop() {
          return vvOffsetTop;
        },
        addEventListener: (type: string, cb: () => void) => {
          if (!vvListeners.has(type)) vvListeners.set(type, new Set());
          vvListeners.get(type)!.add(cb);
        },
        removeEventListener: (type: string, cb: () => void) => {
          vvListeners.get(type)?.delete(cb);
        },
      },
    });
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Keyboard.addListener).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: originalInnerHeight });
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalInnerWidth });
    Object.defineProperty(window, 'visualViewport', { configurable: true, writable: true, value: originalVisualViewport });
    document.documentElement.style.removeProperty('--kb-inset');
    document.documentElement.style.removeProperty('--kb-top');
    delete document.documentElement.dataset.keyboardOpen;
  });

  test('computeResidualKeyboardInset subtracts window shrink from native keyboard height', () => {
    expect(
      computeResidualKeyboardInset({
        baselineHeight: 840,
        currentInnerHeight: 500,
        visualViewportDiff: 0,
        nativeKeyboardHeight: 340,
      })
    ).toBe(0);

    expect(
      computeResidualKeyboardInset({
        baselineHeight: 840,
        currentInnerHeight: 840,
        visualViewportDiff: 340,
        nativeKeyboardHeight: 340,
      })
    ).toBe(340);

    // Android adjustResize shrinks WebView to IME top while Type.ime().bottom includes the ~48px nav bar
    expect(
      computeResidualKeyboardInset({
        baselineHeight: 840,
        currentInnerHeight: 548,
        visualViewportDiff: 0,
        nativeKeyboardHeight: 340,
      })
    ).toBe(0);
  });

  test('adjustResize keeps data-keyboard-open="true" across vv/window resize and corrects early native event', async () => {
    const unbind = lifecycle.bindKeyboardInset();
    for (let i = 0; i < 6; i++) await Promise.resolve();

    // Native show arrives before window shrinks -> initial residual 340px
    keyboardListeners.get('keyboardDidShow')?.({ keyboardHeight: 340 });
    vi.advanceTimersByTime(20);
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('340px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('true');

    // Window shrinks under adjustResize -> window.resize reconciles residual back to 0px while staying open
    setViewport(500, 500);
    window.dispatchEvent(new Event('resize'));
    emitVv('resize');
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('true');

    unbind();
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBeUndefined();
  });

  test('keyboardWillHide while still shrunk does not pollute baselineInnerHeight across cycles', async () => {
    const unbind = lifecycle.bindKeyboardInset();
    for (let i = 0; i < 6; i++) await Promise.resolve();

    setViewport(500, 500);
    keyboardListeners.get('keyboardDidShow')?.({ keyboardHeight: 340 });
    vi.advanceTimersByTime(20);
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');

    // keyboardWillHide fires while window.innerHeight is still 500
    expect(keyboardListeners.has('keyboardWillHide')).toBe(true);
    keyboardListeners.get('keyboardWillHide')?.();
    expect(document.documentElement.dataset.keyboardOpen).toBe('false');

    // Viewport restores to 840 then keyboardDidHide runs
    setViewport(840, 840);
    keyboardListeners.get('keyboardDidHide')?.();
    vi.advanceTimersByTime(20);
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('false');

    // Second open still remembers 840 baseline -> residual stays 0px
    setViewport(500, 500);
    keyboardListeners.get('keyboardDidShow')?.({ keyboardHeight: 340 });
    vi.advanceTimersByTime(20);
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('true');

    unbind();
  });

  test('recovers a stale native keyboard after resume and learns the new baseline with focus retained', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    const unbind = lifecycle.bindKeyboardInset();
    await Promise.resolve();
    const root = document.documentElement;
    const state = appListeners.get('appStateChange')!;
    keyboardListeners.get('keyboardDidShow')!({ keyboardHeight: 340 });
    vi.advanceTimersByTime(20);
    expect(root.style.getPropertyValue('--kb-inset')).toBe('340px');
    window.dispatchEvent(new Event('focus'));
    expect(root.dataset.keyboardOpen).toBe('true');

    state({ isActive: false });
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    setViewport(800);
    state({ isActive: true });
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(root.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(root.dataset.keyboardOpen).toBe('false');
    expect(document.activeElement).toBe(input);
    vi.advanceTimersByTime(220);

    setViewport(725);
    keyboardListeners.get('keyboardDidShow')!({ keyboardHeight: 340 });
    vi.advanceTimersByTime(20);
    expect(root.style.getPropertyValue('--kb-inset')).toBe('265px');
    unbind();
    expect(appListeners.has('appStateChange')).toBe(false);
    expect(keyboardListeners.size).toBe(0);
    input.remove();
    hidden.mockRestore();
  });

  test('a new keyboard show survives duplicate resume events and cancels the baseline recheck', async () => {
    const unbind = lifecycle.bindKeyboardInset();
    await Promise.resolve();
    const state = appListeners.get('appStateChange')!;
    state({ isActive: false });
    setViewport(800);
    state({ isActive: true });
    setViewport(720);
    keyboardListeners.get('keyboardWillShow')!({ keyboardHeight: 340 });
    state({ isActive: true });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(250);
    expect(document.documentElement.dataset.keyboardOpen).toBe('true');
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('220px');
    unbind();
  });

  test('non-resizing visualViewport applies diff and clears to 0px on close', () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    const unbind = lifecycle.bindKeyboardInset();

    setViewport(840, 500);
    emitVv('resize');
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('340px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('true');

    setViewport(840, 840);
    emitVv('resize');
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
    expect(document.documentElement.dataset.keyboardOpen).toBe('false');

    unbind();
  });

  test('delayed keyboardDidHide restore and visualViewport.offsetTop do not poison baseline or leave gap', async () => {
    const unbind = lifecycle.bindKeyboardInset();
    for (let i = 0; i < 6; i++) await Promise.resolve();

    // First keyboard open under adjustResize (with 48px nav bar included in nativeKeyboardHeight)
    setViewport(548, 548);
    keyboardListeners.get('keyboardDidShow')?.({ keyboardHeight: 340 });
    vi.advanceTimersByTime(20);
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');

    // Picker opens: keyboardDidHide fires BEFORE WebView finishes restoring innerHeight back to 840
    keyboardListeners.get('keyboardDidHide')?.();
    vi.advanceTimersByTime(20);
    // WebView finishes restoring 60ms later, then user taps another input before 250ms settle
    setViewport(840, 840);
    window.dispatchEvent(new Event('resize'));
    setViewport(548, 548);
    keyboardListeners.get('keyboardWillShow')?.({ keyboardHeight: 340 });
    vi.advanceTimersByTime(300);
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');

    // Also verifies visualViewport.offsetTop is reflected in --kb-top when panned
    setViewport(840, 420);
    vvOffsetTop = 80;
    emitVv('scroll');
    expect(document.documentElement.style.getPropertyValue('--kb-top')).toBe('80px');
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('340px');

    // When native keyboard is dismissed and only visualViewport pans, inset subtracts offsetTop
    keyboardListeners.get('keyboardWillHide')?.();
    setViewport(840, 500);
    vvOffsetTop = 80;
    emitVv('scroll');
    expect(document.documentElement.style.getPropertyValue('--kb-top')).toBe('80px');
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('260px');

    unbind();
    expect(document.documentElement.style.getPropertyValue('--kb-top')).toBe('0px');
  });
});

describe('native/lifecycle haptics & status bar sync', () => {
  test('impactLight stays silent on web and invokes Haptics.impact on native', () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    lifecycle.impactLight();
    expect(Haptics.impact).not.toHaveBeenCalled();

    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    lifecycle.impactLight();
    expect(Haptics.impact).toHaveBeenCalledWith({ style: 'LIGHT' });
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
  });

  test('syncStatusBar uses canvas colors and style per theme on native', async () => {
    vi.mocked(StatusBar.setStyle).mockClear();
    vi.mocked(StatusBar.setBackgroundColor).mockClear();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);

    await lifecycle.syncStatusBar('dark');
    expect(StatusBar.setStyle).toHaveBeenCalledWith({ style: 'DARK' });
    expect(StatusBar.setBackgroundColor).toHaveBeenCalledWith({ color: '#0B0D14' });

    await lifecycle.syncStatusBar('light');
    expect(StatusBar.setStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
    expect(StatusBar.setBackgroundColor).toHaveBeenCalledWith({ color: '#F8F6F2' });
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
  });
});
