# Contributing

Thanks for helping. Bug reports, docs fixes and pull requests are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Approvals are a safety boundary. Changes that touch how actions are held, decided or executed need a test for the failure case, not just the happy path.

## Setup

You need [Bun](https://bun.sh) 1.4.4 (pinned in `package.json`), Node.js 22.19+ (the version is in `.node-version`), and [uv](https://docs.astral.sh/uv/) with Python 3.11 or newer for the Python package.

```sh
bun install                                       # JavaScript workspace
bunx playwright install chromium firefox webkit   # once, for the browser and e2e tests
bun run dev                                       # demo app, reading the library's source

cd packages/python
uv sync --all-extras                              # Python package with its dev group
```

The Postgres tests read `COUNTERSIGN_TEST_POSTGRES_URL`. Without it they are skipped, so set it to a database you can freely reset when you work on the Postgres store.

## Where things live

| path              | what                                                                |
| ----------------- | ------------------------------------------------------------------- |
| `packages/python` | The `langgraph-countersign` Python package, with its own `uv.lock`. |
| `packages/vue`    | The `vue-countersign` Vue components and `useApprovals`.            |
| `apps/example`    | The demo, and its Playwright e2e tests.                             |
| `apps/docs`       | The docs site.                                                      |

## Checks

```sh
bun run check          # samples in sync, format, lint, typecheck, Vue unit tests, Python checks
bun run test:browser   # Vue components in Chromium, Firefox and WebKit
bun run test:e2e       # builds the demo and drives it with Playwright
bun run build          # builds the library and the demo
bun run lint:package && bun run test:pack   # after build: package checks, install the tarball

cd packages/python
uv run ruff check . && uv run ruff format --check .
uv run mypy
uv run pytest          # enforces the coverage gate from pyproject.toml, writes coverage.xml
uv build               # sdist and wheel in dist/
```

CI runs all of them on every pull request. The Python job runs on 3.11, 3.12, 3.13 and 3.14 against a Postgres service, and the Vue job runs the unit tests against the oldest and the newest Vue 3.

## Conventions

- TypeScript strict, `<script setup>` in components, Prettier formatting (`bun run format`). Python is checked with Ruff and mypy.
- Every behavior change comes with a test.
- Code samples in the READMEs and docs are type-checked. After editing them, run `bun run sync:samples`.
- Add a line under `## [Unreleased]` in `CHANGELOG.md` for anything users will notice.
- Breaking changes need a new major version and an entry under **Changed**.
- Both packages share one version number. Bump `packages/vue/package.json` and `packages/python/pyproject.toml` together.

## License

By contributing you agree that your contributions are licensed under the MIT license.
