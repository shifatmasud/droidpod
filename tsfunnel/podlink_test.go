package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func podTestLink() (*podLink, *time.Time) {
	now := time.Unix(1700000000, 0)
	link := newPodLink(func() time.Time { return now }, m02sPodBudgets)
	link.afterFunc = nil // fake clock: tests flush by hand
	return link, &now
}

func podNodes(texts ...string) []podNode {
	out := make([]podNode, len(texts))
	for i, text := range texts {
		out[i] = podNode{Class: "TextView", Text: text, Enabled: true, Bounds: [4]int{0, i * 100, 720, i*100 + 80}}
	}
	return out
}

func TestPodLinkSnapshotDiffSeqAndApply(t *testing.T) {
	link, now := podTestLink()
	events, unsub := link.subscribe()
	defer unsub()

	first := link.publish("com.example", podNodes("Home", "Search"), false)
	if first == nil || !first.Resync || first.Seq != 1 || first.BaseSeq != 0 {
		t.Fatalf("first publish = %+v, want resync snapshot seq 1", first)
	}
	if ev := <-events; ev.Kind != "resync" || ev.Diff.Seq != 1 {
		t.Fatalf("first event = %+v", ev)
	}
	// Unchanged publish: no seq bump, no event.
	if d := link.publish("com.example", podNodes("Home", "Search"), false); d != nil {
		t.Fatalf("unchanged publish diff = %+v, want nil", d)
	}
	if snap, _ := link.current(); snap.Seq != 1 {
		t.Fatalf("seq after unchanged = %d, want 1", snap.Seq)
	}

	*now = now.Add(50 * time.Millisecond)
	changed := podNodes("Home", "Search", "Results")
	changed[1].Bounds = [4]int{0, 120, 720, 200}
	diff := link.publish("com.example", changed, false)
	if diff == nil || diff.Resync || diff.Seq != 2 || diff.BaseSeq != 1 {
		t.Fatalf("diff = %+v, want seq 2 base 1", diff)
	}
	if len(diff.Added) != 1 || diff.Added[0].Text != "Results" || len(diff.Changed) != 1 || len(diff.Removed) != 0 {
		t.Fatalf("diff parts added=%+v changed=%+v removed=%v", diff.Added, diff.Changed, diff.Removed)
	}
	// A client holding seq 1 applies it; a client at another seq must resync.
	base := podSnapshot{Seq: 1, Package: "com.example", Nodes: assignPodKeys(podNodes("Home", "Search"))}
	applied, err := applyPodDiff(base, *diff)
	if err != nil || applied.Seq != 2 || len(applied.Nodes) != 3 {
		t.Fatalf("apply = %+v err=%v", applied, err)
	}
	if _, err := applyPodDiff(podSnapshot{Seq: 7}, *diff); !errors.Is(err, errPodResync) {
		t.Fatalf("gap apply err = %v, want errPodResync", err)
	}
}

func TestPodLinkCoalesceWindowKeepsLatest(t *testing.T) {
	link, now := podTestLink()
	link.publish("com.example", podNodes("A"), false)
	*now = now.Add(5 * time.Millisecond) // inside 16ms coalesce window
	if d := link.publish("com.example", podNodes("A", "B"), false); d != nil {
		t.Fatalf("coalesced publish = %+v, want nil until flush", d)
	}
	*now = now.Add(5 * time.Millisecond)
	if d := link.publish("com.example", podNodes("A", "C"), false); d != nil {
		t.Fatalf("second coalesced publish = %+v, want nil", d)
	}
	// Waiters/current see the latest immediately, before the diff emits.
	if snap, _ := link.current(); len(snap.Nodes) != 2 || snap.Nodes[1].Text != "C" {
		t.Fatalf("current during coalesce = %+v", snap)
	}
	diff := link.flush()
	if diff == nil || diff.Seq != 2 || len(diff.Added) != 1 || diff.Added[0].Text != "C" {
		t.Fatalf("flush diff = %+v, want one added C at seq 2 (B never emitted)", diff)
	}
	if st := link.status(); st["coalesced"].(uint64) < 1 {
		t.Fatalf("status coalesced = %v", st["coalesced"])
	}
}

func TestPodLinkOversizeAndPackageChangeResync(t *testing.T) {
	link, now := podTestLink()
	link.publish("com.example", podNodes("A"), false)
	*now = now.Add(time.Second)
	many := make([]string, 0, 100)
	for i := 0; i < 100; i++ {
		many = append(many, fmt.Sprintf("row-%d", i))
	}
	diff := link.publish("com.example", podNodes(many...), false)
	if diff == nil || !diff.Resync || diff.Reason != "diff_too_large" || diff.Snapshot == nil {
		t.Fatalf("oversize diff = %+v, want resync diff_too_large", diff)
	}
	*now = now.Add(time.Second)
	diff = link.publish("com.other", podNodes("X"), false)
	if diff == nil || !diff.Resync || diff.Reason != "package_changed" {
		t.Fatalf("package diff = %+v, want resync package_changed", diff)
	}
	if st := link.status(); st["resyncs"].(uint64) != 3 {
		t.Fatalf("resyncs = %v, want 3 (first + oversize + package)", st["resyncs"])
	}
}

func TestPodLinkConditionWaitNoSettle(t *testing.T) {
	link, _ := podTestLink()
	link.publish("com.example", podNodes("Loading"), false)

	// Already true: returns immediately.
	start := time.Now()
	if _, err := link.waitCondition(context.Background(), podCondition{Text: "Loading"}, time.Second); err != nil {
		t.Fatalf("immediate wait err = %v", err)
	}
	if time.Since(start) > 50*time.Millisecond {
		t.Fatalf("immediate wait took %s", time.Since(start))
	}

	// Becomes true on publish: wakes on the diff, not a poll/settle.
	done := make(chan error, 1)
	go func() {
		_, err := link.waitCondition(context.Background(),
			podCondition{Text: "Done", TextGone: "Loading"}, 5*time.Second)
		done <- err
	}()
	time.Sleep(20 * time.Millisecond)
	publishAt := time.Now()
	link.publish("com.example", podNodes("Done"), false)
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("wait err = %v", err)
		}
		if time.Since(publishAt) > 100*time.Millisecond {
			t.Fatalf("wait woke %s after publish", time.Since(publishAt))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("wait did not wake on publish")
	}

	// Timeout is a deadline, not a settle.
	if _, err := link.waitCondition(context.Background(), podCondition{Text: "Never"}, 30*time.Millisecond); !errors.Is(err, errPodWaitTimeout) {
		t.Fatalf("timeout err = %v", err)
	}
}

func TestPodLinkLeaseCursorRevokeHalt(t *testing.T) {
	link, now := podTestLink()
	if err := link.acquire("client-a", time.Minute); err != nil {
		t.Fatalf("acquire a: %v", err)
	}
	if err := link.acquire("client-b", time.Minute); !errors.Is(err, errPodLeaseBusy) {
		t.Fatalf("acquire b err = %v, want busy", err)
	}
	if err := link.checkInput("client-b"); !errors.Is(err, errPodLeaseBusy) {
		t.Fatalf("checkInput b err = %v", err)
	}
	if err := link.setCursor("client-b", 10, 20, "tap"); !errors.Is(err, errPodLeaseBusy) {
		t.Fatalf("cursor b err = %v", err)
	}
	// Cursor is latest-wins presence.
	_ = link.setCursor("client-a", 10, 20, "tap")
	_ = link.setCursor("client-a", 30, 40, "tap")
	if cur, ok := link.cursor(); !ok || cur.X != 30 || cur.Y != 40 {
		t.Fatalf("cursor = %+v ok=%v, want latest 30,40", cur, ok)
	}
	// Revoke halts that owner immediately; another owner may then drive.
	link.revoke("client-a")
	if err := link.checkInput("client-a"); !errors.Is(err, errPodRevoked) {
		t.Fatalf("checkInput revoked a err = %v", err)
	}
	if _, ok := link.cursor(); ok {
		t.Fatal("cursor survived revoke")
	}
	if err := link.acquire("client-b", time.Minute); err != nil {
		t.Fatalf("acquire b after revoke: %v", err)
	}
	// Pause halt blocks everyone and wakes waiters; resume clears it.
	link.publish("com.example", podNodes("Home"), false)
	waitDone := make(chan error, 1)
	go func() {
		_, err := link.waitCondition(context.Background(), podCondition{Text: "Never"}, 5*time.Second)
		waitDone <- err
	}()
	time.Sleep(10 * time.Millisecond)
	haltAt := time.Now()
	link.halt("paused")
	select {
	case err := <-waitDone:
		if !errors.Is(err, errPodHalted) {
			t.Fatalf("waiter err = %v, want halted", err)
		}
		if time.Since(haltAt) > 100*time.Millisecond {
			t.Fatalf("halt took %s to wake waiter (gate is 100ms)", time.Since(haltAt))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("halt did not wake waiter")
	}
	if err := link.checkInput("client-b"); !errors.Is(err, errPodHalted) {
		t.Fatalf("checkInput halted err = %v", err)
	}
	link.resume()
	if err := link.checkInput("client-b"); err != nil {
		t.Fatalf("checkInput after resume: %v", err)
	}
	// Lease expiry frees the screen.
	*now = now.Add(2 * time.Minute)
	if err := link.acquire("client-c", time.Minute); err != nil {
		t.Fatalf("acquire after expiry: %v", err)
	}
}

func TestPodLinkBudgetsM02s(t *testing.T) {
	b := m02sPodBudgets
	if b.Coalesce > 50*time.Millisecond || b.Coalesce < 16*time.Millisecond {
		t.Fatalf("coalesce = %s, want 16-50ms", b.Coalesce)
	}
	if b.MaxDiffBytes > 8192 || b.MaxSnapshotNodes > 300 {
		t.Fatalf("diff/snapshot budgets too big for M02s: %+v", b)
	}
	if b.VideoWidth > 540 || b.VideoHeight > 1200 || b.VideoFPS > 15 || b.VideoBitrateBps > 1500000 {
		t.Fatalf("video budget exceeds M02s: %+v", b)
	}
	// Snapshot is capped, never unbounded.
	link, _ := podTestLink()
	many := make([]podNode, 500)
	for i := range many {
		many[i] = podNode{Class: "TextView", Text: fmt.Sprintf("n%d", i), Enabled: true}
	}
	link.publish("com.example", many, true)
	if snap, _ := link.current(); len(snap.Nodes) > b.MaxSnapshotNodes {
		t.Fatalf("snapshot nodes = %d, cap %d", len(snap.Nodes), b.MaxSnapshotNodes)
	}
}

func TestPodSnapshotFromResultJSONAndBlocked(t *testing.T) {
	raw := json.RawMessage(`{"outcome":"sent","screen":{"format":"json","package":"com.example","truncated":false,"nodes":[
		{"node_id":1001,"class":"Button","text":"Search","res_id":"search","clickable":true,"enabled":true,"bounds":[0,0,720,100]},
		{"node_id":1002,"class":"EditText","text":"secret","password":true,"editable":true,"enabled":true,"bounds":[0,100,720,200]}
	]}}`)
	pkg, nodes, truncated, ok := podSnapshotFromResult(raw)
	if !ok || pkg != "com.example" || truncated || len(nodes) != 2 {
		t.Fatalf("parse pkg=%q nodes=%+v truncated=%v ok=%v", pkg, nodes, truncated, ok)
	}
	if nodes[1].Text != "" {
		t.Fatalf("password text kept: %q", nodes[1].Text)
	}
	// Compact screens are not parsed into a false diff.
	if _, _, _, ok := podSnapshotFromResult(json.RawMessage(
		`{"screen":{"format":"compact","package":"com.example","tree":"[1] Button \"Search\" [0,0,1,1]"}}`)); ok {
		t.Fatal("compact screen parsed as snapshot")
	}
	// A blocked screen publishes an empty resync, clearing prior text.
	pkg, nodes, _, ok = podSnapshotFromResult(json.RawMessage(
		`{"screen":{"format":"compact","package":"com.bank","error":"blocked_app","blocked_package":"com.bank","tree":""}}`))
	if !ok || pkg != "com.bank" || len(nodes) != 0 {
		t.Fatalf("blocked parse pkg=%q nodes=%v ok=%v", pkg, nodes, ok)
	}
	// Status never carries screen text.
	link, _ := podTestLink()
	link.publish("com.example", podNodes("PrivateLabel"), false)
	encoded, _ := json.Marshal(link.status())
	if strings.Contains(string(encoded), "PrivateLabel") {
		t.Fatalf("status leaks screen text: %s", encoded)
	}
}
