package main

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

func TestScreencastDropOldAndAck(t *testing.T) {
	s := &screencastSession{clientID: "c1", fps: 15, cond: make(chan struct{}), lastUse: time.Now()}
	frame := json.RawMessage(`{"base64":"AAAA","mime_type":"image/jpeg","image_width":540,"image_height":1200}`)
	s.publish(frame, "")
	s.publish(frame, "")
	s.publish(frame, "")
	st := s.status()
	if st["captured"] != uint64(3) || st["dropped"] != uint64(2) || st["latest_seq"] != uint64(3) {
		t.Fatalf("drop-old status = %v", st)
	}
	if st["width_budget"] != 540 || st["fps_budget"] != 15 {
		t.Fatalf("M02s budget = %v", st)
	}
}

func TestScreencastErrorFrameHasNoPixels(t *testing.T) {
	s := &screencastSession{clientID: "c1", fps: 10, cond: make(chan struct{}), lastUse: time.Now()}
	s.publish(json.RawMessage(`{"error_code":"blocked_app"}`), "blocked_app")
	if image, _ := screenshotContent(s.latest.raw); image != nil {
		t.Fatal("protected frame leaked pixels")
	}
	if s.status()["error_code"] != "blocked_app" {
		t.Fatalf("status = %v", s.status())
	}
}

func TestScreencastStopAndClientBinding(t *testing.T) {
	a := &App{now: time.Now}
	ctx, cancel := context.WithCancel(context.Background())
	s := &screencastSession{clientID: "owner-client", fps: 10, cancel: cancel,
		cond: make(chan struct{}), lastUse: time.Now()}
	st := a.screencast()
	st.mu.Lock()
	st.session = s
	st.mu.Unlock()
	if a.stopScreencast("other-client") {
		t.Fatal("another client stopped the stream")
	}
	// Frame for another client is refused, never served.
	res := a.handleScreencast(context.Background(), 1,
		map[string]any{"action": "frame"}, rpcCaller{ClientID: "other-client"})
	if res["result"].(map[string]any)["isError"] != true {
		t.Fatalf("foreign frame = %v", res)
	}
	if !a.stopScreencast("owner-client") {
		t.Fatal("owner stop failed")
	}
	select {
	case <-ctx.Done():
	default:
		t.Fatal("stop did not cancel capture")
	}
	if a.stopScreencast("owner-client") {
		t.Fatal("double stop reported success")
	}
}

func TestScreencastParamsMarkStreamFrame(t *testing.T) {
	// Android 10 keeps one MediaProjection mirror alive only for stream
	// frames; without this flag the stream froze after the first frame.
	p := screencastParams(540, 60)
	if p["stream"] != true || p["max_width"] != 540 || p["quality"] != 60 {
		t.Fatalf("params = %v", p)
	}
}

func TestScreencastToolRegisteredReadOnly(t *testing.T) {
	spec, ok := toolActions["phone_screencast"]
	if !ok || spec.mutating || spec.screen != screenRead || !spec.local {
		t.Fatalf("spec = %+v ok=%v", spec, ok)
	}
	found := false
	for _, tool := range readOnlyTools() {
		if tool["name"] == "phone_screencast" {
			found = true
		}
	}
	if !found {
		t.Fatal("phone_screencast missing from read-only tool list")
	}
}
