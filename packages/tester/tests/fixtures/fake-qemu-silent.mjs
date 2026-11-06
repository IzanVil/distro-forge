#!/usr/bin/env node
import { start } from './fake-qemu-lib.mjs';

const qemu = start();
qemu.serialWrite('[    0.000000] Linux version 6.12.0-amd64\r\n');
setTimeout(() => qemu.serialWrite('[    3.141592] stuck waiting for root device\r\n'), 200);
