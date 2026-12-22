package main

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestTreeWithScreenshotObserve(t *testing.T) {
	tree := json.RawMessage(`{"tree":"hello"}`)
	shot := json.RawMessage(`{"jpeg_base64":"aGk=","width":10,"height":20}`)
	out := treeWithScreenshot(1, tree, shot, nil)
	content := out["result"].(map[string]any)["content"].([]map[string]any)
	if len(content) != 3 || content[0]["type"] != "image" {
		t.Fatalf("want image+tree+meta, got %#v", content)
	}
	if !strings.Contains(content[2]["text"].(string), "screenshot") {
		t.Fatalf("meta missing: %v", content[2])
	}
}

func TestTreeWithScreenshotFailureKeepsTree(t *testing.T) {
	tree := json.RawMessage(`{"tree":"hello"}`)
	out := treeWithScreenshot(1, tree, nil, errors.New("boom"))
	content := out["result"].(map[string]any)["content"].([]map[string]any)
	if len(content) != 1 || !strings.Contains(content[0]["text"].(string), "screenshot_error") {
		t.Fatalf("want tree+screenshot_error, got %#v", content)
	}
}
