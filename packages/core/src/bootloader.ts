import type { Blueprint } from './blueprint.js';
import type { ConfigTree } from './tree.js';

export const BOOT_MENU_TIMEOUT_SECONDS = 5;

function isolinuxConfig(bp: Blueprint): string {
  return [
    'include menu.cfg',
    'ui vesamenu.c32',
    `default live-${bp.base.arch}`,
    'prompt 0',
    `timeout ${BOOT_MENU_TIMEOUT_SECONDS * 10}`,
    '',
  ].join('\n');
}

function grubConfig(): string {
  return [
    'set default=0',
    `set timeout=${BOOT_MENU_TIMEOUT_SECONDS}`,
    'set timeout_style=menu',
    '',
    'if [ x$feature_default_font_path = xy ] ; then',
    '    font=unicode',
    'else',
    '    font=$prefix/unicode.pf2',
    'fi',
    '',
    'if loadfont $font ; then',
    '    set gfxmode=800x600',
    '    set gfxpayload=keep',
    '    insmod efi_gop',
    '    insmod efi_uga',
    '    insmod video_bochs',
    '    insmod video_cirrus',
    'else',
    '    set gfxmode=auto',
    '    insmod all_video',
    'fi',
    '',
    'insmod gfxterm',
    'insmod png',
    '',
    'source /boot/grub/theme.cfg',
    '',
    'terminal_output gfxterm',
    '',
    'insmod play',
    'play 960 440 1 0 4 440 1',
    '',
  ].join('\n');
}

export function addBootloaders(tree: ConfigTree, bp: Blueprint): void {
  tree.set('config/bootloaders/isolinux/isolinux.cfg', isolinuxConfig(bp));
  tree.set('config/bootloaders/grub-pc/config.cfg', grubConfig());
}
