import assert from 'node:assert/strict';
import test from 'node:test';
import { changeBody, createBody, draftOf, choicesFor, draftProblem, marked, namesOf, signInStatus, toggled, type Person } from './team.ts';
import { accessKey, dropOldAccess, dropSharedStorage, forgetAccess, locationOptions, userKey, type Viewer } from './viewer.ts';

const OFFICES = [{ id: 1, name: 'North' }, { id: 2, name: 'South' }, { id: 3, name: 'West' }];
const SERVICES = [{ id: 10, name: 'Knee', is_active: true }, { id: 11, name: 'Old', is_active: false }];
const PERSON: Person = {
  id: 5, name: 'Desk One', email: 'desk@example.test', role: 'employee', all_offices: false, office_ids: [1],
  all_services: true, service_ids: [], is_active: true, google_linked: false, password_login: false, last_login_at: null, is_you: false,
};
const VIEWER: Viewer = { staff_id: 5, user_id: 'staff-5', name: 'Desk One', role: 'employee', all_offices: false, offices: [OFFICES[0]], all_services: true, services: [] };

test('a new person needs a name, an address and at least one office and service', () => {
  const draft = { ...draftOf(), name: 'New', email: 'new@example.test' };
  assert.equal(draftProblem(draft), 'Choose at least one office.');
  assert.equal(draftProblem({ ...draft, office_ids: [1], all_services: false }), 'Choose at least one service.');
  assert.equal(draftProblem({ ...draft, all_offices: true }), '');
  assert.equal(draftProblem({ ...draft, role: 'super_admin' }), '');
  assert.equal(draftProblem({ ...draft, name: ' ' }), 'Enter a name.');
  assert.equal(draftProblem({ ...draft, email: '' }), 'Enter a full email address.');
  assert.equal(draftProblem({ ...draft, email: 'admin' }), 'Enter a full email address.');
});

test('an admin is always sent with everything, staff with exactly their choice', () => {
  const draft = { ...draftOf(), name: ' New ', email: 'new@example.test', office_ids: [2], all_services: false, service_ids: [10] };
  assert.deepEqual(createBody(draft), { name: 'New', email: 'new@example.test', role: 'employee', all_offices: false, office_ids: [2], all_services: false, service_ids: [10] });
  assert.deepEqual(createBody({ ...draft, role: 'super_admin' }), { name: 'New', email: 'new@example.test', role: 'super_admin', all_offices: true, office_ids: [], all_services: true, service_ids: [] });
});

test('an edit sends only what changed, and never your own access', () => {
  const draft = draftOf(PERSON);
  assert.equal(changeBody(draft, PERSON), null);
  assert.deepEqual(changeBody({ ...draft, name: 'Desk Two' }, PERSON), { name: 'Desk Two' });
  assert.deepEqual(changeBody({ ...draft, office_ids: [2, 1] }, PERSON), { role: 'employee', all_offices: false, office_ids: [2, 1], all_services: true, service_ids: [] });
  assert.equal(changeBody({ ...draft, office_ids: [1, 2] }, { ...PERSON, office_ids: [2, 1] }), null);
  assert.equal(changeBody({ ...draft, role: 'super_admin' }, { ...PERSON, is_you: true }), null);
  assert.equal(draftProblem({ ...draft, email: '' }, { ...PERSON, email: null, password_login: true }), '');
});

test('the list names offices, services and how someone signs in', () => {
  assert.equal(namesOf(true, [], OFFICES, 'All offices'), 'All offices');
  assert.equal(namesOf(false, [3, 1], OFFICES, 'All offices'), 'North, West');
  assert.equal(namesOf(false, [], OFFICES, 'All offices'), 'None');
  assert.deepEqual([toggled([1], 2, true), toggled([1, 2], 1, false)], [[1, 2], [2]]);
  assert.equal(signInStatus(PERSON), 'Waiting for first Google sign-in');
  assert.equal(signInStatus({ ...PERSON, google_linked: true, is_active: false }), 'Switched off');
});

test('the location picker shows only the offices a person has', () => {
  assert.deepEqual(locationOptions(VIEWER, ['North']).map((item) => item.label), ['North']);
  assert.deepEqual(locationOptions({ ...VIEWER, offices: OFFICES.slice(0, 2) }, ['North', 'South']).map((item) => item.label), ['All my offices', 'North', 'South']);
  assert.deepEqual(locationOptions({ ...VIEWER, all_offices: true, offices: OFFICES }, ['North']).map((item) => item.label), ['All Locations', 'North']);
});

test('an access change is noticed; the order of offices is not one', () => {
  const two = { ...VIEWER, offices: [OFFICES[0], OFFICES[1]] };
  assert.equal(accessKey(two), accessKey({ ...two, name: 'Renamed', offices: [OFFICES[1], OFFICES[0]] }));
  assert.notEqual(accessKey(two), accessKey(VIEWER));
  assert.notEqual(accessKey(VIEWER), accessKey({ ...VIEWER, all_services: false }));
  assert.notEqual(accessKey(VIEWER), accessKey({ ...VIEWER, role: 'super_admin' }));
});

test('browser storage is per person, and what was shared before is removed', () => {
  assert.notEqual(userKey('rpt-location', 'staff-5'), userKey('rpt-location', 'staff-6'));
  const removed: string[] = [];
  const store = { removeItem: (key: string) => { removed.push(key); } };
  dropSharedStorage(store, store);
  assert.deepEqual(removed, ['rpt-location', 'rpt-assistant-chats', 'rpt-sms-agent-test-chats-v1', 'rpt-leads-list']);
});

test('a closed office stays with who has it, is named closed, and is offered to nobody else', () => {
  const offices = marked([{ ...OFFICES[0], is_active: true }, { ...OFFICES[1], is_active: false }], 'closed');
  const person = { ...PERSON, office_ids: [1, 2] };
  assert.equal(namesOf(false, person.office_ids, offices, 'All offices'), 'North, South (closed)');
  assert.deepEqual(choicesFor(offices, person.office_ids).map((office) => office.id), [1, 2]);
  assert.deepEqual(choicesFor(offices, []).map((office) => office.id), [1]);
  assert.deepEqual(choicesFor(SERVICES, []).map((service) => service.id), [10]);
  const draft = draftOf(person);
  assert.deepEqual(changeBody({ ...draft, name: 'Desk Two' }, person), { name: 'Desk Two' });
  assert.deepEqual(changeBody({ ...draft, office_ids: toggled(draft.office_ids, 2, false) }, person)?.office_ids, [1]);
});

test('stored chats go when the access changes, also while the person was away', () => {
  const kept = new Map([['rpt-assistant-chats:staff-5', 'old'], ['rpt-sms-agent-test-chats-v1:staff-5', 'old'],
    ['rpt-leads-list:staff-5', 'old'], ['rpt-assistant-chats:staff-6', 'theirs'], ['rpt-location:staff-5', 'North']]);
  const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } };
  const chats = 'rpt-assistant-chats:staff-5';
  dropOldAccess(store, store, VIEWER);
  assert.deepEqual([...kept.keys()].sort(), ['rpt-access:staff-5', 'rpt-assistant-chats:staff-6', 'rpt-location:staff-5']);
  kept.set(chats, 'new');
  dropOldAccess(store, store, { ...VIEWER, name: 'Renamed' });
  assert.equal(kept.get(chats), 'new');
  for (const change of [{ offices: [OFFICES[1]] }, { all_services: false, services: [SERVICES[0]] }, { role: 'super_admin' as const }]) {
    dropOldAccess(store, store, VIEWER);
    kept.set(chats, 'old');
    dropOldAccess(store, store, { ...VIEWER, ...change });
    assert.equal(kept.has(chats), false);
  }
  // A tab with the old access saved a chat after another tab had already cleaned up.
  kept.set(chats, 'late');
  forgetAccess(store, 'staff-5');
  dropOldAccess(store, store, { ...VIEWER, role: 'super_admin' });
  assert.equal(kept.has(chats), false);
});
