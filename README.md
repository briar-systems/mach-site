# mach-site

The source of [machlang.org](https://machlang.org/), the home of the
[Mach](https://github.com/briar-systems/mach) programming language: the landing
page, the docs, the news, the ecosystem catalog, the performance page and the
playground.

It is one server, written in Mach on
[hedge](https://github.com/briar-systems/hedge) and
[laurel](https://github.com/briar-systems/laurel).

```sh
mach dep pull .
mach build . -p release
out/linux-x86_64/release/bin/site hedge.toml
```

It listens on `127.0.0.1:8000`. [CONTRIBUTING.md](CONTRIBUTING.md) covers the
generated pages, adding news and how the site deploys.
