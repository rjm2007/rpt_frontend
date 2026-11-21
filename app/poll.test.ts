import assert from 'node:assert/strict';
import test from 'node:test';
import { IDLE_AFTER_MS, shouldPoll } from './poll.ts';

const base = { now: 1_000_000, lastRun: 1_000_000 - 20_000, lastActivity: 1_000_000 - 1_000, visible: true, everyMs: 20_000 };

test('a tick runs while the tab is visible and the user was active in the last 5 minutes', () => {
  assert.equal(shouldPoll({ ...base, reason: 'tick' }), true);
  assert.equal(shouldPoll({ ...base, reason: 'tick', visible: false }), false);
  assert.equal(shouldPoll({ ...base, reason: 'tick', lastActivity: base.now - IDLE_AFTER_MS }), false);
  assert.equal(shouldPoll({ ...base, reason: 'tick', lastActivity: base.now - IDLE_AFTER_MS + 1 }), true);
  // A catch-up run just before the tick: the tick skips instead of polling twice.
  assert.equal(shouldPoll({ ...base, reason: 'tick', lastRun: base.now - 500 }), false);
});

test('coming back runs one catch-up only if a full interval has passed', () => {
  assert.equal(shouldPoll({ ...base, reason: 'return', lastRun: base.now - 60 * 60_000 }), true);
  assert.equal(shouldPoll({ ...base, reason: 'return', lastRun: base.now - 19_999 }), false);
  assert.equal(shouldPoll({ ...base, reason: 'return', lastRun: base.now - 20_000 }), true);
  assert.equal(shouldPoll({ ...base, reason: 'return', visible: false, lastRun: 0 }), false);
  assert.equal(IDLE_AFTER_MS, 5 * 60_000);
});
