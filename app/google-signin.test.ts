import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { startFakeGoogle } from '../scripts/fake-google.mjs';
import { finishGoogleSignIn, googleConfig, GoogleSignInError, startGoogleSignIn } from './google-signin.ts';

const CLIENT = { clientId: 'test-client', clientSecret: 'test-client-secret' };
const PERSON = { sub: 'g-1', email: 'desk@clinic.example', hd: 'clinic.example' };
let fake: Awaited<ReturnType<typeof startFakeGoogle>>;

before(async () => { fake = await startFakeGoogle(CLIENT); });
after(() => fake.close());
beforeEach(() => {
  process.env.DASHBOARD_SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
  process.env.GOOGLE_CLIENT_ID = CLIENT.clientId;
  process.env.GOOGLE_CLIENT_SECRET = CLIENT.clientSecret;
  process.env.GOOGLE_REDIRECT_BASE_URL = 'https://dashboard.example.test';
  process.env.GOOGLE_OIDC_ISSUER = fake.issuer;
});

async function attempt(answer: object) {
  fake.answer = answer;
  const { url, cookie } = await startGoogleSignIn(googleConfig()!);
  const response = await fetch(url, { redirect: 'manual' });
  const back = new URL(response.headers.get('location')!);
  return { url: new URL(url), back, cookie };
}
const finish = (query: URLSearchParams, cookie?: string) => finishGoogleSignIn(googleConfig()!, query, cookie);
const refused = (code: string) => (error: unknown) => error instanceof GoogleSignInError && error.code === code;

test('hidden unless id, secret and a safe address are all set', () => {
  assert.equal(googleConfig()?.base, 'https://dashboard.example.test');
  for (const [name, bad] of [['GOOGLE_CLIENT_ID', ''], ['GOOGLE_CLIENT_SECRET', ' '], ['GOOGLE_REDIRECT_BASE_URL', ''],
    ['GOOGLE_REDIRECT_BASE_URL', 'http://dashboard.example.test'], ['GOOGLE_REDIRECT_BASE_URL', 'not an address'], ['GOOGLE_OIDC_ISSUER', 'http://accounts.example.test']]) {
    const kept = process.env[name];
    process.env[name] = bad;
    assert.equal(googleConfig(), null, `${name}=${bad}`);
    process.env[name] = kept;
  }
});

test('a good answer proves the account; the request carries state, nonce and PKCE', async () => {
  const { url, back, cookie } = await attempt(PERSON);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://dashboard.example.test/api/auth/google/callback');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(url.searchParams.get('nonce') && url.searchParams.get('state') && url.searchParams.get('code_challenge'));
  assert.deepEqual(await finish(back.searchParams, cookie),
    { sub: 'g-1', email: 'desk@clinic.example', email_verified: true, hosted_domain: 'clinic.example' });
});

test('an unverified address and a missing company domain are passed on as what they are', async () => {
  const one = await attempt({ sub: 'g-2', email: 'a@example.test', email_verified: 'true' });
  assert.deepEqual(await finish(one.back.searchParams, one.cookie),
    { sub: 'g-2', email: 'a@example.test', email_verified: false, hosted_domain: null });
});

test('refuses tokens that are not for us or not from Google', async () => {
  const bad: Record<string, object> = {
    signature: { wrongKey: true }, unsigned: { unsigned: true }, audience: { aud: 'someone-else' }, party: { azp: 'someone-else' },
    'two audiences without azp': { aud: [CLIENT.clientId, 'someone-else'], azp: undefined },
    nonce: { nonce: 'other' }, 'no nonce': { nonce: undefined }, issuer: { iss: 'https://accounts.example.test' }, expired: { exp: -7200 },
    'no email': { email: undefined }, 'no sub': { sub: undefined },
  };
  for (const [name, change] of Object.entries(bad)) {
    const { back, cookie } = await attempt({ ...PERSON, ...change });
    await assert.rejects(finish(back.searchParams, cookie), refused('google_failed'), name);
  }
});

test('refuses a wrong state, another browser, an old attempt and a used answer', async () => {
  const { back, cookie } = await attempt(PERSON);
  const wrong = new URLSearchParams(back.searchParams);
  wrong.set('state', 'x');
  await assert.rejects(finish(wrong, cookie), refused('google_expired'));
  await assert.rejects(finish(back.searchParams, undefined), refused('google_expired'));
  const other = await attempt(PERSON);
  await assert.rejects(finish(back.searchParams, other.cookie), refused('google_expired'));

  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60_000;
  try { await assert.rejects(finish(back.searchParams, cookie), refused('google_expired')); } finally { Date.now = realNow; }

  await finish(back.searchParams, cookie);
  await assert.rejects(finish(back.searchParams, cookie), refused('google_failed'));
});

test('cancelling at Google is its own message', async () => {
  const { back, cookie } = await attempt(PERSON);
  const state = back.searchParams.get('state')!;
  await assert.rejects(finish(new URLSearchParams({ error: 'access_denied', state }), cookie), refused('google_cancelled'));
  await assert.rejects(finish(new URLSearchParams({ error: 'server_error', state }), cookie), refused('google_failed'));
});
