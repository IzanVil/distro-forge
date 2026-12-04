# @distro-forge/server

The local Distro Forge server: an HTTP and WebSocket API on 127.0.0.1 that validates Blueprints, queues builds, runs them with `@distro-forge/builder` and `@distro-forge/tester`, keeps every build on disk and serves the web interface. `pnpm start` runs it.

| System check (`GET /api/doctor`) | A build streamed over the WebSocket |
|---|---|
| ![System check](../../docs/media/en/1-doctor.png) | ![Build progress](../../docs/media/en/9-progress.png) |

## Starting it

```ts
start(opts: StartOptions): Promise<Started>
```

| `StartOptions` | Meaning |
|---|---|
| `port` | Port on 127.0.0.1; `0` picks a free one. |
| `dataDir` | Data directory; locked while the server runs (`server.lock`). |
| `webDir` | Built web interface to serve at `/`. Without it only the API is served. Start fails when `index.html` is missing. |
| `podmanBin` | Podman executable for builds and recovery. Default `podman`. |
| `open` | Called with the URL once the server listens (the CLI opens the browser with `xdg-open`). |

`Started` has `url` (`http://127.0.0.1:<port>`) and `stop()`, which stops the build in progress (it ends as failed with reason `interrupted`), closes the server and releases the lock.

In order, `start` takes the data directory lock, marks builds left running by a stopped server as interrupted and removes their containers, starts listening, and resumes queued builds oldest first.

`node packages/server/dist/main.js` is the CLI behind `pnpm start`:

| Variable | Meaning | Default |
|---|---|---|
| `DISTRO_FORGE_PORT` | Port, 0 to 65535 | `8484` |
| `DISTRO_FORGE_DATA` | Data directory | `~/.local/share/distro-forge` |

## API

Every request must be addressed to `localhost`, `127.0.0.1` or `[::1]`, a request with an `Origin` header must come from that same host and port, and a browser request whose `Sec-Fetch-Site` is not `same-origin` or `none` (an image or link on another site sends no `Origin`) is refused too; anything else gets `403`. This keeps other web sites, including DNS rebinding, away from the API.

| Request | Answer |
|---|---|
| `POST /api/blueprint/validate` | `200 { errors: [] }`, or `400 { errors: FieldError[] }` with schema errors, packages missing from the Debian index of the Blueprint's release (`packageUnknown`, with `name` and `release`), virtual names apt cannot use (`packageVirtual`, with `name` and up to six `providers`: adding one that several packages provide makes apt refuse to choose, and removing any virtual name removes nothing), packages apt will not remove because they are `Essential` or `Protected` (`packageEssential`, with `name`) and ShellCheck errors in first-boot scripts (`scriptCheck`, with `line`, `message` and `check`). `503` when the index or ShellCheck is not available. |
| `POST /api/blueprint/preview` | `200 { [path]: content }` from `generateTree`, or `400 { errors }`. |
| `GET /api/packages?q=&release=&limit=&nonFreeFirmware=` | Up to `limit` (default 50, at most 200) `{ name, description, sizeKb }` from Debian `main` of `release` (default trixie), and from `non-free-firmware` too when `nonFreeFirmware=true`. `400` for an invalid release, `503` when the index cannot be downloaded. |
| `POST /api/builds` | Validates like `/validate`, then `201 Job` (state `queued`). |
| `GET /api/builds` | All builds, newest first. |
| `GET /api/builds/:id` | `Job`, or `404`. |
| `DELETE /api/builds/:id` | Removes the build's folder (with `podman unshare rm -rf`, since `work/` can hold files of Podman's user namespace) and answers `204`; `409` while the build is queued or running, `500` with the reason when the folder cannot be removed. |
| `POST /api/builds/:id/cancel` | `202 Job`; `409` when the build already finished. |
| `GET /api/builds/:id/iso` | The ISO as a download when the build is `done`; `409` before, `404` when the file is gone. |
| `GET /api/builds/:id/boot/screenshot.png`, `GET /api/builds/:id/boot/serial.log` | The screenshot QEMU took when the boot test gave up and the whole serial log, as `image/png` and `text/plain`; `404` when the boot test left no such file. |
| `GET /api/doctor` | `DoctorCheck[]`: `podman`, `podman-rootless`, `qemu` (9.1 or newer, for `-run-with`), `kvm`, `disk` (20 GB free in the data directory) and `shellcheck`, each with a `hint` and the `commands` to copy when it fails: `apt` ones when `/etc/os-release` names Ubuntu or Debian, `dnf` ones otherwise. |
| `GET /api/builds/:id/events` (WebSocket) | `JobEvent`s, see below. |

A `Job` is `{ id, blueprint, state, createdAt, isoPath?, error? }`. `state` goes `queued → generating → building → testing → done`, or ends `failed` or `cancelled`. `error` is `{ phase, tail, reason? }`: the phase that failed, the last 50 lines and `reason: 'interrupted'` when the server stopped during the build.

The events socket first replays the stored log as `{ type: 'log', line, seq }` with `seq` from 1, then the current state (`done` with `isoPath`, or `error`, then `state`), then live events. A client that reconnects drops the lines whose `seq` it already has.

## On disk

```
<dataDir>/
  server.lock                 process id of the running server
  jobs/<id>/job.json          the Job
  jobs/<id>/log.txt           build log
  jobs/<id>/work/             live-build tree; removed when the build ends, whatever the result, and when the server finds it interrupted
  jobs/<id>/out/<name>-amd64.iso   the ISO; out/ is removed when the build is cancelled
  jobs/<id>/out/boot/         serial.log and, when the boot test times out, screenshot.png
  cache/<release>-<arch>-<hash>/   live-build cache, one per release, architecture and mirror
  package-index/Packages-<release>-amd64.gz   Debian index, refreshed after 24 hours, or at once when it cannot be read
  package-index/Packages-<release>-non-free-firmware-amd64.gz   the same for non-free-firmware
```

Files under `work/` can belong to Podman's user namespace; `DELETE /api/builds/:id` removes a build, or by hand `podman unshare rm -rf <dataDir>/jobs/<id>`.

## Other exports

| Export | Meaning |
|---|---|
| `createApp(deps)` | The Fastify app without listening, for tests and custom wiring. |
| `JobStore` | Builds on disk; `recoverInterrupted()` marks running builds interrupted and stops their containers `distro-forge-build-<id>`, never those of other data directories. |
| `JobRunner` | One build at a time: `enqueue`, `cancel`, `subscribe`, `whenIdle`, and `stop()` for shutdown. |
| `PackageIndexes` | One `PackageIndex` per release and archive area: downloads `dists/<release>/<area>/binary-amd64/Packages.gz` from the official mirror, retries after 5 minutes when it fails. Packages are checked against `main`, and against `non-free-firmware` too when the Blueprint includes non-free firmware. |
| `runDoctor`, `validateScripts`, `buildCacheDir`, `resolveDataDir`, `lockDataDir`, `portFromEnv` | The pieces above, usable on their own. |

## Tests

`pnpm --filter @distro-forge/server test`. Podman is replaced by `tests/fixtures/fake-podman.sh`, builds and boot tests by fakes, and the Debian index by a local fetch; nothing is built.
