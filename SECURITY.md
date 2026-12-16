# Security policy

## Supported versions

Only the latest release of `langgraph-countersign` and `vue-countersign` gets fixes.

## Reporting a vulnerability

Please don't open a public issue. Use GitHub's [private vulnerability reporting](https://github.com/jantursky/countersign/security/advisories/new), or email jan.tursky@gmail.com with a description and, if you can, a minimal reproduction.

You'll get an answer within a week. Once a fix is released, the advisory is published with credit, unless you'd rather stay anonymous.

## Things to know

- The FastAPI router refuses to build without an `authorize` dependency. Any caller it admits can see and decide every approval in the store. There is no per-user access control (RBAC) in v1, so enforce who may decide in your `authorize` dependency.
- Edits are limited to the fields the tool marks as editable, and every edit is validated server-side against the tool's schema.
- Content produced by the agent is untrusted. The Vue components render it as text only.
- If a rule or the store raises an error, the action does not run. The library fails closed.
- Execution is at-least-once across crashes. A crash between the side effect and recording it can run the side effect again, so handlers should use the idempotency key.
- Approval arguments, context and results are stored unencrypted in the configured store. Encrypt the database or the storage layer if they hold sensitive data.
- If your `authorize` dependency uses cookies, CSRF protection is your application's job.
