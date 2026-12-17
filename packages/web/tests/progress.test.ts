import { describe, expect, it } from 'vitest';
import type { JobEvent } from '../src/api';
import { applyEvent, formatElapsed, initialView, LogBuffer } from '../src/progress';

describe('applyEvent', () => {
  it('follows the state events and remembers the last running phase', () => {
    let view = initialView('queued');
    view = applyEvent(view, { type: 'state', state: 'generating' });
    view = applyEvent(view, { type: 'state', state: 'building' });
    expect(view.state).toBe('building');
    expect(view.lastPhase).toBe('building');
    view = applyEvent(view, { type: 'state', state: 'cancelled' });
    expect(view.state).toBe('cancelled');
    expect(view.lastPhase).toBe('building');
  });

  it('keeps the ISO path of a done event and the error of a failed build', () => {
    const done = applyEvent(
      applyEvent(initialView('testing'), { type: 'done', isoPath: '/d/out/x-amd64.iso' }),
      { type: 'state', state: 'done' },
    );
    expect(done).toMatchObject({ state: 'done', isoPath: '/d/out/x-amd64.iso' });

    const failed = applyEvent(
      applyEvent(initialView('building'), {
        type: 'error',
        phase: 'building',
        tail: ['E: boom'],
        reason: 'interrupted',
      }),
      { type: 'state', state: 'failed' },
    );
    expect(failed).toMatchObject({
      state: 'failed',
      error: { phase: 'building', tail: ['E: boom'], reason: 'interrupted' },
    });
  });

  it('gives the same view when a snapshot is replayed after a reconnection', () => {
    const events: JobEvent[] = [
      { type: 'state', state: 'building' },
      { type: 'error', phase: 'building', tail: ['E: boom'] },
      { type: 'state', state: 'failed' },
    ];
    const once = events.reduce(applyEvent, initialView('queued'));
    const twice = events.reduce(applyEvent, once);
    expect(twice).toEqual(once);
  });
});

describe('LogBuffer', () => {
  it('stores lines by their sequence number, so a replayed history adds nothing', () => {
    const log = new LogBuffer();
    log.put(1, 'a');
    log.put(2, 'b');
    log.put(1, 'a');
    log.put(2, 'b');
    log.put(3, 'c');
    expect(log.length).toBe(3);
    expect(log.tail(10)).toEqual({ start: 0, lines: ['a', 'b', 'c'] });
  });

  it('returns only the last lines with the index of the first one', () => {
    const log = new LogBuffer();
    for (let seq = 1; seq <= 5; seq++) log.put(seq, `line ${seq}`);
    expect(log.tail(2)).toEqual({ start: 3, lines: ['line 4', 'line 5'] });
  });

  it('ignores invalid sequence numbers', () => {
    const log = new LogBuffer();
    log.put(0, 'zero');
    log.put(-1, 'negative');
    log.put(1.5, 'fraction');
    expect(log.length).toBe(0);
  });
});

describe('formatElapsed', () => {
  it('formats minutes and hours', () => {
    expect(formatElapsed(7_000)).toBe('0:07');
    expect(formatElapsed(754_000)).toBe('12:34');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
    expect(formatElapsed(-5)).toBe('0:00');
  });
});
