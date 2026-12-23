# Privacidad

[English](PRIVACY.md) · **Español**

Distro Forge se ejecuta en tu ordenador. No tiene cuentas, ni analíticas, ni telemetría, ni publicidad, ni cookies. El autor no recibe nada de tu uso: ni datos de uso, ni tus ajustes, ni tus ISO.

Esta página dice exactamente qué guarda el programa y con qué servidores habla, para que puedas comprobarlo en el código fuente.

## Lo que se queda en tu ordenador

**En el navegador**, la interfaz web guarda estos datos en `localStorage`, solo para esta página en `127.0.0.1`:

| Clave | Contenido |
|---|---|
| `distro-forge.draft` | El Blueprint que estás editando: todo lo que eliges en el asistente, incluido el texto de tus scripts de primer arranque |
| `distro-forge.language` | Inglés o español |
| `distro-forge.theme` | Claro, oscuro o el del sistema |
| `distro-forge.lastBuild` | El identificador de la última build que lanzaste |

También guarda `distro-forge.doctorShown` en `sessionStorage`, para que la comprobación del sistema se abra una vez por sesión del navegador. Para borrarlo todo, borra los datos del sitio `127.0.0.1:8484` en tu navegador.

**En el disco**, el servidor escribe en la carpeta de datos, `~/.local/share/distro-forge` salvo que definas `DISTRO_FORGE_DATA`:

| Ruta | Contenido |
|---|---|
| `jobs/<id de la build>/job.json` | El Blueprint de la build, con tus scripts, y su estado |
| `jobs/<id de la build>/log.txt` | El log de la build |
| `jobs/<id de la build>/out/` | La ISO y los ficheros de la prueba de arranque |
| `cache/` | Los paquetes de Debian descargados de cada versión |
| `package-index/` | Las listas de paquetes de Debian que usa el buscador |
| `server.lock` | El identificador del proceso del servidor en marcha |

La página **Builds** borra una build con todos sus ficheros. Borrar la carpeta de datos elimina todo lo que el programa guardó alguna vez. No se guarda nada en ningún otro sitio.

**Los ficheros de receta** se leen y se guardan solo cuando tú lo pides. **Exportar receta** hace que tu navegador guarde el diseño como un fichero `.json` donde elijas, e **Importar receta** lee el único fichero que eliges o sueltas en la página. Las dos cosas ocurren en tu navegador: el fichero nunca se envía al servidor ni sale de tu ordenador, y el programa no guarda ninguna lista de los ficheros que usaste. Una receta contiene todos los ajustes y el texto de tus scripts de primer arranque, así que trátala como el borrador: no pongas contraseñas, claves ni tokens, y lee una receta de otra persona antes de construirla, porque sus scripts se ejecutan como root en el sistema live.

El servidor solo escucha en `127.0.0.1` y solo responde a páginas dirigidas a este ordenador. No escribe ningún registro de accesos.

## Con qué servidores habla

Distro Forge no hace ninguna petición al autor ni a ningún servicio propio. Estas son las únicas conexiones que provoca, todas necesarias para construir una imagen de Debian:

- **El mirror de Debian**, `http://deb.debian.org/debian` salvo que elijas otro en el paso Base. El servidor descarga de él la lista de paquetes y live-build descarga los paquetes. El mirror, y quien esté en la red entre tú y él, puede ver tu dirección IP y qué paquetes pides. La dirección del mirror por defecto usa HTTP simple, como hace Debian con su archivo, que se protege con firmas y no con cifrado. Puedes elegir un mirror `https`.
- **Docker Hub** (`docker.io`), de donde Podman baja la imagen base `debian:trixie` la primera vez que construyes y de nuevo cuando la imagen de construcción tiene más de 30 días. Docker Hub puede ver tu dirección IP.
- **Lo que hagan tus propios scripts.** La prueba de arranque ejecuta la ISO en una máquina virtual con la red por defecto de QEMU, así que un script de primer arranque que salga a internet también lo hará durante la prueba.

La interfaz no carga fuentes, scripts ni imágenes de internet: todo lo que muestra sale de tu propio ordenador.

## Qué entra en tu ISO

- Los ajustes y los scripts que escribes están dentro de la ISO, legibles para cualquiera que la tenga. **No pongas contraseñas, claves ni tokens en un script de primer arranque ni en un Blueprint**: quedarían guardados en el borrador, en `job.json` y en cada copia de la imagen.
- La contraseña del usuario live es `live` y puede usar `sudo` sin contraseña, como en las imágenes live de Debian.
- Distro Forge no añade ningún rastreo a las imágenes. Los paquetes que añadas tienen su propio comportamiento y sus propias condiciones de privacidad.

## Cuando informas de un problema

Los issues y las pull requests de GitHub son públicos. Un log de build puede contener tu nombre de usuario, las rutas de tus carpetas y el texto de tus scripts. Léelo antes de adjuntarlo y quita lo que no quieras publicar. Para informar de un problema de seguridad en privado, usa la [pestaña Security](https://github.com/IzanVil/distro-forge/security) del repositorio, como explica [SECURITY.md](SECURITY.md).

GitHub trata los datos que le das según sus propias condiciones, mira la [declaración de privacidad de GitHub](https://docs.github.com/es/site-policy/privacy-policies/github-general-privacy-statement).

## Sobre los datos del autor

Los commits de este repositorio usan la dirección `noreply` de GitHub, no una personal. El nombre del autor aparece en [NOTICE](NOTICE) y en la página Acerca de porque la licencia pide que las versiones modificadas conserven esa atribución.

## Cambios

Esta página cambia con el código. Su historial está en el log de Git, y un cambio que afecte a lo que se guarda o se envía va en [CHANGELOG.md](CHANGELOG.md).

Esta política describe el programa y no la ha revisado un abogado.
