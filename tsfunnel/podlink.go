package main

// PodLink is the realtime state/control core shared by the pods (slice 1:
// DroidPod). The screen is single-writer and ephemeral, so state sync is
// snapshot + sequenced diffs with resync on gap/overflow, not CRDT merge:
//
//   - state plane: one snapshot, then added/changed/removed diffs, each
//     with a monotonic seq and the base seq it applies to. Bursts coalesce
//     inside the budget window (latest wins); an oversize diff or a
//     package change becomes a resync snapshot instead of a mega-diff.
//   - control plane: condition waits evaluated on the diff stream. A
//     waiter wakes on the publish that satisfies it; there is no settle
//     or poll in this path (the device side wakes on accessibility
//     events, see UiEventSignal).
//   - presence plane: one lease owner, latest-wins cursor, and a halt
//     (pause) / revoke gate that stops input and wakes waiters at once.
//
// The existing MCP tools stay as the compatibility shim over this core:
// every phone result that carries a JSON screen publishes a snapshot
// here, and phone_status reports the core's seq/budgets. Compact trees
// are not parsed back into nodes (their text form is for reading, and a
// guessed parse would invent diffs); a blocked screen publishes an
// empty resync so no earlier text survives in the core.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

var (
	errPodResync      = errors.New("podlink: sequence gap, resync required")
	errPodWaitTimeout = errors.New("podlink: condition did not hold within the timeout")
	errPodHalted      = errors.New("podlink: input halted")
	errPodLeaseBusy   = errors.New("podlink: another client holds the screen lease")
	errPodRevoked     = errors.New("podlink: access revoked")
)

// podBudgets caps every realtime plane for the weakest phone we target
// (Galaxy M02s, Android 10, 720x1600): tree-only by default, video only
// while a human watches, and degrade fps -> resolution -> tree-only.
type podBudgets struct {
	Coalesce         time.Duration
	MaxDiffNodes     int
	MaxDiffBytes     int
	MaxSnapshotNodes int
	VideoWidth       int
	VideoHeight      int
	VideoFPS         int
	VideoBitrateBps  int
}

var m02sPodBudgets = podBudgets{
	Coalesce:         16 * time.Millisecond,
	MaxDiffNodes:     64,
	MaxDiffBytes:     8192,
	MaxSnapshotNodes: 300,
	VideoWidth:       540,
	VideoHeight:      1200,
	VideoFPS:         15,
	VideoBitrateBps:  1500000,
}

// podNode is one semantic tree node. Key is stable across captures of
// the same screen (resource id + class, else class + label, plus an
// occurrence index); node_id is capture-local and never part of it.
type podNode struct {
	Key       string `json:"key"`
	NodeID    int    `json:"node_id,omitempty"`
	Class     string `json:"class"`
	Text      string `json:"text,omitempty"`
	Desc      string `json:"desc,omitempty"`
	Hint      string `json:"hint,omitempty"`
	ResID     string `json:"res_id,omitempty"`
	Bounds    [4]int `json:"bounds"`
	Clickable bool   `json:"clickable,omitempty"`
	Editable  bool   `json:"editable,omitempty"`
	Focused   bool   `json:"focused,omitempty"`
	Enabled   bool   `json:"enabled"`
	Password  bool   `json:"password,omitempty"`
}

type podSnapshot struct {
	Seq       uint64    `json:"seq"`
	Package   string    `json:"package"`
	At        time.Time `json:"at"`
	Nodes     []podNode `json:"nodes"`
	Truncated bool      `json:"truncated,omitempty"`
}

// podDiff applies to exactly BaseSeq. A resync diff carries the full
// snapshot and applies to any base.
type podDiff struct {
	Seq      uint64       `json:"seq"`
	BaseSeq  uint64       `json:"base_seq"`
	Package  string       `json:"package"`
	Added    []podNode    `json:"added,omitempty"`
	Changed  []podNode    `json:"changed,omitempty"`
	Removed  []string     `json:"removed,omitempty"`
	Resync   bool         `json:"resync,omitempty"`
	Reason   string       `json:"reason,omitempty"`
	Snapshot *podSnapshot `json:"snapshot,omitempty"`
}

type podCursor struct {
	Owner  string    `json:"owner"`
	X      int       `json:"x"`
	Y      int       `json:"y"`
	Intent string    `json:"intent,omitempty"`
	At     time.Time `json:"at"`
}

type podEvent struct {
	Kind   string // "diff", "resync", "cursor", "halt", "resume", "revoke"
	Diff   *podDiff
	Cursor *podCursor
	Reason string
}

// podCondition is a wait predicate over a snapshot: every set field
// must hold. Text matches text/desc/hint (case-insensitive contains),
// the same reading phone_wait gives a plain text condition.
type podCondition struct {
	Text      string
	TextGone  string
	Package   string
	ResID     string
	Class     string
	Clickable *bool
	Editable  *bool
}

func (c podCondition) matches(s podSnapshot) bool {
	if c.Package != "" && c.Package != s.Package {
		return false
	}
	hasText := func(needle string) bool {
		needle = strings.ToLower(needle)
		for _, n := range s.Nodes {
			for _, field := range []string{n.Text, n.Desc, n.Hint} {
				if strings.Contains(strings.ToLower(field), needle) {
					return true
				}
			}
		}
		return false
	}
	if c.Text != "" && !hasText(c.Text) {
		return false
	}
	if c.TextGone != "" && hasText(c.TextGone) {
		return false
	}
	if c.ResID == "" && c.Class == "" && c.Clickable == nil && c.Editable == nil {
		return true
	}
	for _, n := range s.Nodes {
		if c.ResID != "" && n.ResID != c.ResID {
			continue
		}
		if c.Class != "" && n.Class != c.Class {
			continue
		}
		if c.Clickable != nil && n.Clickable != *c.Clickable {
			continue
		}
		if c.Editable != nil && n.Editable != *c.Editable {
			continue
		}
		return true
	}
	return false
}

// assignPodKeys gives every node its stable key and blanks password
// text defensively (the phone already never reads it back).
func assignPodKeys(nodes []podNode) []podNode {
	out := make([]podNode, len(nodes))
	seen := map[string]int{}
	for i, n := range nodes {
		if n.Password {
			n.Text = ""
		}
		base := n.ResID + "|" + n.Class
		if n.ResID == "" {
			label := n.Text
			if label == "" {
				label = n.Desc
			}
			if label == "" {
				label = n.Hint
			}
			base = "|" + n.Class + "|" + label
		}
		occurrence := seen[base]
		seen[base] = occurrence + 1
		n.Key = fmt.Sprintf("%s#%d", base, occurrence)
		out[i] = n
	}
	return out
}

func podNodesEqual(a, b []podNode) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		// node_id is capture-local; a new capture of the same screen
		// is not a change.
		x, y := a[i], b[i]
		x.NodeID, y.NodeID = 0, 0
		if x != y {
			return false
		}
	}
	return true
}

// diffPodSnapshots computes the diff from base to next, or a resync
// when the diff would exceed the M02s budget.
func diffPodSnapshots(base, next podSnapshot, budgets podBudgets) podDiff {
	d := podDiff{Seq: next.Seq, BaseSeq: base.Seq, Package: next.Package}
	if base.Package != next.Package {
		d.Resync, d.Reason = true, "package_changed"
		snap := next
		d.Snapshot = &snap
		return d
	}
	before := make(map[string]podNode, len(base.Nodes))
	for _, n := range base.Nodes {
		before[n.Key] = n
	}
	after := make(map[string]bool, len(next.Nodes))
	bytes := 0
	for _, n := range next.Nodes {
		after[n.Key] = true
		old, known := before[n.Key]
		switch {
		case !known:
			d.Added = append(d.Added, n)
			bytes += len(n.Key) + len(n.Text) + len(n.Desc) + len(n.Hint) + 48
		default:
			x, y := old, n
			x.NodeID, y.NodeID = 0, 0
			if x != y {
				d.Changed = append(d.Changed, n)
				bytes += len(n.Key) + len(n.Text) + len(n.Desc) + len(n.Hint) + 48
			}
		}
	}
	for _, n := range base.Nodes {
		if !after[n.Key] {
			d.Removed = append(d.Removed, n.Key)
			bytes += len(n.Key) + 8
		}
	}
	if len(d.Added)+len(d.Changed)+len(d.Removed) > budgets.MaxDiffNodes || bytes > budgets.MaxDiffBytes {
		d = podDiff{Seq: next.Seq, BaseSeq: base.Seq, Package: next.Package,
			Resync: true, Reason: "diff_too_large"}
		snap := next
		d.Snapshot = &snap
	}
	return d
}

// applyPodDiff folds a diff into a client's snapshot. A base mismatch
// is errPodResync: the client asks for a fresh snapshot, it never
// guesses.
func applyPodDiff(cur podSnapshot, d podDiff) (podSnapshot, error) {
	if d.Resync {
		if d.Snapshot == nil {
			return cur, errPodResync
		}
		return *d.Snapshot, nil
	}
	if d.BaseSeq != cur.Seq {
		return cur, errPodResync
	}
	removed := make(map[string]bool, len(d.Removed))
	for _, k := range d.Removed {
		removed[k] = true
	}
	changed := make(map[string]podNode, len(d.Changed))
	for _, n := range d.Changed {
		changed[n.Key] = n
	}
	out := podSnapshot{Seq: d.Seq, Package: d.Package, At: cur.At}
	for _, n := range cur.Nodes {
		if removed[n.Key] {
			continue
		}
		if c, ok := changed[n.Key]; ok {
			n = c
		}
		out.Nodes = append(out.Nodes, n)
	}
	out.Nodes = append(out.Nodes, d.Added...)
	return out, nil
}

type podLink struct {
	mu        sync.Mutex
	now       func() time.Time
	afterFunc func(time.Duration, func()) *time.Timer
	budgets   podBudgets

	seq       uint64 // last emitted seq
	emitted   podSnapshot
	hasState  bool
	pending   *podSnapshot // coalesced latest, seq not yet emitted
	lastEmit  time.Time
	flushAt   *time.Timer
	subs      map[chan podEvent]struct{}
	changed   chan struct{} // closed+recreated on every state change
	diffs     uint64
	resyncs   uint64
	coalesced uint64

	// specIndex is speculative prep, reversible only: a read-only
	// selector index over the latest snapshot so wait/find resolve in
	// O(1). It sends no input, is rebuilt on every publish, and is
	// dropped on halt/revoke/blocked screens so no text outlives it.
	specIndex      map[string][]podNode
	specIndexNodes int

	leaseOwner  string
	leaseExpiry time.Time
	revoked     map[string]bool
	halted      bool
	haltReason  string
	cursorState *podCursor
}

func newPodLink(now func() time.Time, budgets podBudgets) *podLink {
	if now == nil {
		now = time.Now
	}
	return &podLink{
		now: now, afterFunc: time.AfterFunc, budgets: budgets,
		subs: map[chan podEvent]struct{}{}, changed: make(chan struct{}),
		revoked: map[string]bool{},
	}
}

// podLinkCore is the App's one PodLink, created lazily so tests that
// build an App directly still work.
func (a *App) podLinkCore() *podLink {
	if link := a.podlink.Load(); link != nil {
		return link
	}
	link := newPodLink(func() time.Time { return a.now() }, m02sPodBudgets)
	if a.podlink.CompareAndSwap(nil, link) {
		return link
	}
	return a.podlink.Load()
}

func (l *podLink) broadcastLocked(ev podEvent) {
	for ch := range l.subs {
		select {
		case ch <- ev:
		default:
			// A slow consumer never stalls capture or input: it gets
			// a resync marker instead of the diff it missed.
			if ev.Kind == "diff" || ev.Kind == "resync" {
				select {
				case <-ch:
				default:
				}
				select {
				case ch <- podEvent{Kind: "resync", Reason: "consumer_lag"}:
				default:
				}
			}
		}
	}
	close(l.changed)
	l.changed = make(chan struct{})
}

func (l *podLink) subscribe() (<-chan podEvent, func()) {
	ch := make(chan podEvent, 8)
	l.mu.Lock()
	l.subs[ch] = struct{}{}
	l.mu.Unlock()
	return ch, func() {
		l.mu.Lock()
		delete(l.subs, ch)
		l.mu.Unlock()
	}
}

// publish records a fresh capture. It returns the emitted diff, or nil
// when the capture was unchanged or coalesced into the pending latest
// (flush emits it when the window closes). Current/waiters always see
// the latest capture immediately.
func (l *podLink) publish(pkg string, nodes []podNode, truncated bool) *podDiff {
	if len(nodes) > l.budgets.MaxSnapshotNodes {
		nodes = nodes[:l.budgets.MaxSnapshotNodes]
		truncated = true
	}
	next := podSnapshot{Package: pkg, At: l.now(), Nodes: assignPodKeys(nodes), Truncated: truncated}

	l.mu.Lock()
	defer l.mu.Unlock()
	latest := l.emitted
	if l.pending != nil {
		latest = *l.pending
	}
	if l.hasState && latest.Package == next.Package && podNodesEqual(latest.Nodes, next.Nodes) {
		// Freshness: a confirming capture refreshes the snapshot age
		// even though nothing changed and no diff is emitted.
		if l.pending != nil {
			l.pending.At = next.At
		} else {
			l.emitted.At = next.At
		}
		return nil
	}
	l.rebuildSpecIndexLocked(next.Nodes)
	next.Seq = l.seq + 1
	if l.hasState && l.now().Sub(l.lastEmit) < l.budgets.Coalesce {
		l.pending = &next
		l.coalesced++
		if l.flushAt == nil && l.afterFunc != nil {
			wait := l.budgets.Coalesce - l.now().Sub(l.lastEmit)
			l.flushAt = l.afterFunc(wait, func() { l.flush() })
		}
		// Wake condition waiters now; only the diff emission coalesces.
		close(l.changed)
		l.changed = make(chan struct{})
		return nil
	}
	return l.emitLocked(next)
}

func (l *podLink) emitLocked(next podSnapshot) *podDiff {
	var d podDiff
	if !l.hasState {
		d = podDiff{Seq: next.Seq, BaseSeq: 0, Package: next.Package,
			Resync: true, Reason: "snapshot"}
		snap := next
		d.Snapshot = &snap
	} else {
		d = diffPodSnapshots(l.emitted, next, l.budgets)
	}
	l.seq = next.Seq
	l.emitted = next
	l.hasState = true
	l.pending = nil
	l.lastEmit = l.now()
	if l.flushAt != nil {
		l.flushAt.Stop()
		l.flushAt = nil
	}
	if d.Resync {
		l.resyncs++
	} else {
		l.diffs++
	}
	kind := "diff"
	if d.Resync {
		kind = "resync"
	}
	out := d
	l.broadcastLocked(podEvent{Kind: kind, Diff: &out, Reason: d.Reason})
	return &out
}

// flush emits the coalesced pending snapshot, if any.
func (l *podLink) flush() *podDiff {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.pending == nil {
		return nil
	}
	return l.emitLocked(*l.pending)
}

// current returns the latest capture (pending included) and whether
// any capture has been published.
func (l *podLink) current() (podSnapshot, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.pending != nil {
		return *l.pending, true
	}
	return l.emitted, l.hasState
}

// waitCondition blocks until cond holds on the latest snapshot, the
// deadline passes, ctx ends, or input halts. It wakes on publish/halt
// only: no settle, no poll.
func (l *podLink) waitCondition(ctx context.Context, cond podCondition, timeout time.Duration) (podSnapshot, error) {
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	for {
		l.mu.Lock()
		if l.halted {
			l.mu.Unlock()
			return podSnapshot{}, errPodHalted
		}
		snap, ok := l.emitted, l.hasState
		if l.pending != nil {
			snap, ok = *l.pending, true
		}
		if ok && cond.matches(snap) {
			l.mu.Unlock()
			return snap, nil
		}
		changed := l.changed
		l.mu.Unlock()
		select {
		case <-changed:
		case <-deadline.C:
			return podSnapshot{}, errPodWaitTimeout
		case <-ctx.Done():
			return podSnapshot{}, ctx.Err()
		}
	}
}

// --- lease, cursor, revoke/halt gate ---

func (l *podLink) leaseHeldLocked(owner string) bool {
	return l.leaseOwner != "" && l.leaseOwner != owner && l.now().Before(l.leaseExpiry)
}

func (l *podLink) acquire(owner string, ttl time.Duration) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.halted {
		return errPodHalted
	}
	if l.revoked[owner] {
		return errPodRevoked
	}
	if l.leaseHeldLocked(owner) {
		return errPodLeaseBusy
	}
	l.leaseOwner = owner
	l.leaseExpiry = l.now().Add(ttl)
	return nil
}

func (l *podLink) heartbeat(owner string, ttl time.Duration) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.leaseOwner != owner {
		return errPodLeaseBusy
	}
	l.leaseExpiry = l.now().Add(ttl)
	return nil
}

func (l *podLink) release(owner string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.leaseOwner == owner {
		l.leaseOwner = ""
		l.cursorState = nil
	}
}

// revoke stops owner ("" = everyone) from driving: its lease and
// cursor go at once and checkInput refuses it until it is paired
// again under a new identity. Other owners are undisturbed.
func (l *podLink) revoke(owner string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if owner == "" {
		l.leaseOwner = ""
		l.cursorState = nil
		l.broadcastLocked(podEvent{Kind: "revoke", Reason: "all"})
		return
	}
	l.revoked[owner] = true
	if l.leaseOwner == owner {
		l.leaseOwner = ""
		l.cursorState = nil
	}
	l.broadcastLocked(podEvent{Kind: "revoke", Reason: owner})
}

// halt is the owner pause: input stops and waiters wake immediately.
func (l *podLink) halt(reason string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.halted {
		return
	}
	l.halted, l.haltReason = true, reason
	l.cursorState = nil
	l.specIndex, l.specIndexNodes = nil, 0
	l.broadcastLocked(podEvent{Kind: "halt", Reason: reason})
}

func (l *podLink) resume() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.halted {
		return
	}
	l.halted, l.haltReason = false, ""
	l.broadcastLocked(podEvent{Kind: "resume"})
}

// checkInput is the gate every input passes before it is sent.
func (l *podLink) checkInput(owner string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.halted {
		return errPodHalted
	}
	if l.revoked[owner] {
		return errPodRevoked
	}
	if l.leaseHeldLocked(owner) {
		return errPodLeaseBusy
	}
	return nil
}

// setCursor records presence, latest-wins and lossy by design.
func (l *podLink) setCursor(owner string, x, y int, intent string) error {
	if err := l.checkInput(owner); err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	cur := &podCursor{Owner: owner, X: x, Y: y, Intent: intent, At: l.now()}
	l.cursorState = cur
	l.broadcastLocked(podEvent{Kind: "cursor", Cursor: cur})
	return nil
}

func (l *podLink) cursor() (podCursor, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.cursorState == nil {
		return podCursor{}, false
	}
	return *l.cursorState, true
}

// status is metadata only: counts, seq and budgets, never screen text.
func (l *podLink) status() map[string]any {
	l.mu.Lock()
	defer l.mu.Unlock()
	snap, ok := l.emitted, l.hasState
	if l.pending != nil {
		snap, ok = *l.pending, true
	}
	st := map[string]any{
		"seq":          l.seq,
		"has_snapshot": ok,
		"diffs":        l.diffs,
		"resyncs":      l.resyncs,
		"coalesced":    l.coalesced,
		"halted":       l.halted,
		"budgets": map[string]any{
			"coalesce_ms":        l.budgets.Coalesce.Milliseconds(),
			"max_diff_nodes":     l.budgets.MaxDiffNodes,
			"max_diff_bytes":     l.budgets.MaxDiffBytes,
			"max_snapshot_nodes": l.budgets.MaxSnapshotNodes,
			"video_max":          fmt.Sprintf("%dx%d@%dfps", l.budgets.VideoWidth, l.budgets.VideoHeight, l.budgets.VideoFPS),
			"video_max_bps":      l.budgets.VideoBitrateBps,
		},
	}
	if ok {
		age := l.now().Sub(snap.At)
		st["package"] = snap.Package
		st["node_count"] = len(snap.Nodes)
		st["snapshot_age_ms"] = age.Milliseconds()
		// Tree-diff freshness: fresh means a capture verified this
		// exact screen within the fast-path window.
		st["fresh"] = age <= podFreshWindow
		st["stale_after_ms"] = podFreshWindow.Milliseconds()
		st["pending"] = l.pending != nil
	}
	st["speculative_index_nodes"] = l.specIndexNodes
	if l.leaseOwner != "" && l.now().Before(l.leaseExpiry) {
		st["lease_held"] = true
	}
	if l.cursorState != nil {
		st["cursor"] = map[string]any{"x": l.cursorState.X, "y": l.cursorState.Y, "intent": l.cursorState.Intent}
	}
	return st
}

// podInputActions are the phone actions that drive the screen; the
// PodLink halt/revoke gate applies to exactly these.
var podInputActions = map[string]bool{
	"click": true, "type": true, "scroll": true, "drag": true,
	"pinch": true, "key": true, "global_action": true,
	"open_app": true, "open_url": true, "read_list": true,
	// Notification actions/replies stay outside the screen lease,
	// exactly as the MCP lease treats them.
}

// podSnapshotFromResult extracts a publishable snapshot from a phone
// RPC result: a JSON-format screen, or a blocked screen (empty, so
// prior text is cleared). Compact screens return ok=false.
func podSnapshotFromResult(raw json.RawMessage) (pkg string, nodes []podNode, truncated bool, ok bool) {
	var result struct {
		Screen *struct {
			Format         string    `json:"format"`
			Package        string    `json:"package"`
			BlockedPackage string    `json:"blocked_package"`
			Error          string    `json:"error"`
			Truncated      bool      `json:"truncated"`
			Nodes          []podNode `json:"nodes"`
		} `json:"screen"`
	}
	if json.Unmarshal(raw, &result) != nil || result.Screen == nil {
		return "", nil, false, false
	}
	sc := result.Screen
	if sc.Error == "blocked_app" {
		pkg = sc.BlockedPackage
		if pkg == "" {
			pkg = sc.Package
		}
		return pkg, nil, false, true
	}
	if sc.Format != "json" || sc.Nodes == nil {
		return "", nil, false, false
	}
	for i := range sc.Nodes {
		if sc.Nodes[i].Password {
			sc.Nodes[i].Text = ""
		}
	}
	return sc.Package, sc.Nodes, sc.Truncated, true
}

// publishResult feeds one phone result into the core; results without
// a JSON/blocked screen change nothing.
func (a *App) publishPodResult(raw json.RawMessage) bool {
	if pkg, nodes, truncated, ok := podSnapshotFromResult(raw); ok {
		a.podLinkCore().publish(pkg, nodes, truncated)
		return true
	}
	return false
}

// refreshPodSnapshotSoon keeps PodLink fresh after input actions whose
// result carried no JSON screen (return_tree:false script steps): the
// snapshot otherwise froze at its last tree read while the screen moved.
// Debounced single-flight: a burst of inputs refreshes once, 200ms after
// the last one, so it never contends with the next step's RPC.
func (a *App) refreshPodSnapshotSoon() {
	a.refreshPodSnapshotAfter(200 * time.Millisecond)
}

func (a *App) refreshPodSnapshotAfter(debounce time.Duration) {
	a.podRefreshAt.Store(a.now().UnixMilli())
	if !a.podRefreshRunning.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer a.podRefreshRunning.Store(false)
		for {
			time.Sleep(debounce)
			if a.now().UnixMilli()-a.podRefreshAt.Load() < debounce.Milliseconds() {
				continue
			}
			if a.isPaused() {
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			_, _ = a.callPhoneRPC(ctx, "get_tree", map[string]any{"format": "json", "settle": "none"})
			cancel()
			if a.now().UnixMilli()-a.podRefreshAt.Load() >= debounce.Milliseconds() {
				return
			}
		}
	}()
}

// podFreshWindow is how long a verified snapshot counts as fresh for
// condition fast paths and status.
const podFreshWindow = 300 * time.Millisecond

// rebuildSpecIndexLocked indexes the latest snapshot by text, desc and
// resource id (all lower-cased) for speculative O(1) resolution.
func (l *podLink) rebuildSpecIndexLocked(nodes []podNode) {
	if len(nodes) == 0 {
		l.specIndex, l.specIndexNodes = nil, 0
		return
	}
	index := make(map[string][]podNode, len(nodes)*2)
	count := 0
	for _, n := range nodes {
		keys := map[string]bool{}
		for _, k := range []string{n.Text, n.Desc, n.ResID} {
			if k = strings.ToLower(strings.TrimSpace(k)); k != "" {
				keys[k] = true
			}
		}
		if len(keys) == 0 {
			continue
		}
		count++
		for k := range keys {
			index[k] = append(index[k], n)
		}
	}
	l.specIndex, l.specIndexNodes = index, count
}

// speculativeLookup resolves a label/resource id from the speculative
// index. Read-only and reversible: a miss costs nothing, a hit is only
// a hint the caller still verifies against the live screen.
func (l *podLink) speculativeLookup(key string) []podNode {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.halted {
		return nil
	}
	return append([]podNode(nil), l.specIndex[strings.ToLower(strings.TrimSpace(key))]...)
}

// speculativePrefetchDue reports whether a reversible read-only tree
// prefetch is worth it: no snapshot or a stale one, never while paused
// or halted. The prefetch only reads (get_tree settle:none); discarding
// it changes nothing on the phone.
func (a *App) speculativePrefetchDue() bool {
	if a.isPaused() {
		return false
	}
	link := a.podLinkCore()
	link.mu.Lock()
	halted := link.halted
	link.mu.Unlock()
	if halted {
		return false
	}
	snap, ok := link.current()
	return !ok || a.now().Sub(snap.At) > time.Second
}

// speculativePrep warms the tree diffs before the first step of a lease
// so its wait/find hits a fresh snapshot instead of paying a cold read.
// Single-flight with the input refresh; debounced briefly so a burst of
// lease acquires prefetches once.
func (a *App) speculativePrep() {
	if !a.speculativePrefetchDue() {
		return
	}
	a.refreshPodSnapshotAfter(50 * time.Millisecond)
}

// podWaitFastPath answers a script wait from the latest snapshot when
// it is fresh (<=300ms) and the condition already holds. Selector
// forms the snapshot cannot judge exactly (regex, desc/hint, within,
// exact, index) never take the fast path.
func (a *App) podWaitFastPath(params map[string]any) (map[string]any, bool) {
	for _, k := range []string{"text_regex", "desc", "hint", "within", "exact", "index"} {
		if _, present := params[k]; present {
			return nil, false
		}
	}
	var cond podCondition
	cond.Text, _ = params["text"].(string)
	cond.TextGone, _ = params["text_gone"].(string)
	cond.Package, _ = params["package"].(string)
	cond.ResID, _ = params["res_id"].(string)
	cond.Class, _ = params["class"].(string)
	if v, ok := params["clickable"].(bool); ok {
		cond.Clickable = &v
	}
	if v, ok := params["editable"].(bool); ok {
		cond.Editable = &v
	}
	if cond == (podCondition{}) {
		return nil, false
	}
	link := a.podLinkCore()
	snap, ok := link.current()
	if !ok || a.now().Sub(snap.At) > 300*time.Millisecond {
		return nil, false
	}
	if !cond.matches(snap) {
		return nil, false
	}
	return map[string]any{"matched": true, "waited_ms": 0, "podlink_seq": snap.Seq}, true
}
