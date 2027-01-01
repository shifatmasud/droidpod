package main

import (
	"context"
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

// The direct listeners (tailnet + LAN on :8443) must tag every connection
// with the path it arrived on, keep it persistent across requests, and
// never change the Funnel relay path.
func TestDirectListenerTagsPathAndReusesConnection(t *testing.T) {
	paths := make(chan string, 4)
	reqs := make(chan int64, 4)
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		info := connInfoFromContext(r.Context())
		if info == nil {
			paths <- ""
			reqs <- 0
		} else {
			paths <- info.path
			reqs <- info.requests.Load()
		}
		_, _ = io.WriteString(w, "ok")
	})
	raw, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	seed := httptest.NewTLSServer(http.NotFoundHandler())
	cert := seed.TLS.Certificates[0]
	tr := seed.Client().Transport.(*http.Transport).Clone()
	seed.Close()
	ln := limitListenerPath(tls.NewListener(raw, &tls.Config{Certificates: []tls.Certificate{cert}}),
		4, pathLAN, nil)
	srv := newPublicServer(h)
	go func() { _ = srv.Serve(ln) }()
	defer srv.Close()

	client := &http.Client{Transport: tr}
	for i := 0; i < 2; i++ {
		resp, err := client.Get("https://" + raw.Addr().String() + "/mcp")
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		if got := <-paths; got != pathLAN {
			t.Fatalf("request %d path = %q, want %q", i, got, pathLAN)
		}
		if got, want := <-reqs, int64(i+1); got != want {
			t.Fatalf("request %d conn_requests = %d, want %d (persistent connection)", i, got, want)
		}
	}
}

func TestTransportInfoAdvertisesDirectAndRelay(t *testing.T) {
	app := &App{publicBase: "https://droidpod.example.ts.net", funnelMode: true}
	app.lanAddrs = func() []netip.Addr {
		return []netip.Addr{netip.MustParseAddr("192.168.1.20"), netip.MustParseAddr("10.0.0.5")}
	}
	info := app.transportInfo(context.Background())
	if info["path"] != pathRelay {
		t.Fatalf("path = %v, want relay for a request with no direct conn", info["path"])
	}
	if info["direct_url"] != "https://droidpod.example.ts.net:8443/mcp" {
		t.Fatalf("direct_url = %v", info["direct_url"])
	}
	if info["relay_url"] != "https://droidpod.example.ts.net/mcp" {
		t.Fatalf("relay_url = %v", info["relay_url"])
	}
	lan, _ := info["lan_urls"].([]string)
	if len(lan) != 2 || lan[0] != "https://192.168.1.20:8443/mcp" {
		t.Fatalf("lan_urls = %v", info["lan_urls"])
	}
	if info["keepalive_s"] != 20 || info["persistent"] != true {
		t.Fatalf("keepalive/persistent = %v %v", info["keepalive_s"], info["persistent"])
	}
	if info["mode"] != "public_funnel" {
		t.Fatalf("mode = %v, want public_funnel", info["mode"])
	}
	if rule, _ := info["port_rule"].(string); !strings.Contains(rule, "8443") {
		t.Fatalf("port_rule = %v", info["port_rule"])
	}
	if info["tls_name"] != "droidpod.example.ts.net" {
		t.Fatalf("tls_name = %v (LAN clients verify the cert against this name)", info["tls_name"])
	}
}

// Tailnet-mode phones are already direct and must not advertise a LAN
// listener that would break the tailnet-only promise.
func TestTransportInfoTailnetModeHasNoLAN(t *testing.T) {
	app := &App{publicBase: "https://droidpod.example.ts.net", funnelMode: false}
	app.lanAddrs = func() []netip.Addr { return []netip.Addr{netip.MustParseAddr("192.168.1.20")} }
	info := app.transportInfo(context.Background())
	if info["path"] != pathDirect {
		t.Fatalf("path = %v, want direct", info["path"])
	}
	if _, ok := info["lan_urls"]; ok {
		t.Fatalf("tailnet mode advertised lan_urls: %v", info["lan_urls"])
	}
	if _, ok := info["relay_url"]; ok {
		t.Fatalf("tailnet mode advertised relay_url: %v", info["relay_url"])
	}
	if info["mode"] != "tailnet_only" {
		t.Fatalf("mode = %v, want tailnet_only", info["mode"])
	}
	if info["direct_url"] != "https://droidpod.example.ts.net/mcp" {
		t.Fatalf("direct_url = %v, want port 443 with no :8443", info["direct_url"])
	}
	if rule, _ := info["port_rule"].(string); !strings.Contains(rule, "never add :8443") {
		t.Fatalf("port_rule = %v", info["port_rule"])
	}
	if got := app.mcpInstructions(); !strings.HasPrefix(got, "Current network mode: Tailnet Only.") {
		t.Fatalf("instructions do not name the mode first: %.80q", got)
	}
}

func TestLANAddrFilterKeepsOnlyPrivateIPv4(t *testing.T) {
	in := []netip.Addr{
		netip.MustParseAddr("192.168.0.9"),
		netip.MustParseAddr("127.0.0.1"),
		netip.MustParseAddr("100.101.2.3"), // tailnet CGNAT, not LAN
		netip.MustParseAddr("8.8.8.8"),
		netip.MustParseAddr("169.254.1.1"),
		netip.MustParseAddr("172.16.0.4"),
		netip.MustParseAddr("::1"),
	}
	got := filterLANAddrs(in)
	if len(got) != 2 || got[0].String() != "172.16.0.4" || got[1].String() != "192.168.0.9" {
		t.Fatalf("filterLANAddrs = %v", got)
	}
}

// RTT + direct-vs-DERP for a tailnet peer comes from a disco ping, cached
// so phone_status never pings on every call.
func TestPeerPingCachedAndClassified(t *testing.T) {
	calls := 0
	app := &App{publicBase: "https://droidpod.example.ts.net", funnelMode: true}
	app.peerPing = func(ctx context.Context, ip netip.Addr) (peerPingResult, error) {
		calls++
		return peerPingResult{latency: 42 * time.Millisecond, endpoint: "203.0.113.7:41641"}, nil
	}
	ctx := context.WithValue(context.Background(), connInfoKey{}, &connInfo{
		path: pathDirect, remoteIP: netip.MustParseAddr("100.101.2.3"), accepted: time.Now(),
	})
	for i := 0; i < 2; i++ {
		info := app.transportInfo(ctx)
		if info["path"] != pathDirect || info["peer_path"] != pathDirect {
			t.Fatalf("path/peer_path = %v %v", info["path"], info["peer_path"])
		}
		if info["rtt_ms"] != int64(42) {
			t.Fatalf("rtt_ms = %v, want 42", info["rtt_ms"])
		}
	}
	if calls != 1 {
		t.Fatalf("ping calls = %d, want 1 (cached)", calls)
	}

	app.peerPing = func(ctx context.Context, ip netip.Addr) (peerPingResult, error) {
		return peerPingResult{latency: 90 * time.Millisecond, derp: "sin"}, nil
	}
	app.pingCache = pingCache{}
	info := app.transportInfo(ctx)
	if info["peer_path"] != pathRelay || info["rtt_ms"] != int64(90) {
		t.Fatalf("DERP peer_path/rtt = %v %v, want relay/90", info["peer_path"], info["rtt_ms"])
	}
}

type fakeKeepaliveConn struct {
	net.Conn
	keepAlive bool
	period    time.Duration
	noDelay   bool
}

func (c *fakeKeepaliveConn) SetKeepAlive(v bool) error                { c.keepAlive = v; return nil }
func (c *fakeKeepaliveConn) SetKeepAlivePeriod(d time.Duration) error { c.period = d; return nil }
func (c *fakeKeepaliveConn) SetNoDelay(v bool) error                  { c.noDelay = v; return nil }

func TestTuneConnSetsKeepaliveAndNoDelay(t *testing.T) {
	c := &fakeKeepaliveConn{}
	tuneConn(c)
	if !c.keepAlive || c.period != 20*time.Second || !c.noDelay {
		t.Fatalf("tuneConn = %+v, want keepalive 20s + nodelay", c)
	}
	if !strings.Contains(pathRelay+pathDirect+pathLAN, "relay") {
		t.Fatal("path labels changed")
	}
}
