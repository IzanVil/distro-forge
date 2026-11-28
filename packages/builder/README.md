# @distro-forge/builder

Builds a live ISO from a `ConfigTree` (produced by `@distro-forge/core`) by running `live-build` inside a rootless Podman container, and reports progress as a stream of events.

## Contract

```ts
runBuild(tree: ConfigTree, opts: BuildOptions): AsyncGenerator<BuildEvent>
```

`BuildOptions`

| Field | Meaning |
|---|---|
| `workDir` | Directory the tree is written to and mounted at `/build`. The ISO ends up here. |
| `cacheDir` | Cache shared between builds of the same release, architecture and mirror, mounted at `/cache`, copied into `/build/cache` before the build and saved back afterwards (also on failure). Never share one directory between different releases, architectures or mirrors. |
| `id` | Names the container `distro-forge-build-<id>`, so `podman ps` shows the caller's id (the server passes the job id). Default: a random UUID. |
| `image` | Builder image. Default `localhost/distro-forge-builder:latest`; built from `containers/Containerfile` when missing. |
| `lbCommand` | Replaces the whole container command (used by tests with a fake `lb`). |
| `podmanBin` | Podman executable. Default `podman`. |
| `signal` | Aborting it kills the process group and force-removes the container. |

`BuildEvent`, in order:

1. `{ type: 'phase', phase: 'preparing' }` — always first.
2. `{ type: 'log', line }` for every output line; `phase` events for `building` (`lb chroot` / `lb installer`) and `packaging` (`lb binary`) appear right before the line that starts them.
3. Exactly one terminal event: `{ type: 'done', isoPath }`, `{ type: 'failed', phase, tail }` (last 50 lines) or `{ type: 'cancelled' }`.

Files for which `isExecutablePath` from core returns `true` are written with mode `0755`, the rest with `0644`. Tree paths that resolve outside `workDir` are refused.

Containers are named `<CONTAINER_PREFIX><id>`; `CONTAINER_PREFIX` (`distro-forge-build-`) is exported. Podman runs detached from the calling process, so if that process dies mid-build the container keeps running; when the server recovers its interrupted jobs it stops `distro-forge-build-<job id>` of those jobs only, never the containers of another Distro Forge instance.

The container runs:

```
podman run --rm --privileged --name distro-forge-build-<id> \
  -v <workDir>:/build:Z -v <cacheDir>:/cache:z -w /build <image> \
  sh -c "exec 2>&1; mkdir -p cache && cp -a --reflink=auto '/cache'/. cache/ && lb config && lb build; status=\$?; cp -a --reflink=auto cache/. '/cache'/; exit \$status"
```

## Rootless spike (2026-11-06, Fedora 44, Podman 5.8.9, SELinux enforcing)

A minimal `lb config && lb build` (Debian trixie, amd64, `iso-hybrid`, no desktop) inside `podman run --rm --privileged` **as a normal user** works:

- Exit 0, `live-image-amd64.hybrid.iso` of 347 MB.
- 7.5 minutes in total including installing `live-build` in the container: bootstrap 2.5 min, chroot 2 min, binary 2 min.
- No root on the host is required, so the doctor's "rootless Podman" requirement stands.

Findings that shaped this package:

- **Cache location.** live-build keeps its package cache in `<build>/cache` (`packages.bootstrap`, `packages.chroot`, `packages.binary`, about 500 MB), not in `/var/cache/apt`.
- **No separate cache mount inside `/build`.** live-build restores cached packages with hard links (`cp -l`) from `cache/` into `chroot/`. Hard links cannot cross mount points, so mounting the shared cache at `/build/cache` fails with `Invalid cross-device link` as soon as the cache is warm. The shared cache is therefore mounted at `/cache` and copied in and out with `cp -a --reflink=auto` (nearly free on btrfs). Measured: cold cache 427 s, warm cache 265 s for a build without desktop.
- **One cache per release, architecture and mirror.** The cache also holds live-build's bootstrap stage (`cache/bootstrap`, a whole base system), and `lb bootstrap_cache restore` copies it back whenever the directory exists, without checking which distribution it was made for. Reproduced: a `forky` build followed by a `trixie` build on the same cache produced a "trixie" ISO whose base system was forky (`/etc/os-release` forky/sid, libc6 and systemd from forky, only the kernel from trixie). The caller must pass a different `cacheDir` for each combination; the server does it with `buildCacheDir` (`<dataDir>/cache/<release>-<arch>-<hash>`).
- **SELinux.** Volumes need `:Z` (private) or `:z` (shared) labels on Fedora.
- **Ownership.** `workDir/chroot` contains files owned by sub-UIDs that the host user cannot delete directly. Remove a work directory with `podman unshare rm -rf <workDir>`.
- **Output order.** Container stdout and stderr travel on separate pipes, so the container command merges them at the source (`exec 2>&1`) to keep log lines in order.
- **Boot menu.** live-build's ISOLINUX menu has no timeout by default, so an unattended boot waits at the menu forever. Core now generates a 5-second countdown for ISOLINUX (BIOS) and GRUB (UEFI). Verified: a minimal ISO built with this package booted unattended to `DISTRO-FORGE-BOOT-OK` in about 30 s under both BIOS and UEFI (OVMF).
