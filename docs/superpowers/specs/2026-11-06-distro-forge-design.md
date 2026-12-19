# Distro Forge — Especificación de diseño (v1)

Fecha: 2026-11-06
Autor: Izan Vilchez Alcantara (IzanVil)
Estado: aprobada

> "Distro Forge" es el nombre de trabajo. El nombre definitivo del repositorio se decide al crearlo.

> **Nota (0.2.3, 2026-12-07):** la licencia cambió de propietaria a GPL-3.0, con los términos adicionales del fichero `NOTICE`. Las menciones a "licencia propietaria" más abajo describen el plan original y quedan como registro histórico.

## 1. Objetivo

Un constructor visual de ISOs de Debian. El usuario elige escritorio, paquetes, apariencia, ajustes del sistema y scripts de primer arranque desde una interfaz web local, y la herramienta genera una ISO live booteable y verifica automáticamente que arranca.

Es un producto con el código visible en GitHub pero con licencia propietaria (todos los derechos reservados, no es open source), pensado para que lo use otra gente, grande y vistoso. Se desarrolla casi por completo con Claude Code en Fedora KDE Plasma.

### Criterios de éxito de la v1

1. Con un solo comando se arranca el servidor local y se abre la interfaz en el navegador.
2. Un usuario puede crear un Blueprint en la interfaz, construir la ISO y descargarla.
3. La ISO resultante arranca en QEMU y la prueba automática lo confirma.
4. La interfaz está disponible en inglés y español.
5. Las partes lógicas (`core`, esquemas, interfaz) se prueban sin construir ninguna ISO.
6. El README muestra capturas y un GIF del flujo completo.

### Fuera de alcance de la v1

- Perfiles compartibles, galería y cuentas de usuario (candidatos a v2).
- Bases distintas de Debian (Ubuntu, Fedora, etc.).
- Instalador persistente en disco: la v1 genera imágenes live.
- Empaquetado como app de escritorio (Tauri). Es una posibilidad posterior.
- Arquitecturas distintas de amd64.

## 2. Arquitectura

Monorepo TypeScript con pnpm workspaces y cinco paquetes, cada uno con una responsabilidad única:

| Paquete | Responsabilidad | Depende de |
|---|---|---|
| `core` | Define el Blueprint (esquema zod, versionado) y el generador que lo convierte en el árbol de ficheros de `live-build`. Código puro, sin E/S. | — |
| `builder` | Ejecuta `lb build` dentro de un contenedor Podman y emite eventos (fase, progreso, logs). No conoce la web. | `core` |
| `tester` | Arranca la ISO en QEMU sin ventana y comprueba por consola serie un marcador de arranque correcto. Devuelve log y captura si falla. | — |
| `server` | API HTTP y WebSocket. Cola de builds, estado y logs en disco, reenvío de eventos en vivo. | `core`, `builder`, `tester` |
| `web` | Interfaz React + Vite, bilingüe (inglés y español). | API del `server` |

Los datos persistentes viven en `~/.local/share/distro-forge`.

## 3. El Blueprint

Un único archivo JSON versionado que describe la distro entera. Todo lo demás se deriva de él. En una v2, los perfiles compartibles serán exportar e importar este archivo.

Bloques:

- `base`: release de Debian (por defecto la última estable, configurable), arquitectura (`amd64`) y mirror.
- `desktop`: KDE, GNOME, XFCE o ninguno, con su gestor de inicio de sesión.
- `packages`: listas de paquetes a añadir y a quitar.
- `appearance`: tema, iconos, fondo de pantalla y fuente.
- `system`: nombre de máquina, usuario live, zona horaria, teclado e idioma.
- `firstBoot`: scripts de primer arranque, ordenados, validados con `shellcheck`.

### Generador

Función pura `Blueprint → Map<ruta, contenido>` que produce el árbol de configuración de `live-build` (listas de paquetes, hooks, includes del chroot, configuración de arranque). Se prueba con golden files.

## 4. Interfaz web

Asistente de siete pasos: Base, Escritorio, Paquetes, Apariencia, Sistema, Scripts, Revisar y construir.

Funciones clave:

- Buscador de paquetes sobre el índice real de Debian, cacheado en local, con descripción y tamaño.
- Vista previa del árbol de configuración generado a partir del Blueprint actual.
- Pantalla de progreso de la build con fases y logs en vivo.
- Pantalla "doctor" inicial que comprueba los requisitos.

## 5. Flujo de una build

Estados: `en cola → generando → construyendo → probando → listo` (o `fallido`).

1. La web envía el Blueprint al servidor.
2. El servidor lo valida con el esquema de `core`.
3. `core` genera el árbol de configuración.
4. `builder` lo construye en Podman con una caché de paquetes `apt` compartida entre builds.
5. `tester` arranca la ISO en QEMU y verifica el marcador de arranque.
6. La web muestra el resultado y ofrece la ISO.

El estado y los logs se guardan en disco y se emiten por WebSocket, de modo que cerrar la pestaña no pierde información. Las builds en curso se pueden cancelar (se detiene el contenedor).

## 6. Manejo de errores

- **Doctor al arrancar:** comprueba Podman (sin root), QEMU, KVM y espacio en disco. Si falta algo, indica cómo resolverlo en Fedora.
- **Blueprint inválido:** el error se muestra en el campo exacto, antes de construir.
- **Scripts de primer arranque:** si `shellcheck` reporta errores, bloquean la build.
- **Build fallida:** se muestra la fase donde falló y las últimas líneas del log; se conserva el directorio de trabajo para depurar.
- **Prueba de arranque fallida:** se entrega el log de consola serie y una captura.
- **Fallos de red con el mirror:** reintentos con espera creciente antes de marcar la build como fallida.

## 7. Estrategia de tests

- **Rápidos y constantes:** `core` con golden files, esquemas del Blueprint, y la web con Playwright contra un servidor simulado.
- **Integración sin coste:** `builder` probado con un `lb` falso que imita fases y fallos.
- **Pocos y lentos:** una o dos builds reales de un Blueprint mínimo (sin escritorio) más su arranque en QEMU, ejecutadas bajo demanda con un script propio.

## 8. Convenciones del repositorio

- Licencia propietaria: código visible, todos los derechos reservados. Un fichero `LICENSE` en la raíz indica que no se permite copiar, modificar ni redistribuir sin permiso expreso del autor. Se redacta antes de hacer público el repositorio. Si en el futuro se quiere cobrar por ella, un profesional debería revisar el texto final.
- No se aceptan contribuciones externas de código en la v1.
- Los commits no llevan atribución de Claude (sin `Co-Authored-By`).
- Cada paquete tiene su propio README breve con su contrato público.
- Documentación del usuario en inglés y español.
