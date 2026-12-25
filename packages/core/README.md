# @distro-forge/core

The Blueprint, the description of one distro, and the pure function that turns it into a live-build configuration tree. No I/O: the server, the builder and the web interface all use it.

![The web interface shows the tree generateTree produces, updated as you edit](../../docs/media/en/4-packages.png)

The "Generated files" panel on the right of every wizard step is `generateTree` run on the current Blueprint.

## Contract

```ts
parseBlueprint(input: unknown): ParseResult
defaultBlueprint(): Blueprint
generateTree(bp: Blueprint): ConfigTree
isExecutablePath(path: string): boolean
normalizeScript(content: string): string
appearancePackage(field: 'theme' | 'icons' | 'font', name: string): string | undefined
fieldError(path: string, code: FieldErrorCode, params?: Record<string, string>): FieldError
serializeRecipe(bp: Blueprint): string
parseRecipe(text: string): RecipeResult
recipeFileName(name: string): string
sameDesign(a: Blueprint, b: Blueprint): boolean
nameSlug(name: string): string
```

| Export | Meaning |
|---|---|
| `BlueprintSchema`, `Blueprint` | zod schema and its type, version `BLUEPRINT_VERSION` (1). |
| `parseBlueprint` | `{ ok: true, value }` or `{ ok: false, errors: FieldError[] }`; each error has the exact field `path` (for example `packages.remove[0]`, `system.hostname`), a `code`, its `params` when it has any (`packageAddedAndRemoved` carries `name`) and the English `message`. Input without the right shape gets `invalid` with the schema's own explanation. |
| `FIELD_ERROR_MESSAGES`, `fieldError` | Every code with its English text; `fieldError` builds an error from a code and its params. The server uses it for `packageUnknown`, `packageVirtual`, `packageEssential` and `scriptCheck`, and the web interface shows each code in the current language. |
| `defaultBlueprint` | Debian `DEFAULT_RELEASE` (trixie), amd64, `DEFAULT_MIRROR`, KDE Plasma with SDDM, Breeze theme, hostname `forge`, live user `user`. |
| `generateTree` | `ConfigTree` (`Map<path, content>`, sorted by path) ready to be written into a live-build directory. |
| `isExecutablePath` | `true` for files that must be written with mode `0755` (`auto/config`, hooks, helper scripts). |
| `normalizeScript` | CRLF to LF, adds `#!/bin/sh` when there is no shebang, ends with a newline. |
| `appearancePackage` | The Debian package `generateTree` installs for a theme, icon theme or font name, or `undefined` for a name it does not know, whose package the Blueprint has to add itself. The web interface warns about those names. |
| `DEBIAN_TIMEZONES` | The time zones `system.timezone` accepts. The web interface suggests these. |
| `BOOT_MARKER` | `DISTRO-FORGE-BOOT-OK`, printed on the serial console when the live system reaches `multi-user.target`. The unit ignores a failed write, since most laptops have no serial port and the unit would otherwise show as failed on every boot. |
| `serializeRecipe` | The Blueprint as JSON text with the schema's key order, two-space indentation and a final newline, so the same design always gives the same text. |
| `parseRecipe`, `RECIPE_MAX_BYTES` | Reads recipe text, refusing anything over 1 MiB, and strips a BOM. `{ ok: true, blueprint, dropped }`, where `dropped` lists the paths of keys the schema ignored, or `{ ok: false, reason }` with `tooLarge`, `notJson`, `notABlueprint`, `unsupportedVersion`, `newerVersion` (with its `version`) or `invalid` (with the `errors` of `parseBlueprint`). |
| `recipeFileName` | `distro-forge-<slug>.json`, with `distro` when the name has no letters or digits. |
| `sameDesign` | Whether two Blueprints serialize to the same recipe. |
| `nameSlug` | Lowercase ASCII letters and digits joined by single hyphens, shared by the recipe file name and the ISO name. |
| `RELEASE_PATTERN`, `DEFAULT_RELEASE`, `DEFAULT_MIRROR` | Shared with the server's package search. |

## Blueprint

| Field | Rules |
|---|---|
| `name` | 1 to 64 characters, trimmed. Names the ISO file. |
| `base.release` | A Debian release name (`RELEASE_PATTERN`), such as `trixie`, `forky` or `bookworm`. |
| `base.arch` | `amd64` only. |
| `base.mirror` | http or https URL. |
| `desktop.environment` | `kde`, `gnome`, `xfce` or `none`. |
| `desktop.displayManager` | `sddm`, `gdm3`, `lightdm` or `none`; must be `none` without a desktop. Besides preseeding it, the tree writes its program to `/etc/X11/default-display-manager` and the chroot hook `9050-display-manager.chroot` links it as `display-manager.service`: with the answer preseeded, gdm3 leaves both unset and the image boots to a text console. When `packages.remove` names the chosen display manager, none of the three is written, so no link points at a service that is gone; live-config then starts the desktop itself and logs the live user in. |
| `packages.add`, `packages.remove` | Debian package names; the same package in both is an error on `packages.remove[i]`. Whether a package exists is checked by the server against the Debian index. |
| `appearance` | `theme`, `icons`, `font` (letters, digits, spaces and `._+-`) and `wallpaperColor` (`#rrggbb`). The names the web suggests install the package that provides them (`Greybird`, `Adwaita-dark`, the `Adwaita`, `breeze` and `elementary-xfce` icons, `Cantarell`, `DejaVu Sans`, `Noto Sans`), because Debian's desktops do not all ship them and an absent theme, icon set or font is silently replaced; any other name needs its package in `packages.add`. On GNOME a theme whose name ends in `-dark` also sets `color-scheme` to `prefer-dark`, because GNOME's own apps (libadwaita) ignore `gtk-theme`. On KDE the theme is a colour scheme, applied at login by `apply-appearance` with `plasma-apply-colorscheme` under its name without spaces (`Breeze Dark` → `BreezeDark`; `Breeze` → `BreezeLight`, Plasma's light scheme); it used to go into `widgetStyle`, the Qt widget style, where `Breeze Dark` is not a valid value and left the desktop light. On KDE and Xfce the wallpaper is also applied at login by `apply-appearance`. xfdesktop 4.20 keeps one wallpaper per monitor connector (`monitorVirtual-1`, `monitorHDMI-A-1`…) and ignores the old `monitor0` keys, so the script sets it for every active monitor and uses one wallpaper for all workspaces; a monitor plugged in later shows Xfce's own wallpaper until the next login. |
| `system.hostname` | Lowercase letters, digits and hyphens, dot-separated, up to 63 characters. |
| `system.liveUser` | Lowercase Unix user name up to 32 characters that starts with a letter, never `root` nor another account or group every Debian system has (`daemon`, `www-data`, `nobody`, `staff`, `video`…). live-config creates no live user when an account or a group already has the name, so the build also stops, at the chroot hook `9900-check-live-user.chroot`, when an installed package created it (`sddm`, `lightdm`, `messagebus`…). |
| `system.timezone`, `system.keyboard`, `system.locale` | A time zone of Debian's `tzdata`, an XKB layout of `xkb-data` and a locale of `/usr/share/i18n/SUPPORTED`, for example `Europe/Madrid`, `es`, `es_ES.UTF-8`. The live system replaces an unknown value without saying so (a misspelt time zone becomes UTC, an unknown locale leaves the system in `C`), so anything else is refused. The time zone is set in the image by the chroot hook `9010-timezone.chroot`, which links `/etc/localtime` and writes `/etc/timezone`, and live-config's own `tzdata` component is skipped (`nocomponents=tzdata`), because it keeps only the first two parts of the name and turned `America/Argentina/Buenos_Aires` into `America/Adak`. The lists are in `src/debian-lists.ts`, taken from Debian trixie; `pnpm debian-lists` (from the root, needs Podman) regenerates them. |
| `firstBoot.scripts` | `{ name, content }` in order; names are lowercase letters, digits, `_` and `-`. |

## What `generateTree` writes

For a KDE Blueprint that adds `htop`, removes `nano` and has one first-boot script named `welcome` (`x` = executable):

```
x auto/config                                              lb config with release, archive areas, mirror, architecture, boot parameters and zstd level 9 for the squashfs
  config/bootloaders/grub-pc/config.cfg                    GRUB (UEFI) menu with a 5-second countdown
  config/bootloaders/isolinux/isolinux.cfg                 ISOLINUX (BIOS) menu with a 5-second countdown
x config/hooks/live/9000-remove-packages.chroot            purges packages.remove
x config/hooks/live/9010-timezone.chroot                   links /etc/localtime and writes /etc/timezone
x config/hooks/live/9050-display-manager.chroot            links display-manager.service to the chosen one
x config/hooks/live/9100-enable-services.chroot            enables the Distro Forge systemd units
x config/hooks/live/9900-check-live-user.chroot            stops the build if a package took the live user name
  config/includes.chroot/etc/X11/default-display-manager   the chosen display manager's program
  config/includes.chroot/etc/skel/.config/kdeglobals       icons and font for the live user
  config/includes.chroot/etc/skel/.config/plasma-welcomerc  keeps Plasma's Welcome Center from opening at every login
  config/includes.chroot/etc/systemd/system/distro-forge-boot-marker.service
  config/includes.chroot/etc/systemd/system/distro-forge-first-boot.service
  config/includes.chroot/etc/xdg/autostart/distro-forge-appearance.desktop
x config/includes.chroot/usr/local/lib/distro-forge/apply-appearance
x config/includes.chroot/usr/local/lib/distro-forge/first-boot
x config/includes.chroot/usr/local/lib/distro-forge/first-boot.d/01-welcome.sh
x config/includes.chroot/usr/local/lib/distro-forge/wait-for-network       waits for a route and a name server before the scripts
  config/includes.chroot/usr/share/backgrounds/distro-forge/wallpaper.svg
  config/package-lists/appearance.list.chroot              packages that provide the theme, icons and font
  config/package-lists/console.list.chroot                 console-setup, which applies system.keyboard to the console
  config/package-lists/desktop.list.chroot                 the desktop's packages
  config/package-lists/forge.list.chroot                   packages.add
  config/preseed/display-manager.cfg.chroot                default display manager
```

Without a desktop the tree has eight files.

A live system starts from a fresh home directory on every boot, so the welcome windows of KDE and GNOME would open every time. The tree marks them as already seen: `plasma-welcomerc` sets `LastSeenVersion` and `ShowUpdatePage=false` (Plasma Welcome opens when `LastSeenVersion` is empty, or after an upgrade when `ShowUpdatePage` is on), and on GNOME `/etc/dconf/db/local.d/01-distro-forge-welcome` sets `org.gnome.shell` `welcome-dialog-last-shown-version` to `'999'`. Both apps stay installed and can be opened from the menu.

First-boot scripts are normalised with `normalizeScript`, so no `\r` reaches the ISO. `distro-forge-first-boot.service` runs them in order once the network is up and the system has reached `multi-user.target`, so a slow script never holds up the boot or the boot marker. `network-online.target` alone is not enough: without NetworkManager, as in an image with no desktop, live-boot hands the interfaces to ifupdown, whose wait service returns as soon as `ifup` starts, seconds before dhcpcd gets a lease. So `wait-for-network` runs first and waits up to 120 seconds for a default route and a `nameserver` in `/etc/resolv.conf`; past that it notes it in the journal and the scripts run anyway; a failing script is reported and the next one still runs. A script whose `#!` line names another interpreter than `/bin/sh` (`#!/usr/bin/python3`, or `#!/usr/bin/env python3`, looked up in systemd's `PATH`) gets the chroot hook `9910-check-first-boot.chroot`, which stops the build, naming the script, when the image lacks that interpreter: an image without a desktop has no Python, and the script would otherwise only fail at boot, in the journal. The unit marks itself done in `/var/lib/distro-forge`, but a live system without persistence forgets that on shutdown, so in practice they run on every boot. Their output goes to the journal, not to the serial console.

## Tests

`pnpm --filter @distro-forge/core test`. The tree for the default Blueprint is compared with `tests/golden/default-base.json`; after an intended change, regenerate it with `UPDATE_GOLDEN=1 pnpm --filter @distro-forge/core test` and review the diff.
