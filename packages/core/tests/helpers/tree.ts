import {
  type Blueprint,
  type ConfigTree,
  defaultBlueprint,
  generateTree,
} from '../../src/index.js';

export function blueprintWith(change: (bp: Blueprint) => void = () => {}): Blueprint {
  const bp = defaultBlueprint();
  change(bp);
  return bp;
}

export function fileOf(tree: ConfigTree, path: string): string {
  const content = tree.get(path);
  if (content === undefined)
    throw new Error(`missing ${path}; tree has:\n${[...tree.keys()].join('\n')}`);
  return content;
}

export function treeOf(change: (bp: Blueprint) => void = () => {}): ConfigTree {
  return generateTree(blueprintWith(change));
}

export function packageListLines(tree: ConfigTree): string[] {
  return [...tree.entries()]
    .filter(([path]) => path.startsWith('config/package-lists/'))
    .flatMap(([, content]) => content.split('\n'))
    .filter((line) => line !== '');
}
