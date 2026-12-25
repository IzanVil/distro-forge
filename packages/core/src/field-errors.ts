export const FIELD_ERROR_MESSAGES = {
  invalid: 'This value is not valid',
  nameRequired: 'Name is required',
  nameTooLong: 'Name must be at most 64 characters',
  release: 'Must be a Debian release name such as "trixie"',
  mirror: 'Must be an http or https URL',
  displayManagerWithoutDesktop: 'Without a desktop environment the display manager must be "none"',
  packageName: 'Must be a valid Debian package name (lowercase letters, digits, + - .)',
  packageAddedAndRemoved: 'Package "{{name}}" cannot be both added and removed',
  packageUnknown: 'Package "{{name}}" does not exist in Debian {{release}} ({{areas}})',
  packageVirtual:
    'Package "{{name}}" is virtual, provided by {{providers}}; use one of those packages instead',
  packageEssential: 'Package "{{name}}" is essential to Debian and cannot be removed',
  appearanceName: 'Use letters, digits, spaces and . _ + - (up to 64 characters)',
  wallpaperColor: 'Must be a hex colour such as #1e1e2e',
  hostname: 'Use lowercase letters, digits and hyphens, dot-separated, up to 63 characters',
  liveUser: 'Use lowercase letters, digits, _ and -, starting with a letter (up to 32)',
  liveUserRoot: 'The live user cannot be root',
  liveUserSystem: 'Debian already has a system account or group called "{{name}}"',
  timezone: 'Must be a timezone such as Europe/Madrid',
  keyboard: 'Must be a keyboard layout such as es',
  locale: 'Must be a locale such as es_ES.UTF-8',
  scriptName: 'Use lowercase letters, digits, _ and -, up to 64 characters',
  scriptTooLong: 'A first-boot script can have at most 100,000 characters',
  scriptCheck: 'Line {{line}}: {{message}} (SC{{check}})',
} as const;

export type FieldErrorCode = keyof typeof FIELD_ERROR_MESSAGES;

export type FieldError = {
  path: string;
  code: FieldErrorCode;
  message: string;
  params?: Record<string, string>;
};

export function isFieldErrorCode(value: unknown): value is FieldErrorCode {
  return typeof value === 'string' && Object.hasOwn(FIELD_ERROR_MESSAGES, value);
}

export function fieldError(
  path: string,
  code: FieldErrorCode,
  params: Record<string, string> = {},
): FieldError {
  const message = FIELD_ERROR_MESSAGES[code].replace(
    /\{\{(\w+)\}\}/g,
    (_, key: string) => params[key] ?? '',
  );
  return Object.keys(params).length === 0
    ? { path, code, message }
    : { path, code, message, params };
}
