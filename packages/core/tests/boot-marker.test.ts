import { describe, expect, it } from 'vitest';
import { BOOT_MARKER } from '../src/index.js';
import { optionValue, runWithFakeCommands } from './helpers/shell.js';
import { fileOf, treeOf } from './helpers/tree.js';

const MARKER_UNIT = 'config/includes.chroot/etc/systemd/system/distro-forge-boot-marker.service';
const SERVICES_HOOK = 'config/hooks/live/9100-enable-services.chroot';

describe('boot marker', () => {
  it('is the string the boot tester waits for', () => {
    expect(BOOT_MARKER).toBe('DISTRO-FORGE-BOOT-OK');
  });

  it.each(['kde', 'none'] as const)(
    'writes the marker to the serial port once boot finishes (%s)',
    (environment) => {
      const tree = treeOf((bp) => {
        bp.desktop = { environment, displayManager: environment === 'none' ? 'none' : 'sddm' };
      });
      const unit = fileOf(tree, MARKER_UNIT);
      expect(unit).toMatch(/^After=multi-user\.target$/m);
      expect(unit).toMatch(/^WantedBy=multi-user\.target$/m);
      expect(unit).toMatch(
        /^ExecStart=.*\/bin\/sh -c 'echo DISTRO-FORGE-BOOT-OK > \/dev\/ttyS0'$/m,
      );
      const run = runWithFakeCommands(fileOf(tree, SERVICES_HOOK), ['systemctl']);
      expect(run.calls).toEqual([
        { command: 'systemctl', args: ['enable', 'distro-forge-boot-marker.service'] },
      ]);
    },
  );

  it('ignores a failed write, so a machine without a serial port does not boot with a failed unit', () => {
    expect(fileOf(treeOf(), MARKER_UNIT)).toMatch(/^ExecStart=-\/bin\/sh /m);
  });

  it('enables the serial console in bootappend-live', () => {
    const run = runWithFakeCommands(fileOf(treeOf(), 'auto/config'), ['lb']);
    const params = (optionValue(run.calls[0]?.args ?? [], '--bootappend-live') ?? '').split(' ');
    expect(params.some((param) => /^console=ttyS0(,|$)/.test(param))).toBe(true);
  });
});
