# Protocol

`approval.schema.json` is the contract between the Python router and the Vue client. Both test suites validate against it, using the examples in `fixtures/`.

All paths are relative to the prefix the router is mounted at (for example `/approvals`).

| Method | Path                                   | Body             | Response                                                                                                                        |
| ------ | -------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `?status=pending&status=done&limit=50` |                  | `ApprovalList`, newest first. No `status` means all.                                                                            |
| `GET`  | `/events`                              |                  | `text/event-stream`. Sends `event: changed` with `data: {}` whenever any approval changes, and `: ping` comments as keep-alive. |
| `GET`  | `/{id}`                                |                  | `Approval`                                                                                                                      |
| `POST` | `/{id}/approve`                        | `ApproveRequest` | `Approval`                                                                                                                      |
| `POST` | `/{id}/reject`                         | `RejectRequest`  | `Approval`                                                                                                                      |

Errors use `{"detail": "..."}` with `404` (unknown id), `409` (already decided, expired, or changed since the reviewer loaded it) and `422` (an edit that is not allowed or does not validate). Authentication failures are whatever the application's `authorize` dependency raises.

A client that gets `409` should reload the approval and show it again. It must not retry the decision with the new version on its own.
