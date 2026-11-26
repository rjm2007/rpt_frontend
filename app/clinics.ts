// Clinics, the services each one offers and who does what there: all from the database (owner,
// 2026-11-26), never listed in this code. Staff pages read GET /api/dashboard/clinics; the public
// /try form reads GET /api/try (backend /api/v1/demo-form/options: names only, no therapists).
// Plain functions, unit tested in clinics.test.ts.

export const CLINICS_URL = '/api/dashboard/clinics';

export type ClinicService = { id: number; name: string };
export type ClinicTherapist = { id: number; name: string; credentials: string | null; services: string[] };
export type Clinic = {
  id: number | null;
  name: string;
  is_default: boolean;
  address: string | null;
  phone: string | null;
  timezone: string | null;
  services: string[]; // names, in the backend's order
  therapists: ClinicTherapist[];
};
export type ClinicDirectory = { clinics: Clinic[]; services: string[] };

export const EMPTY_DIRECTORY: ClinicDirectory = { clinics: [], services: [] };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const orNull = (value: unknown) => text(value) || null;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.map((item) => text(item && typeof item === 'object' ? (item as { name?: unknown }).name : item)).filter(Boolean))]
    : [];

/**
 * Either response shape (staff: services as {id, name}; public form: services as names) as one
 * directory. Bad entries are dropped, never thrown: a missing list only empties a drop-down.
 */
export function parseDirectory(raw: unknown): ClinicDirectory {
  if (!raw || typeof raw !== 'object') return EMPTY_DIRECTORY;
  const record = raw as Record<string, unknown>;
  const clinics: Clinic[] = [];
  for (const item of Array.isArray(record.clinics) ? record.clinics : []) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const name = text(c.name);
    if (!name || clinics.some((known) => same(known.name, name))) continue;
    clinics.push({
      id: typeof c.id === 'number' ? c.id : null,
      name,
      is_default: c.is_default === true,
      address: orNull(c.address),
      phone: orNull(c.phone),
      timezone: orNull(c.timezone),
      services: names(c.services),
      therapists: (Array.isArray(c.therapists) ? c.therapists : []).flatMap((t) => {
        if (!t || typeof t !== 'object') return [];
        const r = t as Record<string, unknown>;
        const therapist = text(r.name);
        return therapist ? [{ id: typeof r.id === 'number' ? r.id : 0, name: therapist, credentials: orNull(r.credentials), services: names(r.services) }] : [];
      }),
    });
  }
  const listed = names(record.services);
  const services = listed.length ? listed : [...new Set(clinics.flatMap((c) => c.services))];
  return { clinics, services };
}

export function clinicNames(directory: ClinicDirectory): string[] {
  return directory.clinics.map((c) => c.name);
}

export function findClinic(directory: ClinicDirectory, name: string | null | undefined): Clinic | undefined {
  const wanted = text(name);
  return wanted ? directory.clinics.find((c) => same(c.name, wanted)) : undefined;
}

/** The practice's default clinic (database flag), else the first one; '' with none loaded. */
export function defaultClinic(directory: ClinicDirectory): string {
  return (directory.clinics.find((c) => c.is_default) ?? directory.clinics[0])?.name ?? '';
}

/**
 * The services a clinic offers. No clinic chosen yet (or one we do not know): every service any
 * clinic offers, so the picker is never empty while the clinic is still open.
 */
export function servicesAt(directory: ClinicDirectory, clinic: string | null | undefined): string[] {
  const found = findClinic(directory, clinic);
  if (found) return found.services;
  return directory.services.length ? directory.services : [...new Set(directory.clinics.flatMap((c) => c.services))];
}

/**
 * The service to keep after the clinic changed: the current one if the clinic offers it (in the
 * clinic's own spelling), else the clinic's first service, else ''.
 */
export function keepService(directory: ClinicDirectory, clinic: string | null | undefined, current: string): string {
  const offered = servicesAt(directory, clinic);
  return offered.find((s) => same(s, current)) ?? offered[0] ?? '';
}

export function offers(directory: ClinicDirectory, clinic: string, service: string): boolean {
  return Boolean(findClinic(directory, clinic)?.services.some((s) => same(s, service)));
}

/** A clinic's time zone (database), else the fallback (the calendar's / visit's own). */
export function clinicZone(directory: ClinicDirectory, clinic: string | null | undefined, fallback: string): string {
  return findClinic(directory, clinic)?.timezone ?? fallback;
}

/** "Laguna Niguel only offers Physical Therapy - Pelvic." for a pair the clinic does not offer. */
export function notOfferedMessage(directory: ClinicDirectory, clinic: string, service: string): string | null {
  const found = findClinic(directory, clinic);
  if (!found || !service.trim() || offers(directory, clinic, service)) return null;
  const list = found.services;
  if (!list.length) return `${found.name} offers no services right now.`;
  return `${found.name} only offers ${list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`}.`;
}
