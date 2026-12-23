# Recipes, phase 2: the gallery — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page at `/recipes/` and `/es/recipes/` on the website with five ready-made recipes, each built and boot-tested with the Distro Forge version the page names, released together as 0.3.0.

**Architecture:** The recipes, their texts and a generated manifest live in `recipes/` of the program repository. A manual script starts the real server from code, posts each recipe to `/api/builds` as the wizard does, and writes a manifest entry only when the build ends in `done`, which includes the boot test. The website reads those files from GitHub at build time, checks each against the hash in the manifest, and serves copies from its own address.

**Tech Stack:** Program: Node 22 running TypeScript directly, Vitest, Podman, QEMU. Website: Astro 7 with Starlight, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-recipes-design.md` (Phase 2).

## Global Constraints

- Two repositories: the program (`distro-forge`, branch `master`) and the website (`distro-forge-web`, branch `main`). The website does not depend on `core`.
- Code and documentation in English, no comments in the code; every website text in English and Spanish.
- No new dependency in either repository.
- Test first, watch it fail, then implement; one commit per thing; `pnpm check` green before every push. Conventional Commits, no attribution line.
- "A gallery recipe must never be shown as tested when it was not tested with the version the page names."
- "A visitor's browser contacts nobody else, and the website's privacy page stays true."
- A recipe with first-boot scripts says plainly that they run as root on the live system.
- A recipe tested with an older version is shown with that version and date, not hidden.
- Building the recipes is manual and never part of CI. No software from `contrib` or `non-free`; firmware only.
- Merging, pushing, tagging and publishing a release each wait for Izan's OK.

## Review Focus

1. A recipe edited after its boot test must not keep its "tested" line: the hash no longer matches, the test fails in the program repository and the website refuses to build (Tasks 2 and 5).
2. The manifest must not name a version whose code was not the code that ran: the script refuses to start when `packages/` or the lockfile have uncommitted changes, the manifest records the Git tree of `packages/`, and `pnpm recipes --check` compares it with the tag, or with `HEAD` before the tag exists (Task 3).
3. GitHub serving two different commits during one website build must not mix files: everything is read at one commit hash (Task 5).
4. One recipe failing must not lose the results of the others, nor leave its own old entry looking fresh (Task 3).
5. A sixth word in the navigation must not overflow the header in Spanish at the narrowest width that shows it (Task 6).

## The recipes

All use trixie, the default mirror, non-free firmware, `UTC`, keyboard `us` and `en_US.UTF-8`, which the person changes after importing. Every package name was checked against the trixie `main` index on 2026-12-23.

| id | Name | Desktop | Add | Remove | Why |
|---|---|---|---|---|---|
| `light-laptop` | Light laptop | xfce, lightdm | `systemd-zram-generator`, `tlp` | `libreoffice-core`, `libreoffice-common` | Compressed swap for little memory and battery savings. The Xfce task brings LibreOffice, the heaviest thing an old machine may not want. |
| `developer` | Developer workstation | gnome, gdm3 | `build-essential`, `cmake`, `fd-find`, `gdb`, `git`, `jq`, `meld`, `neovim`, `nodejs`, `npm`, `pipx`, `podman`, `python3-venv`, `ripgrep`, `shellcheck`, `sqlite3`, `tmux` | | Compilers, two common runtimes, containers and search tools. One script, below. |
| `console` | Console | none, none | `curl`, `htop`, `less`, `network-manager`, `openssh-client`, `rsync`, `tmux`, `vim` | | The smallest useful image: a network, a remote shell and an editor. |
| `rescue` | Disk rescue | xfce, lightdm | `btrfs-progs`, `cryptsetup`, `ddrescueview`, `dosfstools`, `efibootmgr`, `exfatprogs`, `gddrescue`, `gdisk`, `gparted`, `hdparm`, `lshw`, `lvm2`, `mdadm`, `memtester`, `ntfs-3g`, `nvme-cli`, `partclone`, `rsync`, `smartmontools`, `testdisk`, `xfsprogs` | `libreoffice-core`, `libreoffice-common` | Copy a failing disk, repair partitions, open encrypted, LVM and RAID volumes, check the hardware. |
| `student` | Student desktop | kde, sddm | `geogebra`, `kalzium`, `kgeography`, `marble`, `step`, `xournalpp`, `zim` | | Maths, chemistry, geography, physics and notes. The KDE task already brings LibreOffice and GIMP. |

The `developer` script, named `inotify-watches`, raises the file-watch limit that editors and dev servers run into:

```sh
#!/bin/sh
set -e
echo 'fs.inotify.max_user_watches=524288' > /etc/sysctl.d/60-inotify-watches.conf
sysctl -p /etc/sysctl.d/60-inotify-watches.conf
```

Other fields keep the defaults of `defaultBlueprint()`; `hostname` is the id.

## File Structure

Program repository:
- `recipes/<id>.json`: the five recipes, exactly as `serializeRecipe` writes them.
- `recipes/catalog.json`: the order and the texts in both languages.
- `recipes/manifest.json`: generated, never edited by hand.
- `scripts/recipe-manifest.ts`: types and pure functions. `scripts/build-recipes.ts`: the runner.
- `scripts/tests/recipe-manifest.test.ts`, `scripts/tests/recipes.test.ts`; root `package.json` runs them.

Website repository:
- `src/lib/recipes.ts`: reads and checks the recipes. `tests/fixtures/recipes/`: a fixed copy for tests.
- `src/components/recipes/RecipesIndex.astro`, `src/pages/recipes/index.astro`, `src/pages/es/recipes/index.astro`.
- `src/pages/recipes/[file].ts`: serves the `.json` files, one address for both languages.
- `src/i18n/landing.ts`, `src/i18n/links.ts`, `src/components/site/Nav.astro`, `src/components/starlight/Header.astro`.
- `src/content/docs/docs/recipes.md` and its Spanish twin; `privacy.md`, `blueprint.md` and theirs; `astro.config.mjs`; `README.md`.

---

### Task 1: Order of the release

Izan decided on 2026-12-23 that 0.3.0 ships with the whole gallery, so it is published last. The recipes are tested before the tag exists: the version is bumped on the branch after every change to `packages/` (Task 4, Step 1), and the manifest records the Git tree of `packages/` that ran. Nothing under `packages/` may change between the boot tests and the tag. Task 8 publishes.

### Task 2: The recipes and their manifest format

**Files:** Create: `recipes/*.json` (five recipes and `catalog.json`; `manifest.json` as `{ "recipes": {} }`), `scripts/recipe-manifest.ts`, both test files. Modify: root `package.json`.

**Interfaces:**
- Consumes: `parseRecipe`, `serializeRecipe` from `packages/core/dist/index.js`; `validateScripts` from `packages/server/dist/index.js`.
- Produces, in `scripts/recipe-manifest.ts`:

```ts
export interface CatalogEntry { id: string; title: { en: string; es: string }; summary: { en: string; es: string } }
export interface TestedRecipe { sha256: string; version: string; source: string; testedOn: string; isoBytes: number }
export interface Manifest { recipes: Record<string, TestedRecipe> }
export function sha256(text: string): string
export function withResult(manifest: Manifest, id: string, result: TestedRecipe): Manifest
export function withoutResult(manifest: Manifest, id: string): Manifest
export function manifestProblems(manifest: Manifest, files: Record<string, string>): string[]
```

- [ ] **Step 1: Write the failing tests.** `recipe-manifest.test.ts`:

```ts
const entry = { sha256: sha256('a'), version: '0.3.0', source: 'f00', testedOn: '2026-12-23', isoBytes: 1 };
expect(manifestProblems({ recipes: { one: entry } }, { one: 'a' })).toEqual([]);
expect(manifestProblems({ recipes: { one: entry } }, { one: 'b' })).toEqual(['one changed after its boot test']);
expect(manifestProblems({ recipes: { one: entry } }, {})).toEqual(['one has a result but no recipe']);
expect(withoutResult({ recipes: { one: entry } }, 'one')).toEqual({ recipes: {} });
expect(Object.keys(withResult({ recipes: { b: entry } }, 'a', entry).recipes)).toEqual(['a', 'b']);
```

`recipes.test.ts`, over the real `recipes/` folder: the catalog ids are exactly the recipe files; ids match `/^[a-z][a-z0-9-]*$/`; each file equals `serializeRecipe(parseRecipe(text).blueprint)` with `dropped` empty; every title and summary is non-empty in both languages; `validateScripts` returns `[]` for each; `manifestProblems` over the real manifest is `[]`. A recipe without a manifest entry is allowed here, because it is not published until it has one.

- [ ] **Step 2:** Change the root script to `"test": "pnpm -r test && vitest run --dir scripts"`. Run `pnpm build && pnpm exec vitest run --dir scripts`. Expected: FAIL, `recipe-manifest` cannot be resolved.
- [ ] **Step 3:** Implement the functions, write the recipes from the table above and the catalog in its order.
- [ ] **Step 4:** Run the same command. Expected: PASS. Run `pnpm check`. Expected: exit 0.
- [ ] **Step 5:** Commit `feat(recipes): add five recipes and the format of their manifest`.

### Task 3: The script that builds and boot-tests them

**Files:** Create: `scripts/build-recipes.ts`. Modify: `scripts/recipe-manifest.ts` and its test, root `package.json` (`"recipes": "pnpm build && node scripts/build-recipes.ts"`), `CONTRIBUTING.md`.

**Interfaces:**
- Consumes: Task 2's functions; `start({ port: 0, dataDir })` from the server, which returns `{ url, stop }`; `POST /api/builds`, `GET /api/builds/:id`, `DELETE /api/builds/:id`.
- Produces: `pnpm recipes [--keep] [id…]`, where `--keep` leaves the finished jobs and their ISOs in place; `pnpm recipes --check`; and

```ts
export type Git = (args: string[]) => { status: number; stdout: string };
export function sourceTree(git: Git): { tree: string } | { problem: string }
export function sourceProblems(manifest: Manifest, git: Git): string[]
```

- [ ] **Step 1: Write the failing tests** with a fake `git`. `sourceTree` returns the output of `git rev-parse HEAD:packages`, or the problem `packages/ or pnpm-lock.yaml have uncommitted changes` when `git status --porcelain -- packages pnpm-lock.yaml` prints something. `sourceProblems` compares each `source` with `v<version>:packages` when that tag exists and with `HEAD:packages` when it does not, and says `<id> was tested with other code than <version>`.
- [ ] **Step 2:** Run `pnpm exec vitest run --dir scripts`. Expected: FAIL, `sourceTree is not a function`.
- [ ] **Step 3:** Implement both functions and the runner. The runner:
  - exits 1 with the problem before building anything, and exits 1 for an id that is not in the catalog;
  - uses the data folder `<resolveDataDir()>/recipes`, so it neither locks nor fills the one the program uses;
  - removes the recipe's old manifest entry when its build starts and writes the new one only when the job state is `done`, saving the file after each recipe;
  - takes `version` from the root `package.json`, `testedOn` as the UTC date and `isoBytes` from the ISO on disk, then deletes the job, unless `--keep` was given, so only one ISO exists at a time;
  - on `failed`, prints the phase and the tail, keeps that job for inspection, goes on with the next recipe and exits 1 at the end;
  - on SIGINT or SIGTERM, calls `stop()` and exits 130.
- [ ] **Step 4:** Run the tests and `pnpm check`. Expected: PASS, exit 0. Commit `feat(recipes): build and boot-test the recipes with the real server`.
- [ ] **Step 5: Try the refusal for real.** Add a blank line to a file in `packages/core/src`, run `pnpm recipes console`. Expected: `packages/ or pnpm-lock.yaml have uncommitted changes`, exit 1, nothing built. Restore the file.

### Task 4: Build the five recipes for real

**Files:** Modify: `recipes/manifest.json` (by the script), and a recipe if its build shows a problem.

The only measured times are 5 minutes for an image without a desktop and 16 for KDE, both with a warm cache; the cache was deleted on 2026-12-21, so the first builds take longer.

- [ ] **Step 1:** Update the READMEs and the changelog (Task 7 lists them), run `pnpm release 0.3.0` and `pnpm check`, and commit. From here `packages/` does not change. Run `pnpm recipes console`. Expected: exit 0 and a `console` entry in the manifest.
- [ ] **Step 2:** Run `pnpm recipes --keep light-laptop rescue developer student` in the background. Expected: exit 0 and five entries.
- [ ] **Step 3:** For `light-laptop` and `rescue`, check in the build log that LibreOffice was removed and that `task-xfce-desktop` and `xfce4` were not. If the purge takes the desktop with it, drop the removal and correct the recipe's text and the table.
- [ ] **Step 4:** Boot the `developer` ISO once more with networking off and check on the console that `sysctl fs.inotify.max_user_watches` prints `524288`. The boot test proves the system starts, not that the script did its work.
- [ ] **Step 5:** Run `pnpm check`. Expected: exit 0. Commit `feat(recipes): record the boot tests with 0.3.0`.
- [ ] **Step 6:** Remove the `recipes` data folder with `podman unshare rm -rf` and check that no container is left.

### Task 5: The website reads the recipes

**Files:** Create: `src/lib/recipes.ts`, `tests/unit/recipes.test.ts`, `tests/fixtures/recipes/` (catalog, manifest and three recipes: `console`, `developer` with its script, and `light-laptop` tested with `0.2.9`). Modify: `package.json` (`build:fixture` also sets `RECIPES_DIR=tests/fixtures/recipes`), `README.md`.

**Interfaces:**
- Consumes: the file formats of Task 2; `REPO` from `src/lib/releases.ts`.
- Produces:

```ts
export interface Recipe {
  id: string;
  title: { en: string; es: string };
  summary: { en: string; es: string };
  desktop: 'kde' | 'gnome' | 'xfce' | 'none';
  release: string;
  add: string[];
  remove: string[];
  scripts: { name: string; content: string }[];
  version: string;
  testedOn: string;
  isoBytes: number;
  text: string;
}
export function toRecipes(read: (file: string) => Promise<string>): Promise<Recipe[]>
export function fetchReader(repo: string, token?: string, fetchImpl?: typeof fetch): Promise<(file: string) => Promise<string>>
export function loadRecipes(): Promise<Recipe[]>
```

- [ ] **Step 1: Write the failing tests.** `toRecipes` keeps the catalog order; leaves out a catalog entry with no manifest entry; rejects with `console changed after its boot test` when the hash differs; rejects an id that does not match `/^[a-z][a-z0-9-]*$/`; rejects a manifest entry whose version, date or size is malformed. `fetchReader` asks `https://api.github.com/repos/<repo>/commits/master` once, reads every file from `https://raw.githubusercontent.com/<repo>/<sha>/recipes/<file>`, sends the token only to `api.github.com`, and rejects on any status other than 200.
- [ ] **Step 2:** Run `pnpm test`. Expected: FAIL, `../../src/lib/recipes` cannot be resolved.
- [ ] **Step 3:** Implement. `loadRecipes` caches like `loadReleases` and reads `RECIPES_DIR` when it is set.
- [ ] **Step 4:** Run `pnpm test`. Expected: PASS. Commit `feat: read the recipes and their boot tests at build time`.

### Task 6: The page, the files and the navigation

**Files:** Create: the component, the two pages, `src/pages/recipes/[file].ts`, `tests/e2e/recipes.spec.ts`. Modify: `src/i18n/landing.ts`, `src/i18n/links.ts`, `Nav.astro`, starlight `Header.astro`, `tests/e2e/share.spec.ts`.

**Interfaces:**
- Consumes: `loadRecipes(): Promise<Recipe[]>`.
- Produces: `recipesPath(lang, base)`; the nav word `Recipes` / `Recetas` between Docs and News; files at `/recipes/<id>.json`.

The page uses `StarlightPage`, like News. Each recipe is an `article` with its id, an `h2`, the summary, the desktop by its display name, the added and removed packages in the code typeface with `translate="no"`, the ISO size, the test line and a link with `download="distro-forge-<id>.json"`. The scripts sit in a `details` with their full text.

Texts that are fixed:

| | English | Spanish |
|---|---|---|
| Lead | Ready-made designs you can load in Distro Forge, change and build. | Diseños listos para cargar en Distro Forge, cambiar y construir. |
| How | Download a recipe, open Distro Forge and choose **Import recipe** in the Base step. | Descarga una receta, abre Distro Forge y elige **Importar receta** en el paso Base. |
| Test line | Last built and boot-tested with {version} on {date} | Construida y arrancada por última vez con la {version} el {date} |
| Scripts | This recipe has first-boot scripts. They run as root on the live system. | Esta receta trae scripts de primer arranque. Se ejecutan como root en el sistema live. |
| Button | Download recipe | Descargar receta |

- [ ] **Step 1: Write the failing Playwright tests**, for both languages: every fixture recipe has an article with its title, its packages and its test line, including `0.2.9` for the older one; the download has the expected file name and its bytes equal the fixture file; only `developer` shows the script warning, and opening it shows the whole script; the page makes no request to another origin; the header marks Recipes as current; the header does not overflow at 1152 px, on this page and on the home page; at 390 px the page does not scroll sideways. Add `recipes/` and `es/recipes/` to the pages of `share.spec.ts`.
- [ ] **Step 2:** Run `pnpm build:fixture && pnpm test:e2e recipes`. Expected: FAIL with 404 on `/recipes/`.
- [ ] **Step 3:** Implement, following `DESIGN.md`. If the Spanish header overflows at 1152 px, reduce the gap between links before hiding any.
- [ ] **Step 4:** Run `pnpm check`. Expected: exit 0, with the crawler and the language-twin test covering the new pages.
- [ ] **Step 5:** Look at both pages at 1440, 768 and 390 px, light and dark. Commit `feat: add the recipe gallery in English and Spanish`.

### Task 7: Documentation and publication

**Files:** Create: `src/content/docs/docs/recipes.md` and its Spanish twin. Modify: `privacy.md`, `blueprint.md` and their twins, `astro.config.mjs` (sidebar, under Guides), and in the program repository `README.md`, `README.es.md`, `CHANGELOG.md`.

- [ ] **Step 1:** Write the guide: exporting, importing, what the import checks, reading the scripts of someone else's recipe before building, and a link to the gallery. The privacy page says the recipes were read from GitHub when the site was built and that the download comes from this site. The Blueprint page links to the guide. The READMEs link to the gallery.
- [ ] **Step 2:** Run `pnpm check` in both repositories. Expected: exit 0 in both. Commit `docs: explain recipes` in each.
- [ ] **Step 3:** Run `pnpm build` in the website with `RECIPES_DIR` pointing at the program's `recipes/`. Expected: five recipes in `dist/recipes/`, each identical to its file in the program repository.
- [ ] **Step 4:** Import the five built files into the real program and check that each loads without errors.

### Task 8: Publish 0.3.0 and the gallery

- [ ] **Step 1:** Run `pnpm recipes --check`. Expected: exit 0. Write the release notes with `## English` and `## Español` parts, as 0.2.4 has.
- [ ] **Step 2:** Show them to Izan and wait for the OK to merge and push the program, tag `v0.3.0`, publish the release titled `0.3.0`, and then merge and push the website, in that order, because the website reads `master`.
- [ ] **Step 3:** After the Deploy, check that `/news/v0.3.0/`, `/recipes/`, `/es/recipes/` and the five files answer 200, and that a downloaded one matches its hash in the manifest.
- [ ] **Step 4:** Update `BUZON.md`, not committed.
