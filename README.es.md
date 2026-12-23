<div align="center">

<img src="packages/web/public/favicon.svg" alt="Logo de Distro Forge" width="96" height="96">

<h1>Distro Forge</h1>

<p><strong>Diseña una ISO live de Debian en tu navegador, constrúyela en un contenedor y pruébala.</strong></p>

<p>
<a href="https://github.com/IzanVil/distro-forge/actions/workflows/check.yml"><img src="https://github.com/IzanVil/distro-forge/actions/workflows/check.yml/badge.svg" alt="Check"></a>
<a href="https://github.com/IzanVil/distro-forge/actions/workflows/codeql.yml"><img src="https://github.com/IzanVil/distro-forge/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/licencia-GPL--3.0-blue" alt="Licencia: GPL-3.0"></a>
<img src="https://img.shields.io/badge/Debian-trixie%20·%20bookworm%20·%20forky-A81D33" alt="Debian trixie, bookworm y forky">
<img src="https://img.shields.io/badge/Node.js-22.18%2B-5FA04E" alt="Node.js 22.18 o posterior">
</p>

<p>
<a href="README.md">English</a> · <strong>Español</strong> · <a href="PRIVACY.es.md">Privacidad</a> · <a href="CHANGELOG.md">Cambios</a> · <a href="CONTRIBUTING.md">Contribuir</a> · <a href="SECURITY.md">Seguridad</a>
</p>

</div>

Elige escritorio, paquetes, tema y ajustes del sistema, añade scripts de primer arranque, y Distro Forge construye la imagen con live-build en Podman y la arranca en QEMU para demostrar que funciona.

![Distro Forge: de la comprobación del sistema a la ISO terminada](docs/media/es/flow.gif)

## Qué hace

| | |
|---|---|
| **Un asistente de siete pasos** | Base, Escritorio, Paquetes, Apariencia, Sistema, Scripts y Revisar. |
| **Paquetes reales de Debian** | El buscador lee el índice del archivo de Debian de la versión que elijas y marca los nombres que no existen antes de construir nada. |
| **Firmware para hardware real** | El firmware que necesitan muchas tarjetas de Wi-Fi, gráficas y de sonido, que Debian guarda fuera de `main`, va incluido salvo que lo desmarques en el paso Base. |
| **Vista previa en vivo** | Cada cambio muestra los ficheros de live-build que Distro Forge va a generar. |
| **Construye sin root** | live-build se ejecuta en un contenedor de Podman sin root, con una caché de paquetes compartida entre las builds de la misma versión. |
| **Prueba de arranque automática** | Cada ISO se arranca en QEMU sin ventana. La prueba pasa cuando el sistema live llega a `multi-user.target` y escribe una marca en la consola serie. |
| **Progreso que puedes dejar** | Las fases y el log de live-build aparecen en la página. Cierra la pestaña y vuelve a abrir la build más tarde, o cancélala y el contenedor se detiene. |
| **Recetas** | Guarda el diseño que estás editando como un fichero `.json` desde el paso Revisar y vuelve a cargarlo, o carga el de otra persona, desde el paso Base. Las dos cosas ocurren en el navegador, no se sube nada, y un fichero importado se comprueba igual que tus propios ajustes. |
| **Privado por diseño** | Todo se ejecuta en tu ordenador: sin cuentas, sin telemetría, nada se envía al autor. Mira [PRIVACY.es.md](PRIVACY.es.md). |
| **Inglés y español** | La interfaz, en los dos idiomas. |

## Inicio rápido

```sh
git clone https://github.com/IzanVil/distro-forge.git
cd distro-forge
pnpm install
pnpm start
```

`pnpm start` lo compila todo, arranca Distro Forge en <http://127.0.0.1:8484> y lo abre en tu navegador. Pulsa Ctrl+C en la terminal para pararlo. Si hay una build en marcha, también se para y aparece como interrumpida. Antes necesitas las herramientas de [Requisitos](#requisitos).

| Variable | Para qué sirve | Por defecto |
|---|---|---|
| `DISTRO_FORGE_PORT` | Puerto de la interfaz web | `8484` |
| `DISTRO_FORGE_DATA` | Dónde se guardan builds, ISOs y cachés. Tiene que estar en un sistema de ficheros de Linux: exFAT y FAT no admiten los enlaces que necesita una build | `~/.local/share/distro-forge` |

Distro Forge solo escucha en 127.0.0.1 y solo responde a páginas dirigidas a este ordenador. Solo un Distro Forge a la vez puede usar un directorio de datos.

## Requisitos

Distro Forge se desarrolla y se prueba en Fedora (KDE Plasma). También funciona en Ubuntu 26.04 LTS, donde la build KDE por defecto pasó su prueba de arranque (probado el 3 de diciembre de 2026). Ubuntu 24.04 LTS no basta: su QEMU 8.2 no puede hacer la prueba de arranque y su Node.js es la 18. Con un Node.js más antiguo, pnpm se para en `pnpm install` o `pnpm start` y dice qué versión hace falta. Al arrancar, Distro Forge comprueba Podman, QEMU, KVM, ShellCheck y el espacio libre, y te enseña la orden que arregla lo que falte, con `apt` en Ubuntu y Debian y con `dnf` en las demás.

| Necesitas | En Fedora | En Ubuntu 26.04 |
|---|---|---|
| Node.js 22.18 o posterior | `sudo dnf install nodejs` | `sudo apt install nodejs` |
| pnpm 10 | mira [pnpm.io/installation](https://pnpm.io/installation) | mira [pnpm.io/installation](https://pnpm.io/installation) |
| Podman, ejecutado con tu usuario normal | `sudo dnf install podman` | `sudo apt install podman` |
| QEMU 9.1 o posterior | `sudo dnf install qemu-system-x86` | `sudo apt install qemu-system-x86` |
| KVM (la prueba de arranque lo necesita para arrancar cada ISO a tiempo) | virtualización activada en el firmware y `sudo usermod -aG kvm $USER` | lo mismo |
| ShellCheck, que revisa los scripts de primer arranque | `sudo dnf install ShellCheck` | `sudo apt install shellcheck` |
| 20 GB libres donde Distro Forge guarda sus datos | | |

La build en sí ejecuta Debian dentro de un contenedor de Podman, sea cual sea tu distribución.

## Uso

### Compartir un diseño

**Exportar receta**, en el paso Revisar, descarga el diseño como `distro-forge-<nombre>.json`. **Importar receta**, en el paso Base, carga un fichero así, eligiéndolo o soltándolo sobre el recuadro. No se carga nada si el fichero entero no es válido: la página lista los errores y tu borrador queda intacto. Si tu borrador no es el diseño por defecto, pregunta antes de sustituirlo.

El fichero guarda todos los ajustes y todos los scripts de primer arranque en claro, y los scripts se ejecutan como root en el sistema live. Al importar una receta, la página te dice cuántos scripts trae y te ofrece abrir el paso Scripts para que los leas antes. No pongas contraseñas, claves ni tokens en un diseño que vayas a compartir.

La [galería de recetas](https://izanvil.github.io/distro-forge-web/es/recipes/) tiene cinco diseños listos: un portátil ligero, una estación de desarrollo, una imagen de consola, una de rescate de discos y un escritorio de estudiante. Cada una dice con qué versión de Distro Forge se construyó y se probó su arranque, y cuándo. Sus ficheros están en [`recipes/`](recipes).

### Cuánto tarda una build

En un Fedora con KVM y la caché ya llena, con el firmware no libre que viene por defecto, una imagen mínima sin escritorio tardó 5 minutos y la imagen KDE por defecto 16 minutos, prueba de arranque incluida (medido el 5 de diciembre de 2026). La prueba de arranque se llevó cerca de un minuto de ese tiempo, y comprimir el sistema en la imagen con zstd otro minuto en KDE. La primera build, con la caché vacía, tarda más. La ISO mínima ocupa 945 MB y la de KDE 3,2 GB.

### Dónde quedan los ficheros

Cada build tiene una carpeta en `~/.local/share/distro-forge/jobs/<id de la build>/` con sus ajustes, su log y, cuando termina, la ISO en `out/`. También puedes descargar la ISO desde la página de la build. La carpeta de trabajo de live-build se borra al terminar la build, sea cual sea el resultado. **Builds**, en la cabecera, lista todas las builds, de la más nueva a la más antigua, con su ISO y un botón Borrar que elimina la carpeta entera. Si no se puede borrar, el log de la build lo dice, y los ficheros que quedan pertenecen al espacio de usuarios de Podman, así que para borrar la carpeta de una build a mano usa:

```sh
podman unshare rm -rf ~/.local/share/distro-forge/jobs/<id de la build>
```

## Capturas

| | |
|---|---|
| ![Comprobación del sistema](docs/media/es/1-doctor.png) Comprobación del sistema | ![Base](docs/media/es/2-base.png) Base |
| ![Escritorio](docs/media/es/3-desktop.png) Escritorio | ![Paquetes](docs/media/es/4-packages.png) Paquetes |
| ![Apariencia](docs/media/es/5-appearance.png) Apariencia | ![Sistema](docs/media/es/6-system.png) Sistema |
| ![Scripts](docs/media/es/7-scripts.png) Scripts de primer arranque | ![Revisar](docs/media/es/8-review.png) Revisar |
| ![Construyendo](docs/media/es/9-progress.png) Construyendo | ![Lista](docs/media/es/10-done.png) Lista para descargar |

Las capturas y el GIF los genera `pnpm capture:readme`, que maneja la interfaz real contra un servidor simulado, así que la build que aparece en ellos no es real.

## Estado

La versión 1 hace lo que se propuso: un solo comando la arranca, diseñas una imagen, la construyes, la descargas y la prueba de arranque confirma que arranca, en inglés o en español.

No entra en la versión 1:

- Bases distintas de Debian y arquitecturas distintas de amd64 (PC de 64 bits).
- Instalar en disco: las imágenes son sistemas live.
- Compartir perfiles, una galería o cuentas de usuario.
- Una aplicación de escritorio; Distro Forge funciona en tu navegador.

> [!WARNING]
> Como en las imágenes live de Debian, la contraseña del usuario live es `live` y puede usar `sudo` sin contraseña. Es lo normal en un sistema que arranca desde un USB, pero si añades `openssh-server` a una imagen, cualquiera en la misma red puede entrar con esa contraseña y hacerse root: cámbiala con `passwd` en cuanto arranque el sistema.

Lo que trae cada versión está en [CHANGELOG.md](CHANGELOG.md), en inglés.

## Privacidad

Distro Forge no tiene cuentas, analíticas ni telemetría, y el autor no recibe nada de tu uso. Los únicos servidores con los que habla son el mirror de Debian y Docker Hub, para construir una imagen de Debian. [PRIVACY.es.md](PRIVACY.es.md) enumera todo lo que guarda y todas las conexiones que hace. Los scripts de primer arranque acaban legibles dentro de la ISO y en el borrador de tu navegador, así que no pongas contraseñas ni tokens en ellos.

## Compartir las ISO que construyes

Las imágenes ISO que construyes son tuyas, y para tu propio uso no hay nada que hacer. Si compartes una:

- **Dale su propio nombre.** La [política de marcas de Debian](https://www.debian.org/trademark.html) no permite que una derivada se llame Debian ni que use ese nombre para un producto. Distro Forge etiqueta sus ISO como "Distro Forge", no como "Debian", y su página Acerca de dice que no está afiliado al Proyecto Debian.
- **Revisa el firmware.** El firmware que va incluido por defecto sale del área `non-free-firmware` de Debian, y cada paquete tiene su propia licencia. Léelas antes de redistribuir la imagen, o desmarca la opción en el paso Base. [Debian Libre Live](https://www.linux-magazine.com/Online/News/Debian-Unleashes-Debian-Libre-Live) publica imágenes sin ningún software no libre.
- **Respeta las licencias de lo que lleva dentro.** El software de una ISO mantiene sus propias licencias, y muchas exigen que su código fuente siga disponible.

Esto es una guía y no asesoramiento legal.

## Desarrollo

<details>
<summary>Órdenes para trabajar en Distro Forge</summary>

| Orden | Qué hace |
|---|---|
| `pnpm dev` | El servidor real más el servidor de desarrollo de Vite en <http://localhost:5173> |
| `pnpm check` | Todo lo que un cambio tiene que pasar antes de subirlo: build, lint y formato, comprobación de tipos, tests unitarios y tests en el navegador; no construye ninguna ISO. `git push` lo ejecuta antes con el hook `pre-push` de `.githooks/`, que `pnpm install` activa, y para la subida si falla |
| `pnpm lint` | Revisa el código con Biome: reglas de lint, formato y orden de imports |
| `pnpm lint:fix` | Corrige los problemas de lint y formato que Biome puede arreglar |
| `pnpm format` | Formatea el código con Biome |
| `pnpm test:hook` | Prueba los hooks de git de `.githooks/`: `commit-msg` rechaza la atribución a Claude y `pre-push` ejecuta `pnpm check` |
| `pnpm typecheck` | Comprueba los tipos de cada paquete con sus tests, y los scripts de `scripts/` |
| `pnpm test` | Todos los tests unitarios y de componentes; no construye ninguna ISO |
| `pnpm coverage` | Ejecuta todos los tests unitarios y de componentes e informa de la cobertura |
| `pnpm --filter @distro-forge/web exec playwright test` | Los tests en el navegador contra un servidor simulado |
| `pnpm test:iso` | Una build real de una ISO mínima y su prueba de arranque (entre 5 y 8 minutos) |
| `pnpm capture:readme` | Vuelve a generar las capturas y los GIF de `docs/media` (necesita ffmpeg) |
| `pnpm release <version>` | Sube la versión en cada paquete y fecha la sección Unreleased del CHANGELOG |

</details>

El código es un monorepo de pnpm en TypeScript: [`core`](packages/core/README.md) convierte un Blueprint en ficheros de live-build, [`builder`](packages/builder/README.md) ejecuta live-build en Podman, [`tester`](packages/tester/README.md) arranca la ISO en QEMU, [`server`](packages/server/README.md) pone las builds en cola y sirve la API, y [`web`](packages/web/README.md) es la interfaz en React.

Las contribuciones son bienvenidas: mira [CONTRIBUTING.md](CONTRIBUTING.md) (en inglés). Para informar de una vulnerabilidad, mira [SECURITY.md](SECURITY.md).

## Licencia

Distro Forge es software libre con la [GNU General Public License, versión 3](LICENSE), más tres términos adicionales escritos en [NOTICE](NOTICE), como permite la sección 7 de la licencia:

- Una versión modificada, o un trabajo basado en Distro Forge, debe conservar la línea "Based on Distro Forge by Izan Vilchez Alcantara" donde muestre sus avisos legales, como la página Acerca de de la interfaz.
- Debe decir con claridad que no es el original, y no puede llamarse Distro Forge.
- La licencia no da ningún derecho a usar el nombre Distro Forge, su logo ni el nombre del autor, salvo para esa atribución.

Puedes usar, estudiar, cambiar y compartir Distro Forge. Si distribuyes una versión modificada, su código fuente tiene que estar disponible con la misma licencia.

Las imágenes ISO que construyes son tuyas: la licencia no se aplica a ellas, y el software que llevan dentro mantiene sus propias licencias.

Los términos adicionales de NOTICE no los ha revisado un abogado.

Las versiones de la 0.1.0 a la 0.2.2 se publicaron primero con una licencia que solo permitía leer el código y ejecutarlo sin modificar para uso personal. Ahora también están disponibles con la GNU GPL versión 3 y los mismos términos adicionales.

Debian es una marca registrada de Software in the Public Interest, Inc. Distro Forge no está afiliado al Proyecto Debian ni cuenta con su respaldo.
