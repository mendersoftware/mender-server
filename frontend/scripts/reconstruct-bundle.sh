#!/bin/sh
# Reconstructs readable sources from the production frontend bundle, the same way anyone could from the
# files served under /ui/ - without source maps and without any AI assisted renaming.
#
# 1. fails if the build output still ships source maps or references to them
# 2. unpacks every bundle/chunk into per-module files and decompiles them (JSX, ES classes, async/await,
#    optional chaining, ...) using wakaru (https://github.com/pionxzh/wakaru)
# 3. prints a short summary of what could be recovered
#
# usage: reconstruct-bundle.sh <build output dir> <output dir>
set -eu

DIST_DIR=${1:?usage: $0 <build output dir> <output dir>}
OUT_DIR=${2:?usage: $0 <build output dir> <output dir>}
WAKARU_VERSION=${WAKARU_VERSION:-1.18.0}

# vs/ is the prebuilt monaco-editor copied verbatim from node_modules, it is not part of our build
leaked_maps=$(find "$DIST_DIR" -path "$DIST_DIR/vs" -prune -o -type f -name '*.map' -print)
leaked_refs=$(grep -rl --exclude-dir=vs --include='*.js' --include='*.css' 'sourceMappingURL=' "$DIST_DIR" || true)
if [ -n "$leaked_maps$leaked_refs" ]; then
  echo "error: the build output exposes source maps:"
  printf '%s\n' $leaked_maps $leaked_refs
  exit 1
fi
echo "ok: no source maps or source map references in $DIST_DIR"

bundles=$(find "$DIST_DIR" -path "$DIST_DIR/vs" -prune -o -type f -name '*.js' ! -name 'env.js' -print | sort)
if [ -z "$bundles" ]; then
  echo "error: no bundles found in $DIST_DIR"
  exit 1
fi

# the official binary is linked against glibc, so this needs a non-alpine image
# shellcheck disable=SC2086
npx --yes "@wakaru/cli@${WAKARU_VERSION}" --unpack --level aggressive --formatter --force -o "$OUT_DIR" $bundles 2>"$OUT_DIR.log" || {
  cat "$OUT_DIR.log"
  exit 1
}

modules=$(find "$OUT_DIR" -type f -name '*.js' | wc -l | tr -d " ")
lines=$(find "$OUT_DIR" -type f -name '*.js' -exec cat {} + | wc -l | tr -d " ")
jsx=$(find "$OUT_DIR" -type f -name '*.js' -exec grep -ho '<[A-Z][A-Za-z0-9_.]*' {} + | wc -l | tr -d " ")
echo "reconstructed $modules modules ($lines lines, $jsx JSX elements) into $OUT_DIR"
echo "decompiler warnings: $(grep -c '^warning' "$OUT_DIR.log" || true) (see $OUT_DIR.log)"
