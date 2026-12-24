import { NextRequest, NextResponse } from 'next/server';
import { signInMessage } from '../../../login/messages';
import {
  cookieOptions,
  createSessionCookieValue,
  isPasswordLoginEnabled,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  verifyDashboardCredentials,
} from '../../../session';
import { SignInRefused, signInWithPassword } from '../../../staff-backend';

export async function POST(request: NextRequest) {
  if (!isPasswordLoginEnabled()) {
    return NextResponse.json({ detail: 'Password sign-in is switched off. Use Google.' }, { status: 403 });
  }
  let body: { employee_id?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ detail: 'invalid request' }, { status: 400 });
  }

  if (typeof body?.employee_id !== 'string' || typeof body.password !== 'string') {
    return NextResponse.json({ detail: 'employee ID and password are required' }, { status: 400 });
  }
  const employeeId = body.employee_id.trim().toLowerCase();
  const password = body.password;
  if (!employeeId || !password) {
    return NextResponse.json({ detail: 'employee ID and password are required' }, { status: 400 });
  }

  try {
    const loginId = await verifyDashboardCredentials(employeeId, password);
    if (!loginId) return NextResponse.json({ detail: 'invalid employee ID or password' }, { status: 401 });
    const session = await signInWithPassword(loginId);
    const response = NextResponse.json({ ok: true });
    response.cookies.set({
      name: SESSION_COOKIE,
      value: await createSessionCookieValue(session, loginId),
      ...cookieOptions(SESSION_MAX_AGE),
    });
    return response;
  } catch (error) {
    if (error instanceof SignInRefused) {
      return NextResponse.json({ detail: signInMessage(error.code) }, { status: 403 });
    }
    return NextResponse.json({ detail: 'sign-in is not available' }, { status: 503 });
  }
}
