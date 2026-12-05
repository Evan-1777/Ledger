function isValidIPv4Octet(part: string): boolean {
  if (!/^\d{1,3}$/.test(part)) return false;
  const n = Number(part);
  return n >= 0 && n <= 255;
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (!host) return false;
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) {
    return true;
  }

  const parts = host.split('.');
  if (parts.length === 4 && parts.every(isValidIPv4Octet)) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  return false;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('请输入服务器地址');
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const hostPart = candidate.split('/')[0]?.split(':')[0] ?? '';
    const defaultProto = isPrivateOrLocalHost(hostPart) ? 'http://' : 'https://';
    candidate = `${defaultProto}${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('服务器地址格式无效');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('服务器地址仅支持 http:// 或 https:// 协议');
  }

  if (!parsed.hostname) {
    throw new Error('服务器地址缺少主机名');
  }

  if (parsed.username || parsed.password) {
    throw new Error('服务器地址不应包含凭据信息');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return cleanPath && cleanPath !== '/' ? `${parsed.origin}${cleanPath}` : parsed.origin;
}

export interface ServerUrlPolicyResult {
  url: string;
  isInsecureLocalHttp: boolean;
}

export function validateServerUrlPolicy(
  raw: string,
  opts?: { allowAnyHttp?: boolean }
): ServerUrlPolicyResult {
  const url = normalizeServerUrl(raw);
  const parsed = new URL(url);

  if (parsed.protocol === 'https:') {
    return { url, isInsecureLocalHttp: false };
  }

  if (parsed.protocol === 'http:') {
    if (isPrivateOrLocalHost(parsed.hostname) || opts?.allowAnyHttp) {
      return { url, isInsecureLocalHttp: true };
    }
    throw new Error('公网服务器仅支持 HTTPS 连接，请改用 https:// 地址');
  }

  throw new Error('服务器地址仅支持 http:// 或 https:// 协议');
}
