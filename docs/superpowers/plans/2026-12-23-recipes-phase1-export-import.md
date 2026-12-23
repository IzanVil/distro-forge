# Recipes, phase 1: export and import of a design — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The wizard can save the current design (the Blueprint) as a `.json` file and load one, with every check a hand-made design gets.

**Architecture:** Reading and writing a recipe are pure functions in `@distro-forge/core`, next to `parseBlueprint`. The web package adds two small components, one on the Review step (export) and one on the Base step (import), and one new method on the Blueprint state (`replace`). Nothing new on the server and nothing leaves the browser.

**Tech Stack:** TypeScript 7, Zod (already in `core`), React 19 with react-i18next, Vitest (+ jsdom and Testing Library), Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-12-23-recipes-design.md` (Phase 1). Phases 2 (website gallery) and 3 (mirror pinned by date) get their own plans.

## Global Constraints

- Code and documentation in English; no comments in the code; the interface in English and Spanish through the existing i18n (`packages/web/src/locales/en.json` and `es.json` keep identical keys).
- No new runtime dependency.
- Test first, watch it fail, then implement; one commit per thing; `pnpm check` green before every push. Commit messages follow Conventional Commits and carry no attribution line.
- Importing runs in the browser with `parseBlueprint` from `@distro-forge/core`; no new server route. Package names are checked afterwards by the existing debounced `/api/blueprint/validate`.
- A file larger than 1 MiB is refused; `version` greater than the program's says it was made by a newer Distro Forge; a missing or older one is an error. Import is all or nothing.
- No change to the Blueprint schema. Recipes are amd64 and Debian only because the Blueprint is.
- Importing must never run anything, and nothing about an import or an export is sent, counted or logged.
- A recipe's first-boot scripts must never load without the user being told it has some.

## Review Focus

Inputs the spec implies but its listed tests do not cover, most likely first. Each has its test in the task that owns the code.

1. A file saved by a Windows editor: a byte order mark at the start and CRLF line endings must still import (Task 1).
2. A design whose name has no usable characters (only emoji or non-Latin letters) must still export under a valid file name, not an empty one (Task 1).
3. Choosing the same file twice in a row must import twice: the file input's value is cleared after each read (Task 5).
4. Dropping more than one file must say so and load nothing, not silently take the first (Task 5).
5. A recipe that names a package Debian does not have must load, and then be flagged by the live validation on the Packages step, not be rejected at import (Task 5).

## File Structure

- `packages/core/src/recipe.ts` (new): `serializeRecipe`, `parseRecipe`, `recipeFileName`, `sameDesign`, `RECIPE_MAX_BYTES`, `RecipeResult`.
- `packages/core/src/slug.ts` (new): `nameSlug`, shared by the ISO name and the recipe name.
- `packages/core/src/index.ts`: re-exports both.
- `packages/server/src/runner.ts`: `isoFileName` uses `nameSlug`.
- `packages/web/src/state.ts`: `replace` on `BlueprintState`.
- `packages/web/src/recipe-files.ts` (new): `saveRecipe`, `readRecipeFiles`.
- `packages/web/src/components/ExportRecipe.tsx`, `ImportRecipe.tsx` (new); `pages/Review.tsx` and `pages/Base.tsx` render them.
- `packages/web/src/locales/en.json`, `es.json`; the stylesheet that holds `.notice` and `.field-hint`.
- Tests: `packages/core/tests/recipe.test.ts`, `slug.test.ts`; `packages/web/tests/state.test.ts`, `recipe-files.test.ts`, `recipe-import.test.tsx`, `recipes.spec.ts`.
- Docs: `README.md`, `README.es.md`, `PRIVACY.md`, `PRIVACY.es.md`, `CHANGELOG.md`, `packages/core/README.md`.

Work on a branch `feat/recipes-export-import` made from `docs/recipes-design`.

---

### Task 1: Read and write a recipe in core

**Files:**
- Create: `packages/core/src/recipe.ts`, `packages/core/src/slug.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/tests/recipe.test.ts`, `packages/core/tests/slug.test.ts`

**Interfaces:**
- Consumes: `parseBlueprint`, `BlueprintSchema`, `BLUEPRINT_VERSION`, `defaultBlueprint`, `Blueprint`, `FieldError` from `blueprint.ts` / `field-errors.ts`.
- Produces:
  - `export const RECIPE_MAX_BYTES = 1_048_576`
  - `export type RecipeResult = { ok: true; blueprint: Blueprint; dropped: string[] } | { ok: false; reason: 'tooLarge' | 'notJson' | 'notABlueprint' | 'unsupportedVersion' } | { ok: false; reason: 'newerVersion'; version: number } | { ok: false; reason: 'invalid'; errors: FieldError[] }`
  - `export function serializeRecipe(blueprint: Blueprint): string`
  - `export function parseRecipe(text: string): RecipeResult`
  - `export function recipeFileName(name: string): string`
  - `export function sameDesign(a: Blueprint, b: Blueprint): boolean`
  - `export function nameSlug(name: string): string` (lowercase, runs of anything but `a-z0-9` become one `-`, edge dashes trimmed, `''` when nothing is left)

- [ ] **Step 1: Write the failing tests in `recipe.test.ts` and `slug.test.ts`.** Cases and assertions:
  - `serializeRecipe`: the default design ends with `'\n'`, is indented with two spaces, and `Object.keys(JSON.parse(text))` equals `Object.keys(defaultBlueprint())`; a copy of the design with its top-level keys reversed gives the identical string; a design with `name: ''` is still written, with `JSON.parse(text).name === ''`.
  - `parseRecipe` round trip: `parseRecipe(serializeRecipe(bp))` equals `{ ok: true, blueprint: bp, dropped: [] }`.
  - Windows file (Review Focus 1): `'\uFEFF' + serializeRecipe(bp).replace(/\n/g, '\r\n')` gives `ok: true`.
  - `tooLarge`: `'€'.repeat(400_000)` is only 400,000 characters but about 1.2 MB in bytes, so it gives `{ ok: false, reason: 'tooLarge' }` without being parsed; a valid recipe padded with whitespace to exactly `RECIPE_MAX_BYTES` bytes passes the size check.
  - `notJson`: `''`, `'nope'`, `'{"a":'`. `notABlueprint`: `'[]'`, `'3'`, `'null'`, `'"text"'`.
  - Versions: `version: BLUEPRINT_VERSION + 1` gives `{ ok: false, reason: 'newerVersion', version: 2 }`; a missing `version`, `0`, `'1'` and `1.5` give `unsupportedVersion`.
  - Invalid design: `name: ''` gives `reason: 'invalid'` with an error whose `path` is `'name'` and `code` is `'nameRequired'`.
  - `dropped`: a design with `extra: 1`, `desktop.flavour: 'x'` and a script carrying `shell: 'sh'` gives `dropped` equal to `['desktop.flavour', 'extra', 'firstBoot.scripts[0].shell']`, and the returned `blueprint` has none of them.
  - Prototype safety: `JSON.parse('{"__proto__":{"polluted":true}, ...}')` embedded in a valid design is reported in `dropped` as `'__proto__'`, and `({} as Record<string, unknown>).polluted` stays `undefined`.
  - `recipeFileName`: `'Forge Lab'` gives `'distro-forge-forge-lab.json'`; `' --Hello_World!-- '` gives `'distro-forge-hello-world.json'`; `'日本語 🚀'` and `''` give `'distro-forge-distro.json'` (Review Focus 2).
  - `sameDesign`: true for `defaultBlueprint()` against a `structuredClone` of it, false after changing `system.hostname`.
  - `nameSlug` (in `slug.test.ts`): the three names above give `'forge-lab'`, `'hello-world'`, `''`.
- [ ] **Step 2: Run `pnpm --filter @distro-forge/core test`.** Expected: the new files fail with "is not a function" or a missing module.
- [ ] **Step 3: Implement `slug.ts` and `recipe.ts` with the signatures above.** `serializeRecipe` runs `BlueprintSchema.safeParse` and writes the parsed value (schema key order) when it passes, otherwise the input as it is, with `JSON.stringify(value, null, 2) + '\n'`. `parseRecipe` measures bytes with `new TextEncoder().encode(text).length`, strips a leading `\uFEFF`, then applies the checks in the order of the result's reasons; `dropped` is built by walking the input and the parsed value together with `Object.keys` (arrays as `path[index]`) and is sorted. Re-export both modules from `index.ts`.
- [ ] **Step 4: Run `pnpm --filter @distro-forge/core test`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(core): read and write a design as a recipe file`.

### Task 2: The ISO name uses the shared slug

**Files:**
- Modify: `packages/server/src/runner.ts`

**Interfaces:**
- Consumes: `nameSlug` from `@distro-forge/core`.
- Produces: no new interface; `isoFileName(job)` returns what it returns today.

- [ ] **Step 1: Run `pnpm --filter @distro-forge/server test`.** Expected: green. This is the behaviour the refactor must keep.
- [ ] **Step 2: Replace the inline slug in `isoFileName` (`packages/server/src/runner.ts`, near line 39) with `nameSlug(job.blueprint.name)`, keeping the `'distro'` fallback and the `-<arch>.iso` suffix.**
- [ ] **Step 3: Run `pnpm --filter @distro-forge/server test`.** Expected: still green.
- [ ] **Step 4: Commit** `refactor(server): name the ISO with the slug core shares`.

### Task 3: The Blueprint state can replace the whole design

**Files:**
- Modify: `packages/web/src/state.ts`
- Test: `packages/web/tests/state.test.ts`

**Interfaces:**
- Consumes: `BlueprintState`, `setBlueprint` already in `state.ts`.
- Produces: `replace: (blueprint: Blueprint) => void` on `BlueprintState`.

- [ ] **Step 1: Write two failing tests in `state.test.ts`, using its `setup()` helper.** `replace` with `{ ...defaultBlueprint(), name: 'Imported' }` makes `result.current.blueprint.name` `'Imported'` and `JSON.parse(localStorage.getItem(DRAFT_KEY)!).name` `'Imported'`; and the `validate` mock passed to `setup` is called with that design after the delay.
- [ ] **Step 2: Run `pnpm --filter @distro-forge/web test -- state`.** Expected: FAIL, `replace` is not a function.
- [ ] **Step 3: Add `replace` to the interface, to the memoised value and to its dependency list, as `useCallback((next: Blueprint) => setBlueprint(next), [])`.**
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): let the design state be replaced as a whole`.

### Task 4: Export from the Review step

**Files:**
- Create: `packages/web/src/recipe-files.ts` (the `saveRecipe` half), `packages/web/src/components/ExportRecipe.tsx`
- Modify: `packages/web/src/pages/Review.tsx`, `packages/web/src/locales/en.json`, `packages/web/src/locales/es.json`, the stylesheet holding `.notice`
- Test: `packages/web/tests/recipe-files.test.ts`, `packages/web/tests/recipes.spec.ts`

**Interfaces:**
- Consumes: `serializeRecipe`, `recipeFileName` (Task 1); `useBlueprint().blueprint`; `seedDraft` and `mockApi` from `packages/web/tests/mock-api.ts`.
- Produces: `export function saveRecipe(blueprint: Blueprint): void` in `recipe-files.ts`; `export function ExportRecipe(): JSX.Element`; i18n keys `review.export.button` ("Export recipe"), `review.export.note` ("The file holds every setting and every first-boot script in clear text. Do not put passwords, keys or tokens in it."), with Spanish equivalents.

- [ ] **Step 1: Write the failing unit test `recipe-files.test.ts`.** With `URL.createObjectURL` and `URL.revokeObjectURL` stubbed and `HTMLAnchorElement.prototype.click` spied, `saveRecipe(bp)` creates one blob whose text is `serializeRecipe(bp)` and type `application/json`, clicks an anchor whose `download` is `recipeFileName(bp.name)`, then revokes the URL, and leaves no anchor in `document.body`.
- [ ] **Step 2: Write the failing Playwright test `recipes.spec.ts` › "exporting downloads the design as a file named after it".** Seed a draft named `Forge Lab`, open `#/step/review`, click the button named `en.review.export.button`, wait for the `download` event: `suggestedFilename()` is `distro-forge-forge-lab.json` and the file's text equals `serializeRecipe(seeded)`; the note `en.review.export.note` is visible. Add the Spanish case with `distro-forge.language` set to `es`.
- [ ] **Step 3: Run both; expected FAIL** (missing module; button not found).
- [ ] **Step 4: Implement `saveRecipe` (Blob, object URL, a temporary anchor with `download`, click, revoke), the `ExportRecipe` component (a `button button-quiet` and a `field-hint` paragraph with the note) and render it in the `launch` area of `Review.tsx`, after the Build button; add the keys to both locale files.**
- [ ] **Step 5: Run `pnpm --filter @distro-forge/web test` and `pnpm --filter @distro-forge/web exec playwright test tests/recipes.spec.ts`.** Expected: PASS, including the existing `i18n.test.ts` key-parity check.
- [ ] **Step 6: Commit** `feat(web): export the design as a recipe file from the Review step`.

### Task 5: Import from the Base step

**Files:**
- Create: `packages/web/src/components/ImportRecipe.tsx`; extend `packages/web/src/recipe-files.ts`
- Modify: `packages/web/src/pages/Base.tsx`, both locale files, the stylesheet
- Test: `packages/web/tests/recipe-files.test.ts`, `packages/web/tests/recipe-import.test.tsx`, `packages/web/tests/recipes.spec.ts`

**Interfaces:**
- Consumes: `parseRecipe`, `RecipeResult`, `RECIPE_MAX_BYTES`, `sameDesign`, `defaultBlueprint` (Task 1); `useBlueprint().replace` (Task 3); `fieldErrorText` from `state.ts`; `navigate` from `route.ts`.
- Produces:
  - `export async function readRecipeFiles(files: ArrayLike<File>): Promise<RecipeResult | { ok: false; reason: 'oneFile' }>` in `recipe-files.ts`: zero or several files give `oneFile`; a file whose `size` exceeds `RECIPE_MAX_BYTES` gives `tooLarge` without being read.
  - `export function ImportRecipe(): JSX.Element`.
  - i18n under `recipe.import`: `button`, `drop`, `replace` (confirmation text), `replaceYes`, `replaceNo`, `loaded` (`Loaded "{{name}}".`), `dropped` (lists the ignored keys), `scripts` (count and names, "run as root on the live system"), `openScripts`, and `errors.tooLarge | notJson | notABlueprint | unsupportedVersion | newerVersion | oneFile | invalid`; Spanish equivalents.

- [ ] **Step 1: Write failing unit tests for `readRecipeFiles`.** Two files give `{ ok: false, reason: 'oneFile' }` (Review Focus 4) and zero files too; a `File` whose `size` is `RECIPE_MAX_BYTES + 1` gives `tooLarge` and its `text` method is never called; a valid file gives `ok: true`.
- [ ] **Step 2: Write failing component tests in `recipe-import.test.tsx` (jsdom, Testing Library, the `BlueprintProvider` with an immediate `validate`).**
  - Choosing a valid file on a default draft loads it at once and shows `Loaded "<name>"`.
  - On a draft that differs from the default, nothing changes until the replace confirmation is accepted; declining keeps the draft.
  - An invalid file loads nothing and lists each field error in the wizard's wording.
  - A recipe with two scripts shows how many and their names and an action that navigates to the Scripts step; one with none shows no scripts notice.
  - A recipe with an unknown key shows the dropped-keys notice.
  - Choosing the same file twice imports twice: the input's value is `''` after each read (Review Focus 3).
- [ ] **Step 3: Write failing Playwright tests in `recipes.spec.ts`.** (a) Importing a good file on a fresh draft shows its name in the left rail and its release in the Base step; (b) importing a file with `name: ''` leaves the rail unchanged and shows the `nameRequired` text; (c) a recipe with a script says so and the action opens the Scripts step; (d) a recipe that adds a package the mock Debian does not have loads, and the Packages step shows the unknown-package error after validation (Review Focus 5); (e) the same flow in Spanish; (f) dropping a file on the box imports it (use a `DataTransfer` built in the page).
- [ ] **Step 4: Run them; expected FAIL.**
- [ ] **Step 5: Implement `readRecipeFiles` and `ImportRecipe`.** A box at the top of the Base step with a button that opens a hidden `<input type="file" accept="application/json,.json">`, the same box handling `dragover` and `drop`; the component keeps a small state (`idle`, `confirming` with the parsed result, `done` with the notices); on success it calls `replace`, on an unconfirmed replace it waits for the inline confirmation. Render it first in `Base.tsx`.
- [ ] **Step 6: Run the unit and Playwright tests again.** Expected: PASS.
- [ ] **Step 7: Commit** `feat(web): import a recipe file from the Base step`.

### Task 6: Documentation

**Files:**
- Modify: `README.md`, `README.es.md`, `PRIVACY.md`, `PRIVACY.es.md`, `CHANGELOG.md`, `packages/core/README.md`

**Interfaces:**
- Consumes: the names and behaviour from Tasks 1, 4 and 5.
- Produces: nothing another task uses.

- [ ] **Step 1: Add a "Recipes" row to the feature table of both READMEs and a short "Share a design" section (export in Review, import in Base, one file, everything local).** In `PRIVACY.md` and `PRIVACY.es.md`, state under "What stays on your computer" that export saves a file the user chooses and import reads a file the user chooses, and that neither is sent anywhere or kept by Distro Forge. In `CHANGELOG.md`, add an `### Added` entry under `## Unreleased`. In `packages/core/README.md`, list the new exports.
- [ ] **Step 2: Run `pnpm lint`.** Expected: no findings (Biome also formats Markdown).
- [ ] **Step 3: Commit** `docs: describe recipes in the READMEs, the privacy policy and the changelog`.

### Task 7: Check the whole thing for real

**Files:** none changed unless a defect is found.

- [ ] **Step 1: Run `pnpm check`.** Expected: exit 0, with the new unit and Playwright tests included.
- [ ] **Step 2: Start the program with `DISTRO_FORGE_DATA` on a temporary folder in `/home` and a free port, open it in Chrome, build a design by hand (name, KDE, one extra package, one script), export it, reset the draft, import the file, and confirm the wizard shows the same design and the Scripts notice.** Take screenshots of the Review and Base steps in English and Spanish and look at them. Stop the server by its pid and delete the temporary folder.
- [ ] **Step 3: Import a file with a deliberately broken field and a file larger than 1 MiB in the real app; confirm both messages read well.**
- [ ] **Step 4: Update `BUZON.md` (not committed) with the branch, the commits and the result.** Wait for Izan's OK before merging or pushing.
