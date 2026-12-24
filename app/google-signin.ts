// "Sign in with Google" (server only): OpenID Connect authorization code flow with state, nonce and
// PKCE. Proves which Google account this is; whether that person may come in is the backend's answer.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { seal, unseal } from './session.ts';
import type { GoogleIdentity } from './staff-backend.ts';

export const GOOGLE_TX_COOKIE = 'rpt_google_signin';
export const GOOGLE_TX_MAX_AGE = 600;
export const GOOGLE_START_PATH = '/api/auth/google';
const CALLBACK_PATH = '/api/auth/google/callback';
const GOOGLE_ISSUER = 'https://accounts.google.com';
const TIMEOUT_MS = 10_000;

type Transaction = { state: string; nonce: string; verifier: string };
type Config = { clientId: string; clientSecret: string; base: string; issuer: string };
type Provider = { authorization: string; token: string; keys: ReturnType<typeof createRemoteJWKSet>; at: number };

/** `code` picks the words on the login page (login/messages.ts). Nothing from Google is kept in it. */
export class GoogleSignInError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'GoogleSignInError';
    this.code = code;
  }
}

function safeUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    // Plain http only on this machine (local development).
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url : null;
  } catch {
    return null;
  }
}

/** Null unless all three Google values are set and usable: the button is then hidden. */
export function googleConfig(): Config | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const base = safeUrl(process.env.GOOGLE_REDIRECT_BASE_URL?.trim() ?? '');
  // Only for a local stand-in for Google; never set on a server.
  const issuer = process.env.GOOGLE_OIDC_ISSUER?.trim().replace(/\/+$/, '') || GOOGLE_ISSUER;
  if (!clientId || !clientSecret || !base || !safeUrl(issuer)) return null;
  return { clientId, clientSecret, base: base.origin, issuer };
}

let provider: { issuer: string; value: Provider } | null = null;

async function discover(issuer: string): Promise<Provider> {
  if (provider?.issuer === issuer && Date.now() - provider.value.at < 3_600_000) return provider.value;
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new GoogleSignInError('google_unavailable');
  const found = await response.json() as Record<string, unknown>;
  const [authorization, token, jwks] = [found.authorization_endpoint, found.token_endpoint, found.jwks_uri]
    .map((value) => safeUrl(String(value)));
  if (found.issuer !== issuer || !authorization || !token || !jwks) throw new GoogleSignInError('google_unavailable');
  const value = { authorization: authorization.href, token: token.href, keys: createRemoteJWKSet(jwks, { timeoutDuration: TIMEOUT_MS }), at: Date.now() };
  provider = { issuer, value };
  return value;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** Where to send the browser, and the sealed cookie that ties the answer to this browser. */
export async function startGoogleSignIn(config: Config): Promise<{ url: string; cookie: string }> {
  const { authorization } = await discover(config.issuer);
  const transaction: Transaction = { state: random(), nonce: random(), verifier: random() };
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(transaction.verifier))));
  const url = new URL(authorization);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.base + CALLBACK_PATH,
    response_type: 'code',
    scope: 'openid email',
    state: transaction.state,
    nonce: transaction.nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    // Front desks share computers: always ask which account.
    prompt: 'select_account',
  }).toString();
  return { url: url.href, cookie: await seal('google', transaction, GOOGLE_TX_MAX_AGE) };
}

/** Checks Google's answer and returns the account it proves. */
export async function finishGoogleSignIn(config: Config, query: URLSearchParams, cookie: string | undefined): Promise<GoogleIdentity> {
  const transaction = await unseal<Transaction>('google', cookie);
  // No cookie = another browser, too slow, or an answer that was already used.
  if (!transaction || query.get('state') !== transaction.state) throw new GoogleSignInError('google_expired');
  if (query.get('error') === 'access_denied') throw new GoogleSignInError('google_cancelled');
  const code = query.get('code');
  if (!code || query.has('error')) throw new GoogleSignInError('google_failed');

  const { token, keys } = await discover(config.issuer);
  const response = await fetch(token, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: config.base + CALLBACK_PATH,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code_verifier: transaction.verifier,
    }),
  });
  if (!response.ok) throw new GoogleSignInError('google_failed');
  const { id_token: idToken } = await response.json() as { id_token?: unknown };
  if (typeof idToken !== 'string') throw new GoogleSignInError('google_failed');

  let claims;
  try {
    ({ payload: claims } = await jwtVerify(idToken, keys, {
      algorithms: ['RS256'],
      // Google documents both spellings of its issuer.
      issuer: config.issuer === GOOGLE_ISSUER ? [GOOGLE_ISSUER, 'accounts.google.com'] : config.issuer,
      audience: config.clientId,
      requiredClaims: ['sub', 'exp', 'iat', 'nonce', 'email'],
      clockTolerance: 30,
    }));
  } catch {
    throw new GoogleSignInError('google_failed');
  }
  if (claims.nonce !== transaction.nonce || typeof claims.sub !== 'string' || typeof claims.email !== 'string'
      || ((Array.isArray(claims.aud) || claims.azp !== undefined) && claims.azp !== config.clientId)) {
    throw new GoogleSignInError('google_failed');
  }
  return {
    sub: claims.sub,
    email: claims.email,
    email_verified: claims.email_verified === true,
    hosted_domain: typeof claims.hd === 'string' ? claims.hd : null,
  };
}
