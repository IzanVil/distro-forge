import { describe, expect, it } from 'vitest';
import type { JobEvent } from '../src/api';
import { applyEvent, formatElapsed, initialView, LogBuffer, plainLine } from '../src/progress';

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

describe('plainLine', () => {
  it('removes the colours and cursor moves a terminal would act on', () => {
    expect(plainLine('[\u001b[0;32m  OK  \u001b[0m] Started \u001b[0;1;39mcron\u001b[0m.')).toBe(
      '[  OK  ] Started cron.',
    );
    expect(plainLine('\u001bM\u001b[K[\u001b[0;1;31m*\u001b[0m] Job start running')).toBe(
      '[*] Job start running',
    );
    expect(plainLine('\u001b]0;title\u0007text \u001b[?25l')).toBe('text ');
    expect(plainLine('\u001bc\u001b(B\u001b[mreset \u001b7\u001b8done')).toBe('reset done');
  });

  it('keeps only the last state of a line that rewrites itself', () => {
    expect(plainLine('(Reading database ... \r(Reading database ... 5%\r(12 files.)')).toBe(
      '(12 files.)',
    );
    expect(plainLine('100% done\r')).toBe('100% done');
  });

  it('leaves ordinary lines alone', () => {
    for (const line of ['', 'E: [arch=amd64] 100% [broken', 'año 日本 {a}'])
      expect(plainLine(line)).toBe(line);
  });
});

describe('LogBuffer', () => {
  it('stores readable lines', () => {
    const log = new LogBuffer();
    log.put(1, '\u001b[1mbold\u001b[0m');
    expect(log.tail(1).lines).toEqual(['bold']);
  });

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
