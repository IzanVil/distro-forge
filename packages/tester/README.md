# @distro-forge/tester

Boots an ISO headless in QEMU and decides whether it booted by watching the serial console for a marker string.

## Contract

```ts
bootTest(opts: BootTestOptions): Promise<BootTestResult>
```

| Option | Meaning |
|---|---|
| `isoPath` | ISO to boot from (`-cdrom`, `-boot d`). |
| `marker` | String that proves a successful boot, e.g. `BOOT_MARKER` from core. |
| `timeoutMs` | How long to wait for the marker. |
| `workDir` | Receives `serial.log` and, on timeout, `screenshot.png`. A stale `serial.log` is deleted first. |
| `qemuBin` | QEMU executable. Default `qemu-system-x86_64`. |
| `kvm` | Force KVM on or off. Default: on when `/dev/kvm` is readable and writable. |
| `signal` | Aborting it stops QEMU at once. An already aborted signal does not start QEMU. |

Results:

- `{ ok: true }` as soon as the marker appears in the serial log.
- `{ ok: false, reason: 'timeout', serialLog, screenshotPath? }` when the marker does not appear in time; the screenshot is taken through QMP `screendump` in PNG.
- `{ ok: false, reason: 'qemu-error', serialLog, qemuOutput }` when QEMU exits before the marker appears.
- `{ ok: false, reason: 'cancelled', serialLog }` when `signal` is aborted before the marker appears.

QEMU always runs with `-display none`, 2 GB of memory, 2 CPUs, `-no-reboot`, the serial console in `workDir/serial.log` and a QMP socket in the system temp directory (Unix socket paths are limited to 108 bytes). QEMU is always stopped before `bootTest` returns: SIGTERM, then SIGKILL after 3 seconds. It also runs with `-run-with exit-with-parent=on` (checked with QEMU 11.1 on Fedora 45), so it exits if the process that started it dies without stopping it. Older QEMU (Debian 12 has 7.2, Ubuntu 24.04 has 8.2) refuses the option; the server's doctor asks for 9.1 or newer.

## Verified on real hardware (2026-11-06, QEMU 10.2.2, KVM)

- An ISO built by `@distro-forge/builder` printed `DISTRO-FORGE-BOOT-OK` on the serial console 27 s after the boot menu was confirmed.
- Before core configured a boot menu countdown, the ISO waited at the live-build ISOLINUX menu and `bootTest` returned `timeout` with a PNG of that menu. With the countdown, `bootTest` on a freshly built minimal ISO returns `{ ok: true }` after 29 s with nobody pressing a key.
