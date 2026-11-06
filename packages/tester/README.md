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

Results:

- `{ ok: true }` as soon as the marker appears in the serial log.
- `{ ok: false, reason: 'timeout', serialLog, screenshotPath? }` when the marker does not appear in time; the screenshot is taken through QMP `screendump` in PNG.
- `{ ok: false, reason: 'qemu-error', serialLog, qemuOutput }` when QEMU exits before the marker appears.

QEMU always runs with `-display none`, 2 GB of memory, 2 CPUs, `-no-reboot`, the serial console in `workDir/serial.log` and a QMP socket in the system temp directory (Unix socket paths are limited to 108 bytes). QEMU is always stopped before `bootTest` returns: SIGTERM, then SIGKILL after 3 seconds.

## Verified on real hardware (2026-11-06, QEMU 10.2.2, KVM)

- An ISO built by `@distro-forge/builder` printed `DISTRO-FORGE-BOOT-OK` on the serial console 27 s after the boot menu was confirmed.
- Unattended, the same ISO waits at the live-build ISOLINUX menu, so `bootTest` returns `timeout` with a PNG of that menu. The generated tree needs a boot menu timeout (pending in core) before an unattended boot test can pass.
