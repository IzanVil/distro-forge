# Recipes: share a design as a file, with a gallery on the website

Date: 2026-12-23
Author: Izan Vilchez Alcantara (IzanVil)
Status: draft, waiting for approval

## Intent

Distro Forge is technically complete but nobody finds it or can try it quickly. On 2026-12-23 the repository had 0 stars, 0 forks, 4 views (2 unique) in 14 days and 0 downloads of any release. A person who lands on the website sees a wizard they cannot use without cloning the repository, installing Node 22 and pnpm, and having Podman, QEMU and ShellCheck.

The design of an image (the Blueprint) is already a versioned, validated JSON document, but the program cannot save it to a file or load one. A design can only live in one browser's `localStorage` or inside one build's `job.json`.

Recipes make a design a thing you can hand over: export it as a file, import one made by someone else, and browse ready-made ones on the website. The website gets a concrete reason to be visited and the program a feature that Cubic, penguins-eggs and plain live-build do not have.

## Goals

- Export the current design from the wizard as one `.json` file.
- Import such a file in the wizard. It goes through the same checks as a design made by hand, and the errors are shown.
- A gallery page on the website (English and Spanish) with 5 or 6 ready-made recipes. Each shows its desktop, its packages and its first-boot scripts, can be downloaded, and says when it was last built and boot-tested with which Distro Forge version.
- Every recipe in the gallery is built and boot-tested with the real pipeline before it is published. The page claims nothing it has not been shown to do.
- Optional, after a spike: pin the Debian mirror to a date, so the same package versions can be installed again later.

## Non-goals

- No accounts, no server that stores recipes, no upload, no rating or comments.
- No sharing by link or QR. A design can hold up to 100,000 characters of scripts, which does not fit in a link.
- No change to the Blueprint schema for the first two phases. A recipe is a Blueprint, version 1, as it is.
- No other architectures or distributions.
- No bit-for-bit reproducible ISOs. The snapshot phase promises the same package versions, nothing more.

## Anti-goals

These would make the feature a failure even if it technically worked.

- Importing a recipe must never run anything, on the host or in the browser, beyond reading and checking the file.
- Nothing about an import or a download is sent anywhere, counted or logged. The privacy policy stays true: the only new thing the program touches is a file the user chooses or saves.
- A gallery recipe must never be shown as tested when it was not tested with the version the page names.
- A recipe from a stranger must never load its first-boot scripts without the user seeing that it has some.

## Constraints

- Code and documentation in English, no comments in the code, the interface in English and Spanish through the existing i18n.
- No new runtime dependency.
- Test first, a commit for each thing, `pnpm check` green before every push.
- Importing runs in the browser with `parseBlueprint` from `@distro-forge/core`, which the web package already imports. It needs no new server route. Package names are checked afterwards by the existing debounced `/api/blueprint/validate`, as for any design.
- Recipes are amd64 and Debian only, because the Blueprint is.
- The website is a separate repository and does not depend on `core`.

## Approaches considered

1. **A file you export and import, plus a gallery of such files.** Chosen. It keeps everything local, needs no server, reuses the Blueprint and its validation, and works offline. A file is also something a person can read, diff and keep in Git.
2. **A link that carries the design.** Rejected as the main mechanism: scripts of 100,000 characters do not fit, links with embedded scripts are an easy way to pass someone else's root script, and a short link would need a server. It may come back later for designs without scripts.
3. **A hosted recipe service.** Rejected: it contradicts the privacy policy and adds something to run and to secure for a project with one maintainer.

## Order of work

These are three independent pieces, done one after another, each with its own plan and its own release candidate.

1. **Export and import in the program** (app repository). Smallest, and the others depend on it.
2. **The gallery on the website** (website repository), with the recipes themselves.
3. **Mirror pinning by date**, only if its spike shows it works.

## Phase 1: export and import

**Export.** A button in the Review step saves the design as `distro-forge-<slug>.json`, where the slug comes from the design's name. The file is the Blueprint as pretty-printed JSON with its keys in schema order, so two exports of the same design are identical. Before saving, a note says the file contains every setting and every first-boot script in clear text, which is what the privacy policy already says about the draft.

**Import.** A button at the start of the wizard (Base step) opens a file chooser, and the same area accepts a dropped file. The steps:

1. Refuse a file larger than 1 MiB, or one that is not JSON, with a message that says which.
2. A `version` greater than the program's says it was made by a newer Distro Forge. A missing or older one is treated as an error until a second version exists.
3. Run `parseBlueprint`. If it fails, show the field errors in the same wording the wizard uses and load nothing. Import is all or nothing: loading part of a design would hide what was dropped.
4. If the current draft differs from the default design, ask before replacing it.
5. Load it, show the name, and keep the existing live validation running.
6. If the recipe has first-boot scripts, say how many and their names, and offer to open the Scripts step. They stay visible and are still checked by ShellCheck before any build, as today.

Keys the schema does not know are dropped by the parser. The import says so rather than staying silent.

**Where the code lives.** Serialising and reading a recipe is a pure function in `core` with the other Blueprint helpers, tested there. The buttons and messages are in the web package.

## Phase 2: the gallery

A page `/recipes/` and `/es/recipes/` on the website, in the main navigation and the footer.

- Five or six recipes. First candidates, to be fixed in the plan: a light desktop for an old laptop (Xfce), a developer workstation, a minimal console image, a disk and hardware rescue image, a desktop for a student. Package lists are chosen and justified in the plan; none uses non-free software beyond firmware.
- The recipes live in the program repository under `recipes/`, next to a script that builds and boot-tests each one with the real pipeline and writes a small manifest (Distro Forge version, date, ISO size, boot-test result). This is slow and manual, not part of CI.
- The website reads the manifest and the recipe files at build time, as it already reads release notes, and serves the files from its own address. A visitor's browser contacts nobody else, and the website's privacy page stays true.
- A recipe card shows its desktop, its packages, its scripts if any (with a plain statement that they run as root on the live system), the version and date of its last boot test, and a download button.
- A recipe whose manifest is older than the latest release is shown with that date, not hidden. It says "last tested with 0.2.4".
- The page explains in two lines how to import a recipe, with a link to the install guide.

## Phase 3: mirror pinned by date (optional, behind a spike)

A recipe could carry a date, and the build would read Debian from `snapshot.debian.org` at that date, so the same package versions come back later.

This phase starts with a spike that answers three things before any design: whether live-build builds and boots a trixie image from a snapshot URL including its security repository, how slow the snapshot service is for a full KDE build, and what the package search should read, since today it reads the default mirror. If the answer to any is bad, the phase stops. If it goes ahead it needs an optional `base.snapshot` field and a change of the Blueprint version, and gets its own design.

## Testing

- `core`: a design survives export then import unchanged; bad JSON, a newer version, field errors, unknown keys and an oversized file each give their own result; the output is identical for the same design.
- Web unit tests for the messages and the replace-confirmation.
- Playwright: export downloads the expected file; import of a good file fills the wizard; import of a bad file loads nothing and lists the errors; a recipe with scripts says so; English and Spanish.
- Website: a test that every recipe in the manifest has a file, a card, a download link on its own origin and a tested date; the link crawler and the translation tests stay green.
- Every gallery recipe is built and boot-tested for real before it is published, and the result is recorded in the manifest.

## Documentation to update

README and README.es (a feature row and the quick start), CHANGELOG, `PRIVACY.md` and `PRIVACY.es.md` (a file the user chooses or saves; nothing is sent), the install and blueprint pages of the website, and a new page on recipes.

## Left to the builder

The exact placement of the buttons within the steps, the wording of the messages, the file name when the design's name has no usable characters, the package lists of the recipes, and how the drop target looks.

## Calls made without Izan

- Import is all or nothing, with no partial loading.
- Scripts are announced on import but do not block it.
- The website serves recipe files from its own address instead of linking to GitHub.
- The mirror-pinning phase promises the same package versions, not identical ISOs.
