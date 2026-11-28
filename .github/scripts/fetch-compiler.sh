#!/bin/sh
# fetches one archive of the mach release a SHA256SUMS belongs to and unpacks
# it into a directory, beside a `version` file naming the release. the list
# names the release and the archive's sha256, and an archive that does not
# hash to it is not unpacked.
# usage: fetch-compiler.sh <SHA256SUMS> <platform> <dir>
#   curl -fsSLO https://github.com/briar-systems/mach/releases/latest/download/SHA256SUMS
#   fetch-compiler.sh SHA256SUMS wasm32-wasi out/wasm
set -eu

sums=$1
platform=$2
dir=$3

line=$(grep -E "^[0-9a-f]{64}  mach-[0-9]+\.[0-9]+\.[0-9]+-$platform\.tar\.gz\$" "$sums")
sum=${line%% *}
archive=${line##* }
version=${archive#mach-}
version=${version%"-$platform.tar.gz"}

mkdir -p "$dir"
cd "$dir"
curl -fsSLO --retry 3 "https://github.com/briar-systems/mach/releases/download/v$version/$archive"
echo "$sum  $archive" | sha256sum -c -
tar -xzf "$archive"
printf '%s\n' "$version" > version
