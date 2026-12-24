'use client';

// The backend did not answer, so we cannot know who may see what: show nothing but a way to try again.
export function DashboardUnavailable() {
  return (
    <main className="login-page">
      <div className="login-card">
        <h1>Dashboard unavailable</h1>
        <p className="login-hint">The dashboard is not answering right now. Please try again in a minute.</p>
        <button className="primary full" type="button" onClick={() => window.location.reload()}>Try again</button>
      </div>
    </main>
  );
}
