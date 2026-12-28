# Contributing

The organization's rules for issues, branches, commits and releases are in
[briar-systems/.github](https://github.com/briar-systems/.github/blob/main/CONTRIBUTING.md).
This file covers what is particular to machlang.org.

## Developing locally

The site is one server, built with mach and configured by `hedge.toml`, and the
same file serves production and a checkout:

```sh
mach dep pull .
mach build . -p release
out/linux-x86_64/release/bin/site hedge.toml
```

It listens on `127.0.0.1:8000` unless `LISTEN` names another address. Static
files under `public/` are served live, so an edit to one shows on the next
request. A change under `src/` needs a rebuild.

Nothing else is required. Every input production sets is optional, and the
server starts without it:

- `GITHUB_TOKEN` absent: the refreshes read github anonymously, within its
  lower rate limit. The ecosystem catalog needs github's graphql api, which
  refuses anonymous reads, so `/ecosystem/` reports the catalog unavailable.
- `ECOSYSTEM_WEBHOOK_SECRET` absent: `/hooks/ecosystem` answers 404.
- No `mach-version` or `std-version` file, which the image's build writes:
  `/healthz` reports `mach_version none` and `std_version none`.
- No llms templates: `/llms.txt` and `/llms-full.txt` answer 503.
- No docs pages: `/docs/` answers 404.

Each absence is logged once at startup.

The image generates the docs pages and the llms templates. To generate them on a
checkout as well, run this, which needs node 20+ and network access to github:

```sh
sh .github/scripts/generate.sh
```

It writes mach's guide to `out/guide`, the docs pages to `public/docs`, the
news to `public/news` with the home page's latest items, `public/sitemap.xml`,
and the llms templates to `out/llms`, where `hedge.toml` points the server.

## Deploying

Railway builds the image from `main` and deploys it on every push. The server
builds on the libraries `mach.toml` pins, as a checkout does, with the newest
mach its range takes. A library or a new major of mach reaches the server by a
pull request that changes `mach.toml`.

The playground follows releases by itself. The image takes the compiler from
mach's latest release and std from mach-std's, whatever `mach.toml` pins, and
runs the playground's tests on them. When those fail, the build fails and the
deployment that is serving stays.

A mach or mach-std release needs a deploy of its own, so each one's `cd.yml`,
once a release has published, dispatches this repository's `cd.yml`, which
asks Railway to deploy the service again from its source with the
`RAILWAY_TOKEN` repository secret. Dispatching `cd.yml` from the Actions tab
does the same by hand. The server never watches for releases itself.
`/healthz` reports the releases the playground runs as `mach_version` and
`std_version`, and the playground's status bar names the std it mounts.

## News

The news at `/news/` is built from `news/`, one markdown file per item, named
`<yyyy>-<mm>-<dd>-<slug>.md` and served at `/news/<slug>/`. Adding an item is
adding a file. The image builds its page, the lists, the feed at
`/news/feed.xml`, the home page's latest items and the sitemap from it. The home
page shows two: the newest item, and the newest article or, when that is the
newest item or there is none, the second newest item.

An item opens with its front matter, one `key: value` a line:

```
---
title: Mach 8.2.0
date: 2026-12-12
summary: One or two sentences, shown in the lists, the feed and search results.
kind: release
author: optional, the publisher when absent
tags: optional, comma, separated
updated: 2026-12-13
image: /assets/optional-share-image.png
---
```

`kind` is `release` or `article`. `date` is the day in the file's name, or a
second of that day in UTC, as `2026-12-12T05:37:05Z`, which orders the items of
one day. `updated` takes either too. The text
under it is the docs' markdown with no `#` heading, since the title comes from
the front matter. A link is a heading of the item (`#part`), a path of the site
(`/docs/types.html`) or a full address. `.github/scripts/build-news.js` refuses
anything else and names what is wrong. Run `sh .github/scripts/generate.sh`, or
`node .github/scripts/build-news.js` alone, to see an item on a checkout.
