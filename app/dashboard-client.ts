// Time limits. A reply lost on a flaky connection used to leave the page on its skeleton forever.
export const GET_TIMEOUT_MS = 20_000;
export const WRITE_TIMEOUT_MS = 35_000;
// The proxy gives the assistant and the SMS agent's model runs 90 s (api/dashboard route.ts): match it.
export const LONG_TIMEOUT_MS = 90_000;
const LONG_PATH = /^\/api\/dashboard\/(?:assistant\/stream|sms-agent-test\/(?:reply|live\/leads\/[0-9a-f-]+\/texts))$/i;
// Only the assistant streams its answer; every other body is read here, inside the time limit.
const STREAM_PATH = /^\/api\/dashboard\/assistant\/stream$/i;
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

// Not an AbortError on purpose: callers ignore AbortError (a deliberate cancel), but a timeout must
// show as an error or the offline state.
export class DashboardTimeoutError extends Error {
  constructor() {
    // Plain words the screens show as is (clientErrorMessage hides text with "server" or "connection").
    super('The dashboard did not get an answer in time. Check your internet and try again.');
    this.name = 'DashboardTimeoutError';
  }
}

export function requestTimeoutMs(url: string, method: string): number {
  const path = url.split(/[?#]/)[0];
  if (LONG_PATH.test(path)) return LONG_TIMEOUT_MS;
  return method === 'GET' || method === 'HEAD' ? GET_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

// One request under its own deadline, combined with the caller's signal.
async function fetchOnce(url: string, options: RequestInit, timeoutMs: number, stream: boolean): Promise<Response> {
  const caller = options.signal ?? undefined;
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort(caller?.reason);
  if (caller?.aborted) onAbort();
  else caller?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const done = () => { clearTimeout(timer); caller?.removeEventListener('abort', onAbort); };
  const failure = (error: unknown) => timedOut && !caller?.aborted ? new DashboardTimeoutError() : error;
  try {
    const response = await fetch(url, { cache: 'no-store', ...options, signal: controller.signal });
    const init = { status: response.status, statusText: response.statusText, headers: response.headers };
    if (stream && response.ok && response.body) {
      // The stream stays under the deadline too; a timeout mid-answer surfaces as DashboardTimeoutError.
      const reader = response.body.getReader();
      return new Response(new ReadableStream<Uint8Array>({
        async pull(sink) {
          try {
            const { value, done: end } = await reader.read();
            if (end) { done(); sink.close(); } else sink.enqueue(value);
          } catch (error) { done(); sink.error(failure(error)); }
        },
        cancel(reason) { done(); return reader.cancel(reason); },
      }), init);
    }
    // Read the body here, so a reply cut off half-way hits the same deadline.
    const body = NULL_BODY_STATUS.has(response.status) ? null : await response.arrayBuffer();
    done();
    return new Response(body, init);
  } catch (error) {
    done();
    throw failure(error);
  }
}

// Every dashboard request uses the same expired-session behavior, including editors.
// GETs are retried once after a timeout or network error; writes never (they may have landed),
// and neither is a deliberate abort or any HTTP status.
export async function dashboardFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const method = (options.method ?? 'GET').toUpperCase();
  const timeoutMs = requestTimeoutMs(url, method);
  const stream = STREAM_PATH.test(url.split(/[?#]/)[0]);
  let response: Response;
  try {
    response = await fetchOnce(url, options, timeoutMs, stream);
  } catch (error) {
    const retry = method === 'GET' && !options.signal?.aborted
      && (error instanceof DashboardTimeoutError || error instanceof TypeError);
    if (!retry) throw error;
    response = await fetchOnce(url, options, timeoutMs, stream);
  }
  if (response.status === 401) {
    window.location.assign('/login');
    throw new Error('Your session has expired. Sign in again.');
  }
  return response;
}

export class DashboardHttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`dashboard request failed (${status})`);
    this.status = status;
  }
}

// A plain GET through the proxy (the review pop-up's preview: never cached, it depends on the clock).
export async function dashboardGet<T>(url: string): Promise<T> {
  const response = await dashboardFetch(url);
  if (!response.ok) throw new DashboardHttpError(response.status);
  return response.json() as Promise<T>;
}
