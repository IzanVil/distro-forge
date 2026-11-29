#!/bin/sh
printf '%s\037' "$@" >> "$FAKE_PODMAN_LOG"
printf '\036' >> "$FAKE_PODMAN_LOG"

case "$1" in
  image)
    [ "${FAKE_PODMAN_IMAGE_MISSING:-0}" = "1" ] && exit 1
    exit 0
    ;;
  build)
    echo "STEP 1/2: FROM docker.io/library/debian:trixie"
    exit 0
    ;;
  rm)
    exit 0
    ;;
  run)
    workdir=""
    for arg in "$@"; do
      case "$arg" in
        *:/build:Z) workdir="${arg%:/build:Z}" ;;
      esac
    done
    cd "$workdir" || exit 2
    if [ -n "${FAKE_PODMAN_STDIN:-}" ]; then
      if [ -p /dev/stdin ] || [ -S /dev/stdin ]; then echo stream; else echo other; fi > "$FAKE_PODMAN_STDIN"
    fi
    echo "[2026-11-06 22:04:42] lb bootstrap "
    echo "[2026-11-06 22:07:20] lb chroot "
    if [ "${FAKE_PODMAN_MODE:-ok}" = "hang" ]; then
      sleep 30 &
      wait
      exit 0
    fi
    echo "[2026-11-06 22:09:38] lb binary "
    printf 'ISO' > live-image-amd64.hybrid.iso
    exit 0
    ;;
esac
exit 3
