package main

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"
)

// phone_observe is one MCP trip for the four reads an agent usually makes
// together: status, screen tree, screenshot and notifications. The four
// phone RPCs run in parallel inside tsfunnel, so the caller pays one
// network round trip and the slowest single read instead of four of each.
// A section that fails (a blocked screenshot, say) is reported under
// errors.<section> and does not sink the sections that worked; the call
// is an error only when every section failed.

type observeSection struct {
	name   string
	action string
	params map[string]any
}

type observeResult struct {
	raw json.RawMessage
	err error
}

func observeSections(args map[string]any) []observeSection {
	tree := map[string]any{}
	for _, k := range []string{"format", "only_interactive", "max_nodes"} {
		if v, ok := args[k]; ok {
			tree[k] = v
		}
	}
	shot := map[string]any{}
	for _, k := range []string{"max_width", "quality"} {
		if v, ok := args[k]; ok {
			shot[k] = v
		}
	}
	notifs := map[string]any{}
	if v, ok := args["notification_limit"]; ok {
		notifs["limit"] = v
	}
	for _, k := range []string{"package_filter", "only_replyable"} {
		if v, ok := args[k]; ok {
			notifs[k] = v
		}
	}
	sections := []observeSection{
		{"status", "status", nil},
		{"tree", "get_tree", tree},
	}
	if include, ok := args["include_screenshot"].(bool); !ok || include {
		sections = append(sections, observeSection{"screenshot", "screenshot", shot})
	}
	sections = append(sections, observeSection{"notifications", "get_notifications", notifs})
	return sections
}

// sectionError is the structured failure of one observe section, from a
// transport error or from an error_code the phone itself returned.
func sectionError(raw json.RawMessage, err error) map[string]any {
	if err != nil {
		var pe *phoneError
		if !errors.As(err, &pe) {
			pe = &phoneError{outcomeUnknown, "bridge_error", err.Error()}
		}
		m := map[string]any{"error_code": pe.Code, "error": pe.Msg}
		addHint(m, pe.Code)
		return m
	}
	var m map[string]any
	if json.Unmarshal(raw, &m) == nil {
		if code, _ := m["error_code"].(string); code != "" {
			out := map[string]any{"error_code": code, "error": m["error"]}
			addHint(out, code)
			return out
		}
	}
	return nil
}

func (a *App) handleObserve(ctx context.Context, id any, args map[string]any, caller rpcCaller, leaseTTLMs int64) map[string]any {
	if args == nil {
		args = map[string]any{}
	}
	started := time.Now()
	sections := observeSections(args)
	results := make([]observeResult, len(sections))
	var wg sync.WaitGroup
	for i, s := range sections {
		wg.Add(1)
		go func() {
			defer wg.Done()
			raw, err := a.callPhoneRPCWithMeta(ctx, s.action, s.params, caller, leaseTTLMs)
			results[i] = observeResult{raw, err}
		}()
	}
	wg.Wait()

	out := map[string]any{}
	errs := map[string]any{}
	var image map[string]any
	for i, s := range sections {
		raw, err := results[i].raw, results[i].err
		if e := sectionError(raw, err); e != nil {
			errs[s.name] = e
			continue
		}
		switch s.name {
		case "status":
			if a.lease != nil {
				if snap := a.lease.snapshot(caller.ClientID); snap != nil {
					raw = injectScreenLease(raw, snap)
				}
			}
			raw = injectField(raw, "scripts", a.scriptsStatus())
			raw = injectField(raw, "podlink", a.podLinkCore().status())
			raw = injectField(raw, "transport", a.transportInfo(ctx))
			out["status"] = json.RawMessage(raw)
		case "tree":
			if format, _ := args["format"].(string); format == "json" {
				out["tree"] = json.RawMessage(raw)
			} else {
				text, _ := renderToolResult(raw)
				out["tree_text"] = text
			}
		case "screenshot":
			var shot struct {
				MimeType     string `json:"mime_type"`
				Base64       string `json:"base64"`
				ScreenWidth  int    `json:"screen_width"`
				ScreenHeight int    `json:"screen_height"`
				ImageWidth   int    `json:"image_width"`
				ImageHeight  int    `json:"image_height"`
			}
			if json.Unmarshal(raw, &shot) == nil && shot.Base64 != "" {
				if shot.MimeType == "" {
					shot.MimeType = "image/jpeg"
				}
				image = map[string]any{"type": "image", "data": shot.Base64, "mimeType": shot.MimeType}
				out["screenshot"] = map[string]any{
					"screen_width": shot.ScreenWidth, "screen_height": shot.ScreenHeight,
					"image_width": shot.ImageWidth, "image_height": shot.ImageHeight,
					"note": "phone_click x/y are screen pixels; pass coord_space:\"screenshot\" to use image pixels.",
				}
			} else {
				errs["screenshot"] = map[string]any{"error_code": "bridge_bad_response", "error": "screenshot result carried no image"}
			}
		case "notifications":
			out["notifications"] = json.RawMessage(raw)
		}
	}
	if len(errs) > 0 {
		out["errors"] = errs
	}
	out["took_ms"] = time.Since(started).Milliseconds()
	content := []map[string]any{}
	if image != nil {
		content = append(content, image)
	}
	content = append(content, map[string]any{"type": "text", "text": string(compactJSON(out))})
	result := map[string]any{"content": content}
	if len(errs) == len(sections) {
		result["isError"] = true
	}
	return map[string]any{"jsonrpc": "2.0", "id": id, "result": result}
}
