import { redirect } from 'next/navigation';
import { DashboardShell } from '../dashboard-shell';
import { DashboardUnavailable } from '../dashboard-unavailable';
import { getSession } from '../session';
import { loadViewer } from '../staff-backend';

export const dynamic = 'force-dynamic';

export default async function DashboardRoute() {
  const viewer = await loadViewer(await getSession());
  if (!viewer) redirect('/login');
  if (viewer === 'unavailable') return <DashboardUnavailable />;

  return <DashboardShell user={viewer} />;
}
