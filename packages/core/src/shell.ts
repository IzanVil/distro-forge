const SAFE_WORD = /^[A-Za-z0-9_\/.:=,+@%-]+$/;

export function shellQuote(value: string): string {
  if (SAFE_WORD.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function shellScript(lines: string[]): string {
  return `${['#!/bin/sh', 'set -e', ...lines].join('\n')}\n`;
}
