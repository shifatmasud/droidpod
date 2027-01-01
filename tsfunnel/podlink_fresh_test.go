package main

import (
	"testing"
	"time"
)

// A fresh capture that confirms the same screen must refresh snapshot
// freshness: age measures "when did we last verify", not "when did the
// screen last change". Otherwise diffs look stale while they are exact.
func TestPodLinkUnchangedPublishRefreshesFreshness(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	link := newPodLink(func() time.Time { return now }, m02sPodBudgets)
	nodes := []podNode{{Class: "android.widget.TextView", Text: "15", Bounds: [4]int{0, 0, 10, 10}}}
	link.publish("com.example.calc", nodes, false)
	now = now.Add(5 * time.Second)
	if d := link.publish("com.example.calc", nodes, false); d != nil {
		t.Fatalf("unchanged publish emitted a diff: %+v", d)
	}
	st := link.status()
	if st["snapshot_age_ms"] != int64(0) {
		t.Fatalf("snapshot_age_ms = %v, want 0 after confirming capture", st["snapshot_age_ms"])
	}
	if st["fresh"] != true {
		t.Fatalf("fresh = %v, want true", st["fresh"])
	}
	now = now.Add(2 * time.Second)
	st = link.status()
	if st["fresh"] != false || st["snapshot_age_ms"] != int64(2000) {
		t.Fatalf("stale status = fresh %v age %v", st["fresh"], st["snapshot_age_ms"])
	}
}

// Speculative prep is reversible only: a read-only selector index built
// from the latest snapshot, dropped the moment the screen is blocked or
// input halts. It never sends input and never outlives its snapshot.
func TestPodLinkSpeculativeIndexLifecycle(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	link := newPodLink(func() time.Time { return now }, m02sPodBudgets)
	link.publish("com.example.calc", []podNode{
		{Class: "android.widget.Button", Text: "7", ResID: "digit_7", Clickable: true, Bounds: [4]int{0, 0, 10, 10}},
		{Class: "android.widget.TextView", Text: "15", ResID: "formula", Bounds: [4]int{0, 10, 10, 20}},
	}, false)
	if got := link.speculativeLookup("digit_7"); len(got) != 1 || got[0].Text != "7" {
		t.Fatalf("speculativeLookup(digit_7) = %+v", got)
	}
	if got := link.speculativeLookup("15"); len(got) != 1 || got[0].ResID != "formula" {
		t.Fatalf("speculativeLookup(15) = %+v", got)
	}
	if st := link.status(); st["speculative_index_nodes"] != 2 {
		t.Fatalf("speculative_index_nodes = %v, want 2", st["speculative_index_nodes"])
	}
	// Blocked screen publishes empty: the index must not retain text.
	link.publish("com.example.bank", nil, false)
	if got := link.speculativeLookup("digit_7"); len(got) != 0 {
		t.Fatalf("index retained blocked-screen nodes: %+v", got)
	}
	// Halt drops speculative prep too.
	link.publish("com.example.calc", []podNode{{Class: "B", Text: "7", ResID: "digit_7"}}, false)
	link.halt("paused")
	if got := link.speculativeLookup("digit_7"); len(got) != 0 {
		t.Fatalf("index survived halt: %+v", got)
	}
}

// Speculative prefetch only fires when the snapshot is actually stale,
// the server is not paused/halted, and no refresh is already running.
func TestSpeculativePrefetchGate(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	app := &App{now: func() time.Time { return now }}
	link := app.podLinkCore()
	if !app.speculativePrefetchDue() {
		t.Fatal("no snapshot: prefetch should be due")
	}
	link.publish("com.example.calc", []podNode{{Class: "B", Text: "7"}}, false)
	if app.speculativePrefetchDue() {
		t.Fatal("fresh snapshot: prefetch must not fire")
	}
	now = now.Add(2 * time.Second)
	if !app.speculativePrefetchDue() {
		t.Fatal("stale snapshot: prefetch should be due")
	}
	app.setPaused(true)
	if app.speculativePrefetchDue() {
		t.Fatal("paused: speculative prep must not fire")
	}
}
