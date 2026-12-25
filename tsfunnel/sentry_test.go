package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSentryOffByDefaultAndWithoutOptIn(t *testing.T) {
	r := newSentryReporter()
	if r.enabled() {
		t.Fatal("enabled with no config")
	}
	// A DSN alone is not opt-in.
	if err := r.configure(false, "https://abc123@o1.ingest.sentry.io/42"); err != nil {
		t.Fatal(err)
	}
	if r.enabled() {
		t.Fatal("enabled by DSN without opt-in")
	}
	if err := r.configure(true, ""); err != nil || r.enabled() {
		t.Fatal("empty DSN must disable without error")
	}
	if err := r.configure(true, "https://abc123@o1.ingest.sentry.io/42"); err != nil {
		t.Fatal(err)
	}
	if !r.enabled() {
		t.Fatal("not enabled with opt-in + DSN")
	}
}

func TestSentryRejectsBadDSN(t *testing.T) {
	r := newSentryReporter()
	for _, dsn := range []string{
		"not a url", "http://abc@o1.ingest.sentry.io/42",
		"https://o1.ingest.sentry.io/42", "https://abc@o1.ingest.sentry.io/",
		"https://abc:secret@o1.ingest.sentry.io/42",
		"https://abc@o1.ingest.sentry.io/42?x=1",
		"https://abc@o1.ingest.sentry.io/notanumber",
	} {
		if err := r.configure(true, dsn); err == nil {
			t.Errorf("accepted bad DSN %q", dsn)
		}
		if r.enabled() {
			t.Errorf("enabled after bad DSN %q", dsn)
		}
	}
}

func TestSentryMCPErrorEnvelopeIsAllowlistOnly(t *testing.T) {
	var gotPath, gotAuth string
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		gotPath = req.URL.Path
		gotAuth = req.Header.Get("X-Sentry-Auth")
		gotBody, _ = io.ReadAll(req.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	// httptest is http on loopback: the one non-https DSN allowed (dev/test).
	dsn := strings.Replace(srv.URL, "http://", "http://publickey@", 1) + "/42"
	r := newSentryReporter()
	r.now = func() time.Time { return time.Unix(1766700000, 0).UTC() }
	if err := r.configure(true, dsn); err != nil {
		t.Fatal(err)
	}
	// Tool/code outside the allowlists must collapse to "other"; nothing
	// caller-chosen may reach the envelope.
	r.captureMCPErrorSync("phone_observe", "bridge_timeout")
	if gotPath != "/api/42/envelope/" {
		t.Fatalf("path = %q", gotPath)
	}
	if !strings.Contains(gotAuth, "sentry_key=publickey") {
		t.Fatalf("auth header missing key: %q", gotAuth)
	}
	lines := strings.Split(strings.TrimSpace(string(gotBody)), "\n")
	if len(lines) != 3 {
		t.Fatalf("envelope lines = %d: %s", len(lines), gotBody)
	}
	var event map[string]any
	if err := json.Unmarshal([]byte(lines[2]), &event); err != nil {
		t.Fatal(err)
	}
	if event["release"] != "droidpod@"+serverVersion {
		t.Errorf("release = %v", event["release"])
	}
	tags, _ := event["tags"].(map[string]any)
	if tags["pod"] != "droidpod" || tags["kind"] != "mcp_error" ||
		tags["tool"] != "phone_observe" || tags["error_code"] != "bridge_timeout" {
		t.Errorf("tags = %v", tags)
	}
	for _, banned := range []string{"message", "user", "request", "breadcrumbs", "extra", "contexts", "server_name"} {
		if _, ok := event[banned]; ok {
			t.Errorf("event carries banned field %q", banned)
		}
	}
	// Unknown tool/code collapse, and dedupe within the window.
	gotBody = nil
	r.captureMCPErrorSync("evil_tool_secret_text", "made_up_code_with_screen_text")
	if gotBody != nil {
		t.Fatalf("second capture inside dedupe window sent: %s", gotBody)
	}
	r.now = func() time.Time { return time.Unix(1766700000+3600, 0).UTC() }
	r.captureMCPErrorSync("evil_tool_secret_text", "made_up_code_with_screen_text")
	if strings.Contains(string(gotBody), "evil") || strings.Contains(string(gotBody), "screen_text") {
		t.Fatalf("caller text leaked: %s", gotBody)
	}
	if !strings.Contains(string(gotBody), `"tool":"other"`) ||
		!strings.Contains(string(gotBody), `"error_code":"other"`) {
		t.Fatalf("unknown values not collapsed: %s", gotBody)
	}
}

func TestSentryPanicFramesScrubbed(t *testing.T) {
	frames := scrubGoFrames("goroutine 1 [running]:\n" +
		"main.handleMCP(0xc000123, {0xsecret})\n\t/home/user/secret/path/mcp.go:99 +0x1f\n" +
		"tailscale.com/tsnet.(*Server).Up(...)\n\t/go/pkg/mod/tailscale.com/tsnet.go:1\n" +
		"main.main()\n\t/home/user/main.go:10\n")
	joined := strings.Join(frames, ",")
	if strings.Contains(joined, "secret") || strings.Contains(joined, "/home") ||
		strings.Contains(joined, "tailscale") {
		t.Fatalf("frames leaked: %v", frames)
	}
	if len(frames) != 2 || frames[0] != "main.handleMCP" || frames[1] != "main.main" {
		t.Fatalf("frames = %v", frames)
	}
}
