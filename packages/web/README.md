# @distro-forge/web

The Distro Forge interface: a React wizard that edits a Blueprint, shows the live-build files it generates, starts the build and follows it until the ISO can be downloaded. In English and Spanish, light and dark.

| Wizard | Build page |
|---|---|
| ![Base step](../../docs/media/en/2-base.png) | ![A finished build](../../docs/media/en/10-done.png) |
| ![Pasos del asistente en español](../../docs/media/es/6-system.png) | ![Review](../../docs/media/en/8-review.png) |

## Screens

Routes live in the URL hash, so a build page survives reloads and closed tabs and the server needs no fallback route:

| Route | Screen |
|---|---|
| `#/step/base` … `#/step/review` | The seven wizard steps: Base, Desktop, Packages, Appearance, System, Scripts, Review. Any other route opens Base. |
| `#/builds/<id>` | Phases, the live log, cancel, and the download when the build is done. When the boot test fails it also shows what the screen showed and links to the whole serial log. A cancel or a new attempt the server refuses shows the reason instead of doing nothing. |
| `#/builds` | Every build, newest first, with its state, the ISO download when it is done and Delete, which asks first, for builds that are not queued or running. While a build is queued or running the list asks the server again every 3 seconds, so its state and download appear without reloading. **Builds** in the header opens it. |
| `#/doctor` | The system check. It opens by itself once per session when a check fails. |
| `#/about` | The legal notices the GPL asks for: copyright, license, no warranty, and links to the license text and the source code. **About** in the header opens it; on phones Builds and About are icons. |

The header shows the system check as a chip, the language (EN or ES) and the theme (system, light or dark).

## How it talks to the server

`src/api.ts` is the only place that calls the server; the types come from `@distro-forge/core` and `@distro-forge/server`.

- Every edit is validated with `POST /api/blueprint/validate` and previewed with `POST /api/blueprint/preview` after typing stops; server errors appear under the field they name, in the current language (`fieldErrors.<code>` in the locale files), and mark the step that needs attention. A code the interface does not know shows the server's English message.
- Package searches send the Blueprint's release.
- The build page loads `GET /api/builds/:id`, then follows the events WebSocket. When the connection drops it reconnects after 1, 2, 4… up to 10 seconds and ignores log lines it already has.
- `serverUnreachable(error)` is true for a network failure and for the 502 or 504 the Vite proxy answers when the API is down; those screens say the server cannot be reached instead of showing their own failure.

## Kept in the browser

| `localStorage` key | Content |
|---|---|
| `distro-forge.draft` | The Blueprint being edited, so a reload keeps it. When the browser refuses to store it (site data blocked, or `dom.storage.enabled` off in Firefox), the wizard says that a reload or closing the page loses the changes. |
| `distro-forge.language` | `en` or `es`; the first visit follows the browser's languages. |
| `distro-forge.theme` | `system`, `light` or `dark`. |
| `distro-forge.lastBuild` | The last build started, for "Open your last build". |

## Working on it

- `pnpm dev` (from the repository root) runs the real server on 127.0.0.1:8484 and Vite on <http://localhost:5173>, which proxies `/api` and its WebSocket to it (`DISTRO_FORGE_API_PORT` changes the API port).
- `pnpm --filter @distro-forge/web build` writes `dist/`, which `pnpm start` serves.
- Texts live in `src/locales/en.json` and `src/locales/es.json`; a test fails when the two do not have exactly the same keys.

## Tests

- `pnpm --filter @distro-forge/web test`: Vitest for the API client, routing, the draft state, the progress model, the system check, the locale files (same keys and placeholders in both languages, every key used exists) and the shell.
- `pnpm --filter @distro-forge/web exec playwright test`: the wizard and the build page in Chromium against `tests/mock-api.ts`, a simulated server with a fixed package list and WebSocket events sent by each test.
- `pnpm capture:readme` (from the root) uses the same simulated server to record the screenshots and GIFs in `docs/media`.
- `DISTRO_FORGE_SITE_DIR=<folder> pnpm capture:site` (from the root) walks the seven wizard steps against the same simulated server and writes what the website's wizard simulation shows: `snapshots/en.json` and `snapshots/es.json` with the HTML of each step, and `app.css` with the app's styles ready for a shadow root (`:root` becomes `:host`, width media queries become container queries, `vh` becomes `cqh`, no `@font-face`).
