// Team page rules (Administration -> Team). The backend checks every one of them again.
import type { Office, Viewer } from './viewer';

export type Person = {
  id: number;
  name: string;
  email: string | null;
  role: Viewer['role'];
  all_offices: boolean;
  office_ids: number[];
  all_services: boolean;
  service_ids: number[];
  is_active: boolean;
  google_linked: boolean;
  password_login: boolean;
  last_login_at: string | null;
  is_you: boolean;
};
/** An office or service. A closed one is listed only while somebody still holds it. */
export type Place = Office & { is_active: boolean };
export type Team = { people: Person[]; offices: Place[]; services: Place[] };

export type Draft = Pick<Person, 'name' | 'role' | 'all_offices' | 'office_ids' | 'all_services' | 'service_ids'> & { email: string };

export function draftOf(person?: Person): Draft {
  if (!person) return { name: '', email: '', role: 'employee', all_offices: false, office_ids: [], all_services: true, service_ids: [] };
  return {
    name: person.name, email: person.email ?? '', role: person.role,
    all_offices: person.all_offices, office_ids: person.office_ids,
    all_services: person.all_services, service_ids: person.service_ids,
  };
}

/** What stops this draft from being saved, in plain words; '' when nothing does. */
export function draftProblem(draft: Draft, person?: Person): string {
  if (!draft.name.trim()) return 'Enter a name.';
  // A person who signs in with a password only may stay without an address.
  if (!draft.email.trim() ? !person || person.email !== null : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) return 'Enter a full email address.';
  if (draft.role === 'super_admin') return '';
  if (!draft.all_offices && !draft.office_ids.length) return 'Choose at least one office.';
  if (!draft.all_services && !draft.service_ids.length) return 'Choose at least one service.';
  return '';
}

/** The access part always goes as a whole (switch and list together), so "only these" can never turn into "all". */
function accessOf(draft: Draft) {
  const admin = draft.role === 'super_admin';
  const [allOffices, allServices] = [admin || draft.all_offices, admin || draft.all_services];
  return {
    role: draft.role,
    all_offices: allOffices, office_ids: allOffices ? [] : draft.office_ids,
    all_services: allServices, service_ids: allServices ? [] : draft.service_ids,
  };
}

export function createBody(draft: Draft) {
  return { name: draft.name.trim(), email: draft.email.trim(), ...accessOf(draft) };
}

/** Only what changed; null when nothing did. Your own access is never sent: another admin changes it. */
export function changeBody(draft: Draft, person: Person): Record<string, unknown> | null {
  const body: Record<string, unknown> = {};
  if (draft.name.trim() !== person.name) body.name = draft.name.trim();
  if (draft.email.trim().toLowerCase() !== (person.email ?? '')) body.email = draft.email.trim();
  const same = (value: Draft) => JSON.stringify({ ...accessOf(value), office_ids: [...value.office_ids].sort(), service_ids: [...value.service_ids].sort() });
  if (!person.is_you && same(draft) !== same(draftOf(person))) Object.assign(body, accessOf(draft));
  return Object.keys(body).length ? body : null;
}

/** "All offices", or the chosen names in the list's order. */
export function namesOf(all: boolean, ids: number[], items: Office[], allLabel: string): string {
  return all ? allLabel : items.filter((item) => ids.includes(item.id)).map((item) => item.name).join(', ') || 'None';
}

/** What to tick for this person: everything in use, plus closed ones they still hold (keep or untick, never add). */
export function choicesFor(items: Place[], held: number[]): Place[] {
  return items.filter((item) => item.is_active || held.includes(item.id));
}

/** Closed ones say so in their name: they give access to nothing. */
export function marked(items: Place[], closedWord: string): Place[] {
  return items.map((item) => (item.is_active ? item : { ...item, name: `${item.name} (${closedWord})` }));
}

export function toggled(ids: number[], id: number, on: boolean): number[] {
  return on ? [...ids.filter((item) => item !== id), id] : ids.filter((item) => item !== id);
}

export function signInStatus(person: Person): string {
  if (!person.is_active) return 'Switched off';
  if (person.google_linked) return 'Google';
  if (person.password_login) return person.email ? 'Password, Google not used yet' : 'Password';
  return 'Waiting for first Google sign-in';
}
