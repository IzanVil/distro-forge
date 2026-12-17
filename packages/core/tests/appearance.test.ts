import { describe, expect, it } from 'vitest';
import { appearancePackage, type Blueprint, isExecutablePath } from '../src/index.js';
import { runWithFakeCommands } from './helpers/shell.js';
import { fileOf, treeOf } from './helpers/tree.js';

const WALLPAPER = '/usr/share/backgrounds/distro-forge/wallpaper.svg';
const WALLPAPER_FILE = `config/includes.chroot${WALLPAPER}`;
const APPLY_APPEARANCE = 'config/includes.chroot/usr/local/lib/distro-forge/apply-appearance';
const AUTOSTART = 'config/includes.chroot/etc/xdg/autostart/distro-forge-appearance.desktop';
const KDEGLOBALS = 'config/includes.chroot/etc/skel/.config/kdeglobals';
const XSETTINGS =
  'config/includes.chroot/etc/skel/.config/xfce4/xfconf/xfce-perchannel-xml/xsettings.xml';
const DCONF_PROFILE = 'config/includes.chroot/etc/dconf/profile/user';
const DCONF_DB = 'config/includes.chroot/etc/dconf/db/local.d/00-distro-forge';
const DCONF_HOOK = 'config/hooks/live/9200-dconf-update.chroot';
const APPEARANCE_LIST = 'config/package-lists/appearance.list.chroot';

const appearance: Blueprint['appearance'] = {
  theme: 'Nordic',
  icons: 'Papirus-Dark',
  font: 'Fira Sans',
  wallpaperColor: '#336699',
};

function treeFor(environment: Blueprint['desktop']['environment']) {
  return treeOf((bp) => {
    bp.desktop = { environment, displayManager: environment === 'none' ? 'none' : 'lightdm' };
    bp.appearance = { ...appearance };
  });
}

describe('wallpaper', () => {
  it.each(['kde', 'gnome', 'xfce'] as const)(
    '%s gets a solid wallpaper in the blueprint colour',
    (environment) => {
      const svg = fileOf(treeFor(environment), WALLPAPER_FILE);
      expect(svg).toContain('<svg');
      expect(svg).toContain('fill="#336699"');
    },
  );

  it('adds no appearance files without a desktop environment', () => {
    const paths = [...treeFor('none').keys()];
    expect(
      paths.filter(
        (path) =>
          path.includes('/etc/skel/') || path.includes('dconf') || path.includes('wallpaper'),
      ),
    ).toEqual([]);
  });
});

describe('appearance packages', () => {
  it.each([
    [
      'xfce',
      { theme: 'Greybird', icons: 'elementary-xfce-dark', font: 'Noto Sans' },
      ['elementary-xfce-icon-theme', 'fonts-noto-core', 'greybird-gtk-theme'],
    ],
    [
      'xfce',
      { theme: 'Adwaita', icons: 'elementary-xfce', font: 'DejaVu Sans' },
      ['elementary-xfce-icon-theme', 'fonts-dejavu-core'],
    ],
    [
      'gnome',
      { theme: 'Adwaita-dark', icons: 'Adwaita', font: 'Cantarell' },
      ['adwaita-icon-theme', 'fonts-cantarell', 'gnome-themes-extra'],
    ],
    [
      'kde',
      { theme: 'Breeze Dark', icons: 'breeze', font: 'Noto Sans' },
      ['breeze-icon-theme', 'fonts-noto-core'],
    ],
  ] as const)(
    '%s with %o installs the packages that provide them',
    (environment, look, packages) => {
      const tree = treeOf((bp) => {
        bp.desktop = { environment, displayManager: 'lightdm' };
        bp.appearance = { ...appearance, ...look };
      });
      expect(fileOf(tree, APPEARANCE_LIST)).toBe(`${packages.join('\n')}\n`);
    },
  );

  it('installs nothing for names it does not know, which the Blueprint has to add to its packages', () => {
    expect(treeFor('xfce').has(APPEARANCE_LIST)).toBe(false);
  });

  it.each(['kde', 'gnome', 'xfce'] as const)(
    'treats names that are also object properties as unknown names on %s',
    (environment) => {
      const tree = treeOf((bp) => {
        bp.desktop = { environment, displayManager: 'lightdm' };
        bp.appearance = {
          ...appearance,
          theme: 'toString',
          icons: 'constructor',
          font: 'hasOwnProperty',
        };
      });
      expect(tree.has(APPEARANCE_LIST)).toBe(false);
    },
  );

  it('installs nothing without a desktop environment', () => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'none', displayManager: 'none' };
      bp.appearance = { ...appearance, theme: 'Greybird', font: 'Noto Sans' };
    });
    expect(tree.has(APPEARANCE_LIST)).toBe(false);
  });
});

describe('KDE appearance', () => {
  it('writes icons and font to kdeglobals in skel, and leaves the widget style to Plasma', () => {
    const kdeglobals = fileOf(treeFor('kde'), KDEGLOBALS);
    expect(kdeglobals).not.toContain('widgetStyle');
    expect(kdeglobals).toMatch(/^\[Icons\]\nTheme=Papirus-Dark$/m);
    expect(kdeglobals).toMatch(/^\[General\]\nfont=Fira Sans,10,/m);
  });

  it('applies the wallpaper and then the theme as a colour scheme at login', () => {
    const tree = treeFor('kde');
    expect(fileOf(tree, AUTOSTART)).toMatch(
      /^Exec=\/usr\/local\/lib\/distro-forge\/apply-appearance$/m,
    );
    const run = runWithFakeCommands(
      fileOf(tree, APPLY_APPEARANCE),
      ['plasma-apply-wallpaperimage', 'plasma-apply-colorscheme', 'xfconf-query'],
      { env: { XDG_CURRENT_DESKTOP: 'KDE' } },
    );
    expect(run.calls).toEqual([
      { command: 'plasma-apply-wallpaperimage', args: [WALLPAPER] },
      { command: 'plasma-apply-colorscheme', args: ['Nordic'] },
    ]);
  });

  it.each([
    ['Breeze', 'BreezeLight'],
    ['Breeze Light', 'BreezeLight'],
    ['Breeze Dark', 'BreezeDark'],
    ['Breeze Classic', 'BreezeClassic'],
  ])('turns the KDE theme %s into the colour scheme %s', (theme, scheme) => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'kde', displayManager: 'sddm' };
      bp.appearance = { ...appearance, theme };
    });
    const run = runWithFakeCommands(
      fileOf(tree, APPLY_APPEARANCE),
      ['plasma-apply-wallpaperimage', 'plasma-apply-colorscheme'],
      {
        env: { XDG_CURRENT_DESKTOP: 'KDE' },
      },
    );
    expect(run.calls.at(-1)).toEqual({ command: 'plasma-apply-colorscheme', args: [scheme] });
  });
});

describe('XFCE appearance', () => {
  it('writes theme, icons and font to xsettings.xml in skel', () => {
    const xml = fileOf(treeFor('xfce'), XSETTINGS);
    expect(xml).toContain('<property name="ThemeName" type="string" value="Nordic"/>');
    expect(xml).toContain('<property name="IconThemeName" type="string" value="Papirus-Dark"/>');
    expect(xml).toContain('<property name="FontName" type="string" value="Fira Sans 10"/>');
  });

  it('creates the wallpaper setting for every active monitor at login, shared by all workspaces', () => {
    const tree = treeFor('xfce');
    const monitors = [
      'Monitors: 2',
      ' 0: +*Virtual-1 1280/325x800/203+0+0  Virtual-1',
      ' 1: +HDMI-A-1 1920/530x1080/300+1280+0  HDMI-A-1',
      '',
    ].join('\n');
    const run = runWithFakeCommands(
      fileOf(tree, APPLY_APPEARANCE),
      ['xfconf-query', { name: 'xrandr', stdout: monitors }, 'plasma-apply-wallpaperimage'],
      { env: { XDG_CURRENT_DESKTOP: 'XFCE' } },
    );
    const desktop = (property: string, type: string, value: string) => ({
      command: 'xfconf-query',
      args: ['-c', 'xfce4-desktop', '-p', property, '-n', '-t', type, '-s', value],
    });
    expect(run.calls).toEqual([
      desktop('/backdrop/single-workspace-mode', 'bool', 'true'),
      { command: 'xrandr', args: ['--listactivemonitors'] },
      desktop('/backdrop/screen0/monitorVirtual-1/workspace0/last-image', 'string', WALLPAPER),
      desktop('/backdrop/screen0/monitorHDMI-A-1/workspace0/last-image', 'string', WALLPAPER),
    ]);
  });

  it('marks the wallpaper script executable', () => {
    expect(isExecutablePath(APPLY_APPEARANCE)).toBe(true);
  });
});

describe('GNOME appearance', () => {
  it('sets theme, icons, font and wallpaper through the system dconf database', () => {
    const tree = treeFor('gnome');
    expect(fileOf(tree, DCONF_PROFILE)).toBe('user-db:user\nsystem-db:local\n');
    const db = fileOf(tree, DCONF_DB);
    expect(db).toMatch(/^\[org\/gnome\/desktop\/interface\]$/m);
    expect(db).toMatch(/^gtk-theme='Nordic'$/m);
    expect(db).toMatch(/^icon-theme='Papirus-Dark'$/m);
    expect(db).toMatch(/^font-name='Fira Sans 11'$/m);
    expect(db).toMatch(/^\[org\/gnome\/desktop\/background\]$/m);
    expect(db).toMatch(new RegExp(`^picture-uri='file://${WALLPAPER}'$`, 'm'));
    expect(db).toMatch(/^primary-color='#336699'$/m);
    expect(tree.has(AUTOSTART)).toBe(false);
  });

  it.each([
    ['Adwaita-dark', 'prefer-dark'],
    ['Nordic-Dark', 'prefer-dark'],
    ['Adwaita', 'default'],
  ])('asks GNOME apps for the dark style only with a dark theme: %s gives %s', (theme, scheme) => {
    const tree = treeOf((bp) => {
      bp.desktop = { environment: 'gnome', displayManager: 'gdm3' };
      bp.appearance = { ...appearance, theme };
    });
    expect(fileOf(tree, DCONF_DB)).toMatch(new RegExp(`^color-scheme='${scheme}'$`, 'm'));
  });

  it('compiles the dconf database in a chroot hook', () => {
    const run = runWithFakeCommands(fileOf(treeFor('gnome'), DCONF_HOOK), ['dconf']);
    expect(run.calls).toEqual([{ command: 'dconf', args: ['update'] }]);
  });
});

describe('appearancePackage', () => {
  it('names the package that installs a theme, icon theme or font, and nothing for a name it does not know', () => {
    expect(appearancePackage('theme', 'Greybird')).toBe('greybird-gtk-theme');
    expect(appearancePackage('icons', 'breeze-dark')).toBe('breeze-icon-theme');
    expect(appearancePackage('font', 'Cantarell')).toBe('fonts-cantarell');
    expect(appearancePackage('icons', 'Papirus')).toBeUndefined();
    expect(appearancePackage('theme', 'breeze-dark')).toBeUndefined();
    expect(appearancePackage('font', 'toString')).toBeUndefined();
  });
});
