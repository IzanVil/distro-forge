import {
  BLUEPRINT_VERSION,
  type Blueprint,
  defaultBlueprint,
  type FieldError,
  isFieldErrorCode,
} from '@distro-forge/core';
import type { TFunction } from 'i18next';
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { api } from './api';
import { readStored, writeStored } from './storage';

export const DRAFT_KEY = 'distro-forge.draft';

export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

export type Validation = 'pending' | 'valid' | 'invalid' | 'unavailable';

export interface BlueprintState {
  blueprint: Blueprint;
  set(patch: DeepPartial<Blueprint>): void;
  reset(): void;
  replace(blueprint: Blueprint): void;
  errors: Record<string, string>;
  validation: Validation;
  showErrors(errors: FieldError[]): void;
  draftKept: boolean;
}

type Validate = (bp: Blueprint) => Promise<FieldError[]>;

const DEFAULT_VALIDATE_DELAY_MS = 400;

const BlueprintContext = createContext<BlueprintState | undefined>(undefined);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameKind(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b);
  if (isRecord(a)) return isRecord(b);
  return typeof a === typeof b;
}

export function merge<T>(base: T, patch: NoInfer<DeepPartial<T>>): T {
  if (!isRecord(base) || !isRecord(patch)) return patch as T;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = result[key];
    result[key] = isRecord(current) && isRecord(value) ? merge(current, value) : value;
  }
  return result as T;
}

function restore<T>(base: T, saved: unknown): T {
  if (!isRecord(base)) return sameKind(base, saved) ? (saved as T) : base;
  if (!isRecord(saved)) return base;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base))
    result[key] = key in saved ? restore(value, saved[key]) : value;
  return result as T;
}

function parseDraft(raw: string | null): Blueprint {
  if (raw === null) return defaultBlueprint();
  try {
    const saved: unknown = JSON.parse(raw);
    if (!isRecord(saved) || saved.version !== BLUEPRINT_VERSION) return defaultBlueprint();
    return restore(defaultBlueprint(), saved);
  } catch {
    return defaultBlueprint();
  }
}

export function fieldErrorText(error: FieldError, t: TFunction): string {
  return isFieldErrorCode(error.code)
    ? t(`fieldErrors.${error.code}`, { replace: error.params ?? {} })
    : error.message;
}

function byPath(errors: FieldError[], t: TFunction): Record<string, string> {
  const map: Record<string, string> = {};
  for (const error of errors) {
    const text = fieldErrorText(error, t);
    map[error.path] = map[error.path] === undefined ? text : `${map[error.path]}\n${text}`;
  }
  return map;
}

export function BlueprintProvider({
  children,
  validate = api.validate,
  validateDelayMs = DEFAULT_VALIDATE_DELAY_MS,
}: {
  children?: ReactNode;
  validate?: Validate;
  validateDelayMs?: number;
}) {
  const alreadyStored = useRef(new WeakSet<Blueprint>());
  const [blueprint, setBlueprint] = useState<Blueprint>(() => {
    const draft = readStored(DRAFT_KEY);
    const loaded = parseDraft(draft);
    if (draft !== null) alreadyStored.current.add(loaded);
    return loaded;
  });
  const { t } = useTranslation();
  const [found, setFound] = useState<FieldError[]>([]);
  const errors = useMemo(() => byPath(found, t), [found, t]);
  const [validation, setValidation] = useState<Validation>('pending');
  const latest = useRef(0);
  const [draftKept, setDraftKept] = useState(true);

  useEffect(() => {
    if (alreadyStored.current.has(blueprint)) return;
    setDraftKept(writeStored(DRAFT_KEY, JSON.stringify(blueprint)));
  }, [blueprint]);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== DRAFT_KEY || event.newValue === null) return;
      const received = parseDraft(event.newValue);
      alreadyStored.current.add(received);
      setBlueprint(received);
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  useEffect(() => {
    const ticket = ++latest.current;
    setValidation('pending');
    const timer = setTimeout(() => {
      validate(blueprint).then(
        (result) => {
          if (ticket !== latest.current) return;
          setFound(result);
          setValidation(result.length === 0 ? 'valid' : 'invalid');
        },
        () => {
          if (ticket === latest.current) setValidation('unavailable');
        },
      );
    }, validateDelayMs);
    return () => clearTimeout(timer);
  }, [blueprint, validate, validateDelayMs]);

  const set = useCallback(
    (patch: DeepPartial<Blueprint>) => setBlueprint((current) => merge(current, patch)),
    [],
  );
  const reset = useCallback(() => setBlueprint(defaultBlueprint()), []);
  const replace = useCallback((next: Blueprint) => setBlueprint(next), []);
  const showErrors = useCallback((result: FieldError[]) => {
    latest.current += 1;
    setFound(result);
    setValidation(result.length === 0 ? 'valid' : 'invalid');
  }, []);

  const value = useMemo<BlueprintState>(
    () => ({ blueprint, set, reset, replace, errors, validation, showErrors, draftKept }),
    [blueprint, set, reset, replace, errors, validation, showErrors, draftKept],
  );
  return createElement(BlueprintContext.Provider, { value }, children);
}

export function useBlueprint(): BlueprintState {
  const state = useContext(BlueprintContext);
  if (state === undefined) throw new Error('useBlueprint must be used inside BlueprintProvider');
  return state;
}
