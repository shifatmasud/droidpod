package main

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func ownerStateJSON(t *testing.T, c *http.Client, srvURL string) map[string]any {
	t.Helper()
	resp, err := c.Get(srvURL + "/owner/api/state")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("state status %d: %s", resp.StatusCode, b)
	}
	var out map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func ownerAction(t *testing.T, c *http.Client, srvURL, csrf, body string) (int, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, srvURL+"/owner/api/action", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if csrf != "" {
		req.Header.Set("X-CSRF", csrf)
	}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func TestOwnerUIRequiresSignInAndServesReact(t *testing.T) {
	_, _, srv := newTestApp(t)

	// Signed out: login form, no state, no assets.
	status, page := getPage(t, srv.Client(), srv.URL+"/owner")
	if status != http.StatusOK || !strings.Contains(page, "pairing_code") {
		t.Fatalf("signed-out /owner = %d, want login form", status)
	}
	if status, _ := getPage(t, srv.Client(), srv.URL+"/owner/api/state"); status != http.StatusUnauthorized {
		t.Fatalf("signed-out state = %d, want 401", status)
	}

	owner := ownerBrowser(t, srv)
	status, page = getPage(t, owner, srv.URL+"/owner")
	if status != http.StatusOK || !strings.Contains(page, "/owner/assets/") {
		t.Fatalf("signed-in /owner = %d, want React shell:\n%s", status, page)
	}
	state := ownerStateJSON(t, owner, srv.URL)
	if state["csrf"] == "" || state["mcp_url"] == "" || state["control"] == nil {
		t.Fatalf("state missing csrf/mcp_url/control: %v", state)
	}
	// No phone in tests: phone_error is reported, state still renders.
	if state["phone_error"] == nil {
		t.Fatalf("expected phone_error without a phone: %v", state)
	}
}

func TestOwnerActionCSRFAndPolicyAndPauseGate(t *testing.T) {
	app, _, srv := newTestApp(t)
	owner := ownerBrowser(t, srv)
	csrf := ownerStateJSON(t, owner, srv.URL)["csrf"].(string)

	if status, _ := ownerAction(t, owner, srv.URL, "", `{"action":"pairing_unlock"}`); status != http.StatusForbidden {
		t.Fatalf("action without CSRF = %d, want 403", status)
	}
	if status, out := ownerAction(t, owner, srv.URL, csrf, `{"action":"set_script_policy","script_policy":"full"}`); status != http.StatusOK || out["script_policy"] != "full" {
		t.Fatalf("set_script_policy = %d %v", status, out)
	}
	if status, _ := ownerAction(t, owner, srv.URL, csrf, `{"action":"set_script_policy","script_policy":"bogus"}`); status != http.StatusBadRequest {
		t.Fatalf("bogus policy = %d, want 400", status)
	}
	if status, _ := ownerAction(t, owner, srv.URL, csrf, `{"action":"nope"}`); status != http.StatusBadRequest {
		t.Fatalf("unknown action = %d, want 400", status)
	}
	// Paused: the owner page still answers (resume lives here), unlike /approve.
	app.setPaused(true)
	if status, _ := getPage(t, owner, srv.URL+"/owner"); status != http.StatusOK {
		t.Fatalf("paused /owner = %d, want 200", status)
	}
	if status, _ := getPage(t, owner, srv.URL+"/owner/api/state"); status != http.StatusOK {
		t.Fatalf("paused state = %d, want 200", status)
	}
}

func TestOwnerRevokeAllSignsOut(t *testing.T) {
	_, _, srv := newTestApp(t)
	owner := ownerBrowser(t, srv)
	csrf := ownerStateJSON(t, owner, srv.URL)["csrf"].(string)
	if status, _ := ownerAction(t, owner, srv.URL, csrf, `{"action":"revoke_all"}`); status != http.StatusOK {
		t.Fatalf("revoke_all = %d, want 200", status)
	}
	if status, _ := getPage(t, owner, srv.URL+"/owner/api/state"); status != http.StatusUnauthorized {
		t.Fatalf("state after revoke_all = %d, want 401", status)
	}
}
