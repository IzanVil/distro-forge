# Contributing to Distro Forge

Bug reports, ideas and pull requests are welcome.

## Reporting a bug

Open an issue with what you did, what you expected and what happened. For a failed build, attach the build log: the build page links to it, and it is also in `jobs/<id>/log.txt` inside the data folder. Say which distribution runs Distro Forge, and the versions of Podman and QEMU. Issues are public, so read the log before you post it and remove anything private, such as your user name, folder paths or the text of your scripts. See [PRIVACY.md](PRIVACY.md) for what Distro Forge stores.

## Setting up

Follow the requirements and the start instructions in the [README](README.md). `pnpm install` also turns on the Git hooks in `.githooks`.

## Making a change

- Write the test first and watch it fail, then make it pass. A bug fix starts with a test that reproduces the bug.
- Run `pnpm check` before you push: it builds everything, lints and formats, checks the types and runs every test, including the browser tests. The pre-push hook runs it too, and so does the CI on every pull request.
- Keep one change per commit, with a message in the style of the history: `fix(server): …`, `feat(web): …`, `docs: …`.
- The code has no comments: names, small functions and tests say what it does.
- Code is formatted with Biome: `pnpm lint` checks it, and `pnpm lint:fix` or `pnpm format` apply the formatting.
- Interface texts live in `packages/web/src/locales`, in English and Spanish. A new text needs both.
- A change to what users see or do goes in `CHANGELOG.md` under "Unreleased", and in the README if it changes how something is used.
- The notes of a GitHub release have two parts, `## English` and then `## Español`. The website shows each part on its own language's news page, and publishing a release rebuilds it.

## Recipes

The website's gallery shows the recipes in `recipes/`: one design per file, written exactly as **Export recipe** saves it, with its texts in `catalog.json`. `pnpm recipes` builds and boot-tests all of them with the real server, or only the ones you name, and records each result in `manifest.json`, which nobody edits by hand. It takes long and needs Podman, QEMU and KVM, so the CI does not run it.

A recipe appears on the website only after its boot test, and a changed recipe needs a new one. Commit every change to `packages/` first, because the manifest records the code that ran, and run `pnpm recipes --check` before tagging a release.

## License of contributions

Distro Forge is licensed under the GNU General Public License, version 3, with the additional terms in [NOTICE](NOTICE). By sending a contribution you agree that it is licensed under those same terms.

Add a `Signed-off-by` line to each commit (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change, or have the right to send it under this license.
