export type BuildPhase = 'preparing' | 'building' | 'packaging';

export type BuildEvent =
  | { type: 'phase'; phase: BuildPhase }
  | { type: 'log'; line: string }
  | { type: 'done'; isoPath: string }
  | { type: 'failed'; phase: BuildPhase; tail: string[] }
  | { type: 'cancelled' };

const PHASE_ORDER: readonly BuildPhase[] = ['preparing', 'building', 'packaging'];

const STAGE_PATTERN = /^\[[^\]]*\] lb (chroot|installer|binary)(?:\s|$)/;

export function phaseFromLine(line: string): BuildPhase | undefined {
  const stage = STAGE_PATTERN.exec(line)?.[1];
  if (stage === undefined) return undefined;
  return stage === 'binary' ? 'packaging' : 'building';
}

export function isLaterPhase(candidate: BuildPhase, current: BuildPhase): boolean {
  return PHASE_ORDER.indexOf(candidate) > PHASE_ORDER.indexOf(current);
}
