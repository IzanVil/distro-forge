import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { containerScript } from '../src/build.js';
import {
  type BuildEvent,
  type BuildOptions,
  CONTAINERFILE,
  DEFAULT_IMAGE,
  runBuild,
} from '../src/index.js';

const FAKE_LB = fileURLToPath(new URL('./fixtures/fake-lb.sh', import.meta.url));
const FAKE_PODMAN = fileURLToPath(new URL('./fixtures/fake-podman.sh', import.meta.url));

const TREE = new Map([
  ['auto/config', '#!/bin/sh\nlb config noauto "${@}"\n'],
  ['config/package-lists/demo.list.chroot', 'htop\n'],
  ['config/hooks/live/9000-demo.chroot', '#!/bin/sh\ntrue\n'],
]);

function dirs(): { root: string; workDir: string; cacheDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'distro-forge-builder-'));
  return { root, workDir: join(root, 'work'), cacheDir: join(root, 'cache') };
}

async function collect(
  events: AsyncGenerator<BuildEvent>,
  onEvent: (event: BuildEvent) => void = () => {},
): Promise<BuildEvent[]> {
  const seen: BuildEvent[] = [];
  for await (const event of events) {
    seen.push(event);
    onEvent(event);
  }
  return seen;
}

function fakeLb(mode: string, extra: Partial<BuildOptions> = {}): BuildOptions {
  const { workDir, cacheDir } = dirs();
  return { workDir, cacheDir, lbCommand: [FAKE_LB, mode], ...extra };
}

function phases(events: BuildEvent[]): string[] {
  return events.flatMap((event) => (event.type === 'phase' ? [event.phase] : []));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function podmanCalls(log: string): string[][] {
  return readFileSync(log, 'utf8')
    .split('\u001e')
    .filter((record) => record !== '')
    .map((record) => record.split('\u001f').slice(0, -1));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('runBuild with a fake lb', () => {
  it('emits preparing, building and packaging in order, then done with the ISO path', async () => {
    const opts = fakeLb('ok');
    const events = await collect(runBuild(TREE, opts));
    expect(phases(events)).toEqual(['preparing', 'building', 'packaging']);
    expect(events.at(-1)).toEqual({
      type: 'done',
      isoPath: join(opts.workDir, 'live-image-amd64.hybrid.iso'),
    });
    expect(
      events.filter(
        (event) => event.type === 'done' || event.type === 'failed' || event.type === 'cancelled',
      ),
    ).toHaveLength(1);
  });

  it('forwards stdout and stderr lines as log events in order', async () => {
    const events = await collect(runBuild(TREE, fakeLb('ok')));
    const logs = events.flatMap((event) => (event.type === 'log' ? [event.line] : []));
    expect(logs[0]).toBe('[2026-11-06 22:04:42] lb config ');
    expect(logs).toContain('P: Begin bootstrapping system...');
    expect(logs).toContain('P: Building ISO image...');
    const stdoutOnly = logs.filter((line) => line !== 'P: Building ISO image...');
    expect(stdoutOnly.at(-1)).toBe('P: Build completed successfully');
  });

  it('emits each phase right before the log line that starts it', async () => {
    const events = await collect(runBuild(TREE, fakeLb('ok')));
    const index = events.findIndex((event) => event.type === 'phase' && event.phase === 'building');
    expect(events[index + 1]).toEqual({ type: 'log', line: '[2026-11-06 22:04:42] lb chroot ' });
  });

  it('writes the tree to workDir with executable bits before launching lb', async () => {
    const opts = fakeLb('ok');
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    expect(readFileSync(join(opts.workDir, 'config/package-lists/demo.list.chroot'), 'utf8')).toBe(
      'htop\n',
    );
    expect(statSync(join(opts.workDir, 'auto/config')).mode & 0o777).toBe(0o755);
    expect(statSync(join(opts.workDir, 'config/hooks/live/9000-demo.chroot')).mode & 0o777).toBe(
      0o755,
    );
    expect(statSync(join(opts.workDir, 'config/package-lists/demo.list.chroot')).mode & 0o777).toBe(
      0o644,
    );
  });

  it('fails in the current phase with the last 50 lines of output', async () => {
    const events = await collect(runBuild(TREE, fakeLb('fail')));
    const last = events.at(-1);
    expect(last?.type).toBe('failed');
    if (last?.type !== 'failed') return;
    expect(last.phase).toBe('building');
    expect(last.tail).toHaveLength(50);
    expect(last.tail[0]).toBe('line 72');
    expect(last.tail.at(-1)).toBe('E: boom');
  });

  it('fails in packaging when lb succeeds without producing an ISO', async () => {
    const events = await collect(runBuild(TREE, fakeLb('noiso')));
    const last = events.at(-1);
    expect(last).toMatchObject({ type: 'failed', phase: 'packaging' });
  });

  it('kills the whole process group on abort and ends with cancelled', async () => {
    const controller = new AbortController();
    const opts = fakeLb('hang', { signal: controller.signal });
    const started = Date.now();
    const events = await collect(runBuild(TREE, opts), (event) => {
      if (event.type === 'phase' && event.phase === 'building') {
        setTimeout(() => controller.abort(), 200);
      }
    });
    expect(events.at(-1)).toEqual({ type: 'cancelled' });
    expect(Date.now() - started).toBeLessThan(10000);
    const sleepPid = Number(readFileSync(join(opts.workDir, 'sleep.pid'), 'utf8'));
    expect(isAlive(sleepPid)).toBe(false);
  });

  it('cancels without launching anything when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const opts = fakeLb('ok', { signal: controller.signal });
    const events = await collect(runBuild(TREE, opts));
    expect(events).toEqual([{ type: 'phase', phase: 'preparing' }, { type: 'cancelled' }]);
    expect(existsSync(join(opts.workDir, 'live-image-amd64.hybrid.iso'))).toBe(false);
  });

  it('refuses tree paths that escape workDir', async () => {
    const opts = fakeLb('ok');
    const tree = new Map([...TREE, ['../escape', 'x']]);
    const events = await collect(runBuild(tree, opts));
    expect(events.at(-1)).toMatchObject({ type: 'failed', phase: 'preparing' });
    expect(existsSync(join(opts.workDir, '..', 'escape'))).toBe(false);
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

describe('runBuild with podman', () => {
  function podmanOptions(extra: Partial<BuildOptions> = {}): BuildOptions & { log: string } {
    const { root, workDir, cacheDir } = dirs();
    const log = join(root, 'podman.log');
    vi.stubEnv('FAKE_PODMAN_LOG', log);
    return {
      workDir,
      cacheDir,
      podmanBin: FAKE_PODMAN,
      image: 'localhost/forge-test:1',
      log,
      ...extra,
    };
  }

  it('runs lb config and lb build in a privileged rootless container with the work and cache dirs mounted', async () => {
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)).toEqual({
      type: 'done',
      isoPath: join(opts.workDir, 'live-image-amd64.hybrid.iso'),
    });
    const calls = podmanCalls(opts.log);
    expect(calls[0]).toEqual(['image', 'inspect', 'localhost/forge-test:1']);
    expect(calls.some((call) => call[0] === 'build')).toBe(false);
    const run = calls[1] ?? [];
    expect(run[0]).toBe('run');
    expect(run).toContain('--rm');
    expect(run).toContain('--privileged');
    expect(run).toEqual(expect.arrayContaining(['-v', `${opts.workDir}:/build:Z`]));
    expect(run).toEqual(expect.arrayContaining(['-v', `${opts.cacheDir}:/cache:z`]));
    expect(run.filter((arg) => arg.includes(':/build/'))).toEqual([]);
    expect(run).toEqual(expect.arrayContaining(['-w', '/build']));
    expect(run.slice(-4)).toEqual([
      'localhost/forge-test:1',
      'sh',
      '-c',
      containerScript('/cache'),
    ]);
    expect(existsSync(opts.cacheDir)).toBe(true);
  });

  it('keeps a pipe from the caller open as the container stdin, so the container notices when the caller is gone', async () => {
    const opts = podmanOptions();
    const stdinLog = join(opts.workDir, '..', 'stdin.log');
    vi.stubEnv('FAKE_PODMAN_STDIN', stdinLog);
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    const run = podmanCalls(opts.log).find((call) => call[0] === 'run') ?? [];
    expect(run).toContain('--interactive');
    expect(readFileSync(stdinLog, 'utf8')).toBe('stream\n');
  });

  it('builds the image from the Containerfile when it is missing, on a freshly pulled base with every update', async () => {
    vi.stubEnv('FAKE_PODMAN_IMAGE_MISSING', '1');
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    const build = podmanCalls(opts.log).find((call) => call[0] === 'build') ?? [];
    expect(build).toEqual(expect.arrayContaining(['--pull=always', '--no-cache']));
    expect(build.slice(build.indexOf('-t'), build.indexOf('-t') + 2)).toEqual([
      '-t',
      'localhost/forge-test:1',
    ]);
    const containerfile = readFileSync(build[build.indexOf('-f') + 1] ?? '', 'utf8');
    expect(containerfile).toMatch(/^FROM docker\.io\/library\/debian:trixie$/m);
    expect(containerfile).toContain('live-build');
    expect(containerfile).toMatch(/apt-get( -y)? upgrade/);
    expect(events).toContainEqual({
      type: 'log',
      line: 'STEP 1/2: FROM docker.io/library/debian:trixie',
    });
  });

  it('removes the images of an earlier Containerfile once the image of the current one is built', async () => {
    vi.stubEnv('FAKE_PODMAN_IMAGE_MISSING', '1');
    vi.stubEnv(
      'FAKE_PODMAN_IMAGES',
      'sha256:earlier00000000000000000000000000000000000000000000000000000000',
    );
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    expect(podmanCalls(opts.log).filter((call) => call[0] === 'rmi')).toEqual([
      ['rmi', 'sha256:earlier00000000000000000000000000000000000000000000000000000000'],
    ]);
  });

  it('rebuilds an image older than 30 days on a fresh base, then removes the images it replaces', async () => {
    vi.stubEnv('FAKE_PODMAN_IMAGE_CREATED', new Date(Date.now() - 31 * DAY_MS).toISOString());
    vi.stubEnv(
      'FAKE_PODMAN_IMAGES',
      'sha256:old00000000000000000000000000000000000000000000000000000000000 sha256:previous0000000000000000000000000000000000000000000000000000000',
    );
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    const calls = podmanCalls(opts.log);
    const build = calls.findIndex((call) => call[0] === 'build');
    const run = calls.findIndex((call) => call[0] === 'run');
    expect(build).toBeGreaterThan(-1);
    expect(calls[build]).toEqual(expect.arrayContaining(['--pull=always', '--no-cache']));
    expect(calls).toContainEqual([
      'images',
      '--filter',
      'reference=localhost/forge-test',
      '--format',
      '{{.ID}}',
      '--no-trunc',
    ]);
    const removed = calls.filter((call) => call[0] === 'rmi');
    expect(removed).toEqual([
      ['rmi', 'sha256:old00000000000000000000000000000000000000000000000000000000000'],
      ['rmi', 'sha256:previous0000000000000000000000000000000000000000000000000000000'],
    ]);
    expect(calls.findIndex((call) => call[0] === 'rmi')).toBeGreaterThan(build);
    expect(run).toBeGreaterThan(build);
  });

  it('keeps using an image younger than 30 days', async () => {
    vi.stubEnv('FAKE_PODMAN_IMAGE_CREATED', new Date(Date.now() - 29 * DAY_MS).toISOString());
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    const calls = podmanCalls(opts.log);
    expect(calls.filter((call) => ['build', 'images', 'rmi'].includes(call[0] ?? ''))).toEqual([]);
  });

  it('goes on with the old image, and says so in the log, when it cannot be refreshed', async () => {
    vi.stubEnv('FAKE_PODMAN_IMAGE_CREATED', '2026-10-01T08:00:00Z');
    vi.stubEnv(
      'FAKE_PODMAN_IMAGES',
      'sha256:old00000000000000000000000000000000000000000000000000000000000',
    );
    vi.stubEnv('FAKE_PODMAN_BUILD_EXIT', '125');
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    expect(events).toContainEqual({
      type: 'log',
      line: 'W: The build image could not be refreshed, so this build uses the one from 2026-10-01.',
    });
    const calls = podmanCalls(opts.log);
    expect(calls.filter((call) => call[0] === 'rmi')).toEqual([]);
    expect(calls.at(-1)?.[0]).toBe('run');
  });

  it('fails when the image is missing and cannot be built', async () => {
    vi.stubEnv('FAKE_PODMAN_IMAGE_MISSING', '1');
    vi.stubEnv('FAKE_PODMAN_BUILD_EXIT', '125');
    const opts = podmanOptions();
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)).toMatchObject({ type: 'failed', phase: 'preparing' });
    expect(podmanCalls(opts.log).some((call) => call[0] === 'run')).toBe(false);
  });

  it('names the container after the build id, so podman ps shows the same id as the build', async () => {
    const opts = podmanOptions({ id: '5c57cc04-42eb-43f3-b0a4-8a5647305615' });
    const events = await collect(runBuild(TREE, opts));
    expect(events.at(-1)?.type).toBe('done');
    const run = podmanCalls(opts.log).find((call) => call[0] === 'run') ?? [];
    expect(run[run.indexOf('--name') + 1]).toBe(
      'distro-forge-build-5c57cc04-42eb-43f3-b0a4-8a5647305615',
    );
  });

  it('removes the container named after the build id when cancelled', async () => {
    vi.stubEnv('FAKE_PODMAN_MODE', 'hang');
    const controller = new AbortController();
    const opts = podmanOptions({ id: 'job-1', signal: controller.signal });
    const events = await collect(runBuild(TREE, opts), (event) => {
      if (event.type === 'phase' && event.phase === 'building') {
        setTimeout(() => controller.abort(), 200);
      }
    });
    expect(events.at(-1)).toEqual({ type: 'cancelled' });
    expect(podmanCalls(opts.log)).toContainEqual([
      'rm',
      '--force',
      '--time',
      '0',
      'distro-forge-build-job-1',
    ]);
  });

  it('removes the container when the caller stops reading before the build ends', async () => {
    vi.stubEnv('FAKE_PODMAN_MODE', 'hang');
    const opts = podmanOptions({ id: 'job-2' });
    for await (const event of runBuild(TREE, opts)) {
      if (event.type === 'phase' && event.phase === 'building') break;
    }
    expect(podmanCalls(opts.log)).toContainEqual([
      'rm',
      '--force',
      '--time',
      '0',
      'distro-forge-build-job-2',
    ]);
  });

  it('removes the named container when cancelled', async () => {
    vi.stubEnv('FAKE_PODMAN_MODE', 'hang');
    const controller = new AbortController();
    const opts = podmanOptions({ signal: controller.signal });
    const events = await collect(runBuild(TREE, opts), (event) => {
      if (event.type === 'phase' && event.phase === 'building') {
        setTimeout(() => controller.abort(), 200);
      }
    });
    expect(events.at(-1)).toEqual({ type: 'cancelled' });
    const calls = podmanCalls(opts.log);
    const run = calls.find((call) => call[0] === 'run') ?? [];
    const name = run[run.indexOf('--name') + 1];
    expect(name).toMatch(/^distro-forge-build-/);
    expect(calls).toContainEqual(['rm', '--force', '--time', '0', name]);
  });
});

describe('DEFAULT_IMAGE', () => {
  it('is tagged with a hash of the Containerfile, so a changed Containerfile builds a new image', () => {
    const hash = createHash('sha256')
      .update(readFileSync(CONTAINERFILE))
      .digest('hex')
      .slice(0, 12);
    expect(DEFAULT_IMAGE).toBe(`localhost/distro-forge-builder:${hash}`);
  });
});

describe('containerScript', () => {
  function prepareScript(
    lbBody: string,
    extraFakes: Record<string, string> = {},
    prepare: (shared: string) => void = () => {},
  ) {
    const root = mkdtempSync(join(tmpdir(), 'distro-forge-script-'));
    const build = join(root, 'build');
    const shared = join(root, 'shared');
    const bin = join(root, 'bin');
    mkdirSync(build);
    mkdirSync(join(shared, 'packages.chroot'), { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(shared, 'packages.chroot', 'old.deb'), 'old');
    prepare(shared);
    const log = join(root, 'calls.log');
    writeFileSync(log, '');
    const fakes: Record<string, string> = {
      lb: `echo "lb $1" >> "$CALLS"\n${lbBody}`,
      mount: 'echo "mount $*" >> "$CALLS"',
      umount: 'echo "umount $*" >> "$CALLS"',
      ...extraFakes,
    };
    for (const [name, body] of Object.entries(fakes)) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, CALLS: log };
    const calls = () =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    return { build, shared, env, calls };
  }

  function runScript(
    lbBody: string,
    extraFakes: Record<string, string> = {},
    prepare: (shared: string) => void = () => {},
  ) {
    const { build, shared, env, calls } = prepareScript(lbBody, extraFakes, prepare);
    const result = spawnSync('sh', ['-c', containerScript(shared)], {
      cwd: build,
      env,
      encoding: 'utf8',
    });
    return { result, build, shared, calls: calls() };
  }

  async function runScriptAsPidOne(lbBody: string, closeStdinWhen: (calls: string[]) => boolean) {
    const { build, shared, env, calls } = prepareScript(lbBody);
    const started = Date.now();
    const child = spawn(
      'unshare',
      [
        '--user',
        '--map-root-user',
        '--pid',
        '--fork',
        '--mount-proc',
        'sh',
        '-c',
        containerScript(shared),
      ],
      { cwd: build, env, stdio: ['pipe', 'ignore', 'ignore'] },
    );
    const exited = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));
    const poll = setInterval(() => {
      if (closeStdinWhen(calls())) {
        clearInterval(poll);
        child.stdin.end();
      }
    }, 50);
    const timeout = setTimeout(() => child.kill('SIGKILL'), 20_000);
    const status = await exited;
    clearInterval(poll);
    clearTimeout(timeout);
    return { status, seconds: (Date.now() - started) / 1000, build, shared, calls: calls() };
  }

  it('stops the build without saving the cache when the server closes its stdin', async () => {
    const lb =
      'if [ "$1" = bootstrap ]; then mkdir -p cache/bootstrap && echo partial > cache/bootstrap/half; sleep 60; fi';
    const run = await runScriptAsPidOne(lb, (calls) => calls.includes('lb bootstrap'));
    expect(run.seconds).toBeLessThan(10);
    expect(run.status).not.toBe(0);
    expect(run.calls).not.toContain('lb chroot');
    expect(existsSync(join(run.shared, 'bootstrap'))).toBe(false);
  }, 30_000);

  it('ignores a closed stdin when it is not PID 1, as when run outside a container', () => {
    const { result, shared, calls } = runScript(
      'mkdir -p cache/bootstrap && echo done > cache/bootstrap/full',
    );
    expect(result.status).toBe(0);
    expect(calls).toContain('lb binary');
    expect(readFileSync(join(shared, 'bootstrap', 'full'), 'utf8')).toBe('done\n');
  });

  const DEVICES = ['null', 'zero', 'full', 'random', 'urandom', 'tty'];

  const WRAPPED = '[ ! -x local/bin/chroot ] || echo "wrapped $1" >> "$CALLS"';

  it('gives every chroot live-build enters after bootstrap the host devices, so the installer and binary stages have them too', () => {
    const { result, calls } = runScript(WRAPPED);
    expect(result.status).toBe(0);
    expect(calls).toEqual([
      'lb config',
      'lb bootstrap',
      'lb chroot',
      'wrapped chroot',
      'lb installer',
      'wrapped installer',
      'lb binary',
      'wrapped binary',
    ]);
  });

  it('leaves no stand-in device files in the system chroot once lb chroot is done', () => {
    const lb = [
      WRAPPED,
      '[ "$1" = chroot ] || exit 0',
      'mkdir -p chroot/dev',
      ...DEVICES.map((device) => `: > chroot/dev/${device}`),
    ].join('\n');
    const { result, build } = runScript(lb);
    expect(result.status).toBe(0);
    for (const device of DEVICES)
      expect(existsSync(join(build, 'chroot', 'dev', device))).toBe(false);
  });

  it('removes the stand-in device files and stops when lb chroot fails, keeping its exit status', () => {
    const { result, build, shared, calls } = runScript(
      [
        '[ "$1" = chroot ] || exit 0',
        'mkdir -p chroot/dev && : > chroot/dev/null',
        'printf partial > cache/packages.chroot/partial.deb',
        'exit 5',
      ].join('\n'),
    );
    expect(result.status).toBe(5);
    expect(calls).not.toContain('lb installer');
    expect(existsSync(join(build, 'chroot', 'dev', 'null'))).toBe(false);
    expect(readFileSync(join(shared, 'packages.chroot', 'partial.deb'), 'utf8')).toBe('partial');
  });

  it('binds the host devices over the target /dev in a mount namespace of its own, then runs the real chroot', () => {
    const unshare =
      'echo "unshare $*" >> "$CALLS"\nwhile [ "${1#-}" != "$1" ]; do shift; done\nexec "$@"';
    const { build, shared, env, calls } = prepareScript('exit 0', { unshare });
    expect(
      spawnSync('sh', ['-c', containerScript(shared)], { cwd: build, env, encoding: 'utf8' })
        .status,
    ).toBe(0);
    const before = calls().length;
    const target = join(build, 'target');
    mkdirSync(target);
    const run = spawnSync(join(build, 'local', 'bin', 'chroot'), [target, '/bin/true'], {
      env,
      encoding: 'utf8',
    });
    const wrapperCalls = calls().slice(before);
    expect(wrapperCalls[0]).toMatch(/^unshare --mount --propagation=private /);
    expect(wrapperCalls.slice(1)).toEqual(
      DEVICES.map((device) => `mount --bind /dev/${device} ${target}/dev/${device}`),
    );
    for (const device of DEVICES) expect(existsSync(join(target, 'dev', device))).toBe(true);
    expect(run.stderr).toMatch(/^(\/usr\/sbin\/)?chroot: /m);
  });

  it('restores the shared cache into the build tree before lb runs and saves new packages back', () => {
    const { result, shared } = runScript(
      [
        '[ "$1" = config ] && exit 0',
        'test -f cache/packages.chroot/old.deb || { echo "cache not restored"; exit 9; }',
        'printf new > cache/packages.chroot/new.deb',
      ].join('\n'),
    );
    expect(result.stdout).not.toContain('cache not restored');
    expect(result.status).toBe(0);
    expect(readFileSync(join(shared, 'packages.chroot', 'new.deb'), 'utf8')).toBe('new');
    expect(readFileSync(join(shared, 'packages.chroot', 'old.deb'), 'utf8')).toBe('old');
  });

  it('never leaves a half-copied bootstrap in the shared cache when saving it is interrupted', () => {
    const interruptedCopy = [
      'for a in "$@"; do last="$a"; done',
      'case "$last" in',
      '  "${PWD%/build}/shared"*)',
      '    target="$last"',
      '    case "$last" in */) target="${last}bootstrap" ;; esac',
      '    mkdir -p "$target" && echo half > "$target/half-new"',
      '    exit 1 ;;',
      'esac',
      'exec /usr/bin/cp "$@"',
    ].join('\n');
    const { shared } = runScript(
      '[ "$1" = bootstrap ] && mkdir -p cache/bootstrap && echo new > cache/bootstrap/new-file; exit 0',
      { cp: interruptedCopy },
      (dir) => {
        mkdirSync(join(dir, 'bootstrap'));
        writeFileSync(join(dir, 'bootstrap', 'old-complete'), 'old');
      },
    );
    expect(readdirSync(join(shared, 'bootstrap'))).toEqual(['old-complete']);
  });

  it('does not bring the leftovers of an interrupted save into the build', () => {
    const { build } = runScript('exit 0', {}, (dir) => {
      mkdirSync(join(dir, 'bootstrap.saving'));
      writeFileSync(join(dir, 'bootstrap.saving', 'half-new'), 'half');
      mkdirSync(join(dir, 'bootstrap.old'));
      writeFileSync(join(dir, 'bootstrap.old', 'half-removed'), 'half');
    });
    expect(existsSync(join(build, 'cache', 'bootstrap.saving'))).toBe(false);
    expect(existsSync(join(build, 'cache', 'bootstrap.old'))).toBe(false);
    expect(existsSync(join(build, 'cache', 'packages.chroot', 'old.deb'))).toBe(true);
  });

  it('keeps the cache inside the build tree as a real directory, not a mount or link', () => {
    const { build } = runScript('exit 0');
    expect(statSync(join(build, 'cache')).isDirectory()).toBe(true);
    expect(readFileSync(join(build, 'cache', 'packages.chroot', 'old.deb'), 'utf8')).toBe('old');
  });

  it('saves the cache and propagates the exit status when live-build fails', () => {
    const { result, shared } = runScript(
      [
        '[ "$1" = config ] && exit 0',
        'printf partial > cache/packages.chroot/partial.deb',
        'echo "E: boom" >&2',
        'exit 4',
      ].join('\n'),
    );
    expect(result.status).toBe(4);
    expect(result.stdout).toContain('E: boom');
    expect(readFileSync(join(shared, 'packages.chroot', 'partial.deb'), 'utf8')).toBe('partial');
  });

  it('runs no live-build stage when lb config fails', () => {
    const { result } = runScript('[ "$1" = config ] && exit 6\necho "build ran"');
    expect(result.status).toBe(6);
    expect(result.stdout).not.toContain('build ran');
  });
});
