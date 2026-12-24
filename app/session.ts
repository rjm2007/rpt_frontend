// Who is signed in (server only). The signed cookie says which team member this is and how they proved
// it; name, role, offices and services always come from the backend (staff-backend.ts), never from here.

export type Session = {
  method: 'password' | 'google';
  staffId: number;
  // Goes up when an admin switches the person off or resets their Google link: older cookies stop working.
  sessionVersion: number;
};

type ConfiguredUser = { userId: string; password: string; email?: string };
type SessionPayload = { m?: string; sid?: number; sv?: number; id?: string; version?: string };

const COOKIE = 'rpt_staff_session';
const MAX_AGE_SECONDS = 60 * 60 * 12;
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function secret(): string {
  const value = process.env.DASHBOARD_SESSION_SECRET ?? '';
  if (value.length < 32) throw new Error('DASHBOARD_SESSION_SECRET must be at least 32 characters');
  return value;
}

/** Off (`DASHBOARD_PASSWORD_LOGIN_ENABLED=false`) = no password sign-in, and open password sessions end at once. */
export function isPasswordLoginEnabled(): boolean {
  const value = (process.env.DASHBOARD_PASSWORD_LOGIN_ENABLED ?? '').trim().toLowerCase();
  // A typing mistake in the switch must not leave password login open.
  return value === '' || value === 'true';
}

function configuredUsers(): ConfiguredUser[] {
  let input: unknown;
  try {
    input = JSON.parse(process.env.DASHBOARD_USERS_JSON ?? '');
  } catch {
    throw new Error('DASHBOARD_USERS_JSON must be valid JSON');
  }
  if (!Array.isArray(input) || input.length === 0) throw new Error('DASHBOARD_USERS_JSON must contain users');

  const ids = new Set<string>();
  const emails = new Set<string>();
  let superAdmins = 0;
  const users = input.map((entry): ConfiguredUser => {
    if (!entry || typeof entry !== 'object') throw new Error('dashboard user must be an object');
    const value = entry as Record<string, unknown>;
    const id = String(value.id ?? '').trim().toLowerCase();
    const displayName = String(value.name ?? '').trim();
    const password = typeof value.password === 'string' ? value.password : '';
    const email = typeof value.email === 'string' ? value.email.trim().toLowerCase() : undefined;
    const role = value.role;
    if (!ID_PATTERN.test(id)) throw new Error('dashboard user ID is invalid');
    if (ids.has(id)) throw new Error('dashboard user IDs must be unique');
    // The "email" is a second login name: a real address or a short one like "admin" (owner, 2026-10-28).
    if (value.email !== undefined && (!email || email.length > 254 || /\s/.test(email))) {
      throw new Error('dashboard user email is invalid');
    }
    if (email && emails.has(email)) throw new Error('dashboard user emails must be unique');
    if (!displayName || displayName.length > 120) throw new Error('dashboard user name is invalid');
    if (password.length < 12) throw new Error('dashboard user password is invalid');
    if (role !== 'super_admin' && role !== 'employee') throw new Error('dashboard user role is invalid');
    if (role === 'super_admin') superAdmins += 1;
    ids.add(id);
    if (email) emails.add(email);
    return { userId: id, password, email };
  });
  if (superAdmins !== 1) {
    throw new Error('exactly one super admin is required');
  }
  return users;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sign(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

async function passwordDigest(value: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

async function credentialVersion(user: ConfiguredUser): Promise<string> {
  return sign(`credential:${user.userId}:${user.password}`);
}

export function isPasswordLoginConfigured(): boolean {
  if (!isPasswordLoginEnabled()) return false;
  try {
    secret();
    configuredUsers();
    return true;
  } catch {
    return false;
  }
}

/** The id in DASHBOARD_USERS_JSON these credentials belong to, or null. */
export async function verifyDashboardCredentials(employeeId: string, password: string): Promise<string | null> {
  if (!isPasswordLoginEnabled()) return null;
  const login = employeeId.trim().toLowerCase();
  const user = configuredUsers().find((candidate) => candidate.userId === login || candidate.email === login);
  const expected = user?.password ?? 'invalid-dashboard-password';
  const [candidateDigest, expectedDigest] = await Promise.all([passwordDigest(password), passwordDigest(expected)]);
  return user && safeEqual(candidateDigest, expectedDigest) ? user.userId : null;
}

/** A signed value for one use: a cookie sealed for one purpose is refused for any other. */
export async function seal(purpose: string, payload: object, maxAgeSeconds: number): Promise<string> {
  const text = JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + maxAgeSeconds });
  const encoded = base64url(new TextEncoder().encode(text));
  return `${encoded}.${await sign(`${purpose}.${encoded}`)}`;
}

export async function unseal<T>(purpose: string, raw: string | undefined): Promise<T | null> {
  if (!raw) return null;
  const [encoded, signature] = raw.split('.');
  if (!encoded || !signature || !safeEqual(signature, await sign(`${purpose}.${encoded}`))) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(
      atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0),
    ))) as T & { exp?: number };
    return parsed.exp && parsed.exp >= Math.floor(Date.now() / 1000) ? parsed : null;
  } catch {
    return null;
  }
}

/** `loginId` is the DASHBOARD_USERS_JSON id of a password sign-in. */
export async function createSessionCookieValue(session: Session, loginId?: string): Promise<string> {
  const payload: SessionPayload = { m: session.method, sid: session.staffId, sv: session.sessionVersion };
  if (session.method === 'password') {
    const user = configuredUsers().find((candidate) => candidate.userId === loginId);
    if (!user) throw new Error('dashboard user is not configured');
    payload.id = user.userId;
    payload.version = await credentialVersion(user);
  }
  return seal('session', payload, MAX_AGE_SECONDS);
}

export async function readSessionCookieValue(raw: string | undefined): Promise<Session | null> {
  const parsed = await unseal<SessionPayload>('session', raw);
  if (!parsed || !Number.isSafeInteger(parsed.sid) || !Number.isSafeInteger(parsed.sv)) return null;
  const session = { staffId: parsed.sid!, sessionVersion: parsed.sv! };
  if (parsed.m === 'google') return { method: 'google', ...session };
  if (parsed.m !== 'password' || !isPasswordLoginEnabled()) return null;
  try {
    // A changed password or a user taken out of DASHBOARD_USERS_JSON ends the session.
    const user = configuredUsers().find((candidate) => candidate.userId === parsed.id);
    if (!user || !safeEqual(parsed.version ?? '', await credentialVersion(user))) return null;
    return { method: 'password', ...session };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  try {
    const { cookies } = await import('next/headers');
    return await readSessionCookieValue((await cookies()).get(COOKIE)?.value);
  } catch {
    return null;
  }
}

/** Cookie settings shared by the session and the short-lived Google sign-in cookie. */
export function cookieOptions(maxAge: number, path = '/') {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path, maxAge };
}

export const SESSION_COOKIE = COOKIE;
export const SESSION_MAX_AGE = MAX_AGE_SECONDS;
