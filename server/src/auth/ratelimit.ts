interface Entry {
  failures: number;
  blockedUntil: number;
  last: number;
}

interface Policy {
  /** Failures allowed; the next attempt has to wait. */
  free: number;
  /** First wait in ms; it doubles with every further failure. */
  base: number;
  /** Longest wait in ms. */
  cap: number;
}

const MAX_KEYS = 5_000;
const FORGET_AFTER = 60 * 60_000;

/** Failure counter with exponential backoff for one kind of key (an IP address or a user name). */
class Bucket {
  private readonly entries = new Map<string, Entry>();
  constructor(private readonly policy: Policy) {}

  retryAfter(key: string, now: number): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    if (now - e.last > FORGET_AFTER) {
      this.entries.delete(key);
      return 0;
    }
    return Math.max(0, e.blockedUntil - now);
  }

  fail(key: string, now: number): void {
    const e = this.entries.get(key) ?? { failures: 0, blockedUntil: 0, last: now };
    e.failures++;
    e.last = now;
    const over = e.failures - this.policy.free + 1;
    if (over > 0) e.blockedUntil = now + Math.min(this.policy.cap, this.policy.base * 2 ** (over - 1));
    this.entries.delete(key);
    this.entries.set(key, e);
    if (this.entries.size > MAX_KEYS) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }

  reset(key: string): void {
    this.entries.delete(key);
  }
}

export interface LimitResult {
  ok: boolean;
  /** Seconds to wait when not ok. */
  retryAfter: number;
}

/**
 * Login attempts are limited per client address and per user name (known or not, so the answer
 * does not reveal which names exist). Waits grow exponentially and are capped; a successful
 * sign-in clears the user name's count, not the address's.
 */
export class LoginLimiter {
  private readonly byIp = new Bucket({ free: 10, base: 2_000, cap: 15 * 60_000 });
  private readonly byUser = new Bucket({ free: 5, base: 1_000, cap: 5 * 60_000 });

  constructor(private readonly clock: () => number = Date.now) {}

  check(ip: string, username: string): LimitResult {
    const now = this.clock();
    const wait = Math.max(this.byIp.retryAfter(ip, now), this.byUser.retryAfter(username, now));
    return { ok: wait === 0, retryAfter: Math.ceil(wait / 1000) };
  }

  failure(ip: string, username: string): void {
    const now = this.clock();
    this.byIp.fail(ip, now);
    this.byUser.fail(username, now);
  }

  success(username: string): void {
    this.byUser.reset(username);
  }
}
