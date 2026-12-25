import { useSyncExternalStore } from 'react';

export const STEPS = [
  'base',
  'desktop',
  'packages',
  'appearance',
  'system',
  'scripts',
  'review',
] as const;

export type StepId = (typeof STEPS)[number];

export type Route =
  | { name: 'step'; step: StepId }
  | { name: 'build'; id: string }
  | { name: 'builds' }
  | { name: 'doctor' }
  | { name: 'about' };

const FIRST: Route = { name: 'step', step: 'base' };

const FIELD_STEPS: Record<string, StepId> = {
  name: 'base',
  version: 'base',
  base: 'base',
  desktop: 'desktop',
  packages: 'packages',
  appearance: 'appearance',
  system: 'system',
  firstBoot: 'scripts',
};

const listeners = new Set<() => void>();

function isStep(value: string): value is StepId {
  return (STEPS as readonly string[]).includes(value);
}

export function stepOfPath(path: string): StepId {
  const field = /^[A-Za-z]+/.exec(path)?.[0];
  return (field !== undefined ? FIELD_STEPS[field] : undefined) ?? 'review';
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseRoute(hash: string): Route {
  const parts = hash
    .replace(/^#\/?/, '')
    .split('/')
    .filter((part) => part !== '');
  const [head, arg] = parts;
  if (parts.length === 2 && head === 'step' && arg !== undefined && isStep(arg))
    return { name: 'step', step: arg };
  if (parts.length === 2 && head === 'builds' && arg !== undefined)
    return { name: 'build', id: decoded(arg) };
  if (parts.length === 1 && head === 'builds') return { name: 'builds' };
  if (parts.length === 1 && head === 'doctor') return { name: 'doctor' };
  if (parts.length === 1 && head === 'about') return { name: 'about' };
  return FIRST;
}

export function routeHref(route: Route): string {
  if (route.name === 'step') return `#/step/${route.step}`;
  if (route.name === 'build') return `#/builds/${encodeURIComponent(route.id)}`;
  if (route.name === 'builds') return '#/builds';
  if (route.name === 'about') return '#/about';
  return '#/doctor';
}

export function navigate(route: Route): void {
  const href = routeHref(route);
  if (window.location.hash !== href) window.location.hash = href;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('hashchange', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('hashchange', listener);
  };
}

const currentHash = (): string => window.location.hash;

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, currentHash, currentHash));
}
