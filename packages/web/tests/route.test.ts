import { describe, expect, it } from 'vitest';
import { parseRoute, routeHref, STEPS, stepOfPath } from '../src/route';

const ID = '7f1c2a9e-3b4d-4e5f-8a6b-1c2d3e4f5a6b';

describe('routes', () => {
  it('has the seven wizard steps in order', () => {
    expect(STEPS).toEqual([
      'base',
      'desktop',
      'packages',
      'appearance',
      'system',
      'scripts',
      'review',
    ]);
  });

  it('opens the first step by default and for unknown addresses', () => {
    expect(parseRoute('')).toEqual({ name: 'step', step: 'base' });
    expect(parseRoute('#/')).toEqual({ name: 'step', step: 'base' });
    expect(parseRoute('#/step/nope')).toEqual({ name: 'step', step: 'base' });
    expect(parseRoute('#/somewhere/else')).toEqual({ name: 'step', step: 'base' });
  });

  it('parses steps, builds and the doctor', () => {
    expect(parseRoute('#/step/packages')).toEqual({ name: 'step', step: 'packages' });
    expect(parseRoute('#/builds')).toEqual({ name: 'builds' });
    expect(parseRoute(`#/builds/${ID}`)).toEqual({ name: 'build', id: ID });
    expect(parseRoute('#/doctor')).toEqual({ name: 'doctor' });
    expect(parseRoute('#/about')).toEqual({ name: 'about' });
  });

  it('reads a build address with a broken escape as a build that does not exist', () => {
    expect(parseRoute('#/builds/%')).toEqual({ name: 'build', id: '%' });
    expect(parseRoute('#/builds/%E0%A4%A')).toEqual({ name: 'build', id: '%E0%A4%A' });
  });

  it('builds addresses that parse back to the same route', () => {
    for (const route of [
      { name: 'step', step: 'scripts' } as const,
      { name: 'build', id: ID } as const,
      { name: 'builds' } as const,
      { name: 'doctor' } as const,
      { name: 'about' } as const,
    ]) {
      expect(parseRoute(routeHref(route))).toEqual(route);
    }
  });
});

describe('stepOfPath', () => {
  it('maps every blueprint field path to the step that edits it', () => {
    expect(stepOfPath('name')).toBe('base');
    expect(stepOfPath('version')).toBe('base');
    expect(stepOfPath('base.mirror')).toBe('base');
    expect(stepOfPath('desktop.displayManager')).toBe('desktop');
    expect(stepOfPath('packages.add[3]')).toBe('packages');
    expect(stepOfPath('appearance.wallpaperColor')).toBe('appearance');
    expect(stepOfPath('system.hostname')).toBe('system');
    expect(stepOfPath('firstBoot.scripts[0].content')).toBe('scripts');
    expect(stepOfPath('')).toBe('review');
  });
});
