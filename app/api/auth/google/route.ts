import { NextResponse } from 'next/server';
import { GOOGLE_START_PATH, GOOGLE_TX_COOKIE, GOOGLE_TX_MAX_AGE, googleConfig, startGoogleSignIn } from '../../../google-signin';
import { cookieOptions } from '../../../session';

export const dynamic = 'force-dynamic';

export async function GET() {
  const config = googleConfig();
  if (!config) return NextResponse.json({ detail: 'Google sign-in is not configured' }, { status: 404 });
  try {
    const { url, cookie } = await startGoogleSignIn(config);
    const response = NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set({ name: GOOGLE_TX_COOKIE, value: cookie, ...cookieOptions(GOOGLE_TX_MAX_AGE, GOOGLE_START_PATH) });
    return response;
  } catch {
    console.warn('[google sign-in] could not start');
    return NextResponse.redirect(`${config.base}/login?error=google_unavailable`, 302);
  }
}
