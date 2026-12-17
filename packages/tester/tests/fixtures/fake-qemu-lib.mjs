import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

function valueAfter(argv, flag) {
  const index = argv.indexOf(flag);
  return index === -1 ? undefined : argv[index + 1];
}

export function start() {
  const argv = process.argv.slice(2);
  const serial = (valueAfter(argv, '-serial') ?? '').replace(/^file:/, '');
  const qmp = (valueAfter(argv, '-qmp') ?? '').replace(/^unix:/, '').split(',')[0];
  const dir = dirname(serial);
  writeFileSync(join(dir, 'args.json'), JSON.stringify(argv));
  writeFileSync(join(dir, 'qemu.pid'), String(process.pid));
  writeFileSync(serial, '');
  if (qmp) {
    createServer((socket) => {
      socket.write(`${JSON.stringify({ QMP: { version: {}, capabilities: [] } })}\n`);
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString();
        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
          const message = JSON.parse(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          if (message.execute === 'screendump') writeFileSync(message.arguments.filename, PNG);
          socket.write(`${JSON.stringify({ return: {} })}\n`);
          newline = buffer.indexOf('\n');
        }
      });
    }).listen(qmp);
  }
  setInterval(() => {}, 1000);
  return { serialWrite: (text) => appendFileSync(serial, text) };
}
