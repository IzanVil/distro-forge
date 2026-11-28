import { z } from 'zod';

export const BLUEPRINT_VERSION = 1;
export const DEFAULT_RELEASE = 'trixie';
export const DEFAULT_MIRROR = 'http://deb.debian.org/debian';

const HOSTNAME_LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
const HOSTNAME_PATTERN = new RegExp(`^(?=.{1,63}$)${HOSTNAME_LABEL}(?:\\.${HOSTNAME_LABEL})*$`);
const LIVE_USER_PATTERN = /^[a-z_][a-z0-9_-]{0,31}$/;
const PACKAGE_PATTERN = /^[a-z0-9][a-z0-9+.-]+$/;
const SCRIPT_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const RELEASE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const TIMEZONE_PATTERN = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;
const KEYBOARD_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const LOCALE_PATTERN = /^[a-z]{2,3}(?:_[A-Z]{2})?(?:\.[A-Za-z0-9-]+)?(?:@[a-z]+)?$/;
const APPEARANCE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,63}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const packageName = z
  .string()
  .regex(PACKAGE_PATTERN, 'Must be a valid Debian package name (lowercase letters, digits, + - .)');

const appearanceName = z
  .string()
  .regex(APPEARANCE_NAME_PATTERN, 'Use letters, digits, spaces and . _ + - (up to 64 characters)');

const PackagesSchema = z
  .object({
    add: z.array(packageName),
    remove: z.array(packageName),
  })
  .superRefine((packages, ctx) => {
    const added = new Set(packages.add);
    packages.remove.forEach((name, index) => {
      if (added.has(name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['remove', index],
          message: `Package "${name}" cannot be both added and removed`,
        });
      }
    });
  });

const DesktopSchema = z
  .object({
    environment: z.enum(['kde', 'gnome', 'xfce', 'none']),
    displayManager: z.enum(['sddm', 'gdm3', 'lightdm', 'none']),
  })
  .superRefine((desktop, ctx) => {
    if (desktop.environment === 'none' && desktop.displayManager !== 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['displayManager'],
        message: 'Without a desktop environment the display manager must be "none"',
      });
    }
  });

export const BlueprintSchema = z.object({
  version: z.literal(BLUEPRINT_VERSION),
  name: z.string().trim().min(1, 'Name is required').max(64, 'Name must be at most 64 characters'),
  base: z.object({
    release: z.string().regex(RELEASE_PATTERN, 'Must be a Debian release name such as "trixie"'),
    arch: z.literal('amd64'),
    mirror: z.url({ protocol: /^https?$/, error: 'Must be an http or https URL' }),
  }),
  desktop: DesktopSchema,
  packages: PackagesSchema,
  appearance: z.object({
    theme: appearanceName,
    icons: appearanceName,
    font: appearanceName,
    wallpaperColor: z.string().regex(HEX_COLOR_PATTERN, 'Must be a hex colour such as #1e1e2e'),
  }),
  system: z.object({
    hostname: z
      .string()
      .regex(HOSTNAME_PATTERN, 'Use lowercase letters, digits and hyphens, dot-separated, up to 63 characters'),
    liveUser: z
      .string()
      .regex(LIVE_USER_PATTERN, 'Use lowercase letters, digits, _ and -, starting with a letter or _ (up to 32)')
      .refine((user) => user !== 'root', 'The live user cannot be root'),
    timezone: z.string().regex(TIMEZONE_PATTERN, 'Must be a timezone such as Europe/Madrid'),
    keyboard: z.string().regex(KEYBOARD_PATTERN, 'Must be a keyboard layout such as es'),
    locale: z.string().regex(LOCALE_PATTERN, 'Must be a locale such as es_ES.UTF-8'),
  }),
  firstBoot: z.object({
    scripts: z.array(
      z.object({
        name: z
          .string()
          .regex(SCRIPT_NAME_PATTERN, 'Use lowercase letters, digits, _ and -, up to 64 characters'),
        content: z.string(),
      }),
    ),
  }),
});

export type Blueprint = z.infer<typeof BlueprintSchema>;

export type FieldError = { path: string; message: string };

export type ParseResult = { ok: true; value: Blueprint } | { ok: false; errors: FieldError[] };

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, segment) => {
    if (typeof segment === 'number') return `${acc}[${segment}]`;
    const key = String(segment);
    return acc === '' ? key : `${acc}.${key}`;
  }, '');
}

export function parseBlueprint(input: unknown): ParseResult {
  const result = BlueprintSchema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => ({ path: formatPath(issue.path), message: issue.message })),
  };
}

export function defaultBlueprint(): Blueprint {
  return {
    version: BLUEPRINT_VERSION,
    name: 'Distro Forge',
    base: { release: DEFAULT_RELEASE, arch: 'amd64', mirror: DEFAULT_MIRROR },
    desktop: { environment: 'kde', displayManager: 'sddm' },
    packages: { add: [], remove: [] },
    appearance: { theme: 'Breeze', icons: 'breeze-dark', font: 'Noto Sans', wallpaperColor: '#1e1e2e' },
    system: {
      hostname: 'forge',
      liveUser: 'user',
      timezone: 'UTC',
      keyboard: 'us',
      locale: 'en_US.UTF-8',
    },
    firstBoot: { scripts: [] },
  };
}
