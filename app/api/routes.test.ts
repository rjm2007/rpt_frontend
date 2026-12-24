// The login, Google callback and proxy handlers as the browser reaches them, against a stand-in backend
// and a stand-in Google on this machine.
import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before, beforeEach } from 'node:test';
import { NextRequest } from 'next/server';
import { startFakeGoogle } from '../../scripts/fake-google.mjs';
import { GOOGLE_TX_COOKIE } from '../google-signin';
import { createSessionCookieValue, SESSION_COOKIE } from '../session';
import * as startRoute from './auth/google/route';
import * as callbackRoute from './auth/google/callback/route';
import * as loginRoute from './auth/login/route';
import * as proxyRoute from './dashboard/[[...path]]/route';

const BASE = 'https://dashboard.example.test';
const CLIENT = { clientId: 'test-client', clientSecret: 'test-client-secret' };
const PASSWORD = 'test-password-long-enough';
const TOKEN = 'test-server-token';
const GOOD = { sub: 'g-1', email: 'desk@clinic.example', hd: 'clinic.example' };

let google: Awaited<ReturnType<typeof startFakeGoogle>>;
let backend: Server;
let calls: { path: string; method: string; headers: IncomingHttpHeaders; body: string }[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: {} };

before(async () => {
  google = await startFakeGoogle(CLIENT);
  backend = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    calls.push({ path: request.url!, method: request.method!, headers: request.headers, body });
    response.writeHead(answer.status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => { backend.listen(0, '127.0.0.1', resolve); });
});
after(() => { google.close(); backend.close(); });
beforeEach(() => {
  calls = [];
  answer = { status: 200, body: { staff_id: 7, session_version: 3 } };
  Object.assign(process.env, {
    DASHBOARD_SESSION_SECRET: 'test-session-secret-with-at-least-32-characters',
    DASHBOARD_USERS_JSON: JSON.stringify([{ id: 'desk', name: 'Desk', password: PASSWORD, role: 'super_admin' }]),
    DASHBOARD_PASSWORD_LOGIN_ENABLED: 'true',
    DASHBOARD_API_TOKEN: TOKEN,
    DASHBOARD_API_ORIGIN: `http://localhost:${(backend.address() as AddressInfo).port}`,
    GOOGLE_CLIENT_ID: CLIENT.clientId, GOOGLE_CLIENT_SECRET: CLIENT.clientSecret,
    GOOGLE_REDIRECT_BASE_URL: BASE, GOOGLE_OIDC_ISSUER: google.issuer,
  });
});

const hasSession = (response: Response) => response.headers.getSetCookie().some((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));
const login = (body: string) => loginRoute.POST(new NextRequest(`${BASE}/api/auth/login`, { method: 'POST', body }));
const credentials = (password = PASSWORD) => JSON.stringify({ employee_id: 'desk', password });

test('password sign-in sets the session cookie only when the backend knows the person', async () => {
  const good = await login(credentials());
  assert.equal(good.status, 200);
  assert.ok(hasSession(good));
  assert.match(good.headers.getSetCookie()[0], /HttpOnly/i);
  assert.deepEqual([calls[0].path, calls[0].body], ['/api/v1/dashboard/session/password', '{"login_id":"desk"}']);
  assert.equal(calls[0].headers['x-dashboard-token'], TOKEN);
});

test('no refused password sign-in leaves a session cookie', async () => {
  for (const [body, status] of [['not json', 400], ['null', 400], ['{"employee_id":"desk"}', 400], [credentials(' '), 401], [credentials('wrong'), 401]] as const) {
    const response = await login(body);
    assert.equal(response.status, status, body);
    assert.equal(hasSession(response), false, body);
  }
  assert.equal(calls.length, 0, 'a wrong password never reaches the backend');
  for (const code of ['not_on_team', 'inactive']) {
    answer = { status: 403, body: { detail: { code } } };
    const response = await login(credentials());
    assert.deepEqual([response.status, hasSession(response)], [403, false], code);
  }
  answer = { status: 500, body: {} };
  const down = await login(credentials());
  assert.deepEqual([down.status, hasSession(down)], [503, false]);
  process.env.DASHBOARD_PASSWORD_LOGIN_ENABLED = 'false';
  answer = { status: 200, body: { staff_id: 7, session_version: 3 } };
  const off = await login(credentials());
  assert.deepEqual([off.status, hasSession(off)], [403, false]);
});

/** One trip to Google and back; `change` edits what the browser brings to the callback. */
async function googleSignIn(account: object, change: (query: URLSearchParams, cookie: string) => string | undefined = (_, cookie) => cookie) {
  google.answer = account;
  const start = await startRoute.GET();
  const cookie = start.cookies.get(GOOGLE_TX_COOKIE)!.value;
  const back = new URL((await fetch(start.headers.get('location')!, { redirect: 'manual' })).headers.get('location')!);
  const sent = change(back.searchParams, cookie);
  return callbackRoute.GET(new NextRequest(back, { headers: sent ? { cookie: `${GOOGLE_TX_COOKIE}=${sent}` } : {} }));
}

test('Google sign-in sets the session cookie and goes to our own home page', async () => {
  const response = await googleSignIn(GOOD, (query, cookie) => { query.set('next', 'https://evil.example'); return cookie; });
  assert.deepEqual([response.status, response.headers.get('location'), hasSession(response)], [303, `${BASE}/`, true]);
  assert.deepEqual(JSON.parse(calls[0].body), { sub: 'g-1', email: 'desk@clinic.example', email_verified: true, hosted_domain: 'clinic.example' });
});

test('no refused Google sign-in leaves a session cookie', async () => {
  const keep = (_: URLSearchParams, cookie: string) => cookie;
  const bad: [string, object, typeof keep | (() => undefined)][] = [
    ['no attempt cookie', GOOD, () => undefined],
    ['changed attempt cookie', GOOD, (_, cookie) => `x${cookie}`],
    ['wrong state', GOOD, (query, cookie) => { query.set('state', 'other'); return cookie; }],
    ['cancelled at Google', GOOD, (query, cookie) => { query.delete('code'); query.set('error', 'access_denied'); return cookie; }],
    ['unknown code', GOOD, (query, cookie) => { query.set('code', 'other'); return cookie; }],
    ['wrong key', { ...GOOD, wrongKey: true }, keep],
    ['unsigned token', { ...GOOD, unsigned: true }, keep],
    ['expired token', { ...GOOD, exp: -90_000 }, keep],
    ['token for another app', { ...GOOD, aud: 'other-app', azp: 'other-app' }, keep],
    ['another issuer', { ...GOOD, iss: 'https://evil.example' }, keep],
    ['another nonce', { ...GOOD, nonce: 'other' }, keep],
  ];
  for (const [name, account, change] of bad) {
    const response = await googleSignIn(account, change);
    assert.equal(hasSession(response), false, name);
    assert.match(response.headers.get('location') ?? '', /^https:\/\/dashboard\.example\.test\/login\?error=google_/, name);
    assert.match(response.headers.getSetCookie().join(), new RegExp(`${GOOGLE_TX_COOKIE}=;.*Max-Age=0`, 'i'), name);
  }
  assert.equal(calls.length, 0, 'nothing unproven reaches the backend');
  for (const code of ['not_on_team', 'inactive', 'unverified', 'wrong_domain', 'other_google_account']) {
    answer = { status: 403, body: { detail: { code } } };
    const response = await googleSignIn(GOOD);
    assert.deepEqual([response.headers.get('location'), hasSession(response)], [`${BASE}/login?error=${code}`, false]);
  }
  answer = { status: 500, body: {} };
  const down = await googleSignIn(GOOD);
  assert.deepEqual([down.headers.get('location'), hasSession(down)], [`${BASE}/login?error=google_unavailable`, false]);
});

async function proxied(method: 'GET' | 'POST', path: string, headers: Record<string, string> = {}, cookie?: string) {
  const session = cookie ?? await createSessionCookieValue({ method: 'google', staffId: 7, sessionVersion: 3 });
  const request = new NextRequest(`${BASE}/api/dashboard/${path}`, {
    method, headers: { ...headers, ...(session && { cookie: `${SESSION_COOKIE}=${session}` }) }, ...(method === 'POST' && { body: '{}' }),
  });
  return proxyRoute[method](request, { params: Promise.resolve({ path: path.split('?')[0].split('/') }) });
}

test('the proxy says who it is itself and drops identity headers the browser made up', async () => {
  const response = await proxied('GET', 'lead-list?limit=5', {
    'X-Dashboard-User-ID': '1', 'X-Dashboard-Session-Version': '99', 'X-Dashboard-User-Role': 'super_admin',
    'X-Dashboard-User-Name': 'Admin', 'X-Dashboard-Token': 'forged', Authorization: 'Bearer forged',
  });
  assert.equal(response.status, 200);
  const [{ path, headers }] = calls;
  assert.equal(path, '/api/v1/dashboard/lead-list?limit=5');
  assert.deepEqual([headers['x-dashboard-user-id'], headers['x-dashboard-session-version'], headers['x-dashboard-token']], ['7', '3', TOKEN]);
  for (const name of ['x-dashboard-user-role', 'x-dashboard-user-name', 'authorization', 'cookie']) assert.equal(headers[name], undefined, name);
});

test('session/* and anything not listed never reach the backend', async () => {
  for (const path of ['session/password', 'session/google', 'Session/Google', 'session%2Fgoogle', 'me/../session/google', 'team/../session/password', 'session', '', 'nothing']) {
    for (const method of ['GET', 'POST'] as const) {
      const response = await proxied(method, path);
      assert.equal(response.status, 404, `${method} ${path}`);
    }
  }
  assert.equal(calls.length, 0);
});

test('without a valid session nothing is forwarded', async () => {
  const good = await createSessionCookieValue({ method: 'google', staffId: 7, sessionVersion: 3 });
  const password = await createSessionCookieValue({ method: 'password', staffId: 7, sessionVersion: 3 }, 'desk');
  process.env.DASHBOARD_PASSWORD_LOGIN_ENABLED = 'false';
  for (const cookie of ['', 'made.up', `x${good}`, `${good}x`, password]) {
    assert.equal((await proxied('GET', 'snapshot', {}, cookie)).status, 401);
  }
  process.env.DASHBOARD_SESSION_SECRET = '';
  assert.equal((await proxied('GET', 'snapshot', {}, good)).status, 401);
  assert.equal(calls.length, 0);
});
