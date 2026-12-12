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
- `RAILWAY_REDEPLOY_TOKEN`, `RAILWAY_SERVICE_ID` and `RAILWAY_ENVIRONMENT_ID`
  absent, or no `built.json`: no rebuild is ever asked for.
- No llms templates: `/llms.txt` and `/llms-full.txt` answer 503.
- No docs pages: `/docs/` answers 404.

Each absence is logged once at startup.

The image generates the docs pages and the llms templates. To generate them on a
checkout as well, run this, which needs node 20+ and network access to github:

```sh
sh .github/scripts/generate.sh
```

It writes mach's guide to `out/guide`, the docs pages to `public/docs`, and the
llms templates to `out/llms`, where `hedge.toml` points the server.
