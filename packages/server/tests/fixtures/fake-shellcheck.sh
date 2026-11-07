#!/bin/sh
log="${FAKE_SHELLCHECK_LOG:-/dev/null}"
printf 'ARGS %s\n' "$*" >> "$log"
input=$(tee -a "$log")
case "$input" in
  *CRASH*)
    echo "shellcheck: internal error" >&2
    exit 2
    ;;
  *python*)
    cat <<'JSON'
{"comments":[{"file":"-","line":1,"endLine":1,"column":1,"endColumn":1,"level":"error","code":1071,"message":"ShellCheck only supports sh/bash/dash/ksh/'busybox sh' scripts. Sorry!","fix":null}]}
JSON
    exit 1
    ;;
  *BROKEN*)
    cat <<'JSON'
{"comments":[{"file":"-","line":3,"endLine":3,"column":8,"endColumn":8,"level":"error","code":1073,"message":"Couldn't parse this double quoted string.","fix":null},{"file":"-","line":4,"endLine":4,"column":1,"endColumn":1,"level":"error","code":1072,"message":"Expected end of double quoted string.","fix":null}]}
JSON
    exit 1
    ;;
  *WARNING*)
    cat <<'JSON'
{"comments":[{"file":"-","line":2,"endLine":2,"column":6,"endColumn":10,"level":"warning","code":2154,"message":"foo is referenced but not assigned.","fix":null}]}
JSON
    exit 1
    ;;
esac
echo '{"comments":[]}'
