# app — pages, UI and client helpers

The dashboard is effectively a single-page app: `page.tsx` (`/`) and the catch-all `[...route]/page.tsx`
both check the session server-side, redirect to `/login` if missing, then render `DashboardShell`, which
picks the page from the URL on the client.

| File | Purpose |
| --- | --- |
| `dashboard-shell.tsx` (~1400 lines) | The whole UI. `DashboardShell` (layout, nav, data loading via `/api/dashboard/snapshot`, actions) and every page component: Home, Leads (paged list with a Filters panel and a read-only Stride patient view + Kanban board with drag-and-drop stage moves, 25 cards per column and per-column scroll), Appointments, Review queue, Analytics, Administration (cadence studio, SMS templates), and the lead workspace (overview, SMS, calls, cadence runs with reschedule, appointments, activity). |
| `review.ts`, `review-panel.tsx` | Needs Review: group filter and wording (tested in `review.test.ts`); `ReviewCard` (reason, proof, choices) and `ResolveDialog` (confirm pop-up from `GET review/{id}`, optional note). A flagged lead shows Resolve review instead of Resume. Demo also has the Appointment (restart / text booking link) and Booking (front desk only) groups. 2026-10-25: restart-from-Day-0 choices on name / details / text / call / technical / other cards, a Details changed group (location, case, date of birth), and a refused choice (e.g. 10-minute restart cooldown) is shown in the pop-up (`resolveRefusal`). Needs the backend with migration 048 (the old free-text resolve returns 422). 2026-10-29: choice `booked_by_front_desk` (case change card); the Review Queue lists every lead with an open review (`inReviewQueue`: a booked lead with a case change card stays in Booked); the saved message is the backend's `done` when it sends one. 2026-11-02 UI pass: the card has What happened / Evidence sections and choice rows with tone (`choiceTone`) and a one-line effect (prefetched preview); the confirm button names the action (`confirmLabel`); the queue has a sticky panel, compact rows, J/K keys and a sidebar count. |
| `dashboard-data.ts` | TypeScript types for backend responses (`Lead`, `LeadDetail`, `Snapshot`, `CadenceVersion`, `ActivityEntry`, …) and `emptySnapshot`. Keep in sync with `routes/dashboard.py` in the backend. |
| `lead-list.ts` | Leads page paging (2026-10-28): `lead-list` / `lead-board` URLs, filter count, pages over the loaded rows, column scroll trigger (tested in `lead-list.test.ts`). The list loads 500 at a time (Load 500 more), the board 25 per column; search and filters run in the backend over every lead. The board's 20 s refresh re-reads each column as far as it was scrolled (`refreshPlan`, `replaceColumns`); the list remembers search, filters, page and rows loaded in `sessionStorage` (`LIST_STATE_KEY`, `readListState`) so Back from a lead returns to the same place; Analytics' leads-created chart uses the snapshot's `created_by_day` (`createdByDay`). |
| `clinics.ts`, `use-clinics.ts` | Clinic directory from the database (2026-11-26; nothing about clinics is hard-coded): `parseDirectory` (staff `GET clinics` and public `/api/try` shapes), `servicesAt` / `keepService` (Case choices follow the Location), `defaultClinic`, `clinicZone`, `notOfferedMessage` (tested in `clinics.test.ts`, `npm run test:clinics`); `useClinicDirectory()` shares one read per tab for 5 min. Used by the top-bar location picker, the SMS agent test setup and `/try`. |
| `dashboard-client.ts` | `dashboardFetch()` wrapper for calls to the proxy (handles session expiry). |
| `display.ts` | Formatting: practice calling-hours zone `CLINIC_TZ` (America/Los_Angeles; cadence times only), `visitWhen` (a visit in its own clinic zone, "ET" label when not Pacific), enum labels, status tones, activity descriptions, operational error messages. |
| `cadence.ts` | Cadence helpers: split events into runs, step names, run summaries, call naming, step reordering. |
| `assistant.tsx` | Staff assistant UI (dock + full page), up to 3 leads per chat, streaming answers; chats kept in browser `localStorage`. |
| `sms-agent-test.tsx`, `sms-agent-test-data.ts`, `sms-agent-test.module.css` | SMS agent test chat (`/administration/sms-agent-test`, demo 2026-11-02): several chats kept in browser `localStorage`, setup form (who, status, clinic, service, name, birthday, front desk, clock, model), phone-style bubbles, "What Elliot did" panel, copy / reset. Calls `sms-agent-test/options` and `/reply` (sandbox: nothing sent or saved); each `/reply` also sends the chat's earlier actions as `prior_actions`, so Elliot remembers a case change, booking, opt-out etc. from earlier turns. 2026-11-14: a third choice, Live test lead, picks a real is_test lead (`live/leads`) and posts each text to `live/leads/{id}/texts` (stored as a real inbound text, Elliot answers through the real worker, replies saved but not texted); the tab polls `live/leads/{id}/chat` every 2 s while visible and shows the real texts, Elliot's tools, the cadence schedule (skipped steps, hold) and review state; only the lead id is kept in `localStorage`, and the sandbox controls are hidden. Any signed-in staff member; helpers tested in `sms-agent-test-data.test.ts` (`npm run test:sms-agent`). |
| `try/` | Public demo form at `/try` (conference demo, 2026-11-07; no staff session, so its own route folder): `try-form.tsx` (design A: name, 🇺🇸 +1 / 🇮🇳 +91 mobile (a pasted full number such as "+91 96545 40686" switches the country and drops the code, `readPhone`, 2026-11-10), date of birth, clinic and visit type (both from the database via `GET /api/try` → backend `/api/v1/demo-form/options`; the visit types are the chosen clinic's services; without options the backend's default clinic and service apply, 2026-11-26), consent; after submit a Thanks screen with Text / Call / Booked tiles), `try-data.ts` (formatting, checks, request body; `npm run test:try`), `try.module.css` (always light: redefines `--paper` so the dark theme's input rule stays white). Posts to `api/try`. The lead then runs like a Sheet lead. |
| `session.ts` | Server-only: signs/reads the session cookie (which staff id, password or Google), checks passwords from `DASHBOARD_USERS_JSON`, `getSession()`. |
| `staff-backend.ts` | Server-only calls to the backend: turn a proven login into a staff person, `loadViewer()` (`GET me`), identity headers for the proxy. |
| `google-signin.ts` | Server-only Google sign-in (OpenID Connect code flow with state, nonce, PKCE; token checked with `jose`). `scripts/fake-google.mjs` stands in for Google in tests and local runs. |
| `viewer.ts` | The signed-in person (`Viewer`), location picker choices, per-person browser storage keys (`userKey`). Any new `localStorage` / `sessionStorage` key must go through `userKey`; one that can name patients also goes into `dropOldAccess` (cleared when the person's access changes). |
| `team.ts`, `team-page.tsx` | Administration -> Team (admins): people, role, offices, services, switch off, reset Google link (rules tested in `team.test.ts`). |
| `layout.tsx`, `globals.css` | Root layout (theme bootstrap from `localStorage`) and all styles. |
| `login/` | Login page and form (Google button, employee ID + password), `messages.ts` (words for every refusal). |
| `[...route]/page.tsx` | Catch-all route that renders the shell for every dashboard URL. |
| `api/` | Server routes (see `api/CLAUDE.md`). |
| `*.test.ts` | Node test runner unit tests (`npm run test:*`). |

## URL → page

`/` home · `/leads` (list/board, `?stage=` filter, `?search=`; data from `lead-list` / `lead-board`, not the snapshot) · `/leads/{id}` and its tabs (conversations/sms,
conversations/calls, cadence, appointments, activity) · `/appointments` · `/review` · `/analytics` ·
`/administration`, `/administration/team`, `/administration/cadence`, `/administration/templates`, `/administration/sms-agent-test` (any staff) · `/assistant`

## Notes

- The board column comes from the backend's `lead.stage`; the frontend does not compute stages. The snapshot's `leads` is only the newest 250 plus open reviews; its `counts` / `counts_by_location`, `owners` (owner filter) and `created_by_day` are over every lead.
- Booked is final (owner, 2026-10-26): Booked cards never start a board move (`canMoveOnBoard` in `display.ts`, tooltip
  `BOOKED_LOCKED_HINT`; columns accept only a board drag); they can still be dragged to the Outreach Assistant dock; the backend refuses the move too (409), and `clientErrorMessage` shows that detail as is.
  The only way out is the visit cancelled in Stride (the lead comes back for review).
- Phone layout (under 768px, 2026-11-10): one `@media (max-width: 767px)` block at the end of `globals.css`. The rail is
  replaced by a top-bar menu button (`topbar-menu-button`) and a drawer (focus trapped, closes on Escape and page change,
  `inert` while closed); the board shows one column at a time from `.column-picker` (drag-and-drop stays, there is no
  "move to" action yet); dialogs are bottom sheets with a sticky footer; inputs 16px, tap targets 44px; safe-area insets
  need `viewportFit: 'cover'` in `layout.tsx` (`/try` keeps `auto`). Desktop and tablet are unchanged.
- Add new pages inside `DashboardShell`'s path routing, not as new Next.js route folders, unless they need
  server-side logic.
