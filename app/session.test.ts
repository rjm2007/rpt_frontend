import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSessionCookieValue,
  isPasswordLoginConfigured,
  readSessionCookieValue,
  seal,
  unseal,
  verifyDashboardCredentials,
} from './session.ts';

const SECRET = 'test-session-secret-with-at-least-32-characters';
const USERS = [
  { id: 'admin', email: 'admin@example.test', name: 'Practice Administrator', password: 'admin-password-123', role: 'super_admin' },
  { id: 'sarah', email: 'sarah@example.test', name: 'Sarah Johnson', password: 'sarah-password-123', role: 'employee' },
];

function configure(users: unknown = USERS) {
  process.env.DASHBOARD_SESSION_SECRET = SECRET;
  process.env.DASHBOARD_USERS_JSON = JSON.stringify(users);
  delete process.env.DASHBOARD_PASSWORD_LOGIN_ENABLED;
}
const SARAH = { method: 'password', staffId: 7, sessionVersion: 2 } as const;
const LINKED = { method: 'google', staffId: 8, sessionVersion: 1 } as const;

test('checks credentials and answers only with the login id', async () => {
  configure();
  assert.equal(isPasswordLoginConfigured(), true);
  assert.equal(await verifyDashboardCredentials('ADMIN', 'admin-password-123'), 'admin');
  assert.equal(await verifyDashboardCredentials('sarah', 'sarah-password-123'), 'sarah');
  assert.equal(await verifyDashboardCredentials(' ADMIN@EXAMPLE.TEST ', 'admin-password-123'), 'admin');
  assert.equal(await verifyDashboardCredentials('sarah@example.test', 'sarah-password-123'), 'sarah');
  assert.equal(await verifyDashboardCredentials('sarah@example.test', 'admin-password-123'), null);
  assert.equal(await verifyDashboardCredentials('missing@example.test', 'sarah-password-123'), null);
  assert.equal(await verifyDashboardCredentials('sarah', 'wrong-password'), null);
  assert.equal(await verifyDashboardCredentials('missing', 'sarah-password-123'), null);
});

test('fails closed for invalid user configuration', () => {
  const invalid = [
    [],
    [{ ...USERS[1] }],
    [USERS[0], { ...USERS[0] }],
    [USERS[0], { ...USERS[1], id: 'Invalid ID' }],
    [USERS[0], { ...USERS[1], name: ' ' }],
    [USERS[0], { ...USERS[1], password: 'short' }],
    [USERS[0], { ...USERS[1], role: 'owner' }],
    [USERS[0], { ...USERS[1], role: 'super_admin' }],
    [USERS[0], { ...USERS[1], email: ' ' }],
    [USERS[0], { ...USERS[1], email: 'two words' }],
    [USERS[0], { ...USERS[1], email: 42 }],
    [USERS[0], { ...USERS[1], email: 'ADMIN@EXAMPLE.TEST' }],
  ];
  for (const users of invalid) {
    configure(users);
    assert.equal(isPasswordLoginConfigured(), false);
  }
});

test('rejects tampered, expired, changed-password, and removed-user sessions', async () => {
  configure();
  const originalNow = Date.now;
  Date.now = () => 1_000_000;
  try {
    const session = await createSessionCookieValue(SARAH, 'sarah');
    assert.deepEqual(await readSessionCookieValue(session), SARAH);
    const last = session.at(-1);
    assert.equal(await readSessionCookieValue(`${session.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`), null);

    configure([USERS[0], { ...USERS[1], password: 'new-sarah-password-123' }]);
    assert.equal(await readSessionCookieValue(session), null);

    configure([USERS[0]]);
    assert.equal(await readSessionCookieValue(session), null);

    configure();
    Date.now = () => 1_000_000 + (12 * 60 * 60 + 1) * 1000;
    assert.equal(await readSessionCookieValue(session), null);
  } finally {
    Date.now = originalNow;
  }
});

test('switching password login off ends password sessions at once and leaves Google ones', async () => {
  configure();
  const password = await createSessionCookieValue(SARAH, 'sarah');
  const google = await createSessionCookieValue(LINKED);
  for (const off of ['false', 'FALSE', '0', 'off', 'flase']) {
    process.env.DASHBOARD_PASSWORD_LOGIN_ENABLED = off;
    assert.equal(await readSessionCookieValue(password), null, off);
    assert.equal(await verifyDashboardCredentials('sarah', 'sarah-password-123'), null, off);
    assert.equal(isPasswordLoginConfigured(), false, off);
    assert.deepEqual(await readSessionCookieValue(google), LINKED, off);
  }
  // Google sessions need no password users at all.
  delete process.env.DASHBOARD_USERS_JSON;
  assert.deepEqual(await readSessionCookieValue(google), LINKED);
});

test('refuses cookies from before staff logins and values sealed for another use', async () => {
  configure();
  for (const payload of [{ id: 'admin', version: 'x' }, { m: 'google' }, { m: 'google', sid: '8', sv: 1 }, { m: 'other', sid: 8, sv: 1 }]) {
    assert.equal(await readSessionCookieValue(await seal('session', payload, 60)), null);
  }
  const other = await seal('google', { m: 'google', sid: 8, sv: 1 }, 60);
  assert.equal(await readSessionCookieValue(other), null);
  assert.equal(await unseal('session', other), null);
  assert.equal((await unseal<{ sid: number }>('google', other))?.sid, 8);
  process.env.DASHBOARD_SESSION_SECRET = 'another-session-secret-with-32-characters';
  assert.equal(await unseal('google', other), null);
});
