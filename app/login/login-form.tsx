'use client';

import { FormEvent, useState } from 'react';

type Props = {
  googleUrl: string | null;
  passwordEnabled: boolean;
  passwordConfigured: boolean;
  configured: boolean;
  problem: string;
};

export function LoginForm({ googleUrl, passwordEnabled, passwordConfigured, configured, problem }: Props) {
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(problem);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_id: employeeId, password }),
      });
      if (!response.ok) {
        const refused = response.status === 403 ? (await response.json().catch(() => ({})) as { detail?: string }).detail : undefined;
        throw new Error(refused ?? (response.status === 401 ? 'The login ID or password is incorrect.' : 'Sign-in is temporarily unavailable. Please try again.'));
      }
      // A full page load: nothing the last person had open in this tab stays in memory.
      window.location.replace('/');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sign-in failed.');
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={submit}>
        <h1>Outreach Operations CRM</h1>
        <p className="login-hint">Staff sign-in required.</p>

        {!configured && (
          <p className="login-error" role="alert">
            Sign-in is unavailable. Please contact your administrator.
          </p>
        )}

        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}

        {googleUrl && (
          <a className={`${passwordEnabled ? 'secondary' : 'primary'} full login-google`} href={googleUrl}>
            <GoogleMark />Sign in with Google
          </a>
        )}
        {googleUrl && passwordEnabled && <p className="login-or"><span>or</span></p>}

        {passwordEnabled && <><label className="field-label">
          Employee ID or email
          <input
            value={employeeId}
            onChange={(event) => setEmployeeId(event.target.value.toLowerCase())}
            autoComplete="username"
            maxLength={254}
            required
          />
        </label>

        <label className="field-label">
          Staff password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </label>

        <button className="primary full" type="submit" disabled={busy || !passwordConfigured}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button></>}
      </form>
    </main>
  );
}

function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>;
}
