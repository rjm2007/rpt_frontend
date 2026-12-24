// Plain words for every refused sign-in. The page shows only these: text from the address bar is never shown.
const MESSAGES: Record<string, string> = {
  not_on_team: 'This account is not on the team list. Ask an admin to add you on the Team page.',
  inactive: 'Your access is switched off. Ask an admin to switch it back on.',
  unverified: 'Google has not verified this email address. Verify it with Google, then try again.',
  wrong_domain: 'Sign in with the Google account your company gave you for this address.',
  other_google_account: 'This email is linked to a different Google account. Ask an admin to reset your Google link.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_expired: 'This sign-in took too long or was already used. Please try again.',
  google_failed: 'Google could not confirm this sign-in. Please try again.',
  google_unavailable: 'Google sign-in is not available right now. Please try again in a few minutes.',
};

export function signInMessage(code: string | undefined): string {
  return (code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : '');
}
