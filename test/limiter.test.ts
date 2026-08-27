import { describe, expect, it } from 'vitest';
import { Limiter } from '@/lib/ssh/limiter';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Limiter', () => {
  it('never runs more than max tasks at once and completes them all in order of arrival', async () => {
    const lim = new Limiter(3);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const tasks = Array.from({ length: 20 }, (_, i) =>
      lim.run(async () => {
        started.push(i);
        running++;
        peak = Math.max(peak, running);
        await sleep(5 + (i % 3) * 3);
        running--;
        return i;
      }),
    );
    const results = await Promise.all(tasks);
    expect(results).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(peak).toBe(3);
    expect(started).toEqual(Array.from({ length: 20 }, (_, i) => i)); // FIFO
    expect(lim.inFlight).toBe(0);
  });

  it('releases the slot when a task throws', async () => {
    const lim = new Limiter(1);
    await expect(lim.run(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(lim.inFlight).toBe(0);
    await expect(lim.run(async () => 'ok')).resolves.toBe('ok');
  });

  it('rejects a non-positive max', () => {
    expect(() => new Limiter(0)).toThrow();
  });
});
