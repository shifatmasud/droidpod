package main

import (
	"embed"
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"strings"
)

// The owner web UI: /owner serves the fork's React Shade-DS app (built from
// ui/ into ownerui/, embedded here), /owner/api/state and /owner/api/action
// are its JSON API. Everything needs an owner session (pairing-code sign-in,
// same cookie as /approve); actions are POSTs with a CSRF token bound to the
// session and re-checked under ownerGate, so Revoke All voids a form still
// on its way. Unlike /approve this page works while paused — resuming is
// the point. Phone settings go through the sealed local RPC (owner_state /
// owner_action, never MCP tools); clients, script policy and the pairing
// lock live here in tsfunnel.

//go:embed ownerui
var ownerUIFS embed.FS

func (a *App) handleOwnerUI(w http.ResponseWriter, r *http.Request) {
	cat := catalogForRequest(r)
	session := a.ownerSession(r)
	switch {
	case r.URL.Path == "/owner" || r.URL.Path == "/owner/":
		switch r.Method {
		case http.MethodGet:
			if session == "" {
				writeOwnerPage(w, http.StatusOK, cat, cat.T("owner_login_heading"), loginForm(cat, "/owner", ""))
				return
			}
			a.serveOwnerAsset(w, r, "ownerui/index.html")
		case http.MethodPost:
			form, err := a.readOwnerForm(w, r)
			if err != nil || form.Get("login") != "1" {
				writeOwnerPage(w, http.StatusBadRequest, cat, cat.T("device_err_read_title"), "<p>"+esc(cat.T("device_err_try_again"))+"</p>")
				return
			}
			if status, msg := a.ownerLogin(w, r, cat, form.Get("pairing_code")); status != 0 {
				writeOwnerPage(w, status, cat, cat.T("owner_login_heading"), loginForm(cat, "/owner", msg))
				return
			}
			http.Redirect(w, r, "/owner", http.StatusSeeOther)
		default:
			writeOwnerPage(w, http.StatusMethodNotAllowed, cat, cat.T("device_err_invalid_title"), "")
		}
	case r.URL.Path == "/owner/api/state":
		if session == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "owner_sign_in_required"})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method_not_allowed"})
			return
		}
		writeJSON(w, http.StatusOK, a.ownerState(r, session))
	case r.URL.Path == "/owner/api/action":
		a.handleOwnerAction(w, r, session)
	case strings.HasPrefix(r.URL.Path, "/owner/assets/") ||
		r.URL.Path == "/owner/favicon.ico" || r.URL.Path == "/owner/favicon-32.png":
		if session == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "owner_sign_in_required"})
			return
		}
		a.serveOwnerAsset(w, r, "ownerui"+strings.TrimPrefix(r.URL.Path, "/owner"))
	default:
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not_found"})
	}
}

func (a *App) serveOwnerAsset(w http.ResponseWriter, r *http.Request, name string) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method_not_allowed"})
		return
	}
	data, err := fs.ReadFile(ownerUIFS, name)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not_found"})
		return
	}
	h := w.Header()
	switch {
	case strings.HasSuffix(name, ".html"):
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
	case strings.HasSuffix(name, ".js"):
		h.Set("Content-Type", "text/javascript; charset=utf-8")
		h.Set("Cache-Control", "private, max-age=31536000, immutable")
	case strings.HasSuffix(name, ".png"):
		h.Set("Content-Type", "image/png")
	case strings.HasSuffix(name, ".ico"):
		h.Set("Content-Type", "image/x-icon")
	}
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(data)
}

// ownerState is everything the React app renders: tsfunnel's clients,
// script policy and pairing lock, plus the phone's own settings. When the
// phone does not answer, phone_error says so and the rest still renders.
func (a *App) ownerState(r *http.Request, session string) map[string]any {
	out := map[string]any{
		"ok":      true,
		"csrf":    a.csrfToken(session),
		"mcp_url": a.baseURL(r) + "/mcp",
		"control": a.controlStatus(),
		"version": serverVersion,
		"activity": a.activity.list(),
	}
	raw, err := a.callPhoneRPC(r.Context(), "owner_state", nil)
	if err != nil {
		out["phone_error"] = err.Error()
		return out
	}
	var phone any
	if json.Unmarshal(raw, &phone) == nil {
		out["phone"] = phone
	} else {
		out["phone_error"] = "phone returned unreadable state"
	}
	return out
}

type ownerActionBody struct {
	Action       string `json:"action"`
	Paused       *bool  `json:"paused"`
	On           *bool  `json:"on"`
	Mode         string `json:"mode"`
	Hostname     string `json:"hostname"`
	URL          string `json:"url"`
	Secret       string `json:"secret"`
	ClearSecret  bool   `json:"clear_secret"`
	DSN          string `json:"dsn"`
	ClearDSN     bool   `json:"clear_dsn"`
	Packages     string `json:"packages"`
	ClientID     string `json:"client_id"`
	ScriptPolicy string `json:"script_policy"`
	Entry        string `json:"entry"`
}

// phoneOwnerActions are forwarded to the phone over the sealed RPC link.
var phoneOwnerActions = map[string]bool{
	"set_paused": true, "rotate_pairing_code": true, "set_guard": true,
	"set_overlay": true, "set_keep_screen": true, "set_network_mode": true,
	"set_hostname": true, "save_webhook": true, "test_webhook": true,
	"open_accessibility_settings": true, "open_app": true, "reset_tailscale": true,
	"complete_setup": true, "check_funnel": true, "set_update_checks": true, "set_agent_updates": true, "open_notification_access": true, "request_battery": true,
	"open_app_info": true, "open_url": true, "set_guard_app": true, "set_hardware_pause": true,
	"save_sentry": true,
}

func (a *App) handleOwnerAction(w http.ResponseWriter, r *http.Request, session string) {
	if session == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "owner_sign_in_required"})
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method_not_allowed"})
		return
	}
	if !a.checkCSRF(session, r.Header.Get("X-CSRF")) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "csrf"})
		return
	}
	raw, err := readBody(w, r, 8192, a.bodyTimeout)
	if err != nil {
		writeJSON(w, bodyErrorStatus(err), map[string]any{"error": err.Error()})
		return
	}
	var body ownerActionBody
	if json.Unmarshal(raw, &body) != nil || body.Action == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_json"})
		return
	}
	var result map[string]any
	var actionErr error
	var status int
	// Revoke All takes ownerGate exclusively and signs this session out, so
	// it cannot run inside asOwner's read lock.
	if body.Action == "revoke_all" {
		result, status, actionErr = a.runOwnerAction(r, body)
		if actionErr != nil {
			writeJSON(w, status, map[string]any{"error": actionErr.Error()})
			return
		}
		result["ok"] = true
		writeJSON(w, http.StatusOK, result)
		return
	}
	// The session is checked again with the change: Revoke All while the
	// body was arriving voids the action.
	if err := a.asOwner(session, func() error {
		result, status, actionErr = a.runOwnerAction(r, body)
		return nil
	}); err != nil {
		a.clearOwnerCookie(w, r)
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "owner_sign_in_required"})
		return
	}
	if actionErr != nil {
		if status == 0 {
			status = http.StatusBadGateway
		}
		writeJSON(w, status, map[string]any{"error": actionErr.Error()})
		return
	}
	if result == nil {
		result = map[string]any{}
	}
	result["ok"] = true
	result["state"] = a.ownerState(r, session)
	writeJSON(w, http.StatusOK, result)
}

func (a *App) runOwnerAction(r *http.Request, body ownerActionBody) (map[string]any, int, error) {
	log.Printf("[Owner] web action %s", body.Action)
	switch {
	case phoneOwnerActions[body.Action]:
		params := map[string]any{"action": body.Action}
		if body.Paused != nil {
			params["paused"] = *body.Paused
		}
		if body.On != nil {
			params["on"] = *body.On
		}
		params["mode"] = body.Mode
		params["hostname"] = body.Hostname
		params["url"] = body.URL
		params["secret"] = body.Secret
		params["clear_secret"] = body.ClearSecret
		params["packages"] = body.Packages
		params["dsn"] = body.DSN
		params["clear_dsn"] = body.ClearDSN
		raw, err := a.callPhoneRPC(r.Context(), "owner_action", params)
		if err != nil {
			return nil, http.StatusBadGateway, err
		}
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		// The phone persists pause and pushes it back over the control API;
		// apply it here too so this process agrees at once.
		if body.Action == "set_paused" && body.Paused != nil {
			a.setPaused(*body.Paused)
		}
		return out, 0, nil
	case body.Action == "revoke":
		if strings.TrimSpace(body.ClientID) == "" {
			return nil, http.StatusBadRequest, errOwnerAction("client_id is required")
		}
		found, tokens, err := a.revokeClient(body.ClientID)
		if !found {
			return nil, http.StatusNotFound, errOwnerAction("client_not_found")
		}
		if err != nil {
			return nil, http.StatusInternalServerError, errOwnerAction("persist_failed")
		}
		return map[string]any{"revoked_tokens": tokens}, 0, nil
	case body.Action == "revoke_all":
		clients, tokens, err := a.revokeAll()
		if err != nil {
			return nil, http.StatusInternalServerError, errOwnerAction("persist_failed")
		}
		return map[string]any{"revoked_clients": clients, "revoked_tokens": tokens}, 0, nil
	case body.Action == "clear_activity":
		if err := a.activity.clear(); err != nil {
			return nil, http.StatusInternalServerError, errOwnerAction("persist_failed")
		}
		return map[string]any{"cleared": true}, 0, nil
	case body.Action == "pairing_unlock":
		return map[string]any{"cleared_failures": a.unlockPairing()}, 0, nil
	case body.Action == "set_script_policy":
		if !validScriptPolicy(body.ScriptPolicy) {
			return nil, http.StatusBadRequest, errOwnerAction("unknown_policy")
		}
		pol, err := a.setScriptPolicy(body.ScriptPolicy, false)
		if err != nil {
			return nil, http.StatusInternalServerError, errOwnerAction("persist_failed")
		}
		return map[string]any{"script_policy": pol.Policy}, 0, nil
	}
	return nil, http.StatusBadRequest, errOwnerAction("unknown_action")
}

type ownerActionError string

func (e ownerActionError) Error() string { return string(e) }
func errOwnerAction(s string) error      { return ownerActionError(s) }
