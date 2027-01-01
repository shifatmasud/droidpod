package main

import (
	"context"
	"encoding/json"
	"sync"
	"time"
)

// phone_screencast is the agent-facing live screen stream (PodLink video
// plane). Capture reuses the guarded screenshot RPC — MediaProjection on
// Android 10 and older (the Galaxy M02s), accessibility capture on newer —
// so protected apps, pause and own-screen rules apply to every frame.
// MCP is request/response, so the stream is ack-paced: start begins a
// capture loop at the M02s budget (<=540 wide, <=15 fps), frame returns
// the newest frame after the caller's ack, and frames captured while the
// caller was busy are dropped, never queued (drop-old, cap 1 latest).
// The session is bound to one client; pause, revoke, owner takeover or
// stop ends it, and an idle session expires so capture never runs unwatched.

const (
	screencastIdleTTL   = 60 * time.Second
	screencastMaxWaitMS = 5000
)

type screencastFrame struct {
	seq uint64
	raw json.RawMessage // screenshot result (base64 JPEG + meta) or error_code only
	at  time.Time
}

type screencastSession struct {
	clientID string
	fps      int
	cancel   context.CancelFunc
	untrack  func()

	mu       sync.Mutex
	cond     chan struct{} // closed+replaced on every publish (broadcast)
	latest   *screencastFrame
	captured uint64
	dropped  uint64
	acked    uint64
	errCode  string
	lastUse  time.Time
	stopped  bool
}

func (s *screencastSession) publish(raw json.RawMessage, errCode string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped {
		return
	}
	s.captured++
	if s.latest != nil && s.latest.seq > s.acked {
		s.dropped++ // superseded before the caller acked it: drop-old
	}
	s.latest = &screencastFrame{seq: s.captured, raw: raw, at: time.Now()}
	s.errCode = errCode
	close(s.cond)
	s.cond = make(chan struct{})
}

func (s *screencastSession) status() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string]any{
		"active": !s.stopped, "fps_budget": s.fps,
		"captured": s.captured, "dropped": s.dropped, "acked": s.acked,
		"width_budget": m02sPodBudgets.VideoWidth, "bitrate_budget_bps": m02sPodBudgets.VideoBitrateBps,
	}
	if s.latest != nil {
		out["latest_seq"] = s.latest.seq
		out["frame_age_ms"] = time.Since(s.latest.at).Milliseconds()
	}
	if s.errCode != "" {
		out["error_code"] = s.errCode
	}
	return out
}

// screencastState is the single live session (one viewer, like /take).
type screencastState struct {
	mu      sync.Mutex
	session *screencastSession
}

func (a *App) screencast() *screencastState {
	a.castOnce.Do(func() { a.cast = &screencastState{} })
	return a.cast
}

func (a *App) stopScreencast(clientID string) bool {
	st := a.screencast()
	st.mu.Lock()
	s := st.session
	if s == nil || (clientID != "" && s.clientID != clientID) {
		st.mu.Unlock()
		return false
	}
	st.session = nil
	st.mu.Unlock()
	s.mu.Lock()
	s.stopped = true
	close(s.cond)
	s.cond = make(chan struct{})
	s.mu.Unlock()
	s.cancel()
	if s.untrack != nil {
		s.untrack()
	}
	return true
}

func (a *App) screencastLoop(ctx context.Context, s *screencastSession, caller rpcCaller, params map[string]any) {
	interval := time.Second / time.Duration(s.fps)
	for {
		if a.isPaused() || a.callerRevoked(caller) || a.take.blocked() {
			a.stopScreencast(s.clientID)
			return
		}
		s.mu.Lock()
		idle := time.Since(s.lastUse) > screencastIdleTTL
		s.mu.Unlock()
		if idle {
			a.stopScreencast(s.clientID)
			return
		}
		started := time.Now()
		raw, err := a.callPhoneRPCWithMeta(ctx, "screenshot", params, caller, 0)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			code := "screenshot_failed"
			if pe, ok := err.(*phoneError); ok && pe.Code != "" {
				code = pe.Code
			}
			// Error frame carries no pixels: protected/paused stays black.
			s.publish(json.RawMessage(`{"error_code":"`+code+`"}`), code)
		} else {
			var probe struct {
				ErrorCode string `json:"error_code"`
			}
			_ = json.Unmarshal(raw, &probe)
			s.publish(raw, probe.ErrorCode)
		}
		if wait := interval - time.Since(started); wait > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
		}
	}
}

func (a *App) handleScreencast(ctx context.Context, id any, args map[string]any, caller rpcCaller) map[string]any {
	action, _ := args["action"].(string)
	if action == "" {
		action = "frame"
	}
	st := a.screencast()
	switch action {
	case "stop":
		stopped := a.stopScreencast(caller.ClientID)
		return textResult(id, string(compactJSON(map[string]any{"ok": true, "stopped": stopped})), false)
	case "start":
		fps := intArg(args, "fps", 10)
		if fps < 1 {
			fps = 1
		}
		if fps > m02sPodBudgets.VideoFPS {
			fps = m02sPodBudgets.VideoFPS
		}
		width := intArg(args, "max_width", m02sPodBudgets.VideoWidth)
		if width > m02sPodBudgets.VideoWidth {
			width = m02sPodBudgets.VideoWidth
		}
		if width < 240 {
			width = 240
		}
		quality := intArg(args, "quality", 60)
		a.stopScreencast("") // one viewer: a new start replaces the old
		runCtx, untrack := a.trackRun(context.Background(), caller.ClientID)
		runCtx, cancel := context.WithCancel(runCtx)
		s := &screencastSession{clientID: caller.ClientID, fps: fps, cancel: cancel,
			untrack: untrack, cond: make(chan struct{}), lastUse: time.Now()}
		st.mu.Lock()
		st.session = s
		st.mu.Unlock()
		params := screencastParams(width, quality)
		go a.screencastLoop(runCtx, s, caller, params)
		out := s.status()
		out["ok"] = true
		out["hint"] = "Call phone_screencast {action:\"frame\", ack:<seq>} for the newest frame; stale frames are dropped. Stop with {action:\"stop\"}."
		return textResult(id, string(compactJSON(out)), false)
	case "frame", "status":
		st.mu.Lock()
		s := st.session
		st.mu.Unlock()
		if s == nil || s.clientID != caller.ClientID {
			return textResult(id, `{"ok":false,"error_code":"screencast_not_started","hint":"Start with phone_screencast {action:\"start\"}."}`, true)
		}
		if action == "status" {
			out := s.status()
			out["ok"] = true
			return textResult(id, string(compactJSON(out)), false)
		}
		ack := uint64(intArg(args, "ack", 0))
		waitMS := intArg(args, "wait_ms", 1000)
		if waitMS < 0 {
			waitMS = 0
		}
		if waitMS > screencastMaxWaitMS {
			waitMS = screencastMaxWaitMS
		}
		deadline := time.Now().Add(time.Duration(waitMS) * time.Millisecond)
		for {
			s.mu.Lock()
			s.lastUse = time.Now()
			if ack > s.acked {
				s.acked = ack
			}
			latest, stopped, cond := s.latest, s.stopped, s.cond
			s.mu.Unlock()
			if stopped {
				return textResult(id, `{"ok":false,"error_code":"screencast_stopped"}`, true)
			}
			if latest != nil && latest.seq > ack {
				if image, meta := screenshotContent(latest.raw); image != nil {
					meta["seq"] = latest.seq
					meta["dropped"] = s.status()["dropped"]
					meta["frame_age_ms"] = time.Since(latest.at).Milliseconds()
					return imageResult(id, image, string(compactJSON(meta)))
				}
				out := s.status()
				out["ok"] = false
				out["seq"] = latest.seq
				return textResult(id, string(compactJSON(out)), true)
			}
			remain := time.Until(deadline)
			if remain <= 0 {
				out := s.status()
				out["ok"] = true
				out["unchanged"] = true
				return textResult(id, string(compactJSON(out)), false)
			}
			select {
			case <-cond:
			case <-ctx.Done():
				return textResult(id, `{"ok":false,"error_code":"request_cancelled"}`, true)
			case <-time.After(remain):
			}
		}
	default:
		return textResult(id, `{"ok":false,"error_code":"invalid_args","error":"action must be start, frame, status or stop"}`, true)
	}
}

// screencastParams marks the capture as a stream frame: on Android 10 the
// phone keeps one MediaProjection mirror alive across frames instead of
// recreating a VirtualDisplay per frame, which froze after the first frame
// on a static screen.
func screencastParams(width, quality int) map[string]any {
	return map[string]any{"max_width": width, "quality": quality, "stream": true}
}

func intArg(args map[string]any, key string, def int) int {
	if v, ok := args[key].(float64); ok {
		return int(v)
	}
	return def
}
