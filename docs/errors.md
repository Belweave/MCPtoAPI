# Gateway error catalog

The gateway returns RFC 9457 `application/problem+json` for every controlled failure. The `type` is stable and
safe to match programmatically; `title`, `detail` and extensions are diagnostic.

| Type suffix | Status | Meaning |
| --- | ---: | --- |
| `missing-or-invalid-key` | 401 | `Authorization: Bearer <key>` was absent, unknown, or no longer names a project. |
| `credential-missing` | 401 | The caller's project is valid, but the per-consumer/shared upstream credential has not been connected. `connectUrl` names the connect flow. |
| `forbidden` | 403 | The key is valid but the URL names another project, or the key's allowlist does not include the tool. |
| `route-not-found` | 404 | The project has no compiled route for this method and path. |
| `invalid-input` | 400 | The query/body is not valid JSON or fails the tool's server-supplied JSON Schema. `issues` describes the failures. |
| `rate-limited` | 429 | The project's rate-limit port rejected the call. Retry after `Retry-After`. |
| `tool-error` | 502 | The upstream tool completed with MCP `isError: true`. `content` preserves the upstream content blocks. |
| `upstream-auth-required` | 502 | The upstream rejected the configured credential. |
| `upstream-unreachable` | 502 | The upstream could not be reached or the transport failed. |
| `upstream-error` | 502 | The upstream returned a JSON-RPC protocol error. |
| `protocol-mismatch` | 502 | The upstream no longer speaks the snapshot's pinned protocol revision. |
| `snapshot-missing` | 500 | The project references an immutable snapshot digest that the host did not store. |
| `compile-failed` | 500 | A stored snapshot cannot compile to the REST surface. |

`Idempotency-Key` replay returns the stored response byte-for-byte with `x-idempotent-replay: true`.
