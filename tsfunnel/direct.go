package main

import (
	"context"
	"crypto/tls"
	"fmt"
	"log"
	"net"
	"net/netip"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

// Direct persistent connection, relay fallback.
//
// Funnel is the public rendezvous: connect/auth and the fallback data
// path for clients that can reach nothing else. It is a relay, so every
// request pays relay latency and TCP-over-TCP stalls. In Funnel mode the
// same handler therefore also listens for direct connections on
// directPort: on the tailnet (WireGuard peer-to-peer when NAT allows,
// DERP only when it does not) and on the LAN. A paired client keeps its
// Funnel-issued token, reconnects to direct_url or a lan_url once, and
// then holds ONE persistent HTTP/2 connection (keepalive below, 10m
// idle) instead of paying a relayed TCP+TLS handshake per request.
// Tailnet-only mode is already direct on :443 and gets no LAN listener:
// that would break its private promise.
//
// Every listener tags its connections with the path they arrived on, and
// phone_status reports it as transport.path (direct|lan|relay) with the
// peer RTT for tailnet peers, so a slow route is never a mystery.
const (
	pathRelay  = "relay"  // Tailscale Funnel ingress
	pathDirect = "direct" // tailnet listener (WireGuard, DERP only if NAT blocks)
	pathLAN    = "lan"    // local network listener

	directPort       = 8443
	keepalivePeriod  = 20 * time.Second
	peerPingCacheTTL = 30 * time.Second
)

// connInfo is what the accepting listener knows about one connection.
// It rides the request context so status can name the path this very
// request arrived on and prove the connection is being reused.
type connInfo struct {
	path     string
	remoteIP netip.Addr
	accepted time.Time
	requests atomic.Int64
}

type connInfoKey struct{}

func connInfoFromContext(ctx context.Context) *connInfo {
	if ctx == nil {
		return nil
	}
	info, _ := ctx.Value(connInfoKey{}).(*connInfo)
	return info
}

// tuneConn turns on TCP keepalive + Nagle-off where the transport
// supports it (LAN sockets; tsnet's netstack conns expose neither and
// keep their own WireGuard keepalive). 20s keepalive keeps a persistent
// connection warm through NAT and phone power-save instead of paying a
// cold wake on the next request.
func tuneConn(c net.Conn) {
	if k, ok := c.(interface{ SetKeepAlive(bool) error }); ok {
		_ = k.SetKeepAlive(true)
	}
	if k, ok := c.(interface{ SetKeepAlivePeriod(time.Duration) error }); ok {
		_ = k.SetKeepAlivePeriod(keepalivePeriod)
	}
	if k, ok := c.(interface{ SetNoDelay(bool) error }); ok {
		_ = k.SetNoDelay(true)
	}
}

// filterLANAddrs keeps private IPv4 addresses only: no loopback, no
// link-local, no public, and no tailnet CGNAT (that is direct_url).
func filterLANAddrs(in []netip.Addr) []netip.Addr {
	var out []netip.Addr
	for _, a := range in {
		a = a.Unmap()
		if a.Is4() && a.IsPrivate() && !a.IsLoopback() && !isTailnetAddr(a) {
			out = append(out, a)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Compare(out[j]) < 0 })
	return out
}

func isTailnetAddr(a netip.Addr) bool {
	return netip.PrefixFrom(netip.AddrFrom4([4]byte{100, 64, 0, 0}), 10).Contains(a)
}

func systemLANAddrs() []netip.Addr {
	ifaces, err := net.InterfaceAddrs()
	if err != nil {
		return nil
	}
	var addrs []netip.Addr
	for _, ia := range ifaces {
		if ipnet, ok := ia.(*net.IPNet); ok {
			if a, ok := netip.AddrFromSlice(ipnet.IP); ok {
				addrs = append(addrs, a)
			}
		}
	}
	return filterLANAddrs(addrs)
}

// peerPingResult is one disco ping to a tailnet peer: RTT plus whether
// the peer was reached direct (endpoint) or through a DERP relay.
type peerPingResult struct {
	latency  time.Duration
	endpoint string
	derp     string
}

type pingCache struct {
	mu      sync.Mutex
	ip      netip.Addr
	at      time.Time
	result  peerPingResult
	ok      bool
	pending bool
}

// transportInfo is the transport block of phone_status. It names the
// path this request arrived on, where a client should reconnect for a
// direct persistent connection, and (tailnet peers) the measured RTT.
func (a *App) transportInfo(ctx context.Context) map[string]any {
	info := map[string]any{
		"mode":           a.networkMode(),
		"port_rule":      a.portRule(),
		"persistent":     true,
		"keepalive_s":    int(keepalivePeriod / time.Second),
		"idle_timeout_s": int(publicIdleTimeout / time.Second),
	}
	host := hostOnly(a.publicBase)
	if host != "" {
		info["tls_name"] = host
		info["direct_url"] = fmt.Sprintf("https://%s:%d/mcp", host, directPort)
	}
	path := pathDirect
	if a.funnelMode {
		path = pathRelay
		if a.publicBase != "" {
			info["relay_url"] = a.publicBase + "/mcp"
		}
		info["direct_listening"] = a.directUp.Load()
		info["lan_listening"] = a.lanUp.Load()
		addrs := systemLANAddrs
		if a.lanAddrs != nil {
			addrs = a.lanAddrs
		}
		if lan := addrs(); len(lan) > 0 {
			urls := make([]string, 0, len(lan))
			for _, addr := range lan {
				urls = append(urls, fmt.Sprintf("https://%s:%d/mcp", addr, directPort))
			}
			info["lan_urls"] = urls
		}
	} else {
		// Already direct on :443; the :8443 direct_url would be wrong.
		delete(info, "direct_url")
		if a.publicBase != "" {
			info["direct_url"] = a.publicBase + "/mcp"
		}
	}
	if conn := connInfoFromContext(ctx); conn != nil && conn.path != "" {
		path = conn.path
		info["conn_requests"] = conn.requests.Load()
		if !conn.accepted.IsZero() {
			info["conn_age_ms"] = time.Since(conn.accepted).Milliseconds()
		}
		if conn.path == pathDirect && conn.remoteIP.IsValid() {
			if res, ok := a.cachedPeerPing(ctx, conn.remoteIP); ok {
				info["rtt_ms"] = res.latency.Milliseconds()
				if res.derp != "" && res.endpoint == "" {
					info["peer_path"] = pathRelay
				} else {
					info["peer_path"] = pathDirect
				}
			}
		}
	}
	info["path"] = path
	return info
}

// cachedPeerPing never blocks the request on a probe: control traffic
// must not wait for diagnostics (scrcpy/CDP keep control and telemetry
// on separate planes). A stale or missing result starts one background
// disco ping; the next status call reports it. Before this, a cache
// miss added the full ping RTT (or a 3s timeout) to phone_status, and
// tailnet-only mode never set peerPing at all, so rtt_ms/peer_path
// were always missing exactly where the direct path matters most.
func (a *App) cachedPeerPing(ctx context.Context, ip netip.Addr) (peerPingResult, bool) {
	if a.peerPing == nil {
		return peerPingResult{}, false
	}
	a.pingCache.mu.Lock()
	fresh := a.pingCache.ok && a.pingCache.ip == ip && time.Since(a.pingCache.at) < peerPingCacheTTL
	res, ok := a.pingCache.result, a.pingCache.ok && a.pingCache.ip == ip
	if !fresh && !a.pingCache.pending {
		a.pingCache.pending = true
		go a.refreshPeerPing(ip)
	}
	a.pingCache.mu.Unlock()
	return res, ok
}

func (a *App) refreshPeerPing(ip netip.Addr) {
	pctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	res, err := a.peerPing(pctx, ip)
	a.pingCache.mu.Lock()
	a.pingCache.pending = false
	if err == nil {
		a.pingCache.ip, a.pingCache.at, a.pingCache.result, a.pingCache.ok = ip, time.Now(), res, true
	}
	a.pingCache.mu.Unlock()
}

// setPeerPing wires the disco ping used for rtt_ms/peer_path proof.
// It runs in every mode: tailnet-only is already direct, and its
// status must still prove direct-vs-DERP instead of staying silent.
func (a *App) setPeerPing(lc *local.Client) {
	a.peerPing = func(ctx context.Context, ip netip.Addr) (peerPingResult, error) {
		res, err := lc.Ping(ctx, ip, tailcfg.PingDisco)
		if err != nil {
			return peerPingResult{}, err
		}
		if res.Err != "" {
			return peerPingResult{}, fmt.Errorf("ping: %s", res.Err)
		}
		return peerPingResult{
			latency:  time.Duration(res.LatencySeconds * float64(time.Second)),
			endpoint: res.Endpoint,
			derp:     res.DERPRegionCode,
		}, nil
	}
}

// startDirectListeners brings up the tailnet + LAN direct listeners in
// Funnel mode. Best-effort by design: a failure here must never break
// the Funnel connect/auth path, it only leaves clients on the relay,
// and transport.direct_listening/lan_listening say so honestly.
func (a *App) startDirectListeners(srv *tsnet.Server, lc *local.Client, stats *transportStats) {
	a.setPeerPing(lc)
	cfg := publicTLSConfig(lc.GetCertificate)
	if ln, err := srv.Listen("tcp", fmt.Sprintf(":%d", directPort)); err != nil {
		log.Printf("[Transport] direct tailnet listener unavailable, relay only")
	} else {
		a.directUp.Store(true)
		go func() {
			_ = newPublicServer(a).Serve(limitListenerPath(tls.NewListener(ln, cfg), maxPublicConns, pathDirect, stats))
		}()
	}
	if ln, err := net.Listen("tcp", fmt.Sprintf(":%d", directPort)); err != nil {
		log.Printf("[Transport] LAN listener unavailable")
	} else {
		a.lanUp.Store(true)
		go func() {
			_ = newPublicServer(a).Serve(limitListenerPath(tls.NewListener(ln, cfg), maxPublicConns, pathLAN, stats))
		}()
	}
}

// networkMode names the current network mode in the words agents see in
// Settings, so no client has to guess it from ports or URLs.
func (a *App) networkMode() string {
	if a.funnelMode {
		return "public_funnel"
	}
	return "tailnet_only"
}

// portRule states which ports exist in the current mode, plainly enough
// that an agent never invents a :8443 URL in Tailnet Only mode.
func (a *App) portRule() string {
	if a.funnelMode {
		return "Public Funnel mode: relay on port 443, direct tailnet/LAN on port 8443. Use transport.direct_url exactly."
	}
	return "Tailnet Only mode: direct on port 443 only. No 8443 listener, no Funnel/cloud route. Use transport.direct_url exactly; never add :8443."
}
