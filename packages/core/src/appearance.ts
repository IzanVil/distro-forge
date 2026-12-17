import type { Blueprint } from './blueprint.js';
import { shellQuote, shellScript } from './shell.js';
import { type ConfigTree, HOOKS_DIR, include, LIB_DIR, lines, sortedUnique } from './tree.js';

type Appearance = Blueprint['appearance'];

const WALLPAPER = '/usr/share/backgrounds/distro-forge/wallpaper.svg';
const APPLY_APPEARANCE = `${LIB_DIR}/apply-appearance`;
const SKEL_CONFIG = '/etc/skel/.config';
const KDE_COLOR_SCHEME_ALIASES: Record<string, string> = { Breeze: 'BreezeLight' };
const THEME_PACKAGES: Record<string, string> = {
  Greybird: 'greybird-gtk-theme',
  'Adwaita-dark': 'gnome-themes-extra',
};
const ICON_PACKAGES: Record<string, string> = {
  Adwaita: 'adwaita-icon-theme',
  breeze: 'breeze-icon-theme',
  'breeze-dark': 'breeze-icon-theme',
  'elementary-xfce': 'elementary-xfce-icon-theme',
  'elementary-xfce-dark': 'elementary-xfce-icon-theme',
};
const FONT_PACKAGES: Record<string, string> = {
  Cantarell: 'fonts-cantarell',
  'DejaVu Sans': 'fonts-dejavu-core',
  'Noto Sans': 'fonts-noto-core',
};

function own(map: Record<string, string>, name: string): string | undefined {
  return Object.hasOwn(map, name) ? map[name] : undefined;
}

export type AppearanceField = 'theme' | 'icons' | 'font';

const PACKAGES: Record<AppearanceField, Record<string, string>> = {
  theme: THEME_PACKAGES,
  icons: ICON_PACKAGES,
  font: FONT_PACKAGES,
};

export function appearancePackage(field: AppearanceField, name: string): string | undefined {
  return own(PACKAGES[field], name);
}

function xmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function gvariantString(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

function wallpaperSvg(color: string): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">',
    `  <rect width="1920" height="1080" fill="${xmlEscape(color)}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

function kdeColorScheme(theme: string): string {
  return own(KDE_COLOR_SCHEME_ALIASES, theme) ?? theme.replaceAll(' ', '');
}

function addAppearanceAutostart(tree: ConfigTree, kdeLines: string[]): void {
  tree.set(
    include('/etc/xdg/autostart/distro-forge-appearance.desktop'),
    [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Distro Forge appearance',
      `Exec=${APPLY_APPEARANCE}`,
      'OnlyShowIn=KDE;XFCE;',
      'NoDisplay=true',
      'X-KDE-autostart-phase=2',
      '',
    ].join('\n'),
  );
  tree.set(
    include(APPLY_APPEARANCE),
    shellScript([
      `wallpaper=${WALLPAPER}`,
      'case "${XDG_CURRENT_DESKTOP:-}" in',
      '  *KDE*)',
      '    plasma-apply-wallpaperimage "$wallpaper"',
      ...kdeLines.map((line) => `    ${line}`),
      '    ;;',
      '  *XFCE*)',
      '    xfconf-query -c xfce4-desktop -p /backdrop/single-workspace-mode -n -t bool -s true',
      "    xrandr --listactivemonitors | awk 'NR > 1 { print $NF }' | while read -r monitor; do",
      '      xfconf-query -c xfce4-desktop -p "/backdrop/screen0/monitor$monitor/workspace0/last-image" -n -t string -s "$wallpaper"',
      '    done',
      '    ;;',
      'esac',
    ]),
  );
}

function addKde(tree: ConfigTree, appearance: Appearance): void {
  tree.set(
    include(`${SKEL_CONFIG}/kdeglobals`),
    [
      '[General]',
      `font=${appearance.font},10,-1,5,50,0,0,0,0,0`,
      '',
      '[Icons]',
      `Theme=${appearance.icons}`,
      '',
    ].join('\n'),
  );
  addAppearanceAutostart(tree, [
    `plasma-apply-colorscheme ${shellQuote(kdeColorScheme(appearance.theme))}`,
  ]);
}

function addXfce(tree: ConfigTree, appearance: Appearance): void {
  const property = (name: string, value: string) =>
    `    <property name="${name}" type="string" value="${xmlEscape(value)}"/>`;
  tree.set(
    include(`${SKEL_CONFIG}/xfce4/xfconf/xfce-perchannel-xml/xsettings.xml`),
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '',
      '<channel name="xsettings" version="1.0">',
      '  <property name="Net" type="empty">',
      property('ThemeName', appearance.theme),
      property('IconThemeName', appearance.icons),
      '  </property>',
      '  <property name="Gtk" type="empty">',
      property('FontName', `${appearance.font} 10`),
      '  </property>',
      '</channel>',
      '',
    ].join('\n'),
  );
  addAppearanceAutostart(tree, []);
}

function addGnome(tree: ConfigTree, appearance: Appearance): void {
  const uri = gvariantString(`file://${WALLPAPER}`);
  tree.set(include('/etc/dconf/profile/user'), 'user-db:user\nsystem-db:local\n');
  tree.set(
    include('/etc/dconf/db/local.d/00-distro-forge'),
    [
      '[org/gnome/desktop/interface]',
      `gtk-theme=${gvariantString(appearance.theme)}`,
      `color-scheme=${gvariantString(/-dark$/i.test(appearance.theme) ? 'prefer-dark' : 'default')}`,
      `icon-theme=${gvariantString(appearance.icons)}`,
      `font-name=${gvariantString(`${appearance.font} 11`)}`,
      '',
      '[org/gnome/desktop/background]',
      `picture-uri=${uri}`,
      `picture-uri-dark=${uri}`,
      "picture-options='zoom'",
      `primary-color=${gvariantString(appearance.wallpaperColor)}`,
      "color-shading-type='solid'",
      '',
    ].join('\n'),
  );
  tree.set(`${HOOKS_DIR}/9200-dconf-update.chroot`, shellScript(['dconf update']));
}

export function addAppearance(tree: ConfigTree, bp: Blueprint): void {
  const { environment } = bp.desktop;
  if (environment === 'none') return;
  tree.set(include(WALLPAPER), wallpaperSvg(bp.appearance.wallpaperColor));
  const { theme, icons, font } = bp.appearance;
  const packages = [
    appearancePackage('theme', theme),
    appearancePackage('icons', icons),
    appearancePackage('font', font),
  ].filter((name) => name !== undefined);
  if (packages.length > 0)
    tree.set('config/package-lists/appearance.list.chroot', lines(sortedUnique(packages)));
  if (environment === 'kde') addKde(tree, bp.appearance);
  if (environment === 'xfce') addXfce(tree, bp.appearance);
  if (environment === 'gnome') addGnome(tree, bp.appearance);
}
