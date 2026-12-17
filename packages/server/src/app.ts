import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  type Blueprint,
  DEFAULT_RELEASE,
  type FieldError,
  fieldError,
  generateTree,
  type ParseResult,
  parseBlueprint,
  RELEASE_PATTERN,
} from '@distro-forge/core';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import type { runDoctor } from './doctor.js';
import { type PackageIndex, type PackageIndexes, searchIndexes } from './package-index.js';
import type { JobEvent, JobRunner } from './runner.js';
import type { validateScripts } from './scripts-check.js';
import type { Job, JobState, JobStore } from './store.js';

export interface AppDeps {
  store: JobStore;
  runner: JobRunner;
  indexes: PackageIndexes;
  doctor: typeof runDoctor;
  validateScripts: typeof validateScripts;
}

type IdParams = { Params: { id: string } };
type BootFileParams = { Params: { id: string; file: string } };

const BOOT_FILES = new Map([
  ['screenshot.png', 'image/png'],
  ['serial.log', 'text/plain; charset=utf-8'],
]);

const BODY_LIMIT_BYTES = 8 * 1024 * 1024;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const FINISHED: ReadonlySet<JobState> = new Set(['done', 'failed', 'cancelled']);
const NOT_FOUND = { error: 'Build not found' };
const DEFAULT_SEARCH_LIMIT = 50;
const MAX_SEARCH_LIMIT = 200;
const MAX_PROVIDERS_SHOWN = 6;

class Unavailable extends Error {}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function authority(host: string): URL | undefined {
  try {
    return new URL(`http://${host}`);
  } catch {
    return undefined;
  }
}

function localAccess(request: FastifyRequest): boolean {
  const host = request.headers.host;
  const target = host === undefined ? undefined : authority(host);
  if (target === undefined || !LOCAL_HOSTS.has(target.hostname)) return false;
  const site = request.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === target.host;
  } catch {
    return false;
  }
}

function providerList(providers: string[]): string {
  const shown = providers.slice(0, MAX_PROVIDERS_SHOWN).join(', ');
  return providers.length > MAX_PROVIDERS_SHOWN ? `${shown}, …` : shown;
}

function archiveIndexes(
  indexes: PackageIndexes,
  release: string,
  nonFreeFirmware: boolean,
): { main: PackageIndex; all: PackageIndex[] } {
  const main = indexes.forRelease(release);
  return {
    main,
    all: nonFreeFirmware ? [main, indexes.forRelease(release, 'non-free-firmware')] : [main],
  };
}

async function refreshAll(indexes: PackageIndex[]): Promise<void> {
  try {
    await Promise.all(indexes.map((index) => index.refresh()));
  } catch (error) {
    throw new Unavailable(`The Debian package index is not available: ${message(error)}`);
  }
}

async function packageErrors(indexes: PackageIndexes, bp: Blueprint): Promise<FieldError[]> {
  const { add, remove } = bp.packages;
  if (add.length + remove.length === 0) return [];
  const { main: index, all: areas } = archiveIndexes(
    indexes,
    bp.base.release,
    bp.base.nonFreeFirmware,
  );
  await refreshAll(areas);
  const unknown = new Set(
    areas.reduce((names, area) => area.unknownPackages(names), [...add, ...remove]),
  );
  const areaNames = areas.map((area) => area.component).join(', ');
  const errorsFor = (
    names: string[],
    field: 'add' | 'remove',
    minProviders: number,
  ): FieldError[] =>
    names.flatMap((name, i) => {
      const path = `packages.${field}[${i}]`;
      if (unknown.has(name))
        return [
          fieldError(path, 'packageUnknown', { name, release: bp.base.release, areas: areaNames }),
        ];
      if (field === 'remove' && index.isEssential(name))
        return [fieldError(path, 'packageEssential', { name })];
      const providers = index.providersOf(name);
      if (providers === undefined || providers.length < minProviders) return [];
      return [fieldError(path, 'packageVirtual', { name, providers: providerList(providers) })];
    });
  return [...errorsFor(add, 'add', 2), ...errorsFor(remove, 'remove', 1)];
}

async function scriptErrors(deps: AppDeps, bp: Blueprint): Promise<FieldError[]> {
  try {
    return await deps.validateScripts(bp);
  } catch (error) {
    throw new Unavailable(`First-boot scripts cannot be checked: ${message(error)}`);
  }
}

async function validate(deps: AppDeps, input: unknown): Promise<ParseResult> {
  const parsed = parseBlueprint(input);
  if (!parsed.ok) return parsed;
  const errors = [
    ...(await packageErrors(deps.indexes, parsed.value)),
    ...(await scriptErrors(deps, parsed.value)),
  ];
  return errors.length === 0 ? parsed : { ok: false, errors };
}

function snapshot(job: Job): JobEvent[] {
  const state: JobEvent = { type: 'state', state: job.state };
  if (job.state === 'done' && job.isoPath !== undefined)
    return [{ type: 'done', isoPath: job.isoPath }, state];
  if (job.state === 'failed' && job.error !== undefined) {
    const { phase, tail, reason } = job.error;
    return [{ type: 'error', phase, tail, ...(reason === undefined ? {} : { reason }) }, state];
  }
  return [state];
}

async function streamEvents(deps: AppDeps, id: string, socket: WebSocket): Promise<void> {
  const send = (event: JobEvent): void => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  };
  const buffered: JobEvent[] = [];
  let live = false;
  const unsubscribe = deps.runner.subscribe(id, (event) => {
    if (live) send(event);
    else buffered.push(event);
  });
  socket.on('close', unsubscribe);
  try {
    const history = await deps.store.readLog(id);
    history.forEach((line, i) => {
      send({ type: 'log', line, seq: i + 1 });
    });
    const beforeSnapshot = buffered.length;
    const job = await deps.store.get(id);
    if (job !== undefined) snapshot(job).forEach(send);
    buffered.forEach((event, i) => {
      if (event.type === 'log' ? event.seq > history.length : i >= beforeSnapshot) send(event);
    });
    live = true;
  } catch (error) {
    unsubscribe();
    socket.close(1011, message(error).slice(0, 120));
  }
}

export function createApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: BODY_LIMIT_BYTES });

  app.addHook('onRequest', async (request, reply) => {
    if (!localAccess(request))
      return reply
        .code(403)
        .send({ error: 'Distro Forge only answers requests from this computer' });
  });

  app.setErrorHandler(async (error, _request, reply) => {
    if (error instanceof Unavailable) return reply.code(503).send({ error: error.message });
    const status =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    return reply.code(status >= 400 ? status : 500).send({ error: message(error) });
  });

  app.register(websocket);

  app.register(async (api) => {
    api.post('/api/blueprint/validate', async (request, reply) => {
      const result = await validate(deps, request.body);
      return result.ok ? { errors: [] } : reply.code(400).send({ errors: result.errors });
    });

    api.post('/api/blueprint/preview', async (request, reply) => {
      const result = parseBlueprint(request.body);
      return result.ok
        ? Object.fromEntries(generateTree(result.value))
        : reply.code(400).send({ errors: result.errors });
    });

    api.get<{
      Querystring: { q?: string; limit?: string; release?: string; nonFreeFirmware?: string };
    }>('/api/packages', async (request, reply) => {
      const q = request.query.q ?? '';
      const release = request.query.release ?? DEFAULT_RELEASE;
      if (!RELEASE_PATTERN.test(release))
        return reply
          .code(400)
          .send({ error: 'release must be a Debian release name such as "trixie"' });
      if (q.trim() === '') return [];
      const requested = Number.parseInt(request.query.limit ?? '', 10);
      const limit = Number.isNaN(requested)
        ? DEFAULT_SEARCH_LIMIT
        : Math.min(Math.max(requested, 1), MAX_SEARCH_LIMIT);
      const { all: areas } = archiveIndexes(
        deps.indexes,
        release,
        request.query.nonFreeFirmware === 'true',
      );
      await refreshAll(areas);
      return searchIndexes(areas, q, limit);
    });

    api.post('/api/builds', async (request, reply) => {
      const result = await validate(deps, request.body);
      if (!result.ok) return reply.code(400).send({ errors: result.errors });
      const job = await deps.store.create(result.value);
      deps.runner.enqueue(job.id);
      return reply.code(201).send(job);
    });

    api.get('/api/builds', async () => deps.store.list());

    api.get<IdParams>('/api/builds/:id', async (request, reply) => {
      const job = await deps.store.get(request.params.id);
      return job ?? reply.code(404).send(NOT_FOUND);
    });

    api.post<IdParams>('/api/builds/:id/cancel', async (request, reply) => {
      const job = await deps.store.get(request.params.id);
      if (job === undefined) return reply.code(404).send(NOT_FOUND);
      if (FINISHED.has(job.state))
        return reply.code(409).send({ error: `The build is already ${job.state}` });
      deps.runner.cancel(job.id);
      return reply.code(202).send(job);
    });

    api.delete<IdParams>('/api/builds/:id', async (request, reply) => {
      const job = await deps.store.get(request.params.id);
      if (job === undefined) return reply.code(404).send(NOT_FOUND);
      if (!FINISHED.has(job.state))
        return reply
          .code(409)
          .send({ error: `The build is ${job.state}; cancel it before deleting it` });
      try {
        await deps.store.remove(job.id);
      } catch (error) {
        return reply.code(500).send({ error: message(error) });
      }
      return reply.code(204).send();
    });

    api.get<IdParams>('/api/builds/:id/iso', async (request, reply) => {
      const job = await deps.store.get(request.params.id);
      if (job === undefined) return reply.code(404).send(NOT_FOUND);
      if (job.state !== 'done' || job.isoPath === undefined) {
        return reply
          .code(409)
          .send({ error: `The build is ${job.state}; the ISO is only available when it is done` });
      }
      let size: number;
      try {
        size = (await stat(job.isoPath)).size;
      } catch {
        return reply.code(404).send({ error: 'The ISO file no longer exists' });
      }
      return reply
        .header('content-type', 'application/octet-stream')
        .header('content-length', size)
        .header('content-disposition', `attachment; filename="${basename(job.isoPath)}"`)
        .send(createReadStream(job.isoPath));
    });

    api.get<BootFileParams>('/api/builds/:id/boot/:file', async (request, reply) => {
      const type = BOOT_FILES.get(request.params.file);
      const job = type === undefined ? undefined : await deps.store.get(request.params.id);
      if (type === undefined || job === undefined) return reply.code(404).send(NOT_FOUND);
      const path = join(deps.store.paths(job.id).out, 'boot', request.params.file);
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch {
        return reply.code(404).send({ error: `The boot test left no ${request.params.file}` });
      }
      return reply
        .header('content-type', type)
        .header('content-length', size)
        .send(createReadStream(path));
    });

    api.get('/api/doctor', async () => deps.doctor(undefined, { dataDir: deps.store.dataDir }));

    api.get<IdParams>(
      '/api/builds/:id/events',
      {
        websocket: true,
        preValidation: async (request, reply) => {
          if ((await deps.store.get(request.params.id)) === undefined)
            return reply.code(404).send(NOT_FOUND);
        },
      },
      (socket, request) => {
        void streamEvents(deps, request.params.id, socket);
      },
    );
  });

  return app;
}
