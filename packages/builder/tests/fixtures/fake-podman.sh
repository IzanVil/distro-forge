#!/bin/sh
printf '%s\037' "$@" >> "$FAKE_PODMAN_LOG"
printf '\036' >> "$FAKE_PODMAN_LOG"
built="$FAKE_PODMAN_LOG.built"

case "$1" in
  image)
    if [ -e "$built" ]; then
      printf '[{"Id":"%s","Created":"%s"}]\n' "fresh0000000000000000000000000000000000000000000000000000000000" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      exit 0
    fi
    [ "${FAKE_PODMAN_IMAGE_MISSING:-0}" = "1" ] && exit 125
    printf '[{"Id":"%s","Created":"%s"}]\n' "${FAKE_PODMAN_IMAGE_ID:-old00000000000000000000000000000000000000000000000000000000000}" "${FAKE_PODMAN_IMAGE_CREATED:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
    exit 0
    ;;
  images)
    for id in ${FAKE_PODMAN_IMAGES:-}; do echo "$id"; done
    exit 0
    ;;
  build)
    echo "STEP 1/2: FROM docker.io/library/debian:trixie"
    [ "${FAKE_PODMAN_BUILD_EXIT:-0}" = "0" ] || exit "$FAKE_PODMAN_BUILD_EXIT"
    : > "$built"
    exit 0
    ;;
  rm|rmi)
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
