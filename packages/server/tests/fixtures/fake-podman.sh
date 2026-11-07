#!/bin/sh
printf '%s\n' "$*" >> "$FAKE_PODMAN_LOG"
if [ "$1" = unshare ] && [ "${FAKE_PODMAN_FAIL:-0}" != 1 ]; then
  shift
  exec "$@"
fi
echo "Error: fake podman failure" >&2
exit 125
