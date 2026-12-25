# Crash reports (Sentry, opt-in)

DroidPod can send crash and MCP-error reports to **your own** Sentry
project. It is **off by default**, there is no built-in DSN, and nothing
is sent until you both save a DSN and turn it on.

## Turn it on

1. Create a project in Sentry (any platform; DroidPod sends plain
   envelopes, no SDK) and copy its DSN.
2. In DroidPod, open **Settings → Crash reports (Sentry)**, paste the
   DSN, tap **Save**, then turn on **Send crash reports**.
3. To stop, turn the toggle off, or tap **Remove DSN** to delete it.

The same config can come from the environment when `tsfunnel` runs
outside the app: `SENTRY_DSN=<your DSN>` plus
`DROIDPOD_SENTRY_OPT_IN=1`. A DSN alone never enables reporting.

## Exactly what is sent

Allowlist only — the same discipline as the on-phone activity log:

| Field | Value |
| --- | --- |
| `release` | `droidpod@<version>` |
| tags | `pod=droidpod`, `kind=crash` or `mcp_error`, and for MCP errors an allowlisted `tool` name and `error_code` |
| exception | a fixed type/value (`DroidPod crashed` / `MCP tool failed`); for a crash, DroidPod's own class/method/line frames only |
| fingerprint | kind + tool + error code, so repeats group into one issue |

MCP errors are reported only for server-side failures (bridge/internal
errors, timeouts, screenshot/gesture failures). Normal states a client
can cause — paused, busy, protected app, missing scope, bad arguments —
are never reported. Repeats of the same tool + code are sent at most
once a minute.

**Never sent:** screen text, typed text, clipboard, files, notification
text, tool arguments, URLs, client names, pairing codes, tokens, the
webhook secret, or any error message. The DSN itself is stored like the
webhook secret: it is never logged, never returned by owner state, and
is blanked out of anything read from DroidPod's own screen.
