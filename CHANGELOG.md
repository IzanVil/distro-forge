# Changelog

## Unreleased

## 0.3.1 — 2026-12-28

### Fixed

- A live user called like a Debian group (`staff`, `video`, `users`…) or starting with `_` is refused. Before, the build finished and passed the boot test, but the image had no user to log in with.
- Importing a file that cannot be read, such as one that was moved or a folder dropped on the page, says so. Before, nothing was said and the message about the previous recipe stayed on screen.
- An imported recipe with many errors or many settings Distro Forge does not know lists the first ten and says how many more there are, and a setting with a very long name no longer widens the page.
- The import box stays highlighted while a file is dragged over it, instead of flickering.
- The notice about first-boot scripts uses the singular or the plural, instead of "script(s)".
- With the wizard open in two tabs, the second one no longer writes back what it receives. On a busy computer that erased letters while you typed in the first.
- A computer that goes to sleep during the boot test no longer makes a good ISO fail: the time it slept does not count.
- The time zone field suggests the names Debian uses. It took them from the browser, which offered 18 that Distro Forge then refused, among them those of India, Vietnam, Ukraine and Buenos Aires.
- **Skip to content** moves to the content of the page you are on. It sent keyboard and screen reader users to the first step of the wizard.
- The build log and the last lines of a failed build no longer show colour codes such as `[0;32m`, nor every step of a counter that rewrites itself.
- An address with a broken build number says that the build does not exist instead of leaving the page blank.
- Deleting your last build also removes the **Open your last build** link, which led to a build that no longer existed.

## 0.3.0 — 2026-12-23

### Added

- Recipes: **Export recipe** in the Review step saves the design as a `distro-forge-<name>.json` file, and **Import recipe** in the Base step loads one, by choosing it or dropping it on the page. Everything happens in the browser. A file that is not a valid design loads nothing and lists its errors, one that brings first-boot scripts says so and offers to open the Scripts step, and replacing a draft you changed asks first.
- Five ready-made recipes in `recipes/`, shown in a gallery on the website: a light laptop, a developer workstation, a console image, a disk rescue image and a student desktop. `pnpm recipes` builds and boot-tests them with the real server and records the version, the date and the code that ran.
- `@distro-forge/core` exports `serializeRecipe`, `parseRecipe`, `recipeFileName`, `sameDesign`, `nameSlug` and `RECIPE_MAX_BYTES`.

### Fixed

- Starting Distro Forge with its data folder on exFAT or FAT stopped with `EPERM: operation not permitted, link`. Those file systems cannot hold the links a build needs, so the server now says so and tells you to set `DISTRO_FORGE_DATA` to a folder on a Linux file system.

## 0.2.4 — 2026-12-20

### Added

- Code is formatted and linted with Biome, with `pnpm lint`, `pnpm lint:fix` and `pnpm format`; `pnpm check` runs the linter too.
- `pnpm coverage` reports the test coverage.
- A CodeQL workflow scans every push and pull request for security problems. It only reports findings and does not open pull requests.
- The weekly audit also reports moderate vulnerabilities, without failing the run.
- Issue templates and a pull request template.
- `pnpm release <version>` bumps the version in every package and dates the Unreleased CHANGELOG section.
- The first-boot scripts step warns that a script is readable inside the ISO and is also kept in your browser and in the build folder, so it must hold no passwords, keys or tokens.
- The About page says that Distro Forge is not affiliated with the Debian Project and links to the privacy page.
- `PRIVACY.md` and `PRIVACY.es.md` say what Distro Forge stores on your computer and which servers it contacts.
- The bug report template and `CONTRIBUTING.md` ask you to remove private data from a log before posting it.
- The README has a new layout, with sections on privacy and on sharing the ISOs you build.

### Changed

- The ISO is labelled "Distro Forge" (application, publisher and volume) and no longer says that the Debian Live project published it.

### Fixed

- The container that runs live-build is built again when it is older than 30 days, on a freshly pulled Debian base with every update. Before, it was built once and kept for good, so live-build and debootstrap never got Debian's fixes. When the image cannot be refreshed, for example offline, the build goes on with the old one and says so in the log, and the images it replaces are removed once the new one is built.
- The header no longer overflows on screens 320 px wide.
- Builds started in the same millisecond are listed newest first. They had the same creation time and came out in a random order.
- A mirror address with a very long run of slashes no longer freezes the server when its build starts. Trailing slashes were removed with a regular expression whose time grew with the square of the length: 60,000 slashes left the server without answering for almost 5 seconds, and the request limit of 8 MiB allowed far more.
- The image's `/etc/timezone` now holds the chosen time zone. Before, only `/etc/localtime` was set and `/etc/timezone` stayed `Etc/UTC`, so tools that read that file saw UTC.

## 0.2.3 — 2026-12-07

### Changed

- Distro Forge is now free software under the GNU GPL version 3, with three additional terms in `NOTICE`: modified versions keep the line "Based on Distro Forge by Izan Vilchez Alcantara" in their legal notices, say that they are not the original and use another name, and the license gives no right to the name Distro Forge or its logo.
- On phones, Builds and About in the header are icons, so the header fits on screens 360 pixels wide.

### Added

- Versions 0.1.0 to 0.2.2 are also licensed under the GNU GPL version 3 with the same additional terms.
- Contributions are welcome: `CONTRIBUTING.md` explains how.
- `SECURITY.md` explains how to report a vulnerability privately through GitHub.
- A GitHub Actions workflow runs `pnpm check` on every push to `master` and every pull request.
- Another workflow runs `pnpm audit` every Monday and fails when a dependency has a high or critical vulnerability, so the maintainer gets an email.
- The README warns that the live user has the password `live` and `sudo` without a password, as in Debian's live images, which matters if an image adds an SSH server.
- An About page, opened from the header, with the copyright, the license, the lack of warranty, and links to the license text and the source code.

### Fixed

- Updated `ws` to 8.23.1 and `minimatch` to 11.0.10, past their published advisories, and `@fastify/websocket` to 11.3.8, which works with that `ws`.
- `pnpm install` and `pnpm start` stop with a clear message on a Node.js older than 22.18, instead of failing later inside the web build.

## 0.2.2 — 2026-12-05

### Changed

- The system inside the ISO is compressed with zstd instead of xz. On a 16-core machine the default KDE build takes 16 minutes instead of 21, and a minimal one 5 instead of 7. The ISO is about 10% larger: 3.2 GB instead of 2.8 GB for KDE, 945 MB instead of 880 MB for the minimal image.
- A first-boot script can have at most 100,000 characters.

### Fixed

- A draft changed in another tab is no longer overwritten when this tab saves.
- A first-boot script too long for the server showed that the server did not answer and left the build button on. It now gets its own error on the field, and the build cannot start.
- Removing the chosen display manager in the Packages step no longer leaves `display-manager.service` pointing at a service that is not in the image.
- The page of a failed build no longer says that its work folder is kept.
- The README's build times and sizes, measured again with non-free firmware and a warm cache.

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
