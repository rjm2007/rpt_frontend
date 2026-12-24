import { NextRequest, NextResponse } from 'next/server';
import { readSessionCookieValue, SESSION_COOKIE } from '../../../session';
import { sessionHeaders } from '../../../staff-backend';
import { backendOrigin } from '../../../dashboard-origin';

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);
// Every backend route the browser may reach, listed explicitly. A path missing
// from here is rejected with "dashboard path not allowed", so this must be
// updated whenever a new dashboard endpoint is added. Never add session/*: those
// two turn a login into a person and belong to the login routes only.
const ALLOWED_PATH = /^(snapshot|me|team(?:\/\d+(?:\/reset-google)?)?|clinics|lead-list|lead-board|stride-patients\/\d+|blocked-numbers(?:\/unblock)?|keap-sync|stride-sync|appointment-calendar|appointment-slots|appointment-approvals|appointments|leads(?:\/[0-9a-f-]+(?:\/(?:cadence|contact-rules|stage|sms|outreach-events\/\d+))?)?|review\/[0-9a-f-]+(?:\/resolve)?|cadence-versions(?:\/\d+(?:\/(?:activate|name|permanent))?)?|cadence-steps\/\d+|message-templates(?:\/\d+)?|assistant(?:\/stream)?|sms-agent-test\/(?:reply|options|live\/leads(?:\/[0-9a-f-]+\/(?:texts|chat))?))$/i;

async function proxy(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  if (!ALLOWED_METHODS.has(request.method)) {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }

  // A valid signed session is required in every environment. The old build
  // allowed an unauthenticated local preview here; that is deliberately gone,
  // because this route reaches real patient data whatever NODE_ENV says.
  const session = await readSessionCookieValue(request.cookies.get(SESSION_COOKIE)?.value).catch(() => null);
  if (!session) {
    return NextResponse.json({ detail: 'authentication required' }, { status: 401 });
  }

  const { path = [] } = await context.params;
  const relativePath = path.join('/');
  if (!ALLOWED_PATH.test(relativePath)) {
    return NextResponse.json({ detail: 'dashboard path not allowed' }, { status: 404 });
  }
  if ((relativePath === 'blocked-numbers' && request.method !== 'GET')
      || (relativePath === 'blocked-numbers/unblock' && request.method !== 'POST')) {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  // The review preview is read-only; choices go to review/{id}/resolve (POST only).
  if ((/^review\/[0-9a-f-]+$/i.test(relativePath) && request.method !== 'GET')
      || (/^review\/[0-9a-f-]+\/resolve$/i.test(relativePath) && request.method !== 'POST')) {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  // The paged Leads list / board, the Stride patient view and the clinic directory are read-only.
  if (/^(me|clinics|lead-list|lead-board|stride-patients\/\d+)$/.test(relativePath) && request.method !== 'GET') {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  if ((relativePath === 'team' && !['GET', 'POST'].includes(request.method))
      || (/^team\/\d+$/i.test(relativePath) && request.method !== 'PATCH')
      || (/^team\/\d+\/reset-google$/i.test(relativePath) && request.method !== 'POST')) {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  // SMS agent test chat: the sandbox writes nothing; options is read-only, reply is POST only.
  if ((/^sms-agent-test\/options$/i.test(relativePath) && request.method !== 'GET')
      || (/^sms-agent-test\/reply$/i.test(relativePath) && request.method !== 'POST')
      // Live test lead: the lead list and its chat are read-only; a typed text is POST only.
      || (/^sms-agent-test\/live\/leads(?:\/[0-9a-f-]+\/chat)?$/i.test(relativePath) && request.method !== 'GET')
      || (/^sms-agent-test\/live\/leads\/[0-9a-f-]+\/texts$/i.test(relativePath) && request.method !== 'POST')) {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  if ((relativePath === 'keap-sync' || relativePath === 'stride-sync') && request.method !== 'GET') {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  if (relativePath === 'leads' && request.method !== 'POST') {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }
  if (/^leads\/[0-9a-f-]+$/i.test(relativePath) && !['GET', 'DELETE'].includes(request.method)) {
    return NextResponse.json({ detail: 'method not allowed' }, { status: 405 });
  }

  const token = process.env.DASHBOARD_API_TOKEN;
  if (!process.env.DASHBOARD_API_ORIGIN || !token) {
    return NextResponse.json({ detail: 'dashboard API is not configured' }, { status: 503 });
  }
  // HTTPS, or http://api:8000 inside the demo server's Docker network (see dashboard-origin.ts).
  const origin = backendOrigin(process.env.DASHBOARD_API_ORIGIN, process.env.NODE_ENV);
  if (!origin) {
    return NextResponse.json({ detail: 'dashboard API must use HTTPS' }, { status: 503 });
  }

  const length = Number(request.headers.get('content-length') ?? 0);
  // The assistant carries up to 20k characters of conversation and a test chat up to 40k (60 texts);
  // the backend caps both there too, so this only stops oversized bodies early.
  const maxBody = relativePath.startsWith('assistant') ? 64_000
    : /^sms-agent-test\//i.test(relativePath) ? 128_000 : 20_000;
  if (length > maxBody) {
    return NextResponse.json({ detail: 'request too large' }, { status: 413 });
  }

  const requestBody = request.method === 'GET' ? undefined : await request.text();
  let response: Response;
  try {
    response = await fetch(`${origin}/api/v1/dashboard/${relativePath}${request.nextUrl.search}`, {
      method: request.method,
      cache: 'no-store',
      // The SMS agent's model run can take up to SMS_AGENT_TIMEOUT_SECONDS (20 s default, 120 s max).
      signal: AbortSignal.timeout(relativePath.startsWith('assistant') || /^sms-agent-test\//i.test(relativePath) ? 90_000 : relativePath === 'appointments' ? 35_000 : 20_000),
      headers: {
        'Content-Type': 'application/json',
        'X-Dashboard-Token': token,
        // Only who it is: the backend reads the role, offices and services from its own staff list.
        ...sessionHeaders(session),
        'X-Trace-ID': crypto.randomUUID(),
      },
      body: requestBody,
    });
  } catch {
    // No upstream URL, headers, patient payload, or raw exception enters logs.
    console.warn('[dashboard proxy] backend connection unavailable');
    return NextResponse.json({ detail: 'The dashboard service is unavailable. Please try again.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  return new NextResponse(response.body, {
    status: response.status,
    headers: {
      'Content-Type': response.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;
