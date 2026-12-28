import type { DecodedToken, HttpHeader } from '../types/index.ts';
import { base64ToBytes, decodeUtf8Safe } from './binary.ts';

const SENSITIVE_HEADER_NAMES = [
  'authorization',
  'cookie',
  'set-cookie',
  'x-dt-auth-token',
  'nv-authorizations',
  'x-axdrm-message',
  'pallycon-customdata-v2',
  'customdata',
  'x-api-key',
  'x-auth-token',
  'x-license-token',
  'x-drm-token',
  'x-signature',
  'x-vudrm-token',
  'x-session-token',
  'preauthorization',
];

const SENSITIVE_QUERY_KEYS = [
  'token',
  'jwt',
  'auth',
  'authorization',
  'signature',
  'sig',
  'hdnts',
  'hdnea',
  'key',
  'apikey',
  'api_key',
  'customdata',
  'session',
  'policy',
  'x-amz-signature',
  'x-goog-signature',
];

export function isSensitiveHeader(name: string): boolean {
  const l = name.toLowerCase();
  return SENSITIVE_HEADER_NAMES.some((s) => l === s || l.includes('auth') || l.includes('token') || l.includes('secret'));
}

export function maskSecret(val: string): string {
  if (!val) return '';
  if (/^Bearer\s+/i.test(val)) {
    const token = val.replace(/^Bearer\s+/i, '');
    return `Bearer ${token.length <= 12 ? '••••••••' : `${token.slice(0, 6)}…${token.slice(-4)}`}`;
  }
  if (val.length <= 12) return '••••••••';
  return `${val.slice(0, 6)}…${val.slice(-4)}`;
}

export function tryDecodeJwt(raw: string): Omit<DecodedToken, 'id' | 'location' | 'name' | 'rawValue' | 'maskedValue'> | null {
  const cleaned = raw.trim().replace(/^Bearer\s+/i, '');
  const parts = cleaned.split('.');
  if (parts.length !== 3) return null;
  if (parts[0].length < 4 || parts[1].length < 4) return null;
  try {
    const header = JSON.parse(decodeUtf8Safe(base64ToBytes(parts[0]))) as Record<string, unknown>;
    const payload = JSON.parse(decodeUtf8Safe(base64ToBytes(parts[1]))) as Record<string, unknown>;
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return null;

    const nowSec = Math.floor(Date.now() / 1000);
    const exp = typeof payload.exp === 'number' ? payload.exp : undefined;
    const iat = typeof payload.iat === 'number' ? payload.iat : undefined;
    const nbf = typeof payload.nbf === 'number' ? payload.nbf : undefined;

    let status: DecodedToken['status'] = 'valid';
    if (exp !== undefined) {
      if (exp < nowSec) status = 'expired';
      else if (exp - nowSec < 300) status = 'expiring_soon';
    }
    if (nbf !== undefined && nbf > nowSec) status = 'not_yet_valid';

    return {
      kind: 'jwt',
      header,
      payload,
      signature: parts[2],
      issuedAt: iat ? iat * 1000 : undefined,
      notBefore: nbf ? nbf * 1000 : undefined,
      expiresAt: exp ? exp * 1000 : undefined,
      status,
      issuer: typeof payload.iss === 'string' ? payload.iss : undefined,
      subject: typeof payload.sub === 'string' ? payload.sub : undefined,
      audience: typeof payload.aud === 'string' || Array.isArray(payload.aud) ? (payload.aud as string | string[]) : undefined,
    };
  } catch {
    return null;
  }
}

export function tryDecodeBase64Json(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (trimmed.length < 12) return null;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) return null;
  try {
    const txt = decodeUtf8Safe(base64ToBytes(trimmed));
    if (!txt.trim().startsWith('{') && !txt.trim().startsWith('[')) return null;
    const parsed = JSON.parse(txt);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function extractTokensFromRequest(url: string, headers: HttpHeader[]): DecodedToken[] {
  const tokens: DecodedToken[] = [];
  let idx = 0;

  const inspect = (location: 'header' | 'query', name: string, value: string) => {
    if (!value) return;
    const jwt = tryDecodeJwt(value);
    if (jwt) {
      tokens.push({
        id: `tok-${idx++}`,
        location,
        name,
        rawValue: value,
        maskedValue: value.startsWith('Bearer ') ? `Bearer ${maskSecret(value.slice(7))}` : maskSecret(value),
        ...jwt,
      });
      return;
    }

    const lower = name.toLowerCase();
    const isAuthHeader = location === 'header' && isSensitiveHeader(name);
    const isAuthQuery = location === 'query' && SENSITIVE_QUERY_KEYS.includes(lower);

    if (isAuthHeader || isAuthQuery) {
      const b64Json = tryDecodeBase64Json(value);
      if (b64Json) {
        tokens.push({
          id: `tok-${idx++}`,
          location,
          name,
          kind: 'base64_json',
          rawValue: value,
          maskedValue: maskSecret(value),
          payload: b64Json,
        });
      } else {
        tokens.push({
          id: `tok-${idx++}`,
          location,
          name,
          kind: 'opaque',
          rawValue: value,
          maskedValue: maskSecret(value),
        });
      }
    }
  };

  for (const h of headers || []) {
    if (h.value && h.name.toLowerCase() !== 'cookie') {
      inspect('header', h.name, h.value);
    }
  }

  try {
    const parsed = new URL(url);
    parsed.searchParams.forEach((v, k) => {
      inspect('query', k, v);
    });
  } catch {
    // ignore malformed URL
  }

  return tokens;
}

export function formatTokenExpiry(expiresAt: number | undefined): string {
  if (!expiresAt) return 'No expiry claim';
  const diffSec = Math.floor((expiresAt - Date.now()) / 1000);
  if (diffSec < 0) {
    const ago = Math.abs(diffSec);
    if (ago < 60) return `Expired ${ago}s ago`;
    if (ago < 3600) return `Expired ${Math.floor(ago / 60)}m ago`;
    if (ago < 86400) return `Expired ${Math.floor(ago / 3600)}h ago`;
    return `Expired ${Math.floor(ago / 86400)}d ago`;
  }
  if (diffSec < 60) return `Expires in ${diffSec}s`;
  if (diffSec < 3600) return `Expires in ${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `Expires in ${Math.floor(diffSec / 3600)}h`;
  return `Expires in ${Math.floor(diffSec / 86400)}d`;
}
