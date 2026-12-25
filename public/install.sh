#!/bin/sh
url="https://raw.githubusercontent.com/briar-systems/mach/main/dist/install.sh"
script=$(curl -fsSL --retry 5 "$url") || { echo "error: failed to fetch mach installer from $url" >&2; exit 1; }
printf '%s\n' "$script" | sh -s -- "$@"
