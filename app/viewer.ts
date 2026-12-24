// The signed-in person as the backend describes them (`GET /me`, and `viewer` in the snapshot), plus the
// small rules the pages need. Safe for the browser; the backend decides every permission.

export type Office = { id: number; name: string };
export type Viewer = {
  staff_id: number;
  user_id: string;
  name: string;
  role: 'super_admin' | 'employee';
  all_offices: boolean;
  offices: Office[];
  all_services: boolean;
  services: Office[];
};

export const ROLE_LABELS: Record<Viewer['role'], string> = { super_admin: 'Admin', employee: 'Staff' };

/** Changes when what this person may see changes: the page then starts again from the backend. */
export function accessKey(viewer: Viewer): string {
  const ids = (items: Office[]) => items.map((item) => item.id).sort((a, b) => a - b);
  return JSON.stringify([viewer.staff_id, viewer.role, viewer.all_offices, ids(viewer.offices), viewer.all_services, ids(viewer.services)]);
}

/** The location picker's choices. 'All Locations' stays the value for "no filter"; for a person with
 *  some offices it reads as what it is: their offices, or their one office. */
export function locationOptions(viewer: Viewer, locations: string[]): { value: string; label: string }[] {
  if (!viewer.all_offices && viewer.offices.length === 1) return [{ value: 'All Locations', label: viewer.offices[0].name }];
  return [{ value: 'All Locations', label: viewer.all_offices ? 'All Locations' : 'All my offices' },
    ...locations.map((location) => ({ value: location, label: location }))];
}

/** Browser storage belongs to one person: two people sharing a computer never read each other's. */
export function userKey(key: string, userId: string): string {
  return `${key}:${userId}`;
}

// Written before staff logins, shared by everyone on the computer, and may name patients.
const SHARED_KEYS = ['rpt-location', 'rpt-assistant-chats', 'rpt-sms-agent-test-chats-v1'];
type KeyStore = Pick<Storage, 'removeItem'>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export function dropSharedStorage(local: KeyStore, session: KeyStore) {
  for (const key of SHARED_KEYS) local.removeItem(key);
  session.removeItem('rpt-leads-list');
}

/** On every page load, before anything reads storage: chats kept under other offices, services or another
 *  role may name patients this person no longer sees, so they go, also after a change made while away. */
export function dropOldAccess(local: Store, session: KeyStore, viewer: Viewer) {
  const key = userKey('rpt-access', viewer.user_id);
  if (local.getItem(key) === accessKey(viewer)) return;
  local.removeItem(userKey('rpt-assistant-chats', viewer.user_id));
  local.removeItem(userKey('rpt-sms-agent-test-chats-v1', viewer.user_id));
  session.removeItem(userKey('rpt-leads-list', viewer.user_id));
  local.setItem(key, accessKey(viewer));
}

/** Before a page that still holds the old access reloads: it may have saved a chat after another tab
 *  cleaned up, so the next load cleans again. */
export function forgetAccess(local: KeyStore, userId: string) {
  local.removeItem(userKey('rpt-access', userId));
}
