#!/bin/sh
mode="${1:-ok}"

if [ ! -x auto/config ] || [ ! -f config/package-lists/demo.list.chroot ] || [ -x config/package-lists/demo.list.chroot ]; then
  echo "E: config tree missing or wrong modes" >&2
  exit 97
fi

stamp() {
  echo "[2026-11-06 22:04:42] lb $1 "
}

stamp config
stamp build
stamp bootstrap
echo "P: Begin bootstrapping system..."
stamp chroot
stamp chroot_debianchroot install
echo "P: Begin installing packages..."

case "$mode" in
  fail)
    i=1
    while [ "$i" -le 120 ]; do
      echo "line $i"
      i=$((i + 1))
    done
    sleep 0.2
    echo "E: boom" >&2
    exit 1
    ;;
  hang)
    sleep 30 &
    echo "$!" > sleep.pid
    wait
    exit 0
    ;;
  noiso)
    stamp binary
    exit 0
    ;;
esac

stamp installer
stamp binary
stamp binary_iso
echo "P: Building ISO image..." >&2
printf 'ISO' > live-image-amd64.hybrid.iso
stamp source
echo "P: Build completed successfully"
exit 0
