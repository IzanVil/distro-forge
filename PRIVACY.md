# Privacy

**English** · [Español](PRIVACY.es.md)

Distro Forge runs on your computer. It has no accounts, no analytics, no telemetry, no advertising and no cookies. The author receives nothing from your use of it: no usage data, no settings and no ISOs.

This page says exactly what the program stores and which servers it talks to, so you can check it against the source code.

## What stays on your computer

**In the browser**, the web interface keeps these items in `localStorage`, only for this page on `127.0.0.1`:

| Key | Content |
|---|---|
| `distro-forge.draft` | The Blueprint you are editing: every choice in the wizard, including the text of your first-boot scripts |
| `distro-forge.language` | English or Spanish |
| `distro-forge.theme` | Light, dark or system |
| `distro-forge.lastBuild` | The id of the last build you started |

It also keeps `distro-forge.doctorShown` in `sessionStorage`, so the system check opens once per browser session. Clear the site data of `127.0.0.1:8484` in your browser to remove all of it.

**On disk**, the server writes to the data folder, `~/.local/share/distro-forge` unless you set `DISTRO_FORGE_DATA`:

| Path | Content |
|---|---|
| `jobs/<build id>/job.json` | The Blueprint of the build, with your scripts, and its state |
| `jobs/<build id>/log.txt` | The log of the build |
| `jobs/<build id>/out/` | The ISO and the boot test files |
| `cache/` | The Debian packages downloaded for each release |
| `package-index/` | The Debian package lists used by the package search |
| `server.lock` | The process id of the running server |

The **Builds** page deletes a build with all its files. Deleting the data folder removes everything the program ever stored. Nothing is kept anywhere else.

**Recipe files** are read and saved only when you ask. **Export recipe** makes your browser save the design as a `.json` file wherever you choose, and **Import recipe** reads the one file you pick or drop on the page. Both happen in your browser: the file is never sent to the server and never leaves your computer, and the program keeps no list of the files you used. A recipe holds every setting and the text of your first-boot scripts, so treat it like the draft: do not put passwords, keys or tokens in one, and read a recipe from someone else before you build it, because its scripts run as root on the live system.

The server only listens on `127.0.0.1` and only answers pages addressed to this computer. It writes no access log.

## Which servers it talks to

Distro Forge makes no request to the author or to any service of its own. These are the only connections it causes, all of them needed to build a Debian image:

- **The Debian mirror**, `http://deb.debian.org/debian` unless you choose another in the Base step. The server downloads the package list from it, and live-build downloads the packages. The mirror, and anyone on the network between you and it, can see your IP address and which packages you ask for. The default mirror address uses plain HTTP, as Debian does for its archive, which is protected by signatures instead of encryption. You can choose an `https` mirror.
- **Docker Hub** (`docker.io`), where Podman pulls the base image `debian:trixie` the first time you build and again when the build image is older than 30 days. Docker Hub can see your IP address.
- **Whatever your own scripts do.** The boot test runs the ISO in a virtual machine with QEMU's default network, so a first-boot script that reaches the internet will do so during the test too.

The interface loads no fonts, scripts or images from the internet: everything it shows comes from your own computer.

## What goes into your ISO

- The settings and scripts you write are inside the ISO, readable by anyone who has it. **Do not put passwords, keys or tokens in a first-boot script or in a Blueprint**: they would be stored in the draft, in `job.json` and in every copy of the image.
- The live user's password is `live` and it can use `sudo` without a password, as in Debian's own live images.
- Distro Forge adds no tracking to the images. The packages you add have their own behaviour and privacy terms.

## When you report a problem

Issues and pull requests on GitHub are public. A build log can contain your user name, the paths of your folders and the text of your scripts. Read it before you attach it and remove whatever you do not want to publish. To report a security problem privately, use the [Security tab](https://github.com/IzanVil/distro-forge/security) of the repository, as [SECURITY.md](SECURITY.md) explains.

GitHub processes the data you give it on its own terms, see [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## About the author's data

Commits in this repository use GitHub's `noreply` address, not a personal one. The author's name appears in [NOTICE](NOTICE) and in the About page because the license asks modified versions to keep that attribution.

## Changes

This page changes with the code. Its history is in the Git log, and a change that affects what is stored or sent goes in [CHANGELOG.md](CHANGELOG.md).

This policy describes the program and has not been reviewed by a lawyer.
