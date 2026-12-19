# Distro Forge v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir un constructor visual de ISOs de Debian: interfaz web local que genera un Blueprint, construye la ISO con `live-build` en Podman y verifica el arranque en QEMU.

**Architecture:** Monorepo TypeScript con cinco paquetes (`core`, `builder`, `tester`, `server`, `web`). `core` es puro (Blueprint → árbol de ficheros de `live-build`); `builder` y `tester` envuelven procesos externos; `server` los orquesta con una cola y emite eventos por WebSocket; `web` es el asistente en React.

**Tech Stack:** pnpm workspaces, TypeScript, zod, vitest, Fastify (+ `@fastify/websocket`, `@fastify/static`), execa, React + Vite, react-i18next, Playwright, `live-build` en Podman, QEMU/KVM, shellcheck.

**Spec:** `docs/superpowers/specs/2026-11-06-distro-forge-design.md`

> **Nota (0.2.3, 2026-12-07):** la licencia cambió de propietaria a GPL-3.0, con los términos adicionales del fichero `NOTICE`. Las menciones a "licencia propietaria" más abajo describen el plan original y quedan como registro histórico.

## Global Constraints

- Monorepo pnpm; paquetes con nombre `@distro-forge/<paquete>`; todo en TypeScript estricto.
- Solo Debian como base, solo `amd64`; release por defecto = última estable de Debian, configurable en el Blueprint.
- La build usa `live-build` dentro de Podman, sin root en el host; el arranque se prueba con QEMU sin ventana.
- Datos persistentes en `~/.local/share/distro-forge` (configurable con la variable `DISTRO_FORGE_DATA`).
- Interfaz bilingüe inglés y español; los dos idiomas deben tener exactamente las mismas claves.
- Los scripts de primer arranque se validan con `shellcheck`; si reporta errores, bloquean la build.
- Licencia propietaria, código visible, todos los derechos reservados; no se aceptan contribuciones externas de código.
- Los commits nunca llevan atribución de Claude (sin `Co-Authored-By`).
- Fuera de la v1: perfiles compartibles, galería, cuentas, otras bases, Tauri, otras arquitecturas, instalador persistente.

## Review Focus

1. Paquete inexistente (typo) en `packages.add` → error por campo antes de construir (Task 7 y 8).
2. El mismo paquete en `add` y en `remove` → error de validación que nombra el paquete (Task 1).
3. `hostname` o `liveUser` inválidos (espacios, mayúsculas, más de 63 caracteres, `root`) → error en el campo exacto (Task 1).
4. Script de primer arranque con finales de línea CRLF o sin shebang → se normaliza a LF y se añade shebang; nunca llega `\r` a la ISO (Task 3).
5. El servidor se reinicia con una build en curso → al arrancar, ese trabajo pasa a `failed` con motivo `interrupted` en vez de quedarse "construyendo" para siempre (Task 6).

## Estructura de ficheros

```
package.json  pnpm-workspace.yaml  tsconfig.base.json  .gitignore  LICENSE  README.md  README.es.md
.githooks/commit-msg  .claude/settings.json
scripts/e2e-iso.ts  scripts/capture-readme.ts
packages/core/      src/{blueprint,generate,desktop,appearance,first-boot,index}.ts  tests/ (+ golden/)
packages/builder/   src/{build,events,index}.ts  containers/Containerfile  tests/
packages/tester/    src/{boot-test,index}.ts  tests/
packages/server/    src/{store,runner,package-index,doctor,scripts-check,app,main,index}.ts  tests/
packages/web/       src/{api,i18n,state}.ts  src/pages/*  src/locales/{en,es}.json  tests/
```

---

### Task 0: Scaffold del monorepo y guardarraíl de commits

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `.githooks/commit-msg`, `.claude/settings.json`, `LICENSE`, `packages/*/package.json` (vacíos con `build` y `test`)

**Interfaces:**
- Produces: scripts raíz `pnpm -r build`, `pnpm -r test`; hook `commit-msg` activo vía `git config core.hooksPath .githooks`.

- [ ] **Step 1: Test del hook.** Un script `scripts/test-hook.sh` crea un mensaje con la línea `Co-Authored-By: Claude <noreply@anthropic.com>` y ejecuta `.githooks/commit-msg <fichero>`; espera código de salida distinto de 0. Con un mensaje normal espera 0.
- [ ] **Step 2: Ejecutarlo y ver que falla** (el hook aún no existe): `bash scripts/test-hook.sh` → FAIL.
- [ ] **Step 3: Implementar** el hook (rechaza cualquier línea `Co-Authored-By:` que contenga "Claude" o "anthropic", sin distinguir mayúsculas), crear el scaffold y `.claude/settings.json` con la atribución de commits y PRs vacía (confirmar el nombre vigente del ajuste en la documentación de Claude Code). `LICENSE` provisional: "© 2026 Izan Vilchez Alcantara. All rights reserved." (se completa en la Task 13).
- [ ] **Step 4: Verificar:** `bash scripts/test-hook.sh` → PASS; `pnpm install && pnpm -r build` → sin errores.
- [ ] **Step 5: Commit:** `chore: scaffold monorepo and commit guard`

---

### Task 1: `core` — esquema del Blueprint

**Files:**
- Create: `packages/core/src/blueprint.ts`, `packages/core/src/index.ts`
- Test: `packages/core/tests/blueprint.test.ts`

**Interfaces:**
- Produces:
  - `const BLUEPRINT_VERSION = 1`
  - `BlueprintSchema` (zod) y `type Blueprint` con la forma:
    `{ version: 1; name: string; base: { release: string; arch: 'amd64'; mirror: string }; desktop: { environment: 'kde'|'gnome'|'xfce'|'none'; displayManager: 'sddm'|'gdm3'|'lightdm'|'none' }; packages: { add: string[]; remove: string[] }; appearance: { theme: string; icons: string; font: string; wallpaperColor: string }; system: { hostname: string; liveUser: string; timezone: string; keyboard: string; locale: string }; firstBoot: { scripts: { name: string; content: string }[] } }`
  - `type FieldError = { path: string; message: string }`
  - `parseBlueprint(input: unknown): { ok: true; value: Blueprint } | { ok: false; errors: FieldError[] }`
  - `defaultBlueprint(): Blueprint` (KDE + `sddm`, hostname `forge`, usuario `user`, `wallpaperColor` `#1e1e2e`)

- [ ] **Step 1: Tests** (`blueprint.test.ts`): `defaultBlueprint()` pasa `parseBlueprint`; `hostname: "Mi PC"` → error con `path: "system.hostname"`; hostname de 64 caracteres → error; `liveUser: "root"` y `"Root!"` → error en `system.liveUser`; `packages.add: ["vim"]` y `remove: ["vim"]` → error cuyo mensaje contiene `vim`; `version: 2` → error en `version`; `wallpaperColor: "rojo"` → error; `environment: "none"` exige `displayManager: "none"`.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/core test` → FAIL (no existe el módulo).
- [ ] **Step 3: Implementar** el esquema. Hostname: etiquetas RFC 1123, máximo 63. `liveUser`: `^[a-z_][a-z0-9_-]{0,31}$` y distinto de `root`. Los errores de zod se convierten a `FieldError` con la ruta unida por puntos.
- [ ] **Step 4: Ejecutar** los mismos tests → PASS.
- [ ] **Step 5: Commit:** `feat(core): add Blueprint schema and validation`

---

### Task 2: `core` — generador del árbol base

**Files:**
- Create: `packages/core/src/generate.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/tests/generate.test.ts`, `packages/core/tests/golden/default-base.json`

**Interfaces:**
- Consumes: `Blueprint`, `defaultBlueprint` (Task 1).
- Produces: `type ConfigTree = Map<string, string>`; `generateTree(bp: Blueprint): ConfigTree`, determinista y sin E/S. Esta tarea genera `auto/config`, `config/package-lists/forge.list.chroot` y `config/hooks/live/9000-remove-packages.chroot`.

- [ ] **Step 1: Tests:** golden file del árbol de `defaultBlueprint()` (serializado ordenado por ruta); `add` sale ordenado y sin duplicados; `remove` genera un hook con `apt-get purge -y` y los nombres; `auto/config` contiene `--distribution <release>`, `--architectures amd64` y el mirror; los parámetros de `bootappend-live` incluyen hostname, usuario, locale, teclado y zona horaria del Blueprint; llamar dos veces da salida idéntica.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/core test` → FAIL.
- [ ] **Step 3: Implementar** `generateTree`. El golden se escribe una vez con un script `pnpm --filter @distro-forge/core golden:update` y se revisa a mano.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(core): generate live-build base tree`

---

### Task 3: `core` — escritorio, apariencia, primer arranque y marcador de arranque

**Files:**
- Create: `packages/core/src/desktop.ts`, `appearance.ts`, `first-boot.ts`
- Modify: `packages/core/src/generate.ts`, `packages/core/src/index.ts`
- Test: `packages/core/tests/desktop.test.ts`, `appearance.test.ts`, `first-boot.test.ts`

**Interfaces:**
- Consumes: `generateTree`, `Blueprint`.
- Produces: `const BOOT_MARKER = 'DISTRO-FORGE-BOOT-OK'`; `generateTree` ahora incluye escritorio, apariencia, scripts de primer arranque, el servicio que escribe `BOOT_MARKER` en `/dev/ttyS0` y los menús de arranque con cuenta atrás de 5 s.
- Aprendido al ejecutar: la plantilla de `live-build` deja el menú de ISOLINUX con `timeout 0`, así que la ISO se queda parada en el menú y una prueba de arranque desatendida nunca ve el marcador. `live-build` no tiene opción para cambiarlo: los ficheros de `config/bootloaders/<cargador>/` sustituyen uno a uno a los de la plantilla. Por eso el árbol incluye `config/bootloaders/isolinux/isolinux.cfg` (`ui vesamenu.c32`, `default live-amd64`, `timeout 50`, para BIOS) y `config/bootloaders/grub-pc/config.cfg` (la plantilla de `live-build` más `set timeout=5`; GRUB EFI usa esta misma configuración). La cuenta atrás va en `config.cfg` y no en `theme.cfg`, porque `theme.cfg` también lo cargan los submenús.

- [ ] **Step 1: Tests.** Escritorio: `kde` → lista con `task-kde-desktop` y `sddm`; `gnome` → `task-gnome-desktop` y `gdm3`; `xfce` → `task-xfce-desktop` y `lightdm`; `none` → ningún paquete `task-*`. Apariencia (uno por entorno): el fichero de configuración de ese entorno bajo `config/includes.chroot/etc/skel/` contiene el tema, los iconos, la fuente y el `wallpaperColor` del Blueprint. Primer arranque: cada script se escribe en `config/includes.chroot/usr/local/lib/distro-forge/first-boot.d/NN-<name>.sh` con numeración que respeta el orden; **un script con CRLF sale con LF y sin ningún `\r`**; un script sin shebang recibe `#!/bin/sh`; existe una unidad systemd `distro-forge-first-boot.service` habilitada por un hook. Marcador: el árbol contiene una unidad que imprime `BOOT_MARKER` en `/dev/ttyS0` y `bootappend-live` incluye `console=ttyS0`.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/core test` → FAIL.
- [ ] **Step 3: Implementar** cada módulo como función que añade entradas al `ConfigTree`; `generateTree` los compone. Actualizar el golden.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(core): desktop, appearance, first-boot scripts and boot marker`

---

### Task 4: `builder` — construcción en Podman

**Files:**
- Create: `packages/builder/src/build.ts`, `events.ts`, `index.ts`, `packages/builder/containers/Containerfile`, `packages/builder/README.md`
- Test: `packages/builder/tests/build.test.ts`, `packages/builder/tests/fixtures/fake-lb.sh`

**Interfaces:**
- Consumes: `ConfigTree` (Task 2).
- Produces:
  - `type BuildPhase = 'preparing' | 'building' | 'packaging'`
  - `type BuildEvent = { type: 'phase'; phase: BuildPhase } | { type: 'log'; line: string } | { type: 'done'; isoPath: string } | { type: 'failed'; phase: BuildPhase; tail: string[] } | { type: 'cancelled' }`
  - `interface BuildOptions { workDir: string; cacheDir: string; image?: string; lbCommand?: string[]; podmanBin?: string; signal?: AbortSignal }`
  - `runBuild(tree: ConfigTree, opts: BuildOptions): AsyncGenerator<BuildEvent>`

- [ ] **Step 1: Spike (sin código de producto).** Ejecutar a mano un `lb config && lb build` mínimo dentro de `podman run --privileged` sin root. Anotar en `packages/builder/README.md` si funciona. Si `debootstrap` o los montajes fallan sin root, documentar la alternativa (Podman con root vía `sudo`) y **parar a avisar a Izan** antes de seguir, porque cambiaría el requisito "sin root" del doctor.
- [ ] **Step 2: Tests con `lb` falso** (`lbCommand` apunta a `fake-lb.sh`): emite las fases en orden `preparing → building → packaging → done`; las líneas de salida llegan como eventos `log`; con salida de error produce `failed` con las últimas 50 líneas y la fase correcta; abortar la señal mata el proceso y termina con `cancelled`; el árbol se escribe en `workDir` antes de lanzar nada.
- [ ] **Step 3: Ejecutar** `pnpm --filter @distro-forge/builder test` → FAIL.
- [ ] **Step 4: Implementar** `runBuild` con execa. El comando real es `podman run --rm --privileged` con `workDir` en `/build:Z` y `cacheDir` montado en `/cache:z`; `lbCommand` lo sustituye por completo para los tests. La fase se deduce de marcadores en la salida de `lb`.
- Aprendido al ejecutar: `live-build` guarda su caché de paquetes en `<build>/cache`, no en `/var/cache/apt`, y la restaura con enlaces duros (`cp -l`) hacia `chroot/`. Un montaje aparte en `/build/cache` falla con `Invalid cross-device link` en cuanto la caché tiene algo. Por eso la caché compartida se monta en `/cache` y el contenedor ejecuta `exec 2>&1; mkdir -p cache && cp -a --reflink=auto /cache/. cache/ && lb config && lb build; status=$?; cp -a --reflink=auto cache/. /cache/; exit $status` (la guarda también si falla). En Fedora con SELinux los volúmenes necesitan `:Z`/`:z`.
- [ ] **Step 5: Ejecutar** los tests → PASS.
- [ ] **Step 6: Commit:** `feat(builder): run live-build in Podman with event stream`

---

### Task 5: `tester` — prueba de arranque en QEMU

**Files:**
- Create: `packages/tester/src/boot-test.ts`, `index.ts`
- Test: `packages/tester/tests/boot-test.test.ts`, `packages/tester/tests/fixtures/fake-qemu-ok.sh`, `fake-qemu-silent.sh`, `fake-qemu-crash.sh`

**Interfaces:**
- Produces:
  - `interface BootTestOptions { isoPath: string; marker: string; timeoutMs: number; qemuBin?: string; workDir: string; kvm?: boolean }`
  - `type BootTestResult = { ok: true } | { ok: false; reason: 'timeout' | 'qemu-error'; serialLog: string; screenshotPath?: string; qemuOutput?: string }`
  - `bootTest(opts: BootTestOptions): Promise<BootTestResult>`

- [ ] **Step 1: Tests con QEMU falso:** el falso que imprime el marcador por la consola serie → `ok: true`; el silencioso → `reason: 'timeout'` con `serialLog` conservado; el que sale con error → `reason: 'qemu-error'`.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/tester test` → FAIL.
- [ ] **Step 3: Implementar** `bootTest`: lanza `qemu-system-x86_64` con `-display none`, `-serial file:<workDir>/serial.log`, KVM si está disponible y 2 GB de memoria; consulta el fichero hasta ver `marker` o agotar `timeoutMs`; en fallo intenta una captura con `screendump` por QMP; siempre termina el proceso.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(tester): QEMU boot test over serial console`

---

### Task 6: `server` — almacén de trabajos y ejecutor

**Files:**
- Create: `packages/server/src/store.ts`, `runner.ts`
- Test: `packages/server/tests/store.test.ts`, `runner.test.ts`

**Interfaces:**
- Consumes: `Blueprint`, `generateTree`, `BOOT_MARKER`, `runBuild`, `bootTest`.
- Produces:
  - `type JobState = 'queued' | 'generating' | 'building' | 'testing' | 'done' | 'failed' | 'cancelled'`
  - `interface Job { id: string; blueprint: Blueprint; state: JobState; createdAt: string; isoPath?: string; error?: { phase: string; tail: string[] } }`
  - `type JobEvent = { type: 'state'; state: JobState } | { type: 'log'; line: string } | { type: 'done'; isoPath: string } | { type: 'error'; phase: string; tail: string[] }`
  - `class JobStore { constructor(dataDir: string); create(bp: Blueprint): Promise<Job>; get(id: string): Promise<Job | undefined>; update(job: Job): Promise<void>; list(): Promise<Job[]>; appendLog(id: string, line: string): Promise<void>; readLog(id: string): Promise<string[]>; recoverInterrupted(): Promise<void> }`
  - `class JobRunner { constructor(deps: { store: JobStore; generate: typeof generateTree; build: typeof runBuild; test: typeof bootTest; dataDir: string }); enqueue(id: string): void; cancel(id: string): void; subscribe(id: string, fn: (e: JobEvent) => void): () => void }`
  - Disco: `jobs/<id>/{job.json,log.txt,work/,out/}`, `cache/` (la caché de `live-build` que el `builder` monta en `/cache`).
  - Aprendido al ejecutar: `work/chroot` contiene ficheros con los subuids del contenedor, que el usuario del host no puede borrar (`rm -rf` falla con "Permiso denegado"). Para borrar el directorio de trabajo de un trabajo hay que usar `podman unshare rm -rf <work>`. Cualquier limpieza o purga de trabajos en el `JobStore` tiene que hacerlo así y tener un test que lo cubra con un `podman` falso.

- [ ] **Step 1: Tests de `JobStore`:** crear/leer/listar persiste entre dos instancias; `appendLog` y `readLog` conservan el orden; **`recoverInterrupted()` convierte un trabajo en `generating`, `building` o `testing` en `failed` con `error.phase` igual al estado previo y motivo `interrupted`** y deja intactos los `done`.
- [ ] **Step 2: Tests de `JobRunner`** con dependencias falsas: camino feliz emite `generating → building → testing → done`; fallo de build → `failed` con `tail`; fallo del test de arranque → `failed` en fase `testing`; cancelar durante `building` → `cancelled`; **dos trabajos encolados a la vez se ejecutan uno tras otro, nunca en paralelo**; un suscriptor tardío puede leer el historial con `readLog`.
- [ ] **Step 3: Ejecutar** `pnpm --filter @distro-forge/server test` → FAIL.
- [ ] **Step 4: Implementar** ambas clases. El ejecutor mantiene una cola serie en memoria; el estado se escribe en disco en cada transición.
- [ ] **Step 5: Ejecutar** → PASS.
- [ ] **Step 6: Commit:** `feat(server): job store and serial build runner`

---

### Task 7: `server` — índice de paquetes de Debian

**Files:**
- Create: `packages/server/src/package-index.ts`
- Test: `packages/server/tests/package-index.test.ts`, `packages/server/tests/fixtures/Packages.gz` (fixture pequeño)

**Interfaces:**
- Produces:
  - `interface PackageInfo { name: string; description: string; sizeKb: number }`
  - `class PackageIndex { constructor(opts: { cacheDir: string; mirror: string; release: string; fetchImpl?: typeof fetch }); refresh(): Promise<void>; search(q: string, limit?: number): PackageInfo[]; unknownPackages(names: string[]): string[] }`

- [ ] **Step 1: Tests:** el parseo lee descripciones de varias líneas y `Installed-Size`; `search` ordena nombre exacto, luego prefijo, luego coincidencia en la descripción; **`unknownPackages(["vim", "vimm"])` devuelve `["vimm"]`**; `refresh` descarga `dists/<release>/main/binary-amd64/Packages.gz` con `fetchImpl` falso y cachea en disco 24 h; sin red y con caché vieja, usa la caché vieja sin fallar.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/server test` → FAIL.
- [ ] **Step 3: Implementar** con `zlib` (el índice `.gz`, no `.xz`) y un parseo por bloques separados por línea en blanco.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(server): Debian package index with search`

---

### Task 8: `server` — API, WebSocket y doctor

**Files:**
- Create: `packages/server/src/doctor.ts`, `scripts-check.ts`, `app.ts`
- Test: `packages/server/tests/doctor.test.ts`, `scripts-check.test.ts`, `app.test.ts`

**Interfaces:**
- Consumes: `parseBlueprint`, `generateTree`, `JobStore`, `JobRunner`, `PackageIndex`.
- Produces:
  - `interface DoctorCheck { id: 'podman' | 'podman-rootless' | 'qemu' | 'kvm' | 'disk' | 'shellcheck'; ok: boolean; hint?: string }`; `runDoctor(run?: (cmd: string, args: string[]) => Promise<{ code: number; out: string }>): Promise<DoctorCheck[]>`
  - `validateScripts(bp: Blueprint, shellcheckBin?: string): Promise<FieldError[]>` (la ruta del error es `firstBoot.scripts[i].content`)
  - `createApp(deps: { store: JobStore; runner: JobRunner; index: PackageIndex; doctor: typeof runDoctor; validateScripts: typeof validateScripts }): FastifyInstance`
  - Rutas: `POST /api/blueprint/validate`, `POST /api/blueprint/preview` (devuelve `Record<string,string>` del árbol), `GET /api/packages?q=`, `POST /api/builds`, `GET /api/builds`, `GET /api/builds/:id`, `POST /api/builds/:id/cancel`, `GET /api/builds/:id/iso`, `GET /api/doctor`, WebSocket `/api/builds/:id/events`.

- [ ] **Step 1: Tests de `doctor`** con ejecutor falso: cada comprobación falla de forma independiente y devuelve una `hint` con el comando de Fedora para arreglarla (por ejemplo `sudo dnf install podman`).
- [ ] **Step 2: Tests de `validateScripts`** con `shellcheck` falso: salida con errores → `FieldError` en `firstBoot.scripts[0].content`; script limpio → lista vacía.
- [ ] **Step 3: Tests de `app`** con `app.inject`: Blueprint inválido → 400 con `FieldError[]`; script con error de shellcheck → 400; **paquete inexistente en `packages.add` → 400 con ruta `packages.add[i]`**; Blueprint válido → 201 con el trabajo y lo encola; `GET /api/builds/:id/iso` de un trabajo no terminado → 409; el WebSocket reenvía primero el historial del log y luego los eventos nuevos.
- [ ] **Step 4: Ejecutar** `pnpm --filter @distro-forge/server test` → FAIL.
- [ ] **Step 5: Implementar** módulos y rutas.
- [ ] **Step 6: Ejecutar** → PASS.
- [ ] **Step 7: Commit:** `feat(server): REST and WebSocket API with doctor`

---

### Task 9: `web` — base de la interfaz, idiomas y cliente de la API

**Files:**
- Create: `packages/web/` (Vite + React + TS), `src/api.ts`, `src/i18n.ts`, `src/state.ts`, `src/locales/en.json`, `src/locales/es.json`, `src/pages/Wizard.tsx`
- Test: `packages/web/tests/i18n.test.ts`, `packages/web/tests/state.test.ts`

**Interfaces:**
- Consumes: rutas de la Task 8; tipos `Blueprint`, `FieldError`, `Job`, `JobEvent`, `DoctorCheck`, `PackageInfo` reexportados desde los paquetes.
- Produces:
  - `api = { validate(bp): Promise<FieldError[]>; preview(bp): Promise<Record<string,string>>; searchPackages(q: string): Promise<PackageInfo[]>; createBuild(bp): Promise<Job>; getBuild(id): Promise<Job>; cancelBuild(id): Promise<void>; doctor(): Promise<DoctorCheck[]>; subscribe(id: string, onEvent: (e: JobEvent) => void): () => void }`
  - `useBlueprint(): { blueprint: Blueprint; set(patch: DeepPartial<Blueprint>): void; errors: Record<string,string> }`
  - Asistente de 7 pasos: Base, Escritorio, Paquetes, Apariencia, Sistema, Scripts, Revisar y construir.

- [ ] **Step 1: Tests:** `en.json` y `es.json` tienen exactamente el mismo conjunto de claves; cambiar el idioma cambia las etiquetas del asistente; `useBlueprint` parte de `defaultBlueprint()`, aplica parches y guarda el borrador en `localStorage` dentro de un `try/catch` (si el almacenamiento falla, sigue funcionando).
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/web test` → FAIL.
- [ ] **Step 3: Implementar** el scaffold, el cliente (`fetch` + `WebSocket`), el estado y la navegación entre los siete pasos con las páginas todavía vacías.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(web): app shell, i18n and API client`

---

### Task 10: `web` — pasos del asistente, buscador de paquetes y vista previa

**Files:**
- Create: `packages/web/src/pages/{Base,Desktop,Packages,Appearance,System,Scripts}.tsx`, `src/components/{PackageSearch,PreviewPanel,FieldError}.tsx`
- Test: `packages/web/tests/wizard.spec.ts` (Playwright con rutas simuladas)

**Interfaces:**
- Consumes: `api`, `useBlueprint` (Task 9).
- Produces: formularios que muestran los `FieldError` del servidor bajo el campo correspondiente; `PreviewPanel` que pide `api.preview` con antirrebote.

- [ ] **Step 1: Tests Playwright** (API simulada con `page.route`): elegir KDE hace que la petición de vista previa lleve `environment: "kde"`; escribir un hostname inválido muestra el mensaje del servidor bajo ese campo; buscar un paquete y elegirlo lo añade como chip y lo quita al pulsar la cruz; un paquete marcado en `add` y en `remove` muestra el error en el paso Paquetes.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/web test:e2e` → FAIL.
- [ ] **Step 3: Implementar** los seis pasos y los componentes. Los textos salen siempre de los ficheros de idioma.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(web): wizard steps, package search and live preview`

---

### Task 11: `web` — construir, progreso y doctor

**Files:**
- Create: `packages/web/src/pages/{Review,Progress,Doctor}.tsx`
- Test: `packages/web/tests/build.spec.ts`

**Interfaces:**
- Consumes: `api.createBuild`, `api.subscribe`, `api.cancelBuild`, `api.doctor`.
- Produces: pantalla Revisar y construir; pantalla de progreso con fases y log en vivo, botón de cancelar y enlace de descarga; vista de fallo con las últimas líneas; pantalla Doctor que bloquea la construcción mientras alguna comprobación falle.

- [ ] **Step 1: Tests Playwright** (WebSocket simulado con `page.routeWebSocket`): los estados `generating → building → testing → done` se muestran en orden y aparece el enlace de descarga; un evento `error` muestra la fase y las últimas líneas; Cancelar llama a `cancelBuild`; con una comprobación del doctor en fallo se ve su `hint` y el botón de construir queda desactivado.
- [ ] **Step 2: Ejecutar** `pnpm --filter @distro-forge/web test:e2e` → FAIL.
- [ ] **Step 3: Implementar** las tres pantallas.
- [ ] **Step 4: Ejecutar** → PASS.
- [ ] **Step 5: Commit:** `feat(web): build progress, cancel and doctor screens`

---

### Task 12: Arranque con un comando y prueba real de extremo a extremo

**Files:**
- Create: `packages/server/src/main.ts`, `scripts/e2e-iso.ts`
- Modify: `package.json` (scripts `start` y `test:iso`)
- Test: `packages/server/tests/main.test.ts`

**Interfaces:**
- Consumes: todos los paquetes.
- Produces: `pnpm start` levanta el servidor, sirve `packages/web/dist` y abre el navegador con `xdg-open`; `pnpm test:iso` ejecuta una build real.

- [ ] **Step 1: Test de `main`:** arrancar en un puerto libre con dependencias reales pero sin lanzar el navegador; `GET /` devuelve el `index.html` de la web y `GET /api/doctor` devuelve 200; al arrancar se llama a `recoverInterrupted()`.
- [ ] **Step 2: Ejecutar** → FAIL.
- [ ] **Step 3: Implementar** `main.ts` (puerto por variable de entorno, directorio de datos con `DISTRO_FORGE_DATA`).
- [ ] **Step 4: Ejecutar** el test → PASS.
- [ ] **Step 5: Prueba real.** `scripts/e2e-iso.ts` construye un Blueprint mínimo (`environment: "none"`) con el `builder` real, lo arranca con el `tester` real y espera `BOOT_MARKER`. Ejecutar `pnpm test:iso` → debe terminar con `done` sin que nadie pulse nada (depende de la cuenta atrás del menú de arranque de la Task 3). Documentar el tiempo que tarda en el README del `builder`.
- [ ] **Step 6: Commit:** `feat: one-command start and real ISO end-to-end test`

---

### Task 13: README bilingüe, capturas y licencia

**Files:**
- Create: `README.md`, `README.es.md`, `scripts/capture-readme.ts`, `docs/media/` (capturas y GIF generados)
- Modify: `LICENSE`

**Interfaces:**
- Consumes: la web y el servidor funcionando.

- [ ] **Step 1: Escribir `scripts/capture-readme.ts`** (Playwright): recorre el asistente con la API simulada y guarda una captura por paso y un GIF del flujo completo en `docs/media/`.
- [ ] **Step 2: Ejecutarlo** y comprobar que genera los ficheros con tamaño mayor que 0.
- [ ] **Step 3: Redactar** los dos README (qué es, requisitos en Fedora, `pnpm start`, capturas, estado de la v1, licencia) enlazados entre sí, y completar `LICENSE`: código visible, todos los derechos reservados, sin permiso para copiar, modificar ni redistribuir sin consentimiento expreso. Anotar en el README que un profesional debe revisar la licencia si algún día se cobra por ella.
- [ ] **Step 4: Verificar** que los enlaces de imágenes y entre README resuelven a ficheros existentes.
- [ ] **Step 5: Commit:** `docs: bilingual README, media and license`
