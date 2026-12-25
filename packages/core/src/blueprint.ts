import { z } from 'zod';
import { DEBIAN_KEYBOARDS, DEBIAN_LOCALES, DEBIAN_TIMEZONES } from './debian-lists.js';
import {
  type FieldError,
  type FieldErrorCode,
  fieldError,
  isFieldErrorCode,
} from './field-errors.js';

export const BLUEPRINT_VERSION = 1;
export const DEFAULT_RELEASE = 'trixie';
export const DEFAULT_MIRROR = 'http://deb.debian.org/debian';

const HOSTNAME_LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
const HOSTNAME_PATTERN = new RegExp(`^(?=.{1,63}$)${HOSTNAME_LABEL}(?:\\.${HOSTNAME_LABEL})*$`);
const LIVE_USER_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
const PACKAGE_PATTERN = /^[a-z0-9][a-z0-9+.-]+$/;
const SCRIPT_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const RELEASE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const APPEARANCE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,63}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const DEBIAN_SYSTEM_NAMES = new Set([
  'root',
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
]);
const MIRROR_PATTERN = /^https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!&'()*+,;=%]+$/;

const packageName = z.string().regex(PACKAGE_PATTERN, 'packageName' satisfies FieldErrorCode);

const appearanceName = z
  .string()
  .regex(APPEARANCE_NAME_PATTERN, 'appearanceName' satisfies FieldErrorCode);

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
          message: 'packageAddedAndRemoved' satisfies FieldErrorCode,
          params: { name },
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
        message: 'displayManagerWithoutDesktop' satisfies FieldErrorCode,
      });
    }
  });

export const BlueprintSchema = z.object({
  version: z.literal(BLUEPRINT_VERSION),
  name: z
    .string()
    .trim()
    .min(1, 'nameRequired' satisfies FieldErrorCode)
    .max(64, 'nameTooLong' satisfies FieldErrorCode),
  base: z.object({
    release: z.string().regex(RELEASE_PATTERN, 'release' satisfies FieldErrorCode),
    arch: z.literal('amd64'),
    mirror: z
      .url({ protocol: /^https?$/, error: 'mirror' satisfies FieldErrorCode })
      .regex(MIRROR_PATTERN, 'mirror' satisfies FieldErrorCode),
    nonFreeFirmware: z.boolean().default(false),
  }),
  desktop: DesktopSchema,
  packages: PackagesSchema,
  appearance: z.object({
    theme: appearanceName,
    icons: appearanceName,
    font: appearanceName,
    wallpaperColor: z.string().regex(HEX_COLOR_PATTERN, 'wallpaperColor' satisfies FieldErrorCode),
  }),
  system: z.object({
    hostname: z.string().regex(HOSTNAME_PATTERN, 'hostname' satisfies FieldErrorCode),
    liveUser: z
      .string()
      .regex(LIVE_USER_PATTERN, 'liveUser' satisfies FieldErrorCode)
      .refine((user) => user !== 'root', 'liveUserRoot' satisfies FieldErrorCode)
      .superRefine((name, ctx) => {
        if (name !== 'root' && DEBIAN_SYSTEM_NAMES.has(name)) {
          ctx.addIssue({
            code: 'custom',
            message: 'liveUserSystem' satisfies FieldErrorCode,
            params: { name },
          });
        }
      }),
    timezone: z
      .string()
      .refine((value) => DEBIAN_TIMEZONES.has(value), 'timezone' satisfies FieldErrorCode),
    keyboard: z
      .string()
      .refine((value) => DEBIAN_KEYBOARDS.has(value), 'keyboard' satisfies FieldErrorCode),
    locale: z
      .string()
      .refine((value) => DEBIAN_LOCALES.has(value), 'locale' satisfies FieldErrorCode),
  }),
  firstBoot: z.object({
    scripts: z.array(
      z.object({
        name: z.string().regex(SCRIPT_NAME_PATTERN, 'scriptName' satisfies FieldErrorCode),
        content: z.string().max(100_000, 'scriptTooLong' satisfies FieldErrorCode),
      }),
    ),
  }),
});

export type Blueprint = z.infer<typeof BlueprintSchema>;

export type ParseResult = { ok: true; value: Blueprint } | { ok: false; errors: FieldError[] };

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, segment) => {
    if (typeof segment === 'number') return `${acc}[${segment}]`;
    const key = String(segment);
    return acc === '' ? key : `${acc}.${key}`;
  }, '');
}

function stringParams(issue: z.core.$ZodIssue): Record<string, string> {
  if (issue.code !== 'custom' || issue.params === undefined) return {};
  return Object.fromEntries(
    Object.entries(issue.params).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function toFieldError(issue: z.core.$ZodIssue): FieldError {
  const path = formatPath(issue.path);
  if (!isFieldErrorCode(issue.message)) return { path, code: 'invalid', message: issue.message };
  return fieldError(path, issue.message, stringParams(issue));
}

export function parseBlueprint(input: unknown): ParseResult {
  const result = BlueprintSchema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    errors: result.error.issues.map(toFieldError),
  };
}

export function defaultBlueprint(): Blueprint {
  return {
    version: BLUEPRINT_VERSION,
    name: 'Distro Forge',
    base: {
      release: DEFAULT_RELEASE,
      arch: 'amd64',
      mirror: DEFAULT_MIRROR,
      nonFreeFirmware: true,
    },
    desktop: { environment: 'kde', displayManager: 'sddm' },
    packages: { add: [], remove: [] },
    appearance: {
      theme: 'Breeze',
      icons: 'breeze-dark',
      font: 'Noto Sans',
      wallpaperColor: '#1e1e2e',
    },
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
