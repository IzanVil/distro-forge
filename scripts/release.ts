import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const VERSION = /^\d+\.\d+\.\d+$/;
const MANIFESTS = [
  'package.json',
  'packages/core/package.json',
  'packages/builder/package.json',
  'packages/tester/package.json',
  'packages/server/package.json',
  'packages/web/package.json',
];

const version = process.argv[2];
if (version === undefined || !VERSION.test(version)) {
  console.error('usage: node scripts/release.ts <version>');
  process.exit(1);
}

const root = resolve(import.meta.dirname, '..');

for (const file of MANIFESTS) {
  const path = join(root, file);
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.version = version;
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

const now = new Date();
const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
  .map((part) => String(part).padStart(2, '0'))
  .join('-');

const changelogPath = join(root, 'CHANGELOG.md');
const changelog = readFileSync(changelogPath, 'utf8');
if (!changelog.includes('## Unreleased')) {
  console.error('CHANGELOG.md has no "## Unreleased" section');
  process.exit(1);
}
writeFileSync(
  changelogPath,
  changelog
    .replace('## Unreleased', `## ${version} — ${date}`)
    .replace('# Changelog\n\n', '# Changelog\n\n## Unreleased\n\n'),
);

console.log(`bumped ${MANIFESTS.length} package.json files to ${version}`);
console.log(`CHANGELOG.md: "## Unreleased" is now "## ${version} — ${date}"`);
console.log('next: review the diff, commit, tag and push, then create the GitHub release');
