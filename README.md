# Distro Forge

**English** · [Español](README.es.md)

Build your own Debian live ISO from a web page. Pick a desktop, packages, theme and system settings, add first-boot scripts, and Distro Forge builds the image with live-build in Podman and boots it in QEMU to prove that it starts.

![Distro Forge: from the system check to a finished ISO](docs/media/en/flow.gif)

## What it does

- **A seven-step wizard**: Base, Desktop, Packages, Appearance, System, Scripts and Review.
- **Real Debian packages**: the package search reads the Debian archive index of the release you chose and flags names that do not exist before anything is built.
- **Firmware for real hardware**: the firmware many Wi-Fi, graphics and sound cards need, which Debian keeps outside `main`, is included unless you untick it in the Base step.
- **Live preview**: every change shows the live-build files Distro Forge will generate.
- **Builds without root**: live-build runs inside a rootless Podman container, with a package cache shared between builds of the same release.
- **Automatic boot test**: each ISO is booted in QEMU without a window. The test passes when the live system reaches `multi-user.target` and prints a marker on the serial console.
- **Progress you can leave**: phases and the live-build log stream into the page. Close the tab and open the build again later, or cancel it and the container stops.
- **English and Spanish**.

## Requirements

Distro Forge is developed and tested on Fedora (KDE Plasma). It also works on Ubuntu 26.04 LTS, where the default KDE build passed its boot test (tried on 2026-12-03). Ubuntu 24.04 LTS is not enough: its QEMU 8.2 cannot run the boot test and its Node.js is 18. With an older Node.js, pnpm stops at `pnpm install` or `pnpm start` and says which version is needed. When it starts, Distro Forge checks Podman, QEMU, KVM, ShellCheck and free space, and shows the command that fixes anything missing, with `apt` on Ubuntu and Debian and `dnf` elsewhere.

| Need | On Fedora | On Ubuntu 26.04 |
|---|---|---|
| Node.js 22.18 or newer | `sudo dnf install nodejs` | `sudo apt install nodejs` |
| pnpm 10 | see [pnpm.io/installation](https://pnpm.io/installation) | see [pnpm.io/installation](https://pnpm.io/installation) |
| Podman, run as your normal user | `sudo dnf install podman` | `sudo apt install podman` |
| QEMU 9.1 or newer | `sudo dnf install qemu-system-x86` | `sudo apt install qemu-system-x86` |
| KVM (the boot test needs it to start each ISO in time) | virtualization on in the firmware, and `sudo usermod -aG kvm $USER` | the same |
| ShellCheck, which checks first-boot scripts | `sudo dnf install ShellCheck` | `sudo apt install shellcheck` |
| 20 GB free where Distro Forge keeps its data | | |

## Start

```sh
git clone https://github.com/IzanVil/distro-forge.git
cd distro-forge
pnpm install
pnpm start
```

`pnpm start` builds everything, starts Distro Forge on <http://127.0.0.1:8484> and opens it in your browser. Press Ctrl+C in the terminal to stop it. A build that is still running stops too and shows as interrupted.

| Variable | Meaning | Default |
|---|---|---|
| `DISTRO_FORGE_PORT` | Port of the web interface | `8484` |
| `DISTRO_FORGE_DATA` | Where builds, ISOs and caches are kept | `~/.local/share/distro-forge` |

Distro Forge only listens on 127.0.0.1 and only answers pages addressed to this computer. One Distro Forge at a time can use a data directory.

### How long a build takes

On a Fedora machine with KVM and a warm cache, with non-free firmware as by default, a minimal image without a desktop took 5 minutes and the default KDE image 16 minutes, boot test included (measured on 2026-12-05). The boot test took about a minute of that, and compressing the system into the image with zstd another minute for KDE. The first build, with an empty cache, takes longer. The minimal ISO is 945 MB and the KDE one 3.2 GB.

### Where the files are

Each build has a folder in `~/.local/share/distro-forge/jobs/<build id>/` with its settings, its log and, when it is done, the ISO in `out/`. You can also download the ISO from the build page. The live-build work folder is removed when the build ends, whatever the result. **Builds** in the header lists every build, newest first, with its ISO and a Delete button that removes the whole folder. If that removal fails, the build log says so, and the files left belong to Podman's user namespace, so to remove a build folder by hand use:

```sh
podman unshare rm -rf ~/.local/share/distro-forge/jobs/<build id>
```

## Screenshots

| | |
|---|---|
| ![System check](docs/media/en/1-doctor.png) System check | ![Base](docs/media/en/2-base.png) Base |
| ![Desktop](docs/media/en/3-desktop.png) Desktop | ![Packages](docs/media/en/4-packages.png) Packages |
| ![Appearance](docs/media/en/5-appearance.png) Appearance | ![System](docs/media/en/6-system.png) System |
| ![Scripts](docs/media/en/7-scripts.png) First-boot scripts | ![Review](docs/media/en/8-review.png) Review |
| ![Building](docs/media/en/9-progress.png) Building | ![Done](docs/media/en/10-done.png) Ready to download |

The screenshots and the GIF are made by `pnpm capture:readme`, which drives the real interface against a simulated server, so the build in them is not real.

## Status

Version 1 does what it set out to do: one command starts it, you design an image, build it, download it, and the boot test confirms that it starts, in English or Spanish.

Not in version 1:

- Bases other than Debian, and architectures other than amd64 (64-bit PCs).
- Installing to disk: the images are live systems.
- Sharing profiles, a gallery or user accounts.
- A desktop application; Distro Forge runs in your browser.

As in Debian's own live images, the live user's password is `live` and it can use `sudo` without a password. That is normal for a system that runs from a USB drive, but if you add `openssh-server` to an image, anyone on the same network can log in with that password and become root: change it with `passwd` as soon as the system starts.

What each version brings is in [CHANGELOG.md](CHANGELOG.md).

## Development

| Command | What it does |
|---|---|
| `pnpm dev` | The real server plus the Vite dev server on <http://localhost:5173> |
| `pnpm check` | Everything a change must pass before it is pushed: build, lint and format, type check, unit tests and browser tests; no ISO is built. `git push` runs it first through the `pre-push` hook in `.githooks/`, which `pnpm install` turns on, and stops the push when it fails |
| `pnpm lint` | Checks the code with Biome: lint rules, formatting and import order |
| `pnpm lint:fix` | Fixes the lint and format problems Biome can correct |
| `pnpm format` | Formats the code with Biome |
| `pnpm test:hook` | Tests the git hooks in `.githooks/`: `commit-msg` refuses Claude attribution, `pre-push` runs `pnpm check` |
| `pnpm typecheck` | Type-checks every package with its tests, and the scripts in `scripts/` |
| `pnpm test` | Every unit and component test; no ISO is built |
| `pnpm coverage` | Runs every unit and component test and reports the coverage |
| `pnpm --filter @distro-forge/web exec playwright test` | The browser tests against a simulated server |
| `pnpm test:iso` | A real build of a minimal ISO and its boot test (about 5 to 8 minutes) |
| `pnpm capture:readme` | Regenerates the screenshots and GIFs in `docs/media` (needs ffmpeg) |
| `pnpm release <version>` | Bumps the version in every package and dates the Unreleased CHANGELOG section |

The code is a pnpm monorepo in TypeScript: [`core`](packages/core/README.md) turns a Blueprint into live-build files, [`builder`](packages/builder/README.md) runs live-build in Podman, [`tester`](packages/tester/README.md) boots the ISO in QEMU, [`server`](packages/server/README.md) queues the builds and serves the API, and [`web`](packages/web/README.md) is the React interface.

## License

Distro Forge is free software under the [GNU General Public License, version 3](LICENSE), with three additional terms written in [NOTICE](NOTICE), as section 7 of the license allows:

- A modified version, or a work based on Distro Forge, must keep the line "Based on Distro Forge by Izan Vilchez Alcantara" where it shows its legal notices, like the About page in the interface.
- It must say clearly that it is not the original, and it cannot be called Distro Forge.
- The license gives no right to use the name Distro Forge, its logo or the author's name, except for that attribution.

You can use, study, change and share Distro Forge. If you distribute a modified version, its source code has to be available under the same license.

The ISO images you build are yours: the license does not apply to them, and the software inside them keeps its own licenses.

The additional terms in NOTICE have not been reviewed by a lawyer.

Versions 0.1.0 to 0.2.2 were first published under a license that only allowed reading the code and running it unmodified for personal use. They are now also available under the GNU GPL version 3 with the same additional terms.

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
