import { CapacitorHttp } from '@capacitor/core';
import { isMyGoPlatform } from './mygo';
import { isNativePlatform } from './platform';
import { serverUrlStorage, tokenStorage } from './storage';

export class ApiError extends Error {
  readonly status: number;
  readonly isUnauthorized: boolean;
  readonly isConflict: boolean;
  readonly isNetworkError: boolean;

  constructor(opts: {
    message: string;
    status?: number;
    isUnauthorized?: boolean;
    isConflict?: boolean;
    isNetworkError?: boolean;
  }) {
    super(opts.message);
    this.name = 'ApiError';
    this.status = opts.status ?? 0;
    this.isUnauthorized = Boolean(opts.isUnauthorized || this.status === 401);
    this.isConflict = Boolean(opts.isConflict || this.status === 409);
    this.isNetworkError = Boolean(opts.isNetworkError);
  }
}

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export interface HttpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: QueryParams;
  auth?: boolean;
  notifyOnUnauthorized?: boolean;
  timeoutMs?: number;
  baseUrlOverride?: string | null;
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function emitUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    listener();
  }
}

let cachedToken: string | null | undefined = undefined;
let cachedServerUrl: string | null | undefined = undefined;

export function setHttpAuthToken(token: string | null): void {
  cachedToken = token;
}

export function setHttpServerUrl(url: string | null): void {
  cachedServerUrl = url;
}

export function resetHttpRuntimeCache(): void {
  cachedToken = undefined;
  cachedServerUrl = undefined;
}

async function resolveToken(): Promise<string | null> {
  if (cachedToken !== undefined) return cachedToken;
  const stored = await tokenStorage.getToken();
  cachedToken = stored;
  return stored;
}

async function resolveServerUrl(override?: string | null): Promise<string | null> {
  if (override !== undefined) return override;
  if (cachedServerUrl !== undefined) return cachedServerUrl;
  const stored = await serverUrlStorage.getServerUrl();
  cachedServerUrl = stored;
  return stored;
}

export function buildRequestUrl(path: string, query?: QueryParams, baseUrl?: string | null): string {
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value));
      }
    }
  }
  const qs = params.toString();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const fullPath = qs
    ? `${normalizedPath}${normalizedPath.includes('?') ? '&' : '?'}${qs}`
    : normalizedPath;
  if (!baseUrl) return fullPath;
  return `${baseUrl.replace(/\/+$/, '')}${fullPath}`;
}

export function parseResponsePayload(data: unknown): { parsed: unknown; isJson: boolean } {
  if (data === null || data === undefined || data === '') {
    return { parsed: null, isJson: false };
  }
  if (typeof data === 'object') {
    return { parsed: data, isJson: true };
  }
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return { parsed: null, isJson: false };
    try {
      return { parsed: JSON.parse(trimmed), isJson: true };
    } catch {
      return { parsed: null, isJson: false };
    }
  }
  return { parsed: data, isJson: false };
}

function extractErrorMessage(parsed: unknown): string | null {
  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    const err = (parsed as { error?: unknown }).error;
    if (typeof err === 'string' && err.trim()) {
      return err.trim();
    }
  }
  return null;
}

export async function httpRequest<T>(path: string, opts: HttpRequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    query,
    auth = true,
    notifyOnUnauthorized = true,
    timeoutMs = 15000,
    baseUrlOverride,
  } = opts;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = await resolveToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  // MyGo Android serves /api/* locally over same-origin custom scheme backed by embedded SQLite;
  // only Capacitor uses CapacitorHttp against a remote server URL.
  const useCapacitorHttp = !isMyGoPlatform() && isNativePlatform();
  let status: number;
  let rawData: unknown;

  if (useCapacitorHttp) {
    const baseUrl = await resolveServerUrl(baseUrlOverride);
    if (!baseUrl) {
      throw new ApiError({
        status: 0,
        isNetworkError: true,
        message: '请先配置服务器地址',
      });
    }
    const url = buildRequestUrl(path, query, baseUrl);
    try {
      const response = await CapacitorHttp.request({
        url,
        method,
        headers,
        data: body,
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      });
      status = response.status;
      rawData = response.data;
    } catch {
      throw new ApiError({
        status: 0,
        isNetworkError: true,
        message: '网络连接失败或超时，请检查网络或服务器地址',
      });
    }
  } else {
    const url = buildRequestUrl(path, query, baseUrlOverride ?? null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      status = response.status;
      rawData = await response.text().catch(() => '');
    } catch {
      throw new ApiError({
        status: 0,
        isNetworkError: true,
        message: '网络连接失败或超时，请稍后重试',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const { parsed } = parseResponsePayload(rawData);
  const serverMsg = extractErrorMessage(parsed);

  if (status === 401) {
    if (auth && notifyOnUnauthorized) {
      emitUnauthorized();
    }
    throw new ApiError({
      status: 401,
      isUnauthorized: true,
      message: serverMsg || (auth ? '未授权或登录已过期，请重新解锁' : '密码错误'),
    });
  }

  if (status < 200 || status >= 300) {
    throw new ApiError({
      status,
      isConflict: status === 409,
      message: serverMsg || `请求失败 (${status})`,
    });
  }

  if (
    isMyGoPlatform() &&
    method !== 'GET' &&
    !path.startsWith('/api/mobile/') &&
    typeof window !== 'undefined'
  ) {
    window.dispatchEvent(new CustomEvent('ledger:mobile-mutation'));
  }

  return parsed as T;
}
