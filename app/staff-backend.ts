// The dashboard server's own calls to the backend about who is signed in (server only).
import { backendOrigin } from './dashboard-origin.ts';
import type { Session } from './session.ts';
import type { Viewer } from './viewer.ts';

/** The backend refused this person: `code` picks the words on the login page (login/messages.ts). */
export class SignInRefused extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'SignInRefused';
    this.code = code;
  }
}

/** The identity the backend checks against its staff list on every request. It names nobody's role or offices. */
export function sessionHeaders(session: Session): Record<string, string> {
  return {
    'X-Dashboard-User-ID': String(session.staffId),
    'X-Dashboard-Session-Version': String(session.sessionVersion),
  };
}

async function call(path: string, init: RequestInit): Promise<Response> {
  const token = process.env.DASHBOARD_API_TOKEN;
  const origin = backendOrigin(process.env.DASHBOARD_API_ORIGIN, process.env.NODE_ENV);
  if (!token || !origin) throw new Error('dashboard API is not configured');
  return fetch(`${origin}/api/v1/dashboard/${path}`, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', 'X-Dashboard-Token': token, ...init.headers },
  });
}

async function signIn(method: Session['method'], body: object): Promise<Session> {
  const response = await call(`session/${method}`, { method: 'POST', body: JSON.stringify(body) });
  if (response.status === 403) {
    const refusal = await response.json().catch(() => null) as { detail?: { code?: unknown } } | null;
    throw new SignInRefused(typeof refusal?.detail?.code === 'string' ? refusal.detail.code : 'not_on_team');
  }
  if (!response.ok) throw new Error('sign-in check failed');
  const { staff_id: staffId, session_version: sessionVersion } = await response.json() as { staff_id: number; session_version: number };
  return { method, staffId, sessionVersion };
}

export const signInWithPassword = (loginId: string) => signIn('password', { login_id: loginId });

export type GoogleIdentity = { sub: string; email: string; email_verified: boolean; hosted_domain: string | null };
export const signInWithGoogle = (identity: GoogleIdentity) => signIn('google', identity);

/** The person behind a session: null = not (any more) allowed in, 'unavailable' = the backend did not answer. */
export async function loadViewer(session: Session | null): Promise<Viewer | null | 'unavailable'> {
  if (!session) return null;
  try {
    const response = await call('me', { headers: sessionHeaders(session) });
    if (response.status === 401) return null;
    return response.ok ? await response.json() as Viewer : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
