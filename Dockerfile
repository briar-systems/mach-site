# the machlang.org server image
#
# the server builds from what mach.toml pins, as a checkout does, and moves to
# a newer library by a change to it. the playground, the docs and the llms
# files follow the latest releases of mach and mach-std by themselves, and
# nothing here names those: each release's SHA256SUMS does, so a build after a
# release takes the new one.
#
# playground: fetches mach's latest release built for wasi, and the source of
# mach-std's. build: installs mach, realizes the dependencies mach.toml pins,
# builds the server in release and runs its tests. generate: fetches mach's
# guide for every release that has one and builds the docs pages from them,
# builds the news pages, the home page's latest items and the sitemap, builds
# the site's half of llms.txt and llms-full.txt from the newest, which the
# server completes with mach's latest release, packs the libraries the
# playground's compiler builds against and runs the playground's tests on that
# compiler. static: public/ with what was generated and the playground's
# compiler, precompressed. the final image holds the server, its configuration,
# public/, the llms templates, the mach and std releases the playground runs
# and the CA bundle, and nothing else.
#
# the server's tests and the playground's are the gate: either failing fails
# the build, and the deployment that is serving stays.

FROM debian:bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends brotli ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/*

FROM base AS playground
# fetched as build inputs, so these layers are never reused across a release
ADD https://github.com/briar-systems/mach/releases/latest/download/SHA256SUMS /opt/SHA256SUMS
ADD https://github.com/briar-systems/mach-std/releases/latest/download/SHA256SUMS /opt/std-SHA256SUMS
COPY .github/scripts/fetch-compiler.sh .github/scripts/fetch-std.sh /opt/
RUN sh /opt/fetch-compiler.sh /opt/SHA256SUMS wasm32-wasi /opt/wasm \
    && sh /opt/fetch-std.sh /opt/std-SHA256SUMS /opt/std

FROM base AS build
WORKDIR /src
COPY mach.toml ./
COPY --from=playground /opt/wasm/version /opt/latest
# the newest mach that mach.toml's range takes: the latest release, or the
# installer's search of the older ones once the latest is a major past the range
RUN set -eu; \
    range=$(sed -n 's/^mach *= *"\(.*\)"$/\1/p' mach.toml); \
    version=$(cat /opt/latest); \
    [ "^${version%%.*}" = "$range" ] || version=$range; \
    curl -fsSL --retry 3 -o /opt/install.sh https://raw.githubusercontent.com/briar-systems/mach/main/dist/install.sh; \
    MACH_VERSION="$version" MACH_INSTALL_DIR=/usr/local/bin sh /opt/install.sh; \
    mach info
RUN mach dep pull . && mach dep verify .
COPY src src
RUN mach build . --profile release && mach test . --timeout 5m
COPY hedge.toml ./

FROM node:22-bookworm-slim AS generate
# a branch to read as a release in place of the tags, as feat/1=7.4.0, to
# build the site around a guide before its release
ARG GUIDE=
WORKDIR /site
# mach's refs name the releases to document. fetched as a build input, so a
# build after a new tag fetches the guides again and never reuses this layer
ADD https://github.com/briar-systems/mach.git/info/refs?service=git-upload-pack /refs
COPY .github/scripts/fetch-guide.js .github/scripts/markdown.js .github/scripts/build-docs.js .github/scripts/build-news.js .github/scripts/build-sitemap.js .github/scripts/build-llms.js .github/scripts/build-playground-libs.js .github/scripts/
COPY public public
COPY news news
# the pages the server renders, which the sitemap lists by their canonical addresses
COPY src/web/*.html src/web/
COPY --from=playground /opt/std dep/std
COPY --from=build /src/dep/shader dep/shader
RUN node .github/scripts/fetch-guide.js /guide --refs /refs ${GUIDE} \
    && node .github/scripts/build-docs.js /guide public/docs \
    && node .github/scripts/build-news.js news public \
    && node .github/scripts/build-sitemap.js public src/web \
    && node .github/scripts/build-llms.js /out /guide
# the playground as the image serves it, and its tests on that compiler
COPY --from=playground /opt/wasm/mach.wasm public/playground/mach.wasm
COPY test/playground.test.js test/playground.test.js
RUN node .github/scripts/build-playground-libs.js public/playground/libs.json \
    && node --test test/playground.test.js

# public/ as generate leaves it: the docs, the news, the home page's latest
# items, the sitemap, and the playground's compiler, the release itself built
# for wasi, with its libraries
FROM build AS static
COPY --from=generate /site/public public
RUN find public -type f \( -name '*.html' -o -name '*.css' -o -name '*.js' \
        -o -name '*.svg' -o -name '*.txt' -o -name '*.json' -o -name '*.xml' -o -name '*.mach' \
        -o -name '*.sh' -o -name '*.ps1' -o -name '*.wasm' \) \
        -exec gzip -9 -k -n {} \; -exec brotli -q 11 -k {} \;

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
WORKDIR /srv/site
COPY --from=build /src/out/linux-x86_64/release/bin/site ./site
COPY --from=build /src/hedge.toml ./hedge.toml
COPY --from=static /src/public ./public
COPY --from=generate /out/ ./out/llms/
# the mach and std releases the playground runs, which /healthz reports
COPY --from=playground /opt/wasm/version ./mach-version
COPY --from=playground /opt/std/version ./std-version
USER 65534:65534
ENV LISTEN=0.0.0.0:8080
EXPOSE 8080
STOPSIGNAL SIGTERM
# the configuration is the one argument, so a run can name another
ENTRYPOINT ["/srv/site/site"]
CMD ["/srv/site/hedge.toml"]
