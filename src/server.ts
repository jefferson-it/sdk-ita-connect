import { responseJSON, validateBaseURL, type Scope } from './index.js';

export interface ClientCredentialsOptions {
  clientId: string; clientSecret: string; baseURL?: string;
  scopes?: Extract<Scope, 'community:read' | 'posts:read' | 'comments:read' | 'wiki:read'>[]; fetch?: typeof globalThis.fetch;
}
export interface TokenResponse { access_token: string; expires_in: number; token_type: 'Bearer'; scope: string }

// Import this module only from a confidential application backend.
export function clientCredentials(options: ClientCredentialsOptions) {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') throw new Error('server_only');
  const base = validateBaseURL(options.baseURL);
  const requestFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  let current: TokenResponse | undefined;
  let validUntil = 0;
  let pending: Promise<string> | undefined;
  async function issue(): Promise<string> {
    const body = new URLSearchParams({ grant_type: 'client_credentials' });
    if (options.scopes?.length) body.set('scope', options.scopes.join(' '));
    const response = await requestFetch(base + '/token', {
      method: 'POST', body, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: 'Basic ' + btoa(options.clientId + ':' + options.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    });
    current = await responseJSON<TokenResponse>(response);
    validUntil = Date.now() + Math.max(0, current.expires_in - 30) * 1000;
    return current.access_token;
  }
  return {
    async accessToken() {
      if (current && Date.now() < validUntil) return current.access_token;
      if (!pending) pending = issue().finally(() => { pending = undefined; });
      return pending;
    },
    invalidate() { current = undefined; validUntil = 0; },
  };
}

export { verifyWebhook } from "./webhooks.js";
export type { WebhookEvent, WebhookEventName } from "./webhooks.js";
