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
| `image` | Builder image. Default `DEFAULT_IMAGE`, `localhost/distro-forge-builder:<first 12 hex digits of the Containerfile's SHA-256>`; built from `containers/Containerfile` when missing, so a changed Containerfile gets a new image. An image older than 30 days is built again on a freshly pulled Debian base with every update, so live-build and debootstrap keep up with Debian; if that fails, for example offline, the build goes on with the old image and says so in the log. After a successful image build, the other images of the same repository are removed. |
| `lbCommand` | Replaces the whole container command (used by tests with a fake `lb`). |
| `podmanBin` | Podman executable. Default `podman`. |
| `signal` | Aborting it kills the process group and force-removes the container. |

`BuildEvent`, in order:

1. `{ type: 'phase', phase: 'preparing' }` — always first.
2. `{ type: 'log', line }` for every output line; `phase` events for `building` (`lb chroot` / `lb installer`) and `packaging` (`lb binary`) appear right before the line that starts them.
3. Exactly one terminal event: `{ type: 'done', isoPath }`, `{ type: 'failed', phase, tail }` (last 50 lines) or `{ type: 'cancelled' }`.

Files for which `isExecutablePath` from core returns `true` are written with mode `0755`, the rest with `0644`. Tree paths that resolve outside `workDir` are refused.

Containers are named `<CONTAINER_PREFIX><id>`; `CONTAINER_PREFIX` (`distro-forge-build-`) is exported. Podman runs detached from the calling process, so a caller that dies without cleaning up (SIGKILL, the OOM killer, a crash) cannot stop the container itself. Instead the container's stdin is a pipe from the caller that nobody writes to: when the caller dies the pipe closes, and the container stops the build and exits without saving the cache. Reproduced 2026-11-29 with the server killed by SIGKILL: before, the container was still running 20 seconds later; now it is gone. When the server recovers its interrupted jobs it also stops `distro-forge-build-<job id>` of those jobs only, never the containers of another Distro Forge instance.

The container runs:

```
podman run --rm --privileged --interactive --name distro-forge-build-<id> \
  -v <workDir>:/build:Z -v <cacheDir>:/cache:z -w /build <image> \
  sh -c "$(containerScript('/cache'))"
```

`containerScript` first moves stdin to a watchdog that waits for it to close and then, only when the script is PID 1 as in the container, kills every other process in the container; the build itself reads `/dev/null`. It then copies the shared cache into `cache/`, runs `lb config` and `lb bootstrap`, installs the `chroot` wrapper described below in `local/bin`, runs `lb chroot`, removes the stand-in device files it left in `chroot/dev`, runs `lb installer` and `lb binary`, saves the cache back even when a stage failed (but not when the watchdog stopped the build, since a stage killed midway can leave a half-copied `cache/bootstrap`), and exits with live-build's status. Each top-level entry of the cache is saved as `<entry>.saving` and only then renamed into place, the old one moved to `<entry>.old` first and removed after, so a build stopped while saving leaves the previous complete entry; `.saving` and `.old` leftovers are never copied into a build.

## End-to-end check

`pnpm test:iso` (from the repository root) builds a minimal Debian trixie ISO without a desktop with this package, boots it with `@distro-forge/tester` and waits for `BOOT_MARKER`, with nobody pressing a key. Its Blueprint has a first-boot script that sleeps for 15 minutes, so the run also proves that first-boot scripts never hold up the boot. It works in `<data dir>/e2e` (`DISTRO_FORGE_DATA` or `~/.local/share/distro-forge`), writes the live-build log to `e2e/build.log`, keeps its own cache in `e2e/cache` so it never touches the cache of real builds, and removes the work directory when it passes. Ctrl+C stops the container. Remove everything with `podman unshare rm -rf <data dir>/e2e`.

Measured on 2026-12-01 on an otherwise idle machine (Fedora, KVM), one run after the other with a fresh data directory:

| Cache | Build | Boot to marker | Total |
|---|---|---|---|
| Empty | 7:14 (bootstrap 2:41, chroot 2:21, binary 2:12) | 0:30 | 7:46 |
| Warm | 4:27 (bootstrap restored in 0:09, chroot 2:09, binary 2:09) | 0:29 | 4:58 |

## Rootless spike (2026-11-06, Fedora 44, Podman 5.8.9, SELinux enforcing)

A minimal `lb config && lb build` (Debian trixie, amd64, `iso-hybrid`, no desktop) inside `podman run --rm --privileged` **as a normal user** works:

- Exit 0, `live-image-amd64.hybrid.iso` of 347 MB.
- 7.5 minutes in total including installing `live-build` in the container: bootstrap 2.5 min, chroot 2 min, binary 2 min.
- No root on the host is required, so the doctor's "rootless Podman" requirement stands.

Findings that shaped this package:

- **Cache location.** live-build keeps its package cache in `<build>/cache` (`packages.bootstrap`, `packages.chroot`, `packages.binary`, about 500 MB), not in `/var/cache/apt`.
- **No separate cache mount inside `/build`.** live-build restores cached packages with hard links (`cp -l`) from `cache/` into `chroot/`. Hard links cannot cross mount points, so mounting the shared cache at `/build/cache` fails with `Invalid cross-device link` as soon as the cache is warm. The shared cache is therefore mounted at `/cache` and copied in and out with `cp -a --reflink=auto` (nearly free on btrfs). Measured: cold cache 427 s, warm cache 265 s for a build without desktop.
- **One cache per release, architecture and mirror.** The cache also holds live-build's bootstrap stage (`cache/bootstrap`, a whole base system), and `lb bootstrap_cache restore` copies it back whenever the directory exists, without checking which distribution it was made for. Reproduced: a `forky` build followed by a `trixie` build on the same cache produced a "trixie" ISO whose base system was forky (`/etc/os-release` forky/sid, libc6 and systemd from forky, only the kernel from trixie). The caller must pass a different `cacheDir` for each combination; the server does it with `buildCacheDir` (`<dataDir>/cache/<release>-<arch>-<hash>`).
- **Saving the cache.** Because `lb bootstrap_cache restore` uses `cache/bootstrap` whenever it exists, a bootstrap saved halfway breaks every later build on that cache. Reproduced 2026-11-28 by stopping the container with `podman rm --force --time 0` 0.4 s into the old `cp -a cache/. /cache/`: the shared `bootstrap` held 6242 of 20000 files. With the rename-based save, stopping it at 0.2, 0.6 and 1.2 s left the old complete `bootstrap` and a `bootstrap.saving` leftover that the next build ignored, and at 3 s the new complete one.
- **Device nodes.** Rootless Podman does not allow `mknod`, so debootstrap bind-mounts the host's devices into the chroot instead and unmounts them when it exits. `lb chroot` then installs every package in a chroot without `/dev/null`, where `command >/dev/null` creates a regular file. A build without desktop does not notice; the default KDE build failed after 15 minutes because `dictionaries-common`'s trigger wrote `/usr/bin/aspell` into that file and aspell then read it as its configuration (reproduced 2026-11-28; `dpkg --configure -a` in that chroot fails without the devices and succeeds with them). live-build puts `local/bin` first in `PATH` and always calls `chroot` by name, so after `lb bootstrap` the container installs a `local/bin/chroot` wrapper: it opens a mount namespace of its own, bind-mounts the host's `null`, `zero`, `full`, `random`, `urandom` and `tty` over the target's `/dev`, and runs the real chroot. Every chroot live-build enters gets the devices, including the throwaway chroots `lb installer` and `lb binary` build from `cache/bootstrap` to install their tools, and the mounts end with the command, so they never stop live-build from moving or deleting a chroot or appear in a copy. Those throwaway chroots need it on bookworm: its apt checks signatures as the `_apt` user through apt-key, which redirects to `/dev/null`, and without the device the build failed in `lb installer` with "gpgv, gpgv2 or gpgv1 required for verification, but neither seems installed" (reproduced 2026-11-29). trixie's apt uses sqv and did not notice.
- **SELinux.** Volumes need `:Z` (private) or `:z` (shared) labels on Fedora.
- **Ownership.** `workDir/chroot` contains files owned by sub-UIDs that the host user cannot delete directly. Remove a work directory with `podman unshare rm -rf <workDir>`.
- **Output order.** Container stdout and stderr travel on separate pipes, so the container command merges them at the source (`exec 2>&1`) to keep log lines in order.
- **Boot menu.** live-build's ISOLINUX menu has no timeout by default, so an unattended boot waits at the menu forever. Core now generates a 5-second countdown for ISOLINUX (BIOS) and GRUB (UEFI). Verified: a minimal ISO built with this package booted unattended to `DISTRO-FORGE-BOOT-OK` in about 30 s under both BIOS and UEFI (OVMF).
