import { isMyGoPlatform } from './mygo';
import { tokenStorage } from './storage';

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

export function setHttpAuthToken(token: string | null): void {
  cachedToken = token;
}

export function resetHttpRuntimeCache(): void {
  cachedToken = undefined;
}

export async function resolveAuthToken(): Promise<string | null> {
  if (cachedToken !== undefined) return cachedToken;
  const stored = await tokenStorage.getToken();
  cachedToken = stored;
  return stored;
}

export function buildRequestUrl(path: string, query?: QueryParams): string {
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
  return qs
    ? `${normalizedPath}${normalizedPath.includes('?') ? '&' : '?'}${qs}`
    : normalizedPath;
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
  } = opts;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = await resolveAuthToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const url = buildRequestUrl(path, query);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let status: number;
  let rawData: string;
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
