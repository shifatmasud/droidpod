# PodLink realtime core (slice 1)

PodLink is the shared realtime state/control core for the pods. Slice 1
lands it on DroidPod, where the script runner already executes locally
on the phone: the model sends one plan, the pod closes the
perception-decision-input loop at device speed, and only
decisions/results cross the network.

## Planes

- **State (agent eyes).** One snapshot of the semantic tree, then
  added/changed/removed diffs. Every diff carries a monotonic `seq`
  and the `base_seq` it applies to; a gap, an oversize diff, or a
  package change is a `resync` snapshot, never a guessed merge (the
  screen is single-writer and ephemeral, so no CRDT). Bursts coalesce
  inside a 16 ms window, latest wins, while condition waiters see the
  newest capture immediately. Password text is never stored; a blocked
  (guarded) screen publishes an empty resync so earlier text is cleared.
  Compact trees are not parsed back into nodes: their text form is for
  reading, and a guessed parse would invent diffs. JSON screens
  (`phone_get_tree` with `format:"json"`, script `read()`, input results
  in JSON form) feed the core.
- **Control (agent hands).** Condition waits evaluate on the diff
  stream and wake on the publish that satisfies them: no settle, no
  poll. On the device, `phone_wait` and the foreground/window waits
  wake on the accessibility event itself (`UiEventSignal`); a 250 ms
  cap remains only as the fallback re-check for silent changes. A
  script `wait(...)` whose condition already holds on a snapshot
  younger than 300 ms answers locally with `podlink_seq` and no RPC.
- **Presence (trust).** One lease owner (the existing screen lease
  stays the authority; PodLink mirrors it), a latest-wins cursor, and
  a halt/revoke gate: pause halts input and wakes waiters immediately,
  revoking a client clears its lease/cursor and refuses its inputs,
  and every input action passes the gate before it is sent.
- **Video (human eyes)** is the next slice (MediaProjection/WebRTC).
  Its M02s budget is already fixed in the core so capture work cannot
  silently exceed it: 540x1200 max, 15 fps, 1.5 Mbps, tree-only by
  default, degrade fps, then resolution, then tree-only.

## M02s budgets (Galaxy M02s, Android 10, 720x1600)

| Budget | Value |
|---|---|
| Diff coalesce window | 16 ms |
| Max nodes per diff | 64 |
| Max diff size | 8 KB (else resync) |
| Max snapshot nodes | 300 |
| Video (next slice) | 540x1200, 15 fps, 1.5 Mbps |
| Halt/revoke wake | immediate (gate: <=100 ms) |

## Compatibility

Existing MCP tools are the compatibility shim over the core: names,
arguments and results are unchanged. `phone_status`, `phone_observe`
and script `status()` add a `podlink` object with metadata only
(`seq`, `node_count`, diff/resync/coalesced counts, `halted`,
`budgets`, cursor) - never screen text.

## Gates

- 10-step known flow: 1 model turn (script), device time measured on
  the real phone.
- Diff apply: base mismatch always resyncs (unit-tested).
- Halt wakes waiters and blocks input within 100 ms (unit-tested).
- Protected app: empty resync, no text retained (unit-tested).
