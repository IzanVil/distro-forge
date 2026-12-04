# Changelog

## 0.2.1 — 2026-12-04

### Fixed

- The system check shows `apt` commands on Ubuntu, Debian and distributions based on them, read from `/etc/os-release`, instead of Fedora's `dnf` ones. The page now copies the commands the server gives for the machine it runs on.
- The README said that a failed build keeps its live-build work folder; it has been removed whatever the result since 0.1.0. It also gave the size of the default KDE ISO without firmware: with firmware it is 2.8 GB.

### Tested as a host

- Ubuntu 26.04 LTS: the system check passes with Ubuntu's own packages, and the default KDE build with non-free firmware passed its boot test.
- Ubuntu 24.04 LTS builds images, but its QEMU 8.2 cannot run the boot test, which needs QEMU 9.1 or newer, and its Node.js 18 is older than the 22.18 Distro Forge needs. The system check points out the QEMU.

### Known limits

- Developed and tested on Fedora, and tried on Ubuntu 26.04 LTS, as the host that runs Distro Forge.
- The images are live systems: there is no installer.
- Booting on physical hardware has been checked by hand on one laptop; the automatic boot test runs in QEMU.

## 0.2.0 — 2026-12-03

### Added

- Non-free firmware from Debian's `non-free-firmware` area, for the Wi-Fi, graphics and sound cards that need it. It is ticked by default in the Base step, as in Debian's own live images, and adds about 500 MB to the ISO. Builds made before this version are retried with `main` only, as they were built.
- With non-free firmware included, firmware packages such as `firmware-iwlwifi` can be found, added and removed by name in the Packages step.

### Tested on real hardware

- The default KDE image, with non-free firmware, booted from a USB drive on a laptop with Secure Boot on. The desktop, Wi-Fi, web browsing, video with sound, keyboard, touchpad, mouse, USB drives and shutting down all worked. The wired network was not tried.

### Known limits

- Developed and tested on Fedora only, as the host that runs Distro Forge.
- The images are live systems: there is no installer.
- Booting on physical hardware has been checked by hand on one laptop; the automatic boot test runs in QEMU.

## 0.1.0 — 2026-12-01

The first version.

### What it does

- A seven-step web wizard (Base, Desktop, Packages, Appearance, System, Scripts, Review) that turns your choices into a Debian live ISO, in English and Spanish.
- Debian trixie (the default), forky and bookworm, amd64 only.
- KDE Plasma, GNOME, Xfce or no desktop, each with its display manager or none.
- Packages to add and remove, checked against the Debian archive index of the chosen release before anything is built: unknown names, virtual names apt cannot use, and packages Debian will not remove are refused with the reason.
- Theme, icons, font and wallpaper colour, applied the way each desktop expects.
- Host name, live user, time zone, keyboard layout and locale, checked against Debian's own lists. The keyboard layout applies to the desktop and to the text consoles.
- First-boot scripts, checked with ShellCheck, run in order once the network is up. A script whose interpreter the image lacks stops the build with its name.
- Builds in a rootless Podman container with live-build, one at a time, with a package cache per release and mirror.
- An automatic boot test in QEMU with KVM for every ISO; the build only counts as done when the live system starts.
- A page per build with its phases and log, which can be closed and opened again, cancelled, retried or deleted, and a list of every build.
- A system check (Podman, QEMU 9.1 or newer, KVM, ShellCheck, 20 GB free) that names the command that fixes anything missing.

### Known limits

- Developed and tested on Fedora only, as the host that runs Distro Forge.
- The images are live systems: there is no installer.
- Only Debian `main`: some Wi-Fi and graphics cards need non-free firmware the images do not include.
- The boot test runs in QEMU; booting on physical hardware is checked by hand.
