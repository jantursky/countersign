# Changelog

All notable changes to this project are documented here. Both packages, `langgraph-countersign` (Python) and `vue-countersign` (Vue), are released together under the same version.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-16

### Added

- Python: a guard decorator for LangGraph tools that holds a tool call for human approval before it runs.
- Python: a `create_agent` middleware that adds the same approval step to agents built with LangChain's `create_agent`.
- Python: an explicit propose / wait / execute API for approvals that don't fit a decorator.
- Python: approval stores for SQLite, Postgres and in memory.
- Python: approval expiry, and an audit trail of every decision.
- Python: a webhook that notifies your system when an approval is requested or decided.
- Python: a FastAPI router that lists and decides approvals, with a server-sent events stream for live updates. It needs an `authorize` dependency to be mounted.
- Vue: the `ApprovalQueue`, `ApprovalCard`, `ArgumentDiff` and `AuditTrail` components, and the `useApprovals` composable.

[Unreleased]: https://github.com/jantursky/countersign/compare/1.0.0...HEAD
[1.0.0]: https://github.com/jantursky/countersign/releases/tag/1.0.0
