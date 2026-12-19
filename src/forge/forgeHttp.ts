/**
 * Authenticated forge HTTP, signed in Rust.
 *
 * The adapters used to read the access token into JavaScript and attach it
 * themselves. The token now stays in the keychain; this helper names the
 * provider and lets the native side sign the request.
 */
import { invoke } from '../filesystem/tauriCommands';
import type { ForgeKind } from './types';

interface ForgeHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface ForgeResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

function headerMap(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => { out[key] = value; });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) out[key] = value;
    return out;
  }
  return { ...headers };
}

export async function forgeFetch(
  kind: ForgeKind,
  url: string,
  init: RequestInit = {},
): Promise<ForgeResponse> {
  const headers = headerMap(init.headers);
  const body = typeof init.body === 'string' ? init.body : init.body ? String(init.body) : null;

  const raw = await invoke<ForgeHttpResponse>('forge_request', {
    kind,
    method: (init.method ?? 'GET').toUpperCase(),
    url,
    headers,
    body,
  });

  const lowered: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.headers ?? {})) {
    lowered[key.toLowerCase()] = value;
  }

  return {
    status: raw.status,
    ok: raw.status >= 200 && raw.status < 300,
    headers: {
      get(name: string) {
        return lowered[name.toLowerCase()] ?? null;
      },
    },
    async json() {
      if (!raw.body) return null;
      return JSON.parse(raw.body);
    },
    async text() {
      return raw.body ?? '';
    },
  };
}
