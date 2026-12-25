import { describe, it, expect, vi } from 'vitest';
import { retryWhenBusy, busyWaitMs, busyStore, MAX_TRIES, LONGEST_WAIT_MS } from './busyRetry';

const busy = (retryAfterSeconds = 3) =>
  Object.assign(new Error('busy'), { code: 'BUSY', retryAfterSeconds });
const noSleep = () => {
  /** @type {number[]} */
  const waits = [];
  return {
    waits,
    sleep: async (/** @type {number} */ ms) => void waits.push(ms),
    random: () => 0.5,
  };
};

describe('retryWhenBusy', () => {
  it('waits Retry-After plus a random delay, then sends again, and returns the answer', async () => {
    const { waits, sleep, random } = noSleep();
    const send = vi.fn().mockRejectedValueOnce(busy(3)).mockResolvedValueOnce('ok');
    await expect(retryWhenBusy(send, { sleep, random })).resolves.toBe('ok');
    expect(send).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([3000 + 0.5 * 3000 * 1]);
  });

  it('shows "busy" only while it waits', async () => {
    /** @type {boolean[]} */
    const seen = [];
    const stop = busyStore.subscribe(() => seen.push(busyStore.get()));
    const send = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce('ok');
    await retryWhenBusy(send, noSleep());
    stop();
    expect(seen).toEqual([true, false]);
  });

  it('never sends two at once: each attempt starts after the last one has ended', async () => {
    let running = 0;
    let most = 0;
    let n = 0;
    const send = async () => {
      running += 1;
      most = Math.max(most, running);
      await Promise.resolve();
      running -= 1;
      if (++n < 3) throw busy();
      return 'ok';
    };
    await retryWhenBusy(send, noSleep());
    expect(most).toBe(1);
    expect(n).toBe(3);
  });

  it('gives up after a few tries and reports the last BUSY', async () => {
    const send = vi.fn().mockRejectedValue(busy());
    await expect(retryWhenBusy(send, noSleep())).rejects.toMatchObject({ code: 'BUSY' });
    expect(send).toHaveBeenCalledTimes(MAX_TRIES);
    expect(busyStore.get()).toBe(false);
  });

  it('does not retry any other answer: a wrong password, a 429, a network error go to the page at once', async () => {
    for (const error of [
      Object.assign(new Error('x'), { code: 'UNAUTHORIZED' }),
      Object.assign(new Error('x'), { code: 'RATE_LIMITED' }),
      Object.assign(new Error('x'), { code: 'NETWORK_ERROR' }),
    ]) {
      const send = vi.fn().mockRejectedValue(error);
      await expect(retryWhenBusy(send, noSleep())).rejects.toBe(error);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it('the wait grows with the attempt, is spread by the random delay, and is capped', () => {
    expect(busyWaitMs(busy(2), 1, () => 0)).toBe(2000);
    expect(busyWaitMs(busy(2), 1, () => 1)).toBe(4000);
    expect(busyWaitMs(busy(2), 4, () => 1)).toBe(10000);
    expect(busyWaitMs(busy(20), 5, () => 1)).toBe(LONGEST_WAIT_MS);
    expect(busyWaitMs(new Error('no header'), 1, () => 0)).toBe(2000);
  });
});
