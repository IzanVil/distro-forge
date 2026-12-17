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
import { api, type DoctorCheck, serverUnreachable } from './api';

export const CHECK_IDS = [
  'podman',
  'podman-rootless',
  'qemu',
  'kvm',
  'disk',
  'shellcheck',
] as const satisfies readonly DoctorCheck['id'][];

export function isKnownCheck(id: string): id is DoctorCheck['id'] {
  return (CHECK_IDS as readonly string[]).includes(id);
}

export interface DoctorState {
  status: 'loading' | 'ready' | 'failed';
  checks: DoctorCheck[];
  ok: boolean;
  offline: boolean;
  refresh(): void;
}

const DoctorContext = createContext<DoctorState | undefined>(undefined);

export function DoctorProvider({ children }: { children?: ReactNode }) {
  const [status, setStatus] = useState<DoctorState['status']>('loading');
  const [checks, setChecks] = useState<DoctorCheck[]>([]);
  const [offline, setOffline] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(() => {
    const ticket = ++latest.current;
    setStatus('loading');
    api.doctor().then(
      (found) => {
        if (ticket !== latest.current) return;
        setChecks(found);
        setOffline(false);
        setStatus('ready');
      },
      (error: unknown) => {
        if (ticket !== latest.current) return;
        setOffline(serverUnreachable(error));
        setStatus('failed');
      },
    );
  }, []);

  useEffect(refresh, [refresh]);

  const value = useMemo<DoctorState>(
    () => ({
      status,
      checks,
      offline,
      ok: status === 'ready' && checks.every((c) => c.ok),
      refresh,
    }),
    [status, checks, offline, refresh],
  );
  return createElement(DoctorContext.Provider, { value }, children);
}

export function useDoctor(): DoctorState {
  const state = useContext(DoctorContext);
  if (state === undefined) throw new Error('useDoctor must be used inside DoctorProvider');
  return state;
}
