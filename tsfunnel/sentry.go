package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Opt-in Sentry reporting (owner's own DSN, off by default).
//
// Privacy contract, same allowlist discipline as the activity log
// (activity.go): an event may carry only the pod name, the kind
// (mcp_error | crash), an allowlisted tool name, an allowlisted error
// code, the release version and, for a crash, our own function names.
// Never screen text, typed text, clipboard, files, notification text,
// arguments, URLs, client names, tokens or an error's message. There
// is no Sentry SDK: one small envelope POST, so the APK stays lean and
// nothing runs unless the owner opted in AND saved a DSN.
//
// The DSN is per-pod owner config: SENTRY_DSN + DROIDPOD_SENTRY_OPT_IN=1
// in the environment at launch, or the sealed control API
// (/control/sentry) when the owner toggles it in Settings. It is never
// hardcoded, never logged and never returned by owner state.

const sentryDedupeWindow = time.Minute

type sentryReporter struct {
	mu       sync.Mutex
	optIn    bool
	endpoint string // https://host/api/<project>/envelope/
	key      string // DSN public key
	client   *http.Client
	now      func() time.Time
	lastSent map[string]time.Time
	inFlight chan struct{}
}

func newSentryReporter() *sentryReporter {
	return &sentryReporter{
		client:   &http.Client{Timeout: 5 * time.Second},
		now:      time.Now,
		lastSent: map[string]time.Time{},
		inFlight: make(chan struct{}, 2),
	}
}

// configure replaces the config. A bad DSN disables reporting and is an
// error the owner action can show; the DSN itself is never echoed back.
func (r *sentryReporter) configure(optIn bool, dsn string) error {
	endpoint, key, err := parseSentryDSN(dsn)
	r.mu.Lock()
	defer r.mu.Unlock()
	if err != nil {
		r.optIn, r.endpoint, r.key = false, "", ""
		return err
	}
	r.optIn, r.endpoint, r.key = optIn && endpoint != "", endpoint, key
	return nil
}

func (r *sentryReporter) enabled() bool {
	if r == nil {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.optIn && r.endpoint != ""
}

// parseSentryDSN accepts https://<publicKey>@<host>/<projectId> only.
// Plain http is allowed for a loopback host (local dev / tests) and
// nowhere else, so a DSN can never send events in clear over a network.
func parseSentryDSN(dsn string) (endpoint, key string, err error) {
	dsn = strings.TrimSpace(dsn)
	if dsn == "" {
		// No DSN saved yet is the normal off state, not an error.
		return "", "", nil
	}
	u, perr := url.Parse(dsn)
	if perr != nil || u.Host == "" || u.User == nil {
		return "", "", fmt.Errorf("sentry DSN is not a valid DSN")
	}
	if _, hasPassword := u.User.Password(); hasPassword {
		return "", "", fmt.Errorf("sentry DSN must not carry a password")
	}
	key = u.User.Username()
	project := strings.Trim(u.Path, "/")
	if key == "" || project == "" || strings.Contains(project, "/") ||
		u.RawQuery != "" || u.Fragment != "" {
		return "", "", fmt.Errorf("sentry DSN is not a valid DSN")
	}
	for _, c := range project {
		if c < '0' || c > '9' {
			return "", "", fmt.Errorf("sentry DSN project id must be numeric")
		}
	}
	loopback := false
	if ip := net.ParseIP(u.Hostname()); ip != nil && ip.IsLoopback() {
		loopback = true
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && loopback) {
		return "", "", fmt.Errorf("sentry DSN must use https")
	}
	return u.Scheme + "://" + u.Host + "/api/" + project + "/envelope/", key, nil
}

// allowTool / allowCode collapse anything caller-chosen to "other",
// reusing the activity log's fixed lists as the single allowlist.
func allowTool(tool string) string {
	if _, ok := toolActions[tool]; ok {
		return tool
	}
	return activityOtherCode
}

func allowCode(code string) string {
	if activityCodes[code] {
		return code
	}
	return activityOtherCode
}

func (r *sentryReporter) captureMCPError(tool, code string) {
	if r == nil {
		return
	}
	go r.captureMCPErrorSync(tool, code)
}

func (r *sentryReporter) captureMCPErrorSync(tool, code string) {
	tool, code = allowTool(tool), allowCode(code)
	r.send("mcp_error", tool, code, "MCP tool failed", nil)
}

// captureCrash reports a recovered panic: type is fixed, frames are our
// own function names only (scrubGoFrames), the panic value never leaves.
func (r *sentryReporter) captureCrash(stack string) {
	if r == nil {
		return
	}
	r.send("crash", "", "", "DroidPod crashed", scrubGoFrames(stack))
}

var goFrameLine = regexp.MustCompile(`^main\.([A-Za-z0-9_.()*-]+)\(`)

// scrubGoFrames keeps only main.* function names from a runtime stack:
// no file paths, no arguments, no other packages.
func scrubGoFrames(stack string) []string {
	var frames []string
	for _, line := range strings.Split(stack, "\n") {
		line = strings.TrimSpace(line)
		if m := goFrameLine.FindStringSubmatch(line); m != nil {
			frames = append(frames, "main."+m[1])
			if len(frames) == 20 {
				break
			}
		}
	}
	return frames
}

func (r *sentryReporter) send(kind, tool, code, value string, frames []string) {
	r.mu.Lock()
	if !r.optIn || r.endpoint == "" {
		r.mu.Unlock()
		return
	}
	dedupeKey := kind + "|" + tool + "|" + code
	now := r.now()
	if last, ok := r.lastSent[dedupeKey]; ok && now.Sub(last) < sentryDedupeWindow {
		r.mu.Unlock()
		return
	}
	r.lastSent[dedupeKey] = now
	endpoint, key := r.endpoint, r.key
	r.mu.Unlock()

	select {
	case r.inFlight <- struct{}{}:
		defer func() { <-r.inFlight }()
	default:
		return // never queue up behind a slow Sentry
	}

	eventID := make([]byte, 16)
	_, _ = rand.Read(eventID)
	id := hex.EncodeToString(eventID)
	tags := map[string]string{"pod": "droidpod", "kind": kind}
	if tool != "" {
		tags["tool"] = tool
	}
	if code != "" {
		tags["error_code"] = code
	}
	exception := map[string]any{"type": kind, "value": value}
	if len(frames) > 0 {
		fs := make([]map[string]any, 0, len(frames))
		for _, f := range frames {
			fs = append(fs, map[string]any{"function": f})
		}
		exception["stacktrace"] = map[string]any{"frames": fs}
	}
	event := map[string]any{
		"event_id":    id,
		"timestamp":   now.UTC().Format(time.RFC3339),
		"platform":    "other",
		"level":       "error",
		"logger":      "droidpod",
		"release":     "droidpod@" + serverVersion,
		"environment": "production",
		"tags":        tags,
		"fingerprint": []string{kind, tool, code},
		"exception":   map[string]any{"values": []map[string]any{exception}},
	}
	eventJSON, err := json.Marshal(event)
	if err != nil {
		return
	}
	header, _ := json.Marshal(map[string]any{
		"event_id": id, "sent_at": now.UTC().Format(time.RFC3339),
	})
	item, _ := json.Marshal(map[string]any{"type": "event", "length": len(eventJSON)})
	body := bytes.Join([][]byte{header, item, eventJSON}, []byte("\n"))

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/x-sentry-envelope")
	req.Header.Set("X-Sentry-Auth", "Sentry sentry_version=7, sentry_client=droidpod/"+
		serverVersion+", sentry_key="+key)
	resp, err := r.client.Do(req)
	if err == nil {
		resp.Body.Close()
	}
}

// sentryReportableCodes are the server-side MCP failures worth a report.
// Normal states a client can cause (paused, busy, protected_ui,
// insufficient_scope, invalid_args, unknown_tool, ...) are not errors
// in DroidPod and are never reported.
var sentryReportableCodes = map[string]bool{
	"action_timeout": true, "bridge_bad_response": true, "bridge_error": true,
	"bridge_interrupted": true, "bridge_timeout": true, "bridge_unreachable": true,
	"bridge_unverified": true, "deadline_exceeded": true, "global_action_failed": true,
	"ime_action_failed": true, "internal_error": true, "launch_failed": true,
	"save_failed": true, "screenshot_failed": true, "screenshot_timeout": true,
	"set_text_failed": true, "storage_error": true, "wake_failed": true,
}
