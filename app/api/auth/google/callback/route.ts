import { NextRequest, NextResponse } from 'next/server';
import { finishGoogleSignIn, GOOGLE_START_PATH, GOOGLE_TX_COOKIE, googleConfig, GoogleSignInError } from '../../../../google-signin';
import { cookieOptions, createSessionCookieValue, SESSION_COOKIE, SESSION_MAX_AGE } from '../../../../session';
import { SignInRefused, signInWithGoogle } from '../../../../staff-backend';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const config = googleConfig();
  if (!config) return NextResponse.json({ detail: 'Google sign-in is not configured' }, { status: 404 });
  let response: NextResponse;
  try {
    const identity = await finishGoogleSignIn(config, request.nextUrl.searchParams, request.cookies.get(GOOGLE_TX_COOKIE)?.value);
    const session = await signInWithGoogle(identity);
    // Always the home page of our own address: nothing in the request picks where the browser goes.
    response = NextResponse.redirect(`${config.base}/`, 303);
    response.cookies.set({ name: SESSION_COOKIE, value: await createSessionCookieValue(session), ...cookieOptions(SESSION_MAX_AGE) });
  } catch (error) {
    const code = error instanceof GoogleSignInError || error instanceof SignInRefused ? error.code : 'google_unavailable';
    // The reason only: no address, account id or token enters the logs.
    console.warn(`[google sign-in] refused: ${code}`);
    response = NextResponse.redirect(`${config.base}/login?error=${encodeURIComponent(code)}`, 303);
  }
  // One answer per attempt: a repeated callback finds no cookie and is refused.
  response.cookies.set({ name: GOOGLE_TX_COOKIE, value: '', ...cookieOptions(0, GOOGLE_START_PATH) });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
