import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const source = (pkg: string) => fileURLToPath(new URL(`../${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@distro-forge/core': source('core'),
      '@distro-forge/builder': source('builder'),
      '@distro-forge/tester': source('tester'),
    },
  },
  test: {
    testTimeout: 15000,
  },
});
