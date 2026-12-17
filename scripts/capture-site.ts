import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const LANGUAGES = ['en', 'es'];
const STEPS = ['base', 'desktop', 'packages', 'appearance', 'system', 'scripts', 'review'];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const target = process.env.DISTRO_FORGE_SITE_DIR;
if (target === undefined || target === '') {
  fail(
    'Set DISTRO_FORGE_SITE_DIR to the folder that receives the wizard snapshots, such as distro-forge-web/src/wizard.',
  );
}
const siteDir = resolve(target);

const captured = spawnSync(
  'pnpm',
  [
    '--filter',
    '@distro-forge/web',
    'exec',
    'playwright',
    'test',
    '-c',
    'playwright.capture.config.ts',
    'site.capture',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env, DISTRO_FORGE_SITE_DIR: siteDir } },
);
if (captured.status !== 0) fail('The capture run failed.');

const css = join(siteDir, 'app.css');
if (!existsSync(css)) fail(`The capture run did not write ${css}`);
const styles = readFileSync(css, 'utf8');
if (styles.includes('@font-face')) fail(`${css} still holds @font-face rules`);
if (styles.includes(':root')) fail(`${css} still holds :root selectors`);

for (const language of LANGUAGES) {
  const file = join(siteDir, 'snapshots', `${language}.json`);
  if (!existsSync(file)) fail(`The capture run did not write ${file}`);
  const snapshot = JSON.parse(readFileSync(file, 'utf8')) as {
    locale: string;
    steps: { id: string; html: string }[];
  };
  const ids = snapshot.steps.map((step) => step.id).join(',');
  if (snapshot.locale !== language || ids !== STEPS.join(','))
    fail(`${file} holds ${snapshot.locale}: ${ids}`);
  const empty = snapshot.steps.filter((step) => step.html.length === 0).map((step) => step.id);
  if (empty.length > 0) fail(`${file} has empty steps: ${empty.join(', ')}`);
  console.log(`${file}  ${Math.round(readFileSync(file).length / 1024)} kB`);
}
console.log(`${css}  ${Math.round(styles.length / 1024)} kB`);
