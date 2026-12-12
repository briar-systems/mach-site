# the machlang.org server image
#
# the site runs on mach's latest release, and nothing here names it: the
# release's SHA256SUMS gives its version and checks its archives, so a build
# after a release takes the new one. the build is the gate on it. a compiler
# that fails the server's tests or the playground's fails the build, and the
# deployment that is serving stays.
#
# build: installs the latest mach release and fetches the same release built
# for wasi, realizes the dependencies mach.toml pins with std moved to its
# latest release, builds the server in release and runs its tests. generate: fetches mach's guide for every release
# that has one and builds the docs pages from them, builds the news pages, the
# home page's latest items and the sitemap, builds the site's half of
# llms.txt and llms-full.txt from the newest, which the server completes with
# mach's latest release, packs the libraries the playground's compiler builds
# against and runs the playground's tests on that compiler. static: public/
# with what was generated and the playground's compiler, precompressed. the
# final image holds the server, its configuration, public/, the llms
# templates, the mach and std releases it was built on and the CA bundle, and
# nothing else.

FROM debian:bookworm-slim AS build
RUN apt-get update \
    && apt-get install -y --no-install-recommends brotli ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/*
# fetched as a build input, so this layer is never reused across a release
ADD https://github.com/briar-systems/mach/releases/latest/download/SHA256SUMS /opt/SHA256SUMS
COPY .github/scripts/fetch-compiler.sh /opt/fetch-compiler.sh
RUN set -eu; \
    sh /opt/fetch-compiler.sh /opt/SHA256SUMS x86_64-linux /opt/mach; \
    sh /opt/fetch-compiler.sh /opt/SHA256SUMS wasm32-wasi /opt/wasm; \
    cmp /opt/mach/version /opt/wasm/version; \
    install -m 0755 /opt/mach/mach /usr/local/bin/mach; \
    mach info
WORKDIR /src
COPY mach.toml ./
# std is the newest mach-std release, named by its SHA256SUMS the way mach's
# is, in place of the committed pin, which only a checkout builds against. a
# release the site does not build on fails this build, and the deployment that
# is serving stays
ADD https://github.com/briar-systems/mach-std/releases/latest/download/SHA256SUMS /opt/std-SHA256SUMS
RUN set -eu; \
    std=$(sed -n 's/^[0-9a-f]*  std-\([0-9]*\.[0-9]*\.[0-9]*\)-.*/\1/p' /opt/std-SHA256SUMS | sort -u); \
    [ "$(printf '%s\n' "$std" | wc -l)" = 1 ] && [ -n "$std" ] || { echo "mach-std's latest SHA256SUMS names no one release" >&2; exit 1; }; \
    mach project set . "dep.std.ref=tag/v$std"; \
    mach dep pull . && mach dep update . std && mach dep verify .; \
    mach project get dep/std project.version > /opt/std-version; \
    test "$(cat /opt/std-version)" = "$std"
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
COPY --from=build /src/dep/std dep/std
COPY --from=build /src/dep/shader dep/shader
RUN node .github/scripts/fetch-guide.js /guide --refs /refs ${GUIDE} \
    && node .github/scripts/build-docs.js /guide public/docs \
    && node .github/scripts/build-news.js news public \
    && node .github/scripts/build-sitemap.js public src/web \
    && node .github/scripts/build-llms.js /out /guide
# the playground as the image serves it, and its tests on that compiler
COPY --from=build /opt/wasm/mach.wasm public/playground/mach.wasm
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
# the mach and std releases the image was built on, which /healthz reports
COPY --from=build /opt/mach/version ./mach-version
COPY --from=build /opt/std-version ./std-version
USER 65534:65534
ENV LISTEN=0.0.0.0:8080
EXPOSE 8080
STOPSIGNAL SIGTERM
# the configuration is the one argument, so a run can name another
ENTRYPOINT ["/srv/site/site"]
CMD ["/srv/site/hedge.toml"]
