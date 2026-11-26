import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clinicNames, clinicZone, defaultClinic, EMPTY_DIRECTORY, keepService, notOfferedMessage, offers, parseDirectory, servicesAt,
} from './clinics.ts';

// GET /api/v1/dashboard/clinics (staff shape).
const STAFF = parseDirectory({
  clinics: [
    { id: 1, name: 'Laguna Niguel', is_default: true, address: '1 Main St', phone: '949', timezone: 'America/New_York',
      services: [{ id: 2, name: 'Physical Therapy - Pelvic' }],
      therapists: [{ id: 7875, name: 'Priya Desai', credentials: 'PT', services: ['Physical Therapy - Pelvic'] }] },
    { id: 2, name: 'Dana Point', is_default: false, timezone: 'America/Chicago', services: [{ id: 1, name: 'Physical Therapy' }], therapists: [] },
    { id: 3, name: 'Mission Viejo', services: [{ id: 1, name: 'Physical Therapy' }] },
  ],
  services: [{ id: 1, name: 'Physical Therapy' }, { id: 2, name: 'Physical Therapy - Pelvic' }],
});

test('the staff shape parses, in the database order', () => {
  assert.deepEqual(clinicNames(STAFF), ['Laguna Niguel', 'Dana Point', 'Mission Viejo']);
  assert.deepEqual(STAFF.services, ['Physical Therapy', 'Physical Therapy - Pelvic']);
  assert.equal(STAFF.clinics[0].therapists[0].name, 'Priya Desai');
  assert.equal(STAFF.clinics[2].timezone, null);
});

test('the public shape (names only) parses too, and junk is dropped not thrown', () => {
  const pub = parseDirectory({ clinics: [{ name: 'A', services: ['X', 'X', ''] }, { name: '' }, null, 'B', { name: 'a' }] });
  assert.deepEqual(clinicNames(pub), ['A']);
  assert.deepEqual(pub.clinics[0].services, ['X']);
  assert.deepEqual(pub.services, ['X']); // no top-level list: every clinic's services
  assert.deepEqual(parseDirectory(null), EMPTY_DIRECTORY);
  assert.deepEqual(parseDirectory({ clinics: 'nope' }).clinics, []);
});

test('a clinic offers only its own services; no clinic chosen = every service', () => {
  assert.deepEqual(servicesAt(STAFF, 'Laguna Niguel'), ['Physical Therapy - Pelvic']);
  assert.deepEqual(servicesAt(STAFF, ' dana point '), ['Physical Therapy']);
  assert.deepEqual(servicesAt(STAFF, ''), ['Physical Therapy', 'Physical Therapy - Pelvic']);
  assert.deepEqual(servicesAt(STAFF, 'Irvine'), ['Physical Therapy', 'Physical Therapy - Pelvic']);
  assert.ok(offers(STAFF, 'Laguna Niguel', 'physical therapy - pelvic'));
  assert.ok(!offers(STAFF, 'Laguna Niguel', 'Physical Therapy'));
});

test('changing the clinic keeps the service only when the new clinic offers it', () => {
  assert.equal(keepService(STAFF, 'Mission Viejo', 'Physical Therapy'), 'Physical Therapy');
  assert.equal(keepService(STAFF, 'Laguna Niguel', 'Physical Therapy'), 'Physical Therapy - Pelvic');
  assert.equal(keepService(STAFF, 'Dana Point', 'physical therapy'), 'Physical Therapy');
  assert.equal(keepService(EMPTY_DIRECTORY, 'Dana Point', 'x'), '');
});

test('default clinic and time zone come from the database', () => {
  assert.equal(defaultClinic(STAFF), 'Laguna Niguel');
  assert.equal(defaultClinic(parseDirectory({ clinics: [{ name: 'B' }, { name: 'C' }] })), 'B');
  assert.equal(defaultClinic(EMPTY_DIRECTORY), '');
  assert.equal(clinicZone(STAFF, 'Dana Point', 'UTC'), 'America/Chicago');
  assert.equal(clinicZone(STAFF, 'Mission Viejo', 'America/New_York'), 'America/New_York');
  assert.equal(clinicZone(STAFF, 'Irvine', 'UTC'), 'UTC');
});

test('a pair the clinic does not offer gets a plain sentence', () => {
  assert.equal(notOfferedMessage(STAFF, 'Laguna Niguel', 'Physical Therapy'), 'Laguna Niguel only offers Physical Therapy - Pelvic.');
  assert.equal(notOfferedMessage(STAFF, 'Dana Point', 'Physical Therapy'), null);
  assert.equal(notOfferedMessage(STAFF, 'Irvine', 'Physical Therapy'), null);
  const two = parseDirectory({ clinics: [{ name: 'A', services: ['X', 'Y', 'Z'] }] });
  assert.equal(notOfferedMessage(two, 'A', 'W'), 'A only offers X, Y and Z.');
});
