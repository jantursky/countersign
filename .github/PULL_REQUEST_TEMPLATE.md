## What and why

<!-- What this changes, and the problem it solves. Link the issue if there is one. -->

## Checklist

- [ ] `bun run check` passes (samples, format, lint, typecheck, Vue unit tests with coverage)
- [ ] `cd packages/python && uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest` passes, if Python changed
- [ ] `bun run test:browser` and `bun run test:e2e` pass, if rendering or the components changed
- [ ] New behavior has tests
- [ ] Docs and the README are updated, and `bun run sync:samples` was run if their code samples changed
- [ ] `CHANGELOG.md` has an entry under `## [Unreleased]`
