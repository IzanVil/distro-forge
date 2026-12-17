import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RELEASE = 'trixie';
const target = fileURLToPath(new URL('../packages/core/src/debian-lists.ts', import.meta.url));

const collect = [
  'set -e',
  'apt-get update >/dev/null',
  'DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tzdata xkb-data locales >/dev/null',
  'echo "@versions"',
  "dpkg-query -W -f '${Package} ${Version}\\n' locales tzdata xkb-data",
  'echo "@timezones"',
  'cd /usr/share/zoneinfo',
  'find . \\( -type f -o -type l \\) | sed s,^./,, | grep -v "^posix/\\|^right/" | grep -vx "Factory\\|localtime\\|posixrules" | while read f; do if [ "$(head -c4 "$f")" = TZif ]; then echo "$f"; fi; done',
  'echo "@keyboards"',
  'awk "/^! layout/{f=1;next} /^!/{f=0} f{print \\$1}" /usr/share/X11/xkb/rules/base.lst',
  'echo "@locales"',
  'awk "{ n = index(\\$1, \\".\\"); if (n == 0 || substr(\\$1, n + 1) == \\$2) print \\$1 }" /usr/share/i18n/SUPPORTED',
].join('\n');

const run = spawnSync(
  'podman',
  ['run', '--rm', `docker.io/library/debian:${RELEASE}`, 'sh', '-c', collect],
  { encoding: 'utf8' },
);
if (run.status !== 0) throw new Error(`podman exited ${run.status}: ${run.stderr}`);

const sections = new Map<string, string[]>();
let current: string[] = [];
for (const line of run.stdout.split('\n')) {
  if (line === '') continue;
  if (line.startsWith('@')) {
    current = [];
    sections.set(line.slice(1), current);
  } else {
    current.push(line);
  }
}

const section = (name: string): string[] => {
  const values = sections.get(name);
  if (values === undefined || values.length === 0) throw new Error(`no ${name} in the output`);
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
};

const set = (name: string, values: string[]): string =>
  `export const ${name}: ReadonlySet<string> = new Set([\n${values.map((value) => `  ${JSON.stringify(value)},`).join('\n')}\n]);\n`;

const versions = section('versions').join(', ');
writeFileSync(
  target,
  [
    `export const DEBIAN_LISTS_SOURCE = ${JSON.stringify(`Debian ${RELEASE}: ${versions}`)};\n`,
    set('DEBIAN_TIMEZONES', section('timezones')),
    set('DEBIAN_KEYBOARDS', section('keyboards')),
    set('DEBIAN_LOCALES', section('locales')),
  ].join('\n'),
);
console.log(`wrote ${target} from Debian ${RELEASE} (${versions})`);
