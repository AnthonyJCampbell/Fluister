// Real Clock (SPEC §3.3): wall-clock milliseconds and Node timers. Test mode uses FakeClock instead.
import type { Clock } from '@fluister/core/contracts/ports';

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout(fn, ms) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};
