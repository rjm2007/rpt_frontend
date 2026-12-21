import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyMetrics, emptySnapshot, filterSnapshot, type Lead, type Snapshot } from './dashboard-data.ts';
import { createdByDay } from './lead-list.ts';

const dana = {
  ...emptyMetrics, total_leads: 400, messages_sent: 8, messages_delivered: 6, messages_failed: 1,
  messages_pending: 1, messages_delivery_rate: 75, calls_attempted: 4, calls_completed: 3,
  calls_reached: 0, calls_completion_rate: 75, calls_reached_rate: 0, voice_minutes: 4,
  voice_seconds: 240, calls_logged: 3, review_queue: 8, review_rate: 2, booked_rate: 25,
  leads_created_today: 2, median_minutes_to_first_contact: 2.5, median_days_to_booked: 1,
  closed_by_reason: { no_response: 2, declined: 1, insurance: 1, went_elsewhere: 1, other: 0 },
};
const snapshot: Snapshot = {
  ...emptySnapshot,
  counts: { ...emptySnapshot.counts, new: 487, attention: 8, booked: 100, closed: 5 },
  counts_by_location: {
    'Dana Point': { new: 288, cadence: 0, attention: 7, booked: 100, closed: 5 },
    'No location': { ...emptySnapshot.counts, new: 2 },
  },
  metrics: { ...emptyMetrics, total_leads: 600, messages_sent: 20, calls_completed: 10, review_queue: 9 },
  metrics_by_location: { 'Dana Point': dana, 'No location': { ...emptyMetrics, total_leads: 2 } },
  system: { review_queue: 9, provider_queue: 3 },
  leads: [{ location: 'Dana Point' }, { location: 'Mission Viejo' }, {}, { location: ' ' }] as Lead[],
  appointments: [{ location: 'Dana Point' }, { location: 'Mission Viejo' }] as Snapshot['appointments'],
  created_by_day: [
    { day: '2026-12-21', location: 'Dana Point', count: 2 },
    { day: '2026-12-21', location: 'Mission Viejo', count: 3 },
  ],
};

test('Dana Point gets all office metrics and full totals even with one loaded card', () => {
  const view = filterSnapshot(snapshot, 'Dana Point');
  assert.deepEqual(view.metrics, dana);
  assert.equal(view.metrics?.calls_reached_rate, 0);
  assert.equal(view.counts.booked, 100);
  assert.deepEqual(view.system, { review_queue: 8, provider_queue: 3 });
  assert.deepEqual(view.leads, [snapshot.leads[0]]);
  assert.deepEqual(view.appointments, [snapshot.appointments[0]]);
  assert.deepEqual([...createdByDay(view.created_by_day!, view.calendar_location!)], [['2026-12-21', 2]]);
});

test('switching back to All Locations preserves the original snapshot and rates', () => {
  filterSnapshot(snapshot, 'Dana Point');
  const view = filterSnapshot(snapshot, 'All Locations');
  assert.deepEqual(view, { ...snapshot, calendar_location: 'All Locations' });
  assert.equal(view.metrics?.messages_sent, 20);
  assert.equal(view.system.review_queue, 9);
});

test('no matching metrics or an older snapshot never leaks global results', () => {
  for (const data of [snapshot, { ...snapshot, metrics_by_location: undefined }]) {
    const view = filterSnapshot(data, 'Empty office');
    assert.deepEqual(view.counts, emptySnapshot.counts);
    assert.deepEqual(view.metrics, emptyMetrics);
    assert.equal(view.metrics?.messages_sent, 0);
    assert.equal(view.metrics?.messages_delivery_rate, null);
    assert.equal(view.metrics?.median_days_to_booked, null);
    assert.equal(view.system.review_queue, 0);
  }
});

test('No location matches both missing and blank lead locations', () => {
  const view = filterSnapshot(snapshot, 'No location');
  assert.deepEqual(view.leads, snapshot.leads.slice(2));
  assert.equal(view.metrics?.total_leads, 2);
  assert.equal(view.counts.new, 2);
  assert.equal(view.metrics?.calls_reached_rate, null);
});
