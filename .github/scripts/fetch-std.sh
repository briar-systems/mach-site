#!/bin/sh
# fetches the source of the mach-std release a SHA256SUMS belongs to into a
# directory, beside a `version` file naming the release. the release's archives
# hold the built library alone, so the source is its tag, which never moves.
# usage: fetch-std.sh <SHA256SUMS> <dir>
#   curl -fsSLO https://github.com/briar-systems/mach-std/releases/latest/download/SHA256SUMS
#   fetch-std.sh SHA256SUMS out/std
set -eu

sums=$1
dir=$2

version=$(sed -n 's/^[0-9a-f]\{64\}  std-\([0-9]*\.[0-9]*\.[0-9]*\)-.*/\1/p' "$sums" | sort -u)
case "$version" in
    '' | *[!0-9.]*) echo "$sums names no one mach-std release" >&2; exit 1 ;;
esac

git -c advice.detachedHead=false clone -q --depth 1 --branch "v$version" https://github.com/briar-systems/mach-std "$dir"
printf '%s\n' "$version" > "$dir/version"
