'use client';

import { useEffect, useState } from 'react';
import { CLINICS_URL, EMPTY_DIRECTORY, parseDirectory, type ClinicDirectory } from './clinics';
import { dashboardGet } from './dashboard-client';

// The clinic directory changes rarely (staff edit it in the database), so one read is shared by
// every page of the tab for a few minutes instead of a request per page. A failed read is not
// kept: the next page asks again.
const FRESH_MS = 5 * 60_000;
let cached: { at: number; value: Promise<ClinicDirectory> } | null = null;

export function loadClinicDirectory(now = Date.now()): Promise<ClinicDirectory> {
  if (cached && now - cached.at < FRESH_MS) return cached.value;
  const value = dashboardGet<unknown>(CLINICS_URL).then(parseDirectory);
  cached = { at: now, value };
  value.catch(() => { if (cached?.value === value) cached = null; });
  return value;
}

/** The directory ({clinics: [], services: []} until it loads, or if it cannot), and whether it loaded. */
export function useClinicDirectory(): { directory: ClinicDirectory; loaded: boolean } {
  const [state, setState] = useState({ directory: EMPTY_DIRECTORY, loaded: false });
  useEffect(() => {
    let live = true;
    loadClinicDirectory()
      .then((directory) => { if (live) setState({ directory, loaded: true }); })
      .catch(() => { /* an empty picker; the backend still checks every pair */ });
    return () => { live = false; };
  }, []);
  return state;
}
