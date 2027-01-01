package main

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"
)

// The activity log keeps its append handle open between entries instead
// of opening and closing the file on every tool call, and a clear or
// rewrite still lands in the current file, never the replaced one.
func TestActivityKeepsAppendHandleOpen(t *testing.T) {
	l, _ := newTestActivity(t)
	l.add(activityEntry{Kind: activityCall, Tool: "phone_status", Result: activityOK})
	if l.file == nil {
		t.Fatal("append handle not kept open after first entry")
	}
	if got := l.list(); len(got) != 1 || got[0].Tool != "phone_status" {
		t.Fatalf("list = %+v, want the phone_status entry", got)
	}
	l.add(activityEntry{Kind: activityCall, Tool: "phone_click", Result: outcomeSent})
	if s := l.summary(); s.LastAt == 0 {
		t.Fatal("summary has no last call")
	}
	if err := l.clear(); err != nil {
		t.Fatal(err)
	}
	if got := l.list(); len(got) != 0 {
		t.Fatalf("clear left %d entries", len(got))
	}
	// The file on disk agrees after a clear.
	l2 := newActivityLog(filepath.Join(filepath.Dir(l.path), activityFileName), time.Now)
	if got := l2.list(); len(got) != 0 {
		t.Fatalf("reloaded log has %d entries after clear", len(got))
	}
}

// The loopback RPC client keeps its connection: a fresh TCP connection and
// thread per call was a fixed tax on every tool call.
func TestLocalRPCClientKeepsConnection(t *testing.T) {
	a := newApp(t.TempDir(), "http://127.0.0.1:18787/rpc", "secret")
	for _, c := range []*http.Client{a.httpClient, a.longHTTPClient} {
		tr, ok := c.Transport.(*http.Transport)
		if !ok {
			t.Fatalf("transport is %T, want *http.Transport with keep-alive tuning", c.Transport)
		}
		if tr.DisableKeepAlives {
			t.Fatal("keep-alives disabled on the local RPC client")
		}
		if tr.MaxIdleConnsPerHost < 2 {
			t.Fatalf("MaxIdleConnsPerHost = %d, want at least 2", tr.MaxIdleConnsPerHost)
		}
		if tr.IdleConnTimeout <= 0 {
			t.Fatal("IdleConnTimeout unset")
		}
	}
	if a.httpClient.Transport != a.longHTTPClient.Transport {
		t.Fatal("both local clients should share one connection pool")
	}
}
