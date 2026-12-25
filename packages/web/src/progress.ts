import type { Job, JobEvent, JobState } from './api';

export const PHASES = ['queued', 'generating', 'building', 'testing', 'done'] as const;

export type Phase = (typeof PHASES)[number];

export type BuildError = { phase: string; tail: string[]; reason?: 'interrupted' };

export interface BuildView {
  state: JobState;
  lastPhase: Phase;
  isoPath?: string;
  error?: BuildError;
}

const RUNNING: ReadonlySet<JobState> = new Set(['queued', 'generating', 'building', 'testing']);

export function isRunning(state: JobState): boolean {
  return RUNNING.has(state);
}

export function initialView(state: JobState): BuildView {
  return { state, lastPhase: isRunning(state) ? (state as Phase) : 'queued' };
}

export function viewOfJob(job: Job): BuildView {
  return {
    ...initialView(job.state),
    ...(job.isoPath === undefined ? {} : { isoPath: job.isoPath }),
    ...(job.error === undefined ? {} : { error: job.error }),
  };
}

export function applyEvent(view: BuildView, event: JobEvent): BuildView {
  switch (event.type) {
    case 'state':
      return {
        ...view,
        state: event.state,
        ...(isRunning(event.state) ? { lastPhase: event.state as Phase } : {}),
      };
    case 'done':
      return { ...view, isoPath: event.isoPath };
    case 'error': {
      const { type: _type, ...error } = event;
      return { ...view, error };
    }
    default:
      return view;
  }
}

const ESCAPE = String.fromCharCode(27);
const BELL = String.fromCharCode(7);
const TERMINAL_CODES = new RegExp(
  `${ESCAPE}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BELL}${ESCAPE}]*(?:${BELL}|${ESCAPE}\\\\)|[ -/]*[0-Z\\\\^-~])`,
  'g',
);

export function plainLine(line: string): string {
  const states = line.replace(TERMINAL_CODES, '').split('\r');
  return states.findLast((state) => state !== '') ?? '';
}

export class LogBuffer {
  private readonly lines: string[] = [];

  put(seq: number, line: string): void {
    if (!Number.isInteger(seq) || seq < 1) return;
    this.lines[seq - 1] = plainLine(line);
  }

  get length(): number {
    return this.lines.length;
  }

  tail(count: number): { start: number; lines: string[] } {
    const start = Math.max(0, this.lines.length - count);
    return { start, lines: Array.from(this.lines.slice(start), (line) => line ?? '') };
  }
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}
