package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func fixture(t *testing.T, port int, handler http.HandlerFunc) {
	t.Helper()
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: handler}
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() { _ = server.Close() })
}

func TestNoArbitraryURLRoleOrExtraArgument(t *testing.T) {
	for _, arguments := range [][]string{nil, {"http://127.0.0.1:9000/status"}, {"object", "http://example.invalid"}, {"metrics\n"}, {"localhost"}} {
		if _, _, err := destination(arguments); err != errArguments {
			t.Fatalf("arguments accepted: %q", arguments)
		}
	}
	client := clientFor("127.0.0.1:9000")
	transport := client.Transport.(*http.Transport)
	if transport.Proxy != nil {
		t.Fatal("proxy selection enabled")
	}
	if _, err := transport.DialContext(context.Background(), "tcp", "example.invalid:9000"); err == nil {
		t.Fatal("arbitrary address accepted")
	}
}

func TestObjectActualCRUDSignsOnlyOwnedIdentityAndRejectsInvalidKeys(t *testing.T) {
	identity := fixtureCredentials()
	t.Setenv("HTTP_PROXY", "http://192.0.2.1:1")
	t.Setenv("HTTPS_PROXY", "http://192.0.2.1:1")
	t.Setenv("ALL_PROXY", "http://192.0.2.1:1")
	var body []byte
	var mutex sync.Mutex
	exists := false
	var requests atomic.Int32
	fixture(t, 9000, func(w http.ResponseWriter, r *http.Request) {
		mutex.Lock()
		defer mutex.Unlock()
		requests.Add(1)
		if r.Header.Get("Proxy-Authorization") != "" || r.Header.Get("Cookie") != "" || r.URL.RawQuery != "" {
			t.Error("unexpected authentication or query")
		}
		if r.URL.Path == "/status" {
			_, _ = io.WriteString(w, "ok")
			return
		}
		payload, _ := io.ReadAll(r.Body)
		timestamp, err := time.Parse("20060102T150405Z", r.Header.Get("X-Amz-Date"))
		if err != nil || !strings.Contains(r.Header.Get("Authorization"), "Credential="+identity.AccessKey+"/") {
			w.WriteHeader(403)
			return
		}
		expected := r.Clone(context.Background())
		expected.Header = r.Header.Clone()
		sign(expected, payload, identity, timestamp)
		if expected.Header.Get("Authorization") != r.Header.Get("Authorization") || r.Header.Get("X-Amz-Content-Sha256") != sumHex(payload) {
			w.WriteHeader(403)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(payload))
		if !strings.HasPrefix(r.URL.Path, "/orphic-probe-") {
			t.Error("unexpected path")
			w.WriteHeader(400)
			return
		}
		object := strings.HasSuffix(r.URL.Path, "/probe.txt")
		switch {
		case r.Method == "PUT" && object:
			body, _ = io.ReadAll(r.Body)
			exists = true
			w.WriteHeader(200)
		case r.Method == "GET" && object && exists:
			_, _ = w.Write(body)
		case r.Method == "GET" && object:
			w.WriteHeader(404)
		case r.Method == "DELETE":
			exists = false
			w.WriteHeader(204)
		case r.Method == "PUT":
			w.WriteHeader(200)
		default:
			t.Error("unexpected method")
			w.WriteHeader(400)
		}
	})
	result, err := exerciseWithCredentials(context.Background(), []string{"object"}, &identity)
	if err != nil || result.Result != "passed" || len(result.S3) != 7 || requests.Load() != 10 {
		t.Fatalf("CRUD failed: %+v %v requests=%d", result, err, requests.Load())
	}
}

func TestMetricsQueryMustActuallyReturnVectorOne(t *testing.T) {
	fixture(t, 9090, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/-/ready" {
			_, _ = io.WriteString(w, "ready")
			return
		}
		if r.URL.Path != "/api/v1/query" || r.URL.Query().Get("query") != "vector(1)" {
			t.Error("unexpected query")
		}
		_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"value":[1,"1"]}]}}`)
	})
	if result, err := exercise(context.Background(), []string{"metrics"}); err != nil || !result.Prometheus["queryVectorOne"] {
		t.Fatalf("query failed: %+v %v", result, err)
	}
}

func TestRedirectTruncationOversizeAndWrongQueryFail(t *testing.T) {
	for _, kind := range []string{"redirect", "truncated", "oversized", "headers", "wrong-query"} {
		t.Run(kind, func(t *testing.T) {
			var requests atomic.Int32
			fixture(t, 9090, func(w http.ResponseWriter, r *http.Request) {
				requests.Add(1)
				switch kind {
				case "redirect":
					w.Header().Set("Location", "http://127.0.0.1:9090/forbidden")
					w.WriteHeader(302)
				case "truncated":
					w.Header().Set("Content-Length", "10")
					_, _ = io.WriteString(w, "short")
				case "headers":
					w.Header().Set("X-Oversized", strings.Repeat("x", 16384))
					_, _ = io.WriteString(w, "ok")
				case "oversized":
					_, _ = io.WriteString(w, strings.Repeat("x", maximumBody+1))
				case "wrong-query":
					if r.URL.Path == "/-/ready" {
						_, _ = io.WriteString(w, "ready")
						return
					}
					_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"value":[1,"2"]}]}}`)
				}
			})
			if _, err := exercise(context.Background(), []string{"metrics"}); err == nil {
				t.Fatal("invalid response accepted")
			}
			if kind == "redirect" && requests.Load() != 1 {
				t.Fatal("redirect followed")
			}
		})
	}
}

func TestContextDeadlineCoversStalledResponse(t *testing.T) {
	fixture(t, 9090, func(w http.ResponseWriter, r *http.Request) { time.Sleep(100 * time.Millisecond) })
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	start := time.Now()
	if _, err := exercise(ctx, []string{"metrics"}); err == nil {
		t.Fatal("stalled response accepted")
	}
	if time.Since(start) > 90*time.Millisecond {
		t.Fatal("context deadline ignored")
	}
}

func fixtureCredentials() credentials {
	return credentials{AccessKey: "UNITACCESS0000000000", SecretKey: strings.Repeat("1", 64), Bucket: "orphic-probe-" + strings.Repeat("a", 32)}
}

func TestSignatureV4MatchesIndependentStdlibFixture(t *testing.T) {
	identity := fixtureCredentials()
	req, _ := http.NewRequest("PUT", "http://127.0.0.1:9000/"+identity.Bucket+"/probe.txt", bytes.NewReader([]byte("fixture")))
	timestamp, _ := time.Parse("20060102T150405Z", "20261028T000000Z")
	sign(req, []byte("fixture"), identity, timestamp)
	if !strings.HasSuffix(req.Header.Get("Authorization"), ", Signature=d4e3ef5a7c781a3e55796288de8fbf60faa13f5cb0ee61bc720914ef8ebf8731") {
		t.Fatal("SigV4 differed from independent cryptographic fixture")
	}
	if req.Header.Get("X-Amz-Content-Sha256") != sumHex([]byte("fixture")) {
		t.Fatal("payload hash differs")
	}
}
