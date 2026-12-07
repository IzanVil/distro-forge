# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately on GitHub instead: open the [Security tab](https://github.com/IzanVil/distro-forge/security) of the repository and choose **Report a vulnerability**. Only the maintainer can see the report.

Say what an attacker can do, the steps to reproduce it, and the version or commit you tried. The fix is published in a new release, and the report is credited unless you ask otherwise.

## Supported versions

Only the latest release gets security fixes.

## What is in scope

- The local server: its API, its WebSocket and the files it serves. It only answers requests from the same computer, so a way around that check is in scope.
- The build pipeline: turning a Blueprint into live-build files, the build container and the boot test.
- The web interface.

## What is not

- Vulnerabilities in the Debian packages inside the images. Report them to [Debian](https://www.debian.org/security/).
- What a first-boot script does: it runs the code its author wrote.
- The live user's default password and `sudo` without a password, which are the same as in Debian's live images. The README explains them.
