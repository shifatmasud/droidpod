package main

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
)

// observeBridge answers each observe section after a delay, so a parallel
// fan-out finishes in about one delay and a sequential one in four.
func observeBridge(t *testing.T, delay time.Duration, shotFails bool, got *[]bridgeRequest, mu *sync.Mutex) *App {
	t.Helper()
	return newBridgeApp(t, func(req bridgeRequest) any {
		mu.Lock()
		*got = append(*got, req)
		mu.Unlock()
		time.Sleep(delay)
		switch req.Action {
		case "status":
			return map[string]any{"screen_on": true, "foreground_package": "com.example"}
		case "get_tree":
			return map[string]any{"screen": map[string]any{
				"package": "com.example", "screen_on": true, "nodes": []any{},
			}}
		case "screenshot":
			if shotFails {
				return map[string]any{"error_code": "blocked_notification", "error": "a protected notification is showing"}
			}
			return map[string]any{"mime_type": "image/jpeg", "base64": "/9j/2Q==",
				"screen_width": 720, "screen_height": 1600, "image_width": 540, "image_height": 1200}
		case "get_notifications":
			return map[string]any{"count": 1, "notifications": []any{}}
		}
		return map[string]any{}
	})
}

func TestObserveFansOutInParallel(t *testing.T) {
	var got []bridgeRequest
	var mu sync.Mutex
	app := observeBridge(t, 300*time.Millisecond, false, &got, &mu)
	started := time.Now()
	resp := app.handleRPC(context.Background(), map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": "phone_observe", "arguments": map[string]any{
			"max_width": 720, "notification_limit": 5, "max_nodes": 60,
		}},
	})
	elapsed := time.Since(started)
	if elapsed > 800*time.Millisecond {
		t.Fatalf("observe took %v; four 300ms reads in parallel should finish well under 800ms", elapsed)
	}
	result := resp["result"].(map[string]any)
	if result["isError"] == true {
		t.Fatalf("observe isError: %v", result)
	}
	content := result["content"].([]map[string]any)
	if len(content) != 2 || content[0]["type"] != "image" || content[1]["type"] != "text" {
		t.Fatalf("content = %v, want [image text]", content)
	}
	m := decode(t, content[1]["text"].(string))
	for _, key := range []string{"status", "tree_text", "screenshot", "notifications", "took_ms"} {
		if _, ok := m[key]; !ok {
			t.Errorf("observe result missing %s: %v", key, m)
		}
	}
	if _, ok := m["errors"]; ok {
		t.Errorf("observe reported errors on a clean run: %v", m["errors"])
	}
	actions := map[string]bridgeRequest{}
	for _, req := range got {
		actions[req.Action] = req
	}
	if len(actions) != 4 {
		t.Fatalf("bridge actions = %v, want status/get_tree/screenshot/get_notifications", actions)
	}
	if actions["screenshot"].Params["max_width"] != float64(720) ||
		actions["get_notifications"].Params["limit"] != float64(5) ||
		actions["get_tree"].Params["max_nodes"] != float64(60) {
		t.Errorf("observe args not forwarded per section: %+v", actions)
	}
}

func TestObservePartialFailureKeepsOtherSections(t *testing.T) {
	var got []bridgeRequest
	var mu sync.Mutex
	app := observeBridge(t, 0, true, &got, &mu)
	text, isError := callTool(t, app, context.Background(), "phone_observe", nil)
	if isError {
		t.Fatalf("a blocked screenshot should not sink observe: %s", text)
	}
	m := decode(t, text)
	errs, _ := m["errors"].(map[string]any)
	shot, _ := errs["screenshot"].(map[string]any)
	if shot["error_code"] != "blocked_notification" || shot["hint"] == "" {
		t.Errorf("errors.screenshot = %v, want blocked_notification with hint", shot)
	}
	if _, ok := m["status"]; !ok {
		t.Errorf("status missing after partial failure: %s", text)
	}
	if !strings.Contains(text, "tree_text") {
		t.Errorf("tree_text missing after partial failure: %s", text)
	}
}

func TestObserveWithoutScreenshotAndReadOnlyListing(t *testing.T) {
	var got []bridgeRequest
	var mu sync.Mutex
	app := observeBridge(t, 0, false, &got, &mu)
	_, isError := callTool(t, app, context.Background(), "phone_observe",
		map[string]any{"include_screenshot": false})
	if isError {
		t.Fatal("observe without screenshot errored")
	}
	if len(got) != 3 {
		t.Fatalf("bridge calls = %d, want 3 without screenshot", len(got))
	}
	found := false
	for _, tool := range readOnlyTools() {
		if tool["name"] == "phone_observe" {
			found = true
		}
	}
	if !found {
		t.Error("phone_observe missing from the read-only tool list")
	}
}
