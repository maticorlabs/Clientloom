/** All modules take the time from a clock object, so tests can set it. */
export const systemClock = { now: () => Date.now() };

export const iso = (ms) => new Date(ms).toISOString();
export const nowIso = (clock) => iso(clock.now());

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
