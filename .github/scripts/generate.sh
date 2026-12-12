#!/bin/sh
# builds what the image generates, for a checkout: mach's guide for every
# release into out/guide, the docs pages from it into public/docs, where the
# server serves them live, and the llms templates into out/llms, where
# hedge.toml points the server. needs node 20+ and network access to github.
#
# usage: sh .github/scripts/generate.sh
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
node "$root/.github/scripts/fetch-guide.js" "$root/out/guide"
node "$root/.github/scripts/build-docs.js" "$root/out/guide" "$root/public/docs"
node "$root/.github/scripts/build-llms.js" "$root/out/llms" "$root/out/guide"
