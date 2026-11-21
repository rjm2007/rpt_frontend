import assert from 'node:assert/strict';
import test from 'node:test';
import { DashboardTimeoutError, GET_TIMEOUT_MS, LONG_TIMEOUT_MS, WRITE_TIMEOUT_MS, dashboardFetch, requestTimeoutMs } from './dashboard-client.ts';

test('dashboard requests preserve errors and redirect expired sessions without retrying writes', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  let redirects = 0;
  let requests = 0;
  globalThis.window = { location: { assign: (url: string) => { assert.equal(url, '/login'); redirects += 1; } } } as unknown as Window & typeof globalThis;
  try {
    for (const status of [200, 403, 503, 401]) {
      globalThis.fetch = async (_url, options) => {
        requests += 1;
        assert.equal(options?.cache, 'no-store');
        assert.equal(options?.method, 'POST');
        return new Response(null, { status });
      };
      if (status === 401) await assert.rejects(dashboardFetch('/api/dashboard/leads', { method: 'POST' }), /session has expired/);
      else assert.equal((await dashboardFetch('/api/dashboard/leads', { method: 'POST' })).status, status);
    }
    assert.equal(requests, 4);
    assert.equal(redirects, 1);
    globalThis.fetch = async () => { throw new TypeError('Network unavailable'); };
    await assert.rejects(dashboardFetch('/api/dashboard/snapshot'), /Network unavailable/);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
  }
});

// A fetch that never answers until its signal aborts (a reply lost on a flaky connection).
function hangingFetch(calls: string[]) {
  return (async (url: string, options?: RequestInit) => {
    calls.push(`${options?.method ?? 'GET'} ${url}`);
    return new Promise<Response>((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(options.signal?.reason ?? new DOMException('aborted', 'AbortError')));
    });
  }) as typeof fetch;
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('time limits: 20 s GETs, 35 s writes, 90 s for the assistant and SMS agent model runs', () => {
  assert.equal(requestTimeoutMs('/api/dashboard/snapshot', 'GET'), GET_TIMEOUT_MS);
  assert.equal(requestTimeoutMs('/api/dashboard/leads/abc-1/stage', 'POST'), WRITE_TIMEOUT_MS);
  assert.equal(requestTimeoutMs('/api/dashboard/assistant/stream', 'POST'), LONG_TIMEOUT_MS);
  assert.equal(requestTimeoutMs('/api/dashboard/sms-agent-test/reply', 'POST'), LONG_TIMEOUT_MS);
  assert.equal(requestTimeoutMs('/api/dashboard/sms-agent-test/live/leads/0f3a-9b/texts', 'POST'), LONG_TIMEOUT_MS);
  assert.equal(requestTimeoutMs('/api/dashboard/sms-agent-test/live/leads/0f3a-9b/chat', 'GET'), GET_TIMEOUT_MS);
  assert.deepEqual([GET_TIMEOUT_MS, WRITE_TIMEOUT_MS, LONG_TIMEOUT_MS], [20_000, 35_000, 90_000]);
});

test('a GET that times out is retried once, then fails as a timeout (not an AbortError)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = hangingFetch(calls);
  try {
    const result = dashboardFetch('/api/dashboard/snapshot').then(() => null, (error: Error) => error);
    await flush();
    t.mock.timers.tick(GET_TIMEOUT_MS);
    await flush();
    assert.equal(calls.length, 2);
    t.mock.timers.tick(GET_TIMEOUT_MS);
    const error = await result;
    assert.ok(error instanceof DashboardTimeoutError);
    assert.notEqual(error.name, 'AbortError');
    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a GET that times out once and then answers succeeds; GET network errors retry once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const hang = hangingFetch(calls);
  globalThis.fetch = (async (url: string, options?: RequestInit) => calls.length ? (calls.push('GET'), new Response('{"ok":1}')) : hang(url, options)) as typeof fetch;
  try {
    const result = dashboardFetch('/api/dashboard/lead-board');
    await flush();
    t.mock.timers.tick(GET_TIMEOUT_MS);
    assert.deepEqual(await (await result).json(), { ok: 1 });
    assert.equal(calls.length, 2);
    let requests = 0;
    globalThis.fetch = async () => { requests += 1; throw new TypeError('Network unavailable'); };
    await assert.rejects(dashboardFetch('/api/dashboard/snapshot'), TypeError);
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('writes, HTTP errors and caller aborts are never retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = hangingFetch(calls);
  try {
    const write = dashboardFetch('/api/dashboard/leads/abc/stage', { method: 'POST' }).then(() => null, (error: Error) => error);
    await flush();
    t.mock.timers.tick(GET_TIMEOUT_MS);
    await flush();
    assert.equal(calls.length, 1, 'a write keeps waiting past the GET limit');
    t.mock.timers.tick(WRITE_TIMEOUT_MS - GET_TIMEOUT_MS);
    assert.ok(await write instanceof DashboardTimeoutError);
    assert.equal(calls.length, 1);

    calls.length = 0;
    const controller = new AbortController();
    const aborted = dashboardFetch('/api/dashboard/snapshot', { signal: controller.signal }).then(() => null, (error: Error) => error);
    await flush();
    controller.abort();
    const error = await aborted;
    assert.equal(error?.name, 'AbortError');
    assert.equal(calls.length, 1);

    let requests = 0;
    globalThis.fetch = async () => { requests += 1; return new Response('busy', { status: 503 }); };
    assert.equal((await dashboardFetch('/api/dashboard/snapshot')).status, 503);
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('the assistant stream passes through unbuffered', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: delta\n\n')); c.close(); } }));
  try {
    const response = await dashboardFetch('/api/dashboard/assistant/stream', { method: 'POST' });
    assert.equal(await response.text(), 'event: delta\n\n');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
