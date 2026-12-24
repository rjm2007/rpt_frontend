import { redirect } from 'next/navigation';
import { GOOGLE_START_PATH, googleConfig } from '../google-signin';
import { getSession, isPasswordLoginConfigured, isPasswordLoginEnabled } from '../session';
import { loadViewer } from '../staff-backend';
import { LoginForm } from './login-form';
import { signInMessage } from './messages';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  // Asks the backend, not only the cookie: a person switched off must land here, not bounce to the dashboard.
  const viewer = await loadViewer(await getSession());
  if (viewer && viewer !== 'unavailable') redirect('/');
  const { error } = await searchParams;
  const google = googleConfig();
  return (
    <LoginForm
      // The full address: Google's answer comes back to this host, so the attempt must start on it too.
      googleUrl={google ? google.base + GOOGLE_START_PATH : null}
      passwordEnabled={isPasswordLoginEnabled()}
      configured={isPasswordLoginConfigured() || google !== null}
      passwordConfigured={isPasswordLoginConfigured()}
      problem={signInMessage(typeof error === 'string' ? error : undefined)}
    />
  );
}
