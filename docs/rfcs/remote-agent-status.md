# RFC: Read-only agent status from other machines

**Status:** Proposed · **Scope:** Shumora #52

## Goal

See whether explicitly selected sessions on other machines you own are working,
waiting, done, or in error. The monitor is an overview, not a terminal: clicking
a remote row never connects to its PTY or sends input. Use the remote machine
itself to respond to an agent.

Shumora already normalizes terminal activity to a small
[enum](../../src-tauri/src/sessions/activity.rs). Its
[private terminal runtime](../../src-tauri/src/runtime.rs) also owns terminal
output and operations. Reuse the normalized activity signal, not the runtime
socket or its protocol. A separate snapshot provider must have no capability to
read terminal history, launch a process, or send terminal input.

## MVP flow

1. On the source, turn on status sharing, select a private overlay interface, and
   choose which sessions to share. Nothing is shared by default; scope is
   limited to explicitly selected sessions running under the current user.
2. On the viewing machine, manually add a host with a locally chosen label, a
   private overlay endpoint, and a host public-key fingerprint verified on the
   source (or out of band). Each viewer has its own client key pair and certificate.
   Approve that viewer's fingerprint on the source; there is no anonymous
   pairing and no automatic trust on first use.
3. Show each host separately from local workspaces, with a connection label and
   the time of the last valid snapshot. Rows display only a localizable harness
   name and status. Unknown harnesses display “Other”; sessions without a
   reported state display “Unknown.” Remote rows do not register shortcuts,
   take focus, or trigger desktop notifications.
4. **Disconnect** stops requests, cancels any in-flight poll and clears the rows.
   **Remove host** additionally deletes the endpoint and its identity pin. On
   the source, **Revoke viewer** removes that key from the allowlist and closes
   existing connections. Stopping sharing removes all active connections and
   closes the listener. Reconnecting after a key change requires comparing and
   approving the new fingerprint, not clicking through a warning.

## Transport and data isolation

- TLS with mutual certificate authentication over a user-owned private overlay
  only. Bind only to the explicitly configured overlay interface/address, never
  a wildcard, public/LAN interface, or port forwarded by the app. Fail closed
  if the interface is absent, cannot be verified, or changes. No discovery,
  browser endpoint, relay, or automatic public fallback.
- Verify the exact pinned host public key as well as the configured endpoint
  identity. On the source, admit only explicitly approved viewer public keys
  scoped to this status service. Check authorization on every connection, including
  resumed sessions; disable early data. Keep private keys in the OS credential
  store and never send, export, or forward keys, SSH credentials, tokens, or
  source desktop credentials. Revocation takes effect without restart.
- One versioned snapshot request. Reject all other operations and never attach a
  viewer to the source's local session/runtime socket. No shell input, remote
  command line, file access, workspace sync, process launch, remote terminal
  attach, or content streaming. The renderer receives only validated snapshot
  records and never contacts a remote endpoint directly.
- Limit an uncompressed response to 8 KiB and 32 records. Reject unsupported
  versions, duplicate IDs, missing fields, out-of-allowlist state values, and
  oversized or malformed messages as a whole; show no partial result. Fixed
  enums carry state (working, waiting, done, error, unknown) and a known harness
  category (other for unrecognized harnesses). Each row has an opaque,
  per-sharing-run 128-bit ID that is not a local session identifier.
  The payload contains no title, path, OS username, project name, prompt,
  output, progress message, or arbitrary host-supplied UI text.
- Include an opaque source-run ID and monotonic generation in each snapshot;
  accept an unchanged generation as a valid heartbeat only over the current
  authenticated connection and only when the payload is identical. Do not
  accept older generations or out-of-order responses. Replace rows atomically
  after validating a fresh snapshot; discard late responses from a previous
  connection or from a disconnected host. Use the viewer's monotonic clock for
  freshness rather than a timestamp supplied by the source.
- Poll no faster than once every five seconds per host, with at most one
  request in flight, bounded timeouts and jitter/backoff on failures. Cap MVP
  enrollment at eight hosts. Rate-limit authenticated viewers on the source
  and bound concurrent connections and response generation. Do not persist
  remote rows, include them in workspace preference exports, or log payloads.

## Connection states

| State | What the viewer sees |
| --- | --- |
| Connecting | Host label and no rows until the first validated snapshot. |
| Connected | Status rows and last successful refresh; an empty snapshot removes rows. |
| Stale | At 15 seconds without a valid snapshot, grey the last rows out, label them stale, and exclude them from current waiting counts. Drop them entirely after 60 seconds. |
| Offline | No usable connection or cached rows; show last-refresh time if available and retry with backoff. |
| Untrusted | First-time mismatch, identity change, revoked client identity, or invalid payload: clear rows immediately and stop automatic retries until reviewed. |
| Disconnected | User stopped monitoring; no network attempts or retained rows. |

## Validation before implementation ships

- Pair two owner-controlled machines over the private interface, share one of
  several local sessions and verify that the unshared sessions and all contents
  remain absent. Check activity changes and a normal shell without status.
- Attempt requests with an unknown client key, a wrong host pin, and an
  unexpected interface; each must fail without returning a snapshot. Verify
  that disconnect and revoke cancel requests and clear potentially stale data.
- Test over-budget, malformed, unknown-version, replayed or out-of-order
  snapshots, source restart, viewer clock changes, and a slow or unreachable
  host. Ensure that a rejected peer cannot make its values appear in the UI.
- Verify that the transport exposes only a status snapshot and that neither
  the viewer nor the network service can access PTY, process, command, file,
  credential-forwarding, or terminal runtime operations.

No network service or user-facing behavior is implemented by this RFC. Start a
separate implementation only after reviewing certificate enrollment and
revocation UX and proving the private-interface constraints on supported hosts.
