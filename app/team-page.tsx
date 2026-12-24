'use client';

// Administration -> Team (admins only; the backend refuses everyone else): who may sign in, and which
// offices and services each person sees. Rules and wording live in team.ts (unit tested).

import { FormEvent, useEffect, useState } from 'react';
import { dashboardFetch } from './dashboard-client';
import { ModalShell, SelectMenu } from './dashboard-controls';
import { CLINIC_TZ, CLINIC_TZ_LABEL, dateTimeLabel } from './display';
import { changeBody, choicesFor, createBody, draftOf, draftProblem, marked, namesOf, signInStatus, toggled, type Draft, type Person, type Team } from './team';
import { ROLE_LABELS, type Office, type Viewer } from './viewer';

type Action = (path: string, method: string, body?: unknown, successMessage?: string, onError?: (message: string) => void) => Promise<Record<string, unknown> | null>;

export function TeamPage({ action }: { action: Action }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Person | 'new' | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    dashboardFetch('/api/dashboard/team', { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<Team>) : Promise.reject(new Error('team unavailable'))))
      .then((body) => { setTeam({ ...body, offices: marked(body.offices, 'closed'), services: marked(body.services, 'switched off') }); setFailed(false); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [reload]);
  const done = () => { setEditing(null); setReload((count) => count + 1); };

  return <>
    <header className="page-heading">
      <div><h1>Team</h1><p>Who can sign in, and which offices and services each person sees.</p></div>
      <div className="page-tools"><button className="primary" type="button" disabled={!team} onClick={() => setEditing('new')}>+ Add person</button></div>
    </header>
    <section className="panel">
      {failed ? <p className="muted" role="alert">The team list could not be loaded right now. <button className="link-button" type="button" onClick={() => setReload((count) => count + 1)}>Try again</button></p>
        : !team ? <p className="muted">Loading the team…</p>
          : <div className="table-scroll"><table className="team-table">
            <thead><tr>{['Name', 'Role', 'Offices', 'Services', 'Sign-in', 'Last signed in', ''].map((head) => <th key={head}>{head}</th>)}</tr></thead>
            <tbody>{team.people.map((person) => <tr key={person.id} className={person.is_active ? undefined : 'is-off'}>
              <td className="nowrap"><strong>{person.name}</strong>{person.is_you && ' (you)'}<small>{person.email ?? 'No email yet'}</small></td>
              <td className="nowrap">{ROLE_LABELS[person.role]}</td>
              <td>{namesOf(person.all_offices, person.office_ids, team.offices, 'All offices')}</td>
              <td>{namesOf(person.all_services, person.service_ids, team.services, 'All services')}</td>
              <td>{signInStatus(person)}</td>
              <td className="nowrap">{person.last_login_at ? `${dateTimeLabel(person.last_login_at, CLINIC_TZ)} ${CLINIC_TZ_LABEL}` : 'Never'}</td>
              <td><button className="secondary" type="button" aria-label={`Edit ${person.name}`} onClick={() => setEditing(person)}>Edit</button></td>
            </tr>)}</tbody>
          </table></div>}
    </section>
    {team && editing && <PersonDialog key={editing === 'new' ? 'new' : editing.id} team={team} person={editing === 'new' ? undefined : editing} action={action} onClose={() => setEditing(null)} onSaved={done} />}
  </>;
}

function PersonDialog({ team, person, action, onClose, onSaved }: { team: Team; person?: Person; action: Action; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(person));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const patch = (change: Partial<Draft>) => { setError(''); setDraft((current) => ({ ...current, ...change })); };
  const admin = draft.role === 'super_admin';
  const self = Boolean(person?.is_you);

  async function run(path: string, method: string, body: unknown, message: string) {
    setBusy(true);
    setError('');
    const saved = await action(path, method, body, message, setError);
    setBusy(false);
    if (saved) onSaved();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const problem = draftProblem(draft, person);
    if (problem) { setError(problem); return; }
    if (!person) { void run('team', 'POST', createBody(draft), 'Person added.'); return; }
    const body = changeBody(draft, person);
    if (body) void run(`team/${person.id}`, 'PATCH', body, 'Saved. It applies on their next click.');
    else onClose();
  }
  function switchActive() {
    if (!person) return;
    if (person.is_active && !window.confirm(`Switch off access for ${person.name}? They are signed out at once.`)) return;
    void run(`team/${person.id}`, 'PATCH', { is_active: !person.is_active }, person.is_active ? 'Access switched off.' : 'Access switched on.');
  }
  function resetGoogle() {
    if (!person || !window.confirm(`Reset the Google link of ${person.name}? They are signed out, and the next Google account that signs in with this email is linked.`)) return;
    void run(`team/${person.id}/reset-google`, 'POST', undefined, 'Google link reset.');
  }

  return <ModalShell className="template-dialog team-dialog" labelId="team-dialog-title" onClose={onClose}>
    <header><div><h2 id="team-dialog-title">{person ? `Edit ${person.name}` : 'Add person'}</h2><p>{person ? 'Changes apply on their next click, no new sign-in needed.' : 'They sign in with the Google account of this email address.'}</p></div><button className="close-button" type="button" onClick={onClose} aria-label="Close">×</button></header>
    <form onSubmit={submit} noValidate>
      <label className="field-label">Name<input autoFocus={!person} value={draft.name} maxLength={120} onChange={(event) => patch({ name: event.target.value })} /></label>
      <label className="field-label">Google email<input type="email" value={draft.email} maxLength={254} autoComplete="off" disabled={self && person?.email !== null} onChange={(event) => patch({ email: event.target.value })} /></label>
      {self ? <p className="muted team-note">Only another admin can change your own role, offices, services or access.</p> : <>
        <div className="field-label team-role"><span>Role</span><SelectMenu ariaLabel="Role" value={draft.role} onChange={(role) => patch({ role: role as Viewer['role'] })} options={(['employee', 'super_admin'] as const).map((role) => ({ value: role, label: ROLE_LABELS[role] }))} /></div>
        {admin ? <p className="muted team-note">An admin sees all offices and services, manages the team, and can change cadences and messages and delete leads.</p> : <>
          <Choices legend="Offices" allLabel="All offices" hint="Leads with no known office are shown only with All offices." all={draft.all_offices} ids={draft.office_ids}
            items={choicesFor(team.offices, person?.office_ids ?? [])}
            onAll={(all_offices) => patch({ all_offices })} onIds={(office_ids) => patch({ office_ids })} />
          <Choices legend="Services" allLabel="All services" hint="Leads with no known service are always shown." all={draft.all_services} ids={draft.service_ids}
            items={choicesFor(team.services, person?.service_ids ?? [])}
            onAll={(all_services) => patch({ all_services })} onIds={(service_ids) => patch({ service_ids })} />
        </>}
      </>}
      {error && <p className="login-error" role="alert">{error}</p>}
      {person && !self && <div className="team-access">
        <button className={person.is_active ? 'danger-button' : 'secondary'} type="button" disabled={busy} onClick={switchActive}>{person.is_active ? 'Switch off access' : 'Switch on access'}</button>
        {person.google_linked && <button className="secondary" type="button" disabled={busy} onClick={resetGoogle}>Reset Google link</button>}
      </div>}
      <footer><button className="secondary" type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : person ? 'Save' : 'Add person'}</button></footer>
    </form>
  </ModalShell>;
}

function Choices({ legend, allLabel, hint, all, ids, items, onAll, onIds }: { legend: string; allLabel: string; hint: string; all: boolean; ids: number[]; items: Office[]; onAll: (all: boolean) => void; onIds: (ids: number[]) => void }) {
  return <fieldset className="team-choices"><legend>{legend}</legend>
    <label><input type="checkbox" checked={all} onChange={(event) => onAll(event.target.checked)} />{allLabel}</label>
    {!all && items.map((item) => <label key={item.id}><input type="checkbox" checked={ids.includes(item.id)} onChange={(event) => onIds(toggled(ids, item.id, event.target.checked))} />{item.name}</label>)}
    <small>{hint}</small>
  </fieldset>;
}
