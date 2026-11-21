// Background polls run only while someone is looking: the tab is visible and the user did something
// in the last 5 minutes. A tab left open for hours used to keep polling the server all day.
export const IDLE_AFTER_MS = 5 * 60_000;
const ACTIVITY_EVENTS = ['mousemove', 'keydown', 'pointerdown', 'scroll', 'touchstart', 'wheel'] as const;

export type PollMoment = {
  reason: 'tick' | 'return';  // the timer fired, or the user came back (tab shown / active after idle)
  now: number;
  lastRun: number;
  lastActivity: number;
  visible: boolean;
  everyMs: number;
};

// Pure, so it is unit-tested. A tick runs on its own cadence (half an interval guards against a
// catch-up run just before it); a return runs one catch-up only if a full interval has passed.
export function shouldPoll({ reason, now, lastRun, lastActivity, visible, everyMs }: PollMoment): boolean {
  if (!visible || now - lastActivity >= IDLE_AFTER_MS) return false;
  return now - lastRun >= (reason === 'tick' ? everyMs / 2 : everyMs);
}

// Calls run every everyMs while shouldPoll allows it. The caller makes the first call itself.
// Returns a stop function.
export function startPoll(run: () => void, everyMs: number): () => void {
  let lastRun = Date.now();
  let lastActivity = lastRun;
  const visible = () => document.visibilityState === 'visible';
  function check(reason: PollMoment['reason']) {
    const now = Date.now();
    if (!shouldPoll({ reason, now, lastRun, lastActivity, visible: visible(), everyMs })) return;
    lastRun = now;
    run();
  }
  function onActivity() {
    const now = Date.now();
    const wasIdle = now - lastActivity >= IDLE_AFTER_MS;
    lastActivity = now;
    if (wasIdle) check('return');
  }
  function onVisibility() {
    if (!visible()) return;
    lastActivity = Date.now();  // switching back to the tab is activity
    check('return');
  }
  const interval = window.setInterval(() => check('tick'), everyMs);
  for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { passive: true, capture: true });
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.clearInterval(interval);
    for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, { capture: true });
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
