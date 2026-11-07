#!/bin/sh
printf '%s\n' "$*" >> "$FAKE_PODMAN_LOG"
if [ "${FAKE_PODMAN_FAIL:-0}" = 1 ]; then
  echo "Error: fake podman failure" >&2
  exit 125
fi
case "$1" in
  unshare)
    shift
    exec "$@"
    ;;
  ps)
    printf '%s' "${FAKE_PODMAN_PS:-}"
    exit 0
    ;;
  rm)
    exit 0
    ;;
esac
echo "Error: fake podman failure" >&2
exit 125
