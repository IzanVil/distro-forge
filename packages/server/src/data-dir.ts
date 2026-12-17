import { homedir } from 'node:os';
import { join } from 'node:path';

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.DISTRO_FORGE_DATA;
  return configured === undefined || configured === ''
    ? join(homedir(), '.local', 'share', 'distro-forge')
    : configured;
}
