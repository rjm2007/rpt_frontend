import assert from 'node:assert/strict';
import test from 'node:test';
import { activityDescription, activityKind, BOOKED_LOCKED_HINT, canMoveOnBoard, clientErrorMessage, clinicWallTimeToIso, defaultAfterUnblock, displayEnum, numberBlockMessage, UNBLOCK_RESULT, operationalMessage, sourceLabel, statusTone, leadActivity, activitySource, timezoneLabel, formatPhone, leadSourceLabel, birthDateLabel, activityTitle, visitWhen, zoneAbbrev, dateTimeLabel, syncTone } from './display.ts';
import type { ActivityEntry } from './dashboard-data';

test('activity shows every entry, staff and automated, and search narrows it', () => {
  const entry: ActivityEntry = { id: 'created', action: 'lead.created', occurred_at: '2026-10-02T12:00:00Z', actor_type: 'employee', actor_name: 'Test Staff', category: 'employee', title: 'Lead created', details: {} };
  const entries: ActivityEntry[] = [entry,
    { ...entry, id: 'paused', action: 'cadence.pause', category: 'cadence', title: 'Cadence paused', details: { mode: 'paused' } },
    { ...entry, id: 'sheet', action: 'sheet.restart_cadence', actor_type: 'automation', actor_name: 'Google Sheet', category: 'cadence', title: 'Restart cadence refused: restarted less than 10 minutes ago', details: { source: 'Google Sheet' } },
    { ...entry, id: 'call', action: 'outreach.delivered', actor_type: 'automation', actor_name: 'Elliot', category: 'calls', title: 'Call: no answer' },
    { ...entry, id: 'stride', action: 'lead.status_changed', actor_type: 'automation', actor_name: 'Stride', category: 'appointments', title: 'Booked' },
    { ...entry, id: 'done', action: 'lead.status_changed', actor_type: 'automation', actor_name: 'System', category: 'cadence', title: 'Closed, no response', details: { reason: 'cadence finished with no response' } },
  ];
  assert.deepEqual(leadActivity(entries).map((item) => item.id), ['created', 'paused', 'sheet', 'call', 'stride', 'done']);
  assert.deepEqual(leadActivity(entries, ' PAUSED ').map((item) => item.id), ['paused']);
  assert.deepEqual(leadActivity(entries, 'google sheet').map((item) => item.id), ['sheet']);
  assert.deepEqual(leadActivity(entries, 'refused').map((item) => item.id), ['sheet']);
  assert.deepEqual(leadActivity(entries, 'voice agent').map((item) => item.id), ['call']);
  assert.deepEqual(leadActivity(entries, 'cadence finished').map((item) => item.id), ['done']);
  assert.equal(leadActivity(entries, 'test staff').length, 2);
  assert.deepEqual(leadActivity([]), []);
});

test('activity names the kind of source under who made it', () => {
  const source = (actor_type: 'employee' | 'automation', actor_name: string) => activitySource({ actor_type, actor_name });
  assert.equal(source('employee', 'Emma'), 'Team member');
  assert.equal(source('automation', 'Google Sheet'), 'Google Sheet');
  assert.equal(source('automation', 'Elliot'), 'Voice agent');
  assert.equal(source('automation', 'Stride'), 'Scheduling');
  assert.equal(source('automation', 'Patient'), 'Patient');
  assert.equal(source('automation', 'System'), 'Automated');
  assert.equal(source('automation', 'Automation'), 'Automated');
});

test('normalizes machine values without changing stored data', () => {
  for (const value of ['google_sheets', 'google-sheet', 'n8n_sheet', 'n8n_sheets', 'N8N Sheets']) assert.equal(sourceLabel(value), 'Google Sheets');
  assert.equal(displayEnum('customer_did-not-answer'), 'Customer did not answer');
  assert.equal(timezoneLabel('America/Los_Angeles'), 'Pacific Time (PT)');
  assert.equal(timezoneLabel('Europe/Paris'), 'Europe Paris');
  assert.equal(timezoneLabel(''), 'Not recorded');
});

test('selects semantic activity icons and status tones', () => {
  assert.equal(activityKind({ to_status: 'booking_link_sent' }), 'link');
  assert.equal(activityKind({ to_status: 'transferred_human' }), 'handoff');
  assert.equal(activityKind({ to_status: 'booked' }), 'appointment');
  assert.equal(statusTone('customer-did-not-answer'), 'warning');
  assert.equal(statusTone('undelivered'), 'error');
  assert.equal(statusTone('booked'), 'success');
});

test('says how a Stride booking fell through', () => {
  assert.equal(operationalMessage('Cancelled in Stride'), 'Cancelled in Stride. Call the patient to rebook.');
  assert.equal(operationalMessage('Late cancel in Stride'), 'Late cancel in Stride. Call the patient to rebook.');
  assert.equal(operationalMessage('No show in Stride'), 'No show in Stride. Call the patient to rebook.');
  assert.equal(operationalMessage('Appointment removed in Stride'), 'Appointment removed in Stride. Call the patient to rebook.');
  assert.equal(operationalMessage('Unclear change in Stride'), 'A change in Stride could not be matched to one visit. Check the appointment in Stride.');
  assert.equal(operationalMessage('Stride appointment cancelled'), 'Appointment status could not be confirmed. Review it before trying again.');
});

test('replaces technical provider failures with client-safe messages', () => {
  assert.equal(operationalMessage('dispatch failed: twilio returned HTTP 400'), 'Message was not sent. Review the phone number before trying again.');
  assert.equal(operationalMessage('call outcome was not reported'), 'Call result could not be confirmed. Review it before continuing.');
  assert.equal(activityDescription({ reason: 'stale Stride booking requires reconciliation', source: 'worker' }), 'Appointment status could not be confirmed. Review it before trying again.');
  assert.equal(activityDescription({ reason: 'Replaced by Sheet lead 123 after phone number change' }), 'Contact details changed and need staff review.');
  assert.equal(activityDescription({ reason: 'cadence started from google_sheets' }), 'Cadence started from Google Sheets');
  assert.equal(clientErrorMessage('Postgres connection timeout', 'The lead could not be saved.'), 'The lead could not be saved.');
  assert.equal(clientErrorMessage('TypeError: Failed to fetch', 'The update could not be completed.'), 'The update could not be completed.');
  assert.equal(clientErrorMessage('Phone number is required.'), 'Phone number is required.');
  // A { code, message } refusal (new lead at a clinic that does not offer its case) shows its sentence.
  const sentence = 'Laguna Niguel only offers Physical Therapy - Pelvic. Physical Therapy is offered at Dana Point and Mission Viejo.';
  assert.equal(clientErrorMessage({ code: 'case_not_offered_at_location', message: sentence }, 'fallback'), sentence);
  assert.equal(clientErrorMessage({ code: 'x' }, 'fallback'), 'fallback');
  assert.equal(sourceLabel('twilio'), 'Messaging');
  assert.equal(sourceLabel('vapi'), 'Phone');
  assert.equal(sourceLabel('keap'), 'Staff handoff');
});

test('converts valid Pacific wall time and rejects DST edge cases', () => {
  const before = new Date('2026-01-01T00:00:00Z');
  assert.equal(clinicWallTimeToIso('2026-01-15T09:30', before), '2026-01-15T17:30:00.000Z');
  assert.throws(() => clinicWallTimeToIso('2026-03-08T02:30', before), /does not exist/);
  assert.throws(() => clinicWallTimeToIso('2026-11-01T01:30', before), /transition hour/);
  assert.throws(() => clinicWallTimeToIso('2025-01-15T09:30', before), /future/);
});

test('blocked number message says who blocked it and when, in clinic time', () => {
  // 17:37 UTC on Oct 6 is 10:37 AM Pacific (daylight time).
  const at = '2026-10-06T17:37:04Z';
  assert.equal(numberBlockMessage({ reason: 'staff selected Do Not Contact', source: 'n8n_sheet', blocked_at: at }),
    'Blocked by staff in the Google Sheet on Oct 6, 10:37 AM PT.');
  assert.equal(numberBlockMessage({ reason: 'explicit do-not-contact request', source: 'tool', blocked_at: at }),
    'Blocked by the patient during a call on Oct 6, 10:37 AM PT.');
  assert.equal(numberBlockMessage({ reason: null, source: 'webhook', blocked_at: at }),
    'Blocked by the patient during a call on Oct 6, 10:37 AM PT.');
  assert.equal(numberBlockMessage({ reason: null, source: null, blocked_at: at }),
    'Blocked by the system on Oct 6, 10:37 AM PT.');
  // A missing or broken date still gives a readable sentence.
  assert.equal(numberBlockMessage({ reason: null, source: 'n8n_sheet', blocked_at: 'not a date' }),
    'Blocked by staff in the Google Sheet.');
});

test('unblock suggests continuing after a short block and starting over after a week', () => {
  const now = new Date('2026-10-20T12:00:00Z');
  assert.equal(defaultAfterUnblock('2026-10-19T12:00:00Z', now), 'continue');
  assert.equal(defaultAfterUnblock('2026-10-13T12:00:01Z', now), 'continue');
  assert.equal(defaultAfterUnblock('2026-10-13T12:00:00Z', now), 'restart');
  assert.equal(defaultAfterUnblock(null, now), 'continue');
  assert.equal(defaultAfterUnblock('not a date', now), 'continue');
  assert.match(UNBLOCK_RESULT.continue, /next step/);
  assert.match(UNBLOCK_RESULT.restart, /Day 0/);
});

test('names a blocked number as the reason a new lead waits', () => {
  assert.match(operationalMessage('Number blocked: this number asked not to be contacted. Unblock it to start outreach.'), /^Number blocked/);
});

test('activity shows review flags and resolutions next to outreach', () => {
  const entries = [
    { id: 'f', action: 'review.flagged', occurred_at: '2026-10-21T16:00:00Z', actor_type: 'automation' as const, actor_name: 'Automation', category: 'review' as const, title: 'Flagged: Text not delivered', details: {} },
    { id: 'r', action: 'review.resolved', occurred_at: '2026-10-21T17:00:00Z', actor_type: 'employee' as const, actor_name: 'Emma', category: 'review' as const, title: 'Resolved by Emma: Continue with calls only.', details: {} },
    { id: 'o', action: 'outreach.delivered', occurred_at: '2026-10-21T15:00:00Z', actor_type: 'automation' as const, actor_name: 'Automation', category: 'messages' as const, title: 'SMS delivered', details: {} },
  ];
  assert.deepEqual(leadActivity(entries).map((item) => item.id), ['f', 'r', 'o']);
});

test('booked is final: booked cards cannot be moved on the board, the refusal text passes as is', () => {
  assert.equal(canMoveOnBoard('booked'), false);
  for (const stage of ['new', 'cadence', 'attention', 'closed'] as const) assert.equal(canMoveOnBoard(stage), true);
  assert.equal(BOOKED_LOCKED_HINT, "Booked leads can't be moved. Cancel the visit in Stride to change it.");
  const refusal = 'This lead is booked. To change it, cancel the visit in Stride; the lead comes back for review by itself.';
  assert.equal(clientErrorMessage(refusal, 'The lead status could not be updated. Please try again.'), refusal);
  // Other text naming Stride is still replaced.
  assert.notEqual(clientErrorMessage('Stride HTTP 500', 'fallback'), 'Stride HTTP 500');
});


test('lead source label keeps where the row started', () => {
  assert.equal(leadSourceLabel('google_sheets'), 'Google Sheet');
  assert.equal(leadSourceLabel('stride'), 'Stride');
  assert.equal(leadSourceLabel('manual'), 'Manual');
});

test('phone numbers show in full, formatted', () => {
  assert.equal(formatPhone('+15550001234'), '(555) 000-1234');
  assert.equal(formatPhone('5550001234'), '(555) 000-1234');
  assert.equal(formatPhone('+445550001234'), '+445550001234');
  assert.equal(formatPhone(null), '—');
});

test('dates of birth read as calendar dates and activity titles are sentence case', () => {
  assert.equal(birthDateLabel('2007-01-21'), 'Jan 21, 2007');
  assert.equal(birthDateLabel('1990-03-14T00:00:00'), 'Mar 14, 1990');
  assert.equal(birthDateLabel('someday'), 'someday');
  assert.equal(birthDateLabel(null), 'Not recorded');
  assert.equal(activityTitle('Call: booked'), 'Call: Booked');
  assert.equal(activityTitle('Call: no answer'), 'Call: No answer');
  assert.equal(activityTitle('Start cadence: cadence started'), 'Cadence started');
  assert.equal(activityTitle('Lead created'), 'Lead created');
});

test('a visit shows in its clinic zone, the time the patient was told', () => {
  // Elliot texted "Sat Jul 25 at 10:00 AM" for a New York clinic: 14:00 UTC.
  assert.equal(visitWhen('2026-07-25T14:00:00Z', true, 'America/New_York'), 'Jul 25 · 10:00 AM ET');
  assert.equal(visitWhen('2026-07-25T14:00:00Z', false, 'America/New_York'), 'Sat 25 · 10:00 AM ET');
  // Pacific clinics, and an older backend without a zone, look as before.
  assert.equal(visitWhen('2026-07-25T17:00:00Z', true, 'America/Los_Angeles'), 'Jul 25 · 10:00 AM PT');
  assert.equal(visitWhen('2026-07-25T14:00:00Z', true), 'Jul 25 · 7:00 AM PT');
  assert.equal(visitWhen('2026-07-25T14:00:00Z', true, 'Not/AZone'), 'Jul 25 · 7:00 AM PT');
  assert.equal(visitWhen('not a date'), '—');
  assert.equal(zoneAbbrev('America/Chicago'), 'CT');
  assert.equal(zoneAbbrev(null), 'PT');
});

test('the last Stride import shows its date, not only a time', () => {
  assert.equal(dateTimeLabel('2026-11-25T22:25:00Z', 'America/Los_Angeles'), 'Nov 25, 2:25 PM');
  assert.equal(dateTimeLabel('2026-12-02T05:10:00Z', 'America/Los_Angeles'), 'Dec 1, 9:10 PM');
  assert.equal(dateTimeLabel('not a date', 'America/Los_Angeles'), 'unknown time');
});

test('a sync state reads as one alert tone', () => {
  assert.equal(syncTone('problem'), 'danger');
  assert.equal(syncTone('attention'), 'warning');
  assert.equal(syncTone('ok'), 'success');
  assert.equal(syncTone('not_started'), 'info');
});
