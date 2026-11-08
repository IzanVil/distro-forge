import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, type DoctorCheck } from './api';

export const CHECK_IDS = ['podman', 'podman-rootless', 'qemu', 'kvm', 'disk', 'shellcheck'] as const satisfies readonly DoctorCheck['id'][];

export const FIX_COMMANDS: Record<DoctorCheck['id'], string[]> = {
  podman: ['sudo dnf install podman'],
  'podman-rootless': ['sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 $USER', 'podman system migrate'],
  qemu: ['sudo dnf install qemu-system-x86'],
  kvm: ['sudo usermod -aG kvm $USER'],
  disk: ['podman system prune'],
  shellcheck: ['sudo dnf install ShellCheck'],
};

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
        setOffline(error instanceof ApiError && error.status === 0);
        setStatus('failed');
      },
    );
  }, []);

  useEffect(refresh, [refresh]);

  const value = useMemo<DoctorState>(
    () => ({ status, checks, offline, ok: status === 'ready' && checks.every((c) => c.ok), refresh }),
    [status, checks, offline, refresh],
  );
  return createElement(DoctorContext.Provider, { value }, children);
}

export function useDoctor(): DoctorState {
  const state = useContext(DoctorContext);
  if (state === undefined) throw new Error('useDoctor must be used inside DoctorProvider');
  return state;
}
