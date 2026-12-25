import { describe, expect, it } from 'vitest';
import {
  BLUEPRINT_VERSION,
  type Blueprint,
  defaultBlueprint,
  type FieldError,
  parseBlueprint,
} from '../src/index.js';

function variant(change: (bp: Blueprint) => void): unknown {
  const bp = structuredClone(defaultBlueprint());
  change(bp);
  return bp;
}

function errorsOf(input: unknown): FieldError[] {
  const result = parseBlueprint(input);
  if (result.ok) throw new Error('expected validation to fail');
  return result.errors;
}

function paths(input: unknown): string[] {
  return errorsOf(input).map((e) => e.path);
}

describe('defaultBlueprint', () => {
  it('passes validation unchanged', () => {
    const bp = defaultBlueprint();
    const result = parseBlueprint(bp);
    expect(result).toEqual({ ok: true, value: bp });
  });

  it('uses KDE with sddm, hostname forge, user user and the default wallpaper colour', () => {
    const bp = defaultBlueprint();
    expect(bp.version).toBe(1);
    expect(BLUEPRINT_VERSION).toBe(1);
    expect(bp.desktop).toEqual({ environment: 'kde', displayManager: 'sddm' });
    expect(bp.system.hostname).toBe('forge');
    expect(bp.system.liveUser).toBe('user');
    expect(bp.appearance.wallpaperColor).toBe('#1e1e2e');
    expect(bp.base.arch).toBe('amd64');
  });

  it('includes non-free firmware, as the Debian live images do, so Wi-Fi and graphics cards work', () => {
    expect(defaultBlueprint().base.nonFreeFirmware).toBe(true);
  });

  it('returns an independent object on every call', () => {
    const first = defaultBlueprint();
    first.packages.add.push('vim');
    first.system.hostname = 'changed';
    const second = defaultBlueprint();
    expect(second.packages.add).toEqual([]);
    expect(second.system.hostname).toBe('forge');
  });
});

describe('parseBlueprint', () => {
  it('rejects non-object input', () => {
    expect(parseBlueprint(null).ok).toBe(false);
    expect(parseBlueprint('blueprint').ok).toBe(false);
  });

  it('rejects a hostname with spaces and uppercase on system.hostname', () => {
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = 'Mi PC';
        }),
      ),
    ).toEqual(['system.hostname']);
  });

  it('rejects an uppercase hostname', () => {
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = 'Forge';
        }),
      ),
    ).toEqual(['system.hostname']);
  });

  it('accepts a 63-character hostname and rejects a 64-character one', () => {
    expect(
      parseBlueprint(
        variant((bp) => {
          bp.system.hostname = 'a'.repeat(63);
        }),
      ).ok,
    ).toBe(true);
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = 'a'.repeat(64);
        }),
      ),
    ).toEqual(['system.hostname']);
  });

  it('accepts dotted RFC 1123 hostnames and rejects labels with edge hyphens', () => {
    expect(
      parseBlueprint(
        variant((bp) => {
          bp.system.hostname = 'my-box.lan';
        }),
      ).ok,
    ).toBe(true);
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = '-box';
        }),
      ),
    ).toEqual(['system.hostname']);
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = 'box-.lan';
        }),
      ),
    ).toEqual(['system.hostname']);
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = 'box..lan';
        }),
      ),
    ).toEqual(['system.hostname']);
  });

  it('rejects root and invalid characters as the live user', () => {
    expect(
      paths(
        variant((bp) => {
          bp.system.liveUser = 'root';
        }),
      ),
    ).toEqual(['system.liveUser']);
    expect(
      paths(
        variant((bp) => {
          bp.system.liveUser = 'Root!';
        }),
      ),
    ).toEqual(['system.liveUser']);
    expect(
      paths(
        variant((bp) => {
          bp.system.liveUser = 'a'.repeat(33);
        }),
      ),
    ).toEqual(['system.liveUser']);
    expect(
      parseBlueprint(
        variant((bp) => {
          bp.system.liveUser = 'live_user-1';
        }),
      ).ok,
    ).toBe(true);
  });

  it('rejects a live user that starts with _, since adduser refuses it and the image would have no user', () => {
    expect(
      errorsOf(
        variant((bp) => {
          bp.system.liveUser = '_live';
        }),
      ),
    ).toMatchObject([{ path: 'system.liveUser', code: 'liveUser' }]);
  });

  it('rejects the accounts and groups every Debian system already has, since live-config would create no live user', () => {
    const accounts = [
      'daemon',
      'bin',
      'sys',
      'sync',
      'games',
      'man',
      'lp',
      'mail',
      'news',
      'uucp',
      'proxy',
      'www-data',
      'backup',
      'list',
      'irc',
      'nobody',
      'adm',
      'tty',
      'disk',
      'kmem',
      'dialout',
      'fax',
      'voice',
      'cdrom',
      'floppy',
      'tape',
      'sudo',
      'audio',
      'dip',
      'operator',
      'src',
      'shadow',
      'utmp',
      'video',
      'sasl',
      'plugdev',
      'staff',
      'users',
      'nogroup',
    ];
    for (const name of accounts) {
      expect(
        errorsOf(
          variant((bp) => {
            bp.system.liveUser = name;
          }),
        ),
        name,
      ).toEqual([
        {
          path: 'system.liveUser',
          code: 'liveUserSystem',
          message: `Debian already has a system account or group called "${name}"`,
          params: { name },
        },
      ]);
    }
    expect(
      parseBlueprint(
        variant((bp) => {
          bp.system.liveUser = 'mailer';
        }),
      ).ok,
    ).toBe(true);
  });

  it('rejects time zones, keyboard layouts and locales that Debian does not have, which the live system would silently replace', () => {
    const cases: [keyof Blueprint['system'], string][] = [
      ['timezone', 'Europe/Madird'],
      ['timezone', 'Factory'],
      ['timezone', 'posixrules'],
      ['keyboard', 'sp'],
      ['locale', 'es_ES.UTF8'],
      ['locale', 'es_XX.UTF-8'],
    ];
    for (const [field, value] of cases) {
      expect(
        paths(
          variant((bp) => {
            bp.system[field] = value;
          }),
        ),
        value,
      ).toEqual([`system.${field}`]);
    }
  });

  it('accepts the time zones, keyboard layouts and locales of Debian trixie', () => {
    const cases: [keyof Blueprint['system'], string][] = [
      ['timezone', 'UTC'],
      ['timezone', 'Etc/GMT+5'],
      ['timezone', 'America/Argentina/Buenos_Aires'],
      ['keyboard', 'gb'],
      ['keyboard', 'latam'],
      ['locale', 'es_ES'],
      ['locale', 'ca_ES@valencia'],
      ['locale', 'sr_RS@latin'],
    ];
    for (const [field, value] of cases) {
      expect(
        parseBlueprint(
          variant((bp) => {
            bp.system[field] = value;
          }),
        ).ok,
        value,
      ).toBe(true);
    }
  });

  it('rejects a package that is both added and removed, naming it', () => {
    const errors = errorsOf(
      variant((bp) => {
        bp.packages.add = ['htop', 'vim'];
        bp.packages.remove = ['nano', 'vim'];
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.path).toBe('packages.remove[1]');
    expect(errors[0]?.message).toContain('vim');
  });

  it('rejects package names that are not valid Debian names, with the array index in the path', () => {
    expect(
      paths(
        variant((bp) => {
          bp.packages.add = ['htop', 'vim; rm -rf /'];
        }),
      ),
    ).toEqual(['packages.add[1]']);
    expect(
      paths(
        variant((bp) => {
          bp.packages.remove = ['Vim'];
        }),
      ),
    ).toEqual(['packages.remove[0]']);
    expect(
      parseBlueprint(
        variant((bp) => {
          bp.packages.add = ['g++', 'libc6-dev', 'python3.12'];
        }),
      ).ok,
    ).toBe(true);
  });

  it('rejects a mirror with characters that live-build would run as shell code', () => {
    const mirrors = [
      'http://deb.debian.org/debian"; touch /build/pwned; "',
      'http://deb.debian.org/$(id)/debian',
      'http://deb.debian.org/`id`/debian',
      'http://deb.debian.org/debian\\',
      'http://deb.debian.org/de bian',
    ];
    for (const mirror of mirrors) {
      expect(
        errorsOf(
          variant((bp) => {
            bp.base.mirror = mirror;
          }),
        ),
        mirror,
      ).toEqual([{ path: 'base.mirror', code: 'mirror', message: 'Must be an http or https URL' }]);
    }
  });

  it('accepts ordinary mirrors, with a port, a path or a trailing slash', () => {
    for (const mirror of [
      'http://deb.debian.org/debian',
      'https://ftp.es.debian.org:443/debian/',
      'http://192.168.1.10:3142/debian',
      'http://mirror.example/debian-archive/debian',
    ]) {
      expect(
        parseBlueprint(
          variant((bp) => {
            bp.base.mirror = mirror;
          }),
        ).ok,
        mirror,
      ).toBe(true);
    }
  });

  it('reads a blueprint saved before the firmware choice as main only, as it was built then', () => {
    const saved = variant((b) => {
      delete (b.base as Partial<Blueprint['base']>).nonFreeFirmware;
    });
    const result = parseBlueprint(saved);
    expect(result.ok && result.value.base.nonFreeFirmware).toBe(false);
  });

  it('rejects a firmware choice that is not true or false', () => {
    expect(
      paths(
        variant((b) => {
          (b.base as Record<string, unknown>).nonFreeFirmware = 'yes';
        }),
      ),
    ).toEqual(['base.nonFreeFirmware']);
  });

  it('rejects any version other than 1', () => {
    expect(
      paths(
        variant((bp) => {
          (bp as { version: number }).version = 2;
        }),
      ),
    ).toEqual(['version']);
  });

  it('rejects a wallpaper colour that is not a hex colour', () => {
    expect(
      paths(
        variant((bp) => {
          bp.appearance.wallpaperColor = 'rojo';
        }),
      ),
    ).toEqual(['appearance.wallpaperColor']);
    expect(
      paths(
        variant((bp) => {
          bp.appearance.wallpaperColor = '#12345';
        }),
      ),
    ).toEqual(['appearance.wallpaperColor']);
  });

  it('requires displayManager none when environment is none', () => {
    expect(
      paths(
        variant((bp) => {
          bp.desktop = { environment: 'none', displayManager: 'sddm' };
        }),
      ),
    ).toEqual(['desktop.displayManager']);
    expect(
      parseBlueprint(
        variant((bp) => {
          bp.desktop = { environment: 'none', displayManager: 'none' };
        }),
      ).ok,
    ).toBe(true);
  });

  it('rejects first-boot script names that could escape their directory', () => {
    expect(
      paths(
        variant((bp) => {
          bp.firstBoot.scripts = [{ name: '../evil', content: 'echo hi\n' }];
        }),
      ),
    ).toEqual(['firstBoot.scripts[0].name']);
  });

  it('accepts a first-boot script of 100,000 characters and rejects a longer one on its content', () => {
    const script = (length: number) =>
      variant((bp) => {
        bp.firstBoot.scripts = [
          { name: 'setup', content: 'echo hi\n' },
          { name: 'big', content: 'x'.repeat(length) },
        ];
      });
    expect(parseBlueprint(script(100_000)).ok).toBe(true);
    expect(errorsOf(script(100_001))).toEqual([
      {
        path: 'firstBoot.scripts[1].content',
        code: 'scriptTooLong',
        message: 'A first-boot script can have at most 100,000 characters',
      },
    ]);
  });

  it('reports every invalid field at once', () => {
    expect(
      paths(
        variant((bp) => {
          bp.system.hostname = 'Mi PC';
          bp.system.liveUser = 'root';
          bp.packages.add = ['vim'];
          bp.packages.remove = ['vim'];
        }),
      ).sort(),
    ).toEqual(['packages.remove[0]', 'system.hostname', 'system.liveUser']);
  });
});

describe('field error codes', () => {
  it('gives every error a stable code with its English message, so the interface can translate it', () => {
    const errors = errorsOf(
      variant((bp) => {
        bp.name = '  ';
        bp.system.hostname = 'Bad Host';
        bp.system.liveUser = 'root';
      }),
    );
    expect(errors).toEqual([
      { path: 'name', code: 'nameRequired', message: 'Name is required' },
      {
        path: 'system.hostname',
        code: 'hostname',
        message: 'Use lowercase letters, digits and hyphens, dot-separated, up to 63 characters',
      },
      { path: 'system.liveUser', code: 'liveUserRoot', message: 'The live user cannot be root' },
    ]);
  });

  it('passes the name of a package that is both added and removed as a parameter', () => {
    const errors = errorsOf(
      variant((bp) => {
        bp.packages.add = ['vim'];
        bp.packages.remove = ['vim'];
      }),
    );
    expect(errors).toEqual([
      {
        path: 'packages.remove[0]',
        code: 'packageAddedAndRemoved',
        message: 'Package "vim" cannot be both added and removed',
        params: { name: 'vim' },
      },
    ]);
  });

  it('reports input without the right shape as invalid and keeps the schema explanation', () => {
    const errors = errorsOf(
      variant((bp) => {
        (bp as { name: unknown }).name = 42;
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ path: 'name', code: 'invalid' });
    expect(errors[0]?.message).not.toBe('');
  });
});
