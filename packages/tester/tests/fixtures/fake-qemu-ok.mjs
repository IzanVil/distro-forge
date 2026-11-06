#!/usr/bin/env node
import { start } from './fake-qemu-lib.mjs';

const qemu = start();
qemu.serialWrite('[    0.000000] Linux version 6.12.0-amd64\r\n');
setTimeout(() => qemu.serialWrite('Welcome to Debian\r\nDISTRO-FORGE-'), 300);
setTimeout(() => qemu.serialWrite('BOOT-OK\r\n'), 450);
