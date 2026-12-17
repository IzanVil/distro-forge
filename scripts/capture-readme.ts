import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const mediaDir = resolve(process.env.DISTRO_FORGE_MEDIA_DIR ?? join(root, 'docs', 'media'));
const LANGUAGES = ['en', 'es'];
const SCREENSHOTS = [
  '1-doctor',
  '2-base',
  '3-desktop',
  '4-packages',
  '5-appearance',
  '6-system',
  '7-scripts',
  '8-review',
  '9-progress',
  '10-done',
];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
  fail('ffmpeg is needed to turn the recording into a GIF: sudo dnf install ffmpeg-free');
}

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
    'readme.capture',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env, DISTRO_FORGE_MEDIA_DIR: mediaDir } },
);
if (captured.status !== 0) fail('The capture run failed.');

for (const language of LANGUAGES) {
  const video = join(mediaDir, language, 'flow.webm');
  const gif = join(mediaDir, language, 'flow.gif');
  if (!existsSync(video)) fail(`The capture run did not record ${video}`);
  const converted = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      video,
      '-vf',
      'fps=6,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
      gif,
    ],
    { stdio: 'inherit' },
  );
  if (converted.status !== 0) fail(`ffmpeg could not turn ${video} into a GIF`);
  rmSync(video);
}

const expected = LANGUAGES.flatMap((language) => [
  ...SCREENSHOTS.map((name) => join(mediaDir, language, `${name}.png`)),
  join(mediaDir, language, 'flow.gif'),
]);
const missing = expected.filter((file) => !existsSync(file) || statSync(file).size === 0);
if (missing.length > 0)
  fail(`Missing or empty: ${missing.map((file) => relative(root, file)).join(', ')}`);
for (const file of expected)
  console.log(`${relative(root, file)}  ${Math.round(statSync(file).size / 1024)} kB`);
