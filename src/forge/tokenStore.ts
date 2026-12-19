/**
 * Forge tokens, in the operating system keychain.
 *
 * Not `localStorage`, which is where this app's session tokens live. A forge
 * token can push to the user's repositories, so the blast radius of it leaking
 * is their source history rather than a sync session — a different class of
 * secret deserving a different class of storage.
 *
 * The whole token set is stored, not just the access token. GitHub OAuth apps
 * can be configured to expire tokens after eight hours and issue a refresh
 * token alongside; keeping only the access token means the connection works for
 * one session and then fails for everybody, with reconnecting by hand as the
 * only way back. Refresh happens transparently in `keychainTokens`.
 *
 * Keyed by provider so a future adapter cannot evict the GitHub token.
 */
import { invoke } from '../filesystem/tauriCommands';
import { type TokenSet } from './deviceFlow';
import type { ForgeKind } from './types';
import type { TokenProvider } from './ports';

function accountKey(kind: ForgeKind): string {
  return `forge:${kind}`;
}

export async function storeTokenSet(kind: ForgeKind, tokens: TokenSet): Promise<void> {
  await invoke('credential_set', {
    account: accountKey(kind),
    secret: JSON.stringify(tokens),
  });
}

/**
 * Tokens stay in the keychain. JavaScript only learns whether a connection
 * exists; `forge_request` signs provider calls in Rust and refreshes there.
 */
export async function readToken(kind: ForgeKind): Promise<string | null> {
  return (await isConnected(kind)) ? 'connected' : null;
}

export async function forgetToken(kind: ForgeKind): Promise<void> {
  await invoke('credential_delete', { account: accountKey(kind) });
}

/** Whether a provider is connected, without pulling the secret into the webview. */
export async function isConnected(kind: ForgeKind): Promise<boolean> {
  return (await invoke<boolean>('credential_exists', { account: accountKey(kind) })) ?? false;
}

/**
 * A `TokenProvider` reading from the keychain, with a short-lived cache.
 *
 * The cache exists because a single screen can issue many forge calls and each
 * keychain read is an IPC round trip. It is deliberately shorter than any token
 * lifetime, so a refresh is never bypassed, and is cleared on disconnect so a
 * signed-out provider cannot keep serving a cached secret.
 */
export function keychainTokens(kind: ForgeKind): TokenProvider & { clear(): void } {
  let cached: string | null = null;
  let readAt = 0;
  const TTL_MS = 30_000;

  return {
    async getToken() {
      const now = Date.now();
      if (cached !== null && now - readAt < TTL_MS) return cached;
      cached = await readToken(kind);
      readAt = now;
      return cached;
    },
    clear() {
      cached = null;
      readAt = 0;
    },
  };
}
