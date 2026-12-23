import { describe, expect, it } from 'vitest';
import { nameSlug } from '../src/index.js';

describe('nameSlug', () => {
  it.each([
    ['Forge Lab', 'forge-lab'],
    [' --Hello_World!-- ', 'hello-world'],
    ['KDE 6 Plasma', 'kde-6-plasma'],
    ['日本語 🚀', ''],
    ['', ''],
  ])('turns %j into %j', (name, slug) => {
    expect(nameSlug(name)).toBe(slug);
  });
});
