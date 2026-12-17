import { defaultBlueprint } from '@distro-forge/core';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, api, isoUrl, serverUnreachable } from '../src/api';
import { stubFetch, stubWebSocket } from './helpers';

const ID = '7f1c2a9e-3b4d-4e5f-8a6b-1c2d3e4f5a6b';

describe('api over HTTP', () => {
  it('validate returns no errors when the blueprint is accepted', async () => {
    const { calls } = stubFetch();
    expect(await api.validate(defaultBlueprint())).toEqual([]);
    expect(calls[0]?.url).toBe('/api/blueprint/validate');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body)).name).toBe(defaultBlueprint().name);
  });

  it('validate returns the field errors of a 400 answer', async () => {
    const errors = [{ path: 'system.hostname', message: 'Use lowercase letters' }];
    stubFetch(() => ({ status: 400, body: { errors } }));
    expect(await api.validate(defaultBlueprint())).toEqual(errors);
  });

  it('createBuild rejects with the field errors of a 400 answer', async () => {
    const errors = [
      {
        path: 'packages.add[0]',
        message: 'Package "htopp" does not exist in Debian trixie (main)',
      },
    ];
    stubFetch(() => ({ status: 400, body: { errors } }));
    const failure = await api.createBuild(defaultBlueprint()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(400);
    expect((failure as ApiError).errors).toEqual(errors);
  });

  it('rejects with the server message and status when the server cannot answer', async () => {
    stubFetch(() => ({
      status: 503,
      body: { error: 'The Debian package index is not available' },
    }));
    const failure = (await api
      .searchPackages('htop', 'trixie', false)
      .catch((error: unknown) => error)) as ApiError;
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure.status).toBe(503);
    expect(failure.message).toBe('The Debian package index is not available');
  });

  it('rejects with status 0 when the server cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const failure = (await api.doctor().catch((error: unknown) => error)) as ApiError;
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure.status).toBe(0);
  });

  it('counts a lost connection and the gateway errors of the dev proxy as an unreachable server, and nothing the server answers itself', () => {
    for (const status of [0, 502, 504])
      expect(serverUnreachable(new ApiError('down', status))).toBe(true);
    for (const status of [400, 403, 404, 500, 503])
      expect(serverUnreachable(new ApiError('answered', status))).toBe(false);
    expect(serverUnreachable(new Error('other'))).toBe(false);
  });

  it('encodes the search query and sends the release to search in', async () => {
    const { calls } = stubFetch(() => ({
      status: 200,
      body: [{ name: 'g++', description: 'GNU C++ compiler', sizeKb: 14 }],
    }));
    expect(await api.searchPackages('g++ 14', 'forky', false)).toEqual([
      { name: 'g++', description: 'GNU C++ compiler', sizeKb: 14 },
    ]);
    expect(calls[0]?.url).toBe('/api/packages?q=g%2B%2B%2014&release=forky');
    await api.searchPackages('iwlwifi', 'trixie', true);
    expect(calls[1]?.url).toBe('/api/packages?q=iwlwifi&release=trixie&nonFreeFirmware=true');
  });

  it('listBuilds gets every build and deleteBuild sends DELETE to the build, accepting an empty 204', async () => {
    const { calls } = stubFetch((_url, init) =>
      init?.method === 'DELETE'
        ? { status: 204 }
        : { status: 200, body: [{ id: ID, state: 'done' }] },
    );
    expect(await api.listBuilds()).toEqual([{ id: ID, state: 'done' }]);
    expect(calls[0]?.url).toBe('/api/builds');
    await api.deleteBuild(ID);
    expect(calls[1]?.url).toBe(`/api/builds/${ID}`);
    expect(calls[1]?.init?.method).toBe('DELETE');
  });

  it('deleteBuild rejects with the reason the server gives', async () => {
    stubFetch(() => ({
      status: 409,
      body: { error: 'The build is building; cancel it before deleting it' },
    }));
    const failure = await api.deleteBuild(ID).catch((error: unknown) => error);
    expect((failure as ApiError).status).toBe(409);
    expect((failure as ApiError).message).toBe(
      'The build is building; cancel it before deleting it',
    );
  });

  it('cancelBuild posts to the cancel route without a body', async () => {
    const { calls } = stubFetch(() => ({ status: 202, body: { id: ID, state: 'building' } }));
    await api.cancelBuild(ID);
    expect(calls[0]?.url).toBe(`/api/builds/${ID}/cancel`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it('getBuild and the ISO link use the job id', async () => {
    const { calls } = stubFetch(() => ({ status: 200, body: { id: ID, state: 'done' } }));
    expect((await api.getBuild(ID)).state).toBe('done');
    expect(calls[0]?.url).toBe(`/api/builds/${ID}`);
    expect(isoUrl(ID)).toBe(`/api/builds/${ID}/iso`);
  });
});

describe('api.subscribe', () => {
  it('opens the events socket on the page host and passes parsed events on', () => {
    const Socket = stubWebSocket();
    const events: unknown[] = [];
    api.subscribe(ID, (event) => events.push(event));
    const socket = Socket.instances[0];
    expect(socket?.url).toBe(`ws://${window.location.host}/api/builds/${ID}/events`);
    socket?.open();
    socket?.receive({ type: 'log', line: 'I: bootstrap', seq: 1 });
    socket?.receive('not json');
    socket?.receive({ type: 'state', state: 'building' });
    expect(events).toEqual([
      { type: 'log', line: 'I: bootstrap', seq: 1 },
      { type: 'state', state: 'building' },
    ]);
  });

  it('reconnects with a growing delay after the connection drops and reports it', () => {
    vi.useFakeTimers();
    const Socket = stubWebSocket();
    const status: string[] = [];
    api.subscribe(
      ID,
      () => {},
      (s) => status.push(s),
    );
    Socket.instances[0]?.open();
    Socket.instances[0]?.drop();
    expect(status).toEqual(['open', 'reconnecting']);
    vi.advanceTimersByTime(999);
    expect(Socket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(Socket.instances).toHaveLength(2);
    Socket.instances[1]?.drop();
    vi.advanceTimersByTime(1999);
    expect(Socket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(Socket.instances).toHaveLength(3);
    Socket.instances[2]?.open();
    expect(status.at(-1)).toBe('open');
  });

  it('stops for good when the caller unsubscribes', () => {
    vi.useFakeTimers();
    const Socket = stubWebSocket();
    const unsubscribe = api.subscribe(ID, () => {});
    Socket.instances[0]?.open();
    unsubscribe();
    expect(Socket.instances[0]?.closedByClient).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(Socket.instances).toHaveLength(1);
  });
});
