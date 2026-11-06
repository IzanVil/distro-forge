#!/usr/bin/env bash
set -u

root="$(cd "$(dirname "$0")/.." && pwd)"
hook="$root/.githooks/commit-msg"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failures=0

expect() {
  local want="$1" name="$2" body="$3"
  printf '%s\n' "$body" > "$tmp/msg"
  "$hook" "$tmp/msg" > /dev/null 2>&1
  local code=$?
  if [ "$want" = "reject" ] && [ "$code" -ne 0 ] && [ "$code" -ne 126 ] && [ "$code" -ne 127 ]; then
    echo "ok   $name"
  elif [ "$want" = "accept" ] && [ "$code" -eq 0 ]; then
    echo "ok   $name"
  else
    echo "FAIL $name (want $want, exit $code)"
    failures=$((failures + 1))
  fi
}

if [ ! -x "$hook" ]; then
  echo "FAIL hook missing or not executable: $hook"
  exit 1
fi

expect reject "claude co-author" $'feat: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>'
expect reject "lowercase anthropic co-author" $'feat: x\n\nco-authored-by: Bot <bot@ANTHROPIC.com>'
expect reject "claude model name co-author" $'feat: x\n\nCo-Authored-By: claude opus <x@example.com>'
expect accept "plain message" $'chore: scaffold monorepo\n\nBody text.'
expect accept "human co-author" $'feat: x\n\nCo-Authored-By: Ana Perez <ana@example.com>'
expect accept "claude mentioned outside trailer" $'docs: explain claude settings'

if [ "$failures" -ne 0 ]; then
  echo "FAIL $failures case(s)"
  exit 1
fi
echo "PASS all cases"
