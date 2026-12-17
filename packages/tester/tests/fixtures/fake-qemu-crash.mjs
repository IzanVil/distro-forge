#!/usr/bin/env node
process.stderr.write(
  "qemu-system-x86_64: -cdrom /nope.iso: Could not open '/nope.iso': No such file or directory\n",
);
process.exit(1);
