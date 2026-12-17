import type { Blueprint, FieldError } from '@distro-forge/core';
import type { DoctorCheck, Job, JobEvent, JobState, PackageInfo } from '@distro-forge/server';

export type { DoctorCheck, Job, JobEvent, JobState, PackageInfo };

export type ConnectionStatus = 'open' | 'reconnecting';

export class ApiError extends Error {
  readonly status: number;
  readonly errors: FieldError[];

  constructor(message: string, status: number, errors: FieldError[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

export function serverUnreachable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 0 || error.status === 502 || error.status === 504)
  );
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 10_000;

function parse(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function fieldErrors(data: unknown): FieldError[] {
  if (
    typeof data !== 'object' ||
    data === null ||
    !('errors' in data) ||
    !Array.isArray(data.errors)
  )
    return [];
  return data.errors.filter(
    (e): e is FieldError =>
      typeof e === 'object' &&
      e !== null &&
      typeof e.path === 'string' &&
      typeof e.message === 'string',
  );
}

function errorMessage(data: unknown, response: Response): string {
  if (
    typeof data === 'object' &&
    data !== null &&
    'error' in data &&
    typeof data.error === 'string'
  )
    return data.error;
  return `${response.status} ${response.statusText}`.trim();
}

async function request<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit =
    body === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : String(error), 0);
  }
  const data = parse(await response.text());
  if (!response.ok)
    throw new ApiError(errorMessage(data, response), response.status, fieldErrors(data));
  return data as T;
}

const buildPath = (id: string): string => `/api/builds/${encodeURIComponent(id)}`;

export function isoUrl(id: string): string {
  return `${buildPath(id)}/iso`;
}

export function bootFileUrl(id: string, file: 'screenshot.png' | 'serial.log'): string {
  return `${buildPath(id)}/boot/${file}`;
}

function eventsUrl(id: string): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}${buildPath(id)}/events`;
}

function subscribe(
  id: string,
  onEvent: (event: JobEvent) => void,
  onStatus?: (status: ConnectionStatus) => void,
): () => void {
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  const connect = (): void => {
    const ws = new WebSocket(eventsUrl(id));
    socket = ws;
    ws.onopen = () => {
      attempt = 0;
      onStatus?.('open');
    };
    ws.onmessage = (message: MessageEvent) => {
      const event = parse(String(message.data));
      if (typeof event === 'object' && event !== null && 'type' in event)
        onEvent(event as JobEvent);
    };
    ws.onclose = () => {
      if (stopped || socket !== ws) return;
      onStatus?.('reconnecting');
      const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
      attempt += 1;
      timer = setTimeout(connect, delay);
    };
  };

  connect();
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    socket?.close();
  };
}

export const api = {
  async validate(bp: Blueprint): Promise<FieldError[]> {
    try {
      await request('POST', '/api/blueprint/validate', bp);
      return [];
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) return error.errors;
      throw error;
    }
  },
  preview: (bp: Blueprint): Promise<Record<string, string>> =>
    request('POST', '/api/blueprint/preview', bp),
  searchPackages: (q: string, release: string, nonFreeFirmware: boolean): Promise<PackageInfo[]> =>
    request(
      'GET',
      `/api/packages?q=${encodeURIComponent(q)}&release=${encodeURIComponent(release)}${nonFreeFirmware ? '&nonFreeFirmware=true' : ''}`,
    ),
  createBuild: (bp: Blueprint): Promise<Job> => request('POST', '/api/builds', bp),
  getBuild: (id: string): Promise<Job> => request('GET', buildPath(id)),
  listBuilds: (): Promise<Job[]> => request('GET', '/api/builds'),
  async deleteBuild(id: string): Promise<void> {
    await request('DELETE', buildPath(id));
  },
  async cancelBuild(id: string): Promise<void> {
    await request('POST', `${buildPath(id)}/cancel`);
  },
  doctor: (): Promise<DoctorCheck[]> => request('GET', '/api/doctor'),
  subscribe,
};
