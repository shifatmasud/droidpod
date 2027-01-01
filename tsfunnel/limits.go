package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/tls"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// Limits for the listener that faces the internet (or the tailnet). Everything
// here can be reached without a token, so each request is bounded in size and
// in how long it may take to arrive.
const (
	// maxTokenBody and maxAuthorizeBody are far above any real OAuth request.
	maxTokenBody     = 64 << 10
	maxAuthorizeBody = 64 << 10
	// maxMCPBody bounds one JSON-RPC request or batch. The largest real
	// payload is the text of phone_type.
	maxMCPBody = 1 << 20
	// publicBodyTimeout is how long a request body may take to arrive.
	publicBodyTimeout = 30 * time.Second
	// publicHeaderTimeout is how long the request line and headers may take.
	publicHeaderTimeout = 10 * time.Second
	// publicIdleTimeout closes keep-alive connections nobody is using. It is
	// longer than the idle timeout of the usual HTTP clients, so it is the
	// client that closes first and no request is lost to the race.
	publicIdleTimeout = 10 * time.Minute
	// maxPublicHeader bounds the request line and headers together.
	maxPublicHeader = 32 << 10
	// maxPublicConns bounds open connections, so that connections alone
	// cannot use up the memory of the phone. Each MCP session holds one
	// long-lived stream; this leaves room for far more than a phone serves.
	maxPublicConns = 256
)

// newPublicServer is the HTTP server for the public listener. It has no
// overall read or write timeout on purpose: GET /mcp is an event stream that
// stays open, and a tool call can take as long as the phone needs. The time
// limits are on the parts a client controls: the headers (here) and the body
// (readBody).
func newPublicServer(h http.Handler) *http.Server {
	// Multiplexing should not multiply the phone's previous upper bound on
	// concurrent handlers. Do not queue requests behind long-lived streams.
	active := make(chan struct{}, maxPublicConns)
	return &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if c, ok := r.Context().Value(tlsConnKey{}).(*limitedTLSConn); ok {
				probe := r.URL.Path == "/health" && r.Header.Get(probeHeader) == "1"
				c.stats.request(c.used.Swap(true), r.ProtoMajor, r.URL.Path == "/mcp", probe)
				if c.info != nil {
					c.info.requests.Add(1)
				}
			}
			select {
			case active <- struct{}{}:
				defer func() { <-active }()
			default:
				http.Error(w, "server busy", http.StatusServiceUnavailable)
				return
			}
			if r.Method == http.MethodPost && r.URL.Path == "/mcp" && acceptsGzip(r) {
				gw := &gzipResponseWriter{ResponseWriter: w}
				h.ServeHTTP(gw, r)
				gw.finish()
				return
			}
			h.ServeHTTP(w, r)
		}),
		// H2 PING after 20s idle keeps the persistent connection warm
		// through NAT and phone power-save (same period as TCP
		// keepalive in direct.go) instead of a cold wake per request.
		HTTP2: &http.HTTP2Config{MaxConcurrentStreams: 8, SendPingTimeout: keepalivePeriod},
		ErrorLog:          log.New(publicErrorLog{}, "", 0),
		ReadHeaderTimeout: publicHeaderTimeout,
		IdleTimeout:       publicIdleTimeout,
		MaxHeaderBytes:    maxPublicHeader,
		ConnContext:       markTLSConn,
	}
}

type tlsConnKey struct{}

// Keep the connection identity across requests (including concurrent HTTP/2
// streams). Only a TLS listener can supply the marker used by owner cookies.
func markTLSConn(ctx context.Context, c net.Conn) context.Context {
	switch conn := c.(type) {
	case *tls.Conn:
		return context.WithValue(ctx, tlsConnKey{}, c)
	case *limitedTLSConn:
		ctx = context.WithValue(ctx, tlsConnKey{}, c)
		if conn.info != nil {
			ctx = context.WithValue(ctx, connInfoKey{}, conn.info)
		}
		return ctx
	}
	return ctx
}

// connIsTLS reports whether the request arrived on a TLS connection that
// markTLSConn saw.
func connIsTLS(ctx context.Context) bool {
	return ctx.Value(tlsConnKey{}) != nil
}

// errBodyTooLarge and errBodyTimeout are the two ways readBody refuses.
var (
	errBodyTooLarge = errors.New("request body too large")
	errBodyTimeout  = errors.New("request body took too long")
)

// readBody reads a request body of at most limit bytes that has to arrive
// within timeout. Once the body is in, the deadline is taken off again: the
// server keeps reading the connection to notice a client that went away, and
// a deadline left in place would end a slow tool call as if the client had.
func readBody(w http.ResponseWriter, r *http.Request, limit int64, timeout time.Duration) ([]byte, error) {
	rc := http.NewResponseController(w)
	timed := timeout > 0 && rc.SetReadDeadline(time.Now().Add(timeout)) == nil
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err == nil {
		if timed {
			_ = rc.SetReadDeadline(time.Time{})
		}
		return raw, nil
	}
	// Close HTTP/1.x after an incomplete body. HTTP/2 has per-stream deadlines
	// and a refusal must leave unrelated streams on the connection alone.
	if r.ProtoMajor == 1 {
		w.Header().Set("Connection", "close")
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return nil, errBodyTooLarge
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return nil, errBodyTimeout
	}
	return nil, err
}

// bodyErrorStatus maps a readBody error to the HTTP status that reports it.
func bodyErrorStatus(err error) int {
	switch {
	case errors.Is(err, errBodyTooLarge):
		return http.StatusRequestEntityTooLarge
	case errors.Is(err, errBodyTimeout):
		return http.StatusRequestTimeout
	}
	return http.StatusBadRequest
}

// limitListener lets at most n accepted connections be open at once. Further
// connections wait in the listen queue until one closes.
func limitListener(ln net.Listener, n int) *limitedListener {
	return limitListenerPath(ln, n, "", nil)
}

// limitListenerPath is limitListener for one named data path
// (relay|direct|lan, see direct.go). A non-nil stats is shared across
// listeners so the control snapshot counts every path together.
func limitListenerPath(ln net.Listener, n int, path string, stats *transportStats) *limitedListener {
	return &limitedListener{Listener: ln, slots: make(chan struct{}, n), done: make(chan struct{}),
		path: path, shared: stats}
}

type limitedListener struct {
	net.Listener
	slots     chan struct{}
	done      chan struct{}
	closeOnce sync.Once
	stats     transportStats
	shared    *transportStats
	path      string
}

func (l *limitedListener) effectiveStats() *transportStats {
	if l.shared != nil {
		return l.shared
	}
	return &l.stats
}

func (l *limitedListener) Accept() (net.Conn, error) {
	select {
	case l.slots <- struct{}{}:
	case <-l.done:
		return nil, net.ErrClosed
	}
	c, err := l.Listener.Accept()
	if err != nil {
		<-l.slots
		return nil, err
	}
	lc := &limitedConn{Conn: c, release: func() { <-l.slots }}
	if tc, ok := c.(*tls.Conn); ok {
		tuneConn(tc.NetConn())
		at := time.Now()
		stats := l.effectiveStats()
		stats.accept(at)
		info := &connInfo{path: l.path, accepted: at}
		if addr, ok := c.RemoteAddr().(*net.TCPAddr); ok {
			if ip, ok := netip.AddrFromSlice(addr.IP); ok {
				info.remoteIP = ip.Unmap()
			}
		}
		return &limitedTLSConn{limitedConn: lc, conn: tc, stats: stats, accepted: at, info: info}, nil
	}
	tuneConn(c)
	return lc, nil
}

func (l *limitedListener) Close() error {
	l.closeOnce.Do(func() { close(l.done) })
	return l.Listener.Close()
}

type limitedConn struct {
	net.Conn
	once    sync.Once
	release func()
}

func (c *limitedConn) Close() error {
	err := c.Conn.Close()
	c.once.Do(c.release)
	return err
}

// gzipMinBytes is where compression pays: below it the CPU on a weak
// phone costs more than the bytes saved on a ~300ms path. Tree and
// screenshot JSON are far above it and shrink several-fold, which is
// whole round trips saved (the CDP/Appium lesson: payload size is
// latency when RTT is high). BestSpeed keeps M02s-class CPU cheap.
const gzipMinBytes = 4096

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		if strings.TrimSpace(strings.Split(part, ";")[0]) == "gzip" {
			return true
		}
	}
	return false
}

// gzipResponseWriter buffers one MCP POST answer so finish can choose
// gzip only when the body is large JSON. Streaming (GET /mcp) never
// goes through it. Unwrap keeps ResponseController deadlines working.
type gzipResponseWriter struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (g *gzipResponseWriter) WriteHeader(status int) {
	if g.status == 0 {
		g.status = status
	}
}

func (g *gzipResponseWriter) Write(p []byte) (int, error) {
	if g.status == 0 {
		g.status = http.StatusOK
	}
	return g.body.Write(p)
}

func (g *gzipResponseWriter) Unwrap() http.ResponseWriter { return g.ResponseWriter }

func (g *gzipResponseWriter) finish() {
	if g.status == 0 {
		g.status = http.StatusOK
	}
	body := g.body.Bytes()
	h := g.Header()
	if len(body) >= gzipMinBytes && strings.HasPrefix(h.Get("Content-Type"), "application/json") &&
		h.Get("Content-Encoding") == "" {
		var buf bytes.Buffer
		zw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
		if err == nil {
			_, _ = zw.Write(body)
			if zw.Close() == nil && buf.Len() < len(body) {
				h.Set("Content-Encoding", "gzip")
				h.Add("Vary", "Accept-Encoding")
				h.Del("Content-Length")
				g.ResponseWriter.WriteHeader(g.status)
				_, _ = g.ResponseWriter.Write(buf.Bytes())
				return
			}
		}
	}
	g.ResponseWriter.WriteHeader(g.status)
	_, _ = g.ResponseWriter.Write(body)
}
