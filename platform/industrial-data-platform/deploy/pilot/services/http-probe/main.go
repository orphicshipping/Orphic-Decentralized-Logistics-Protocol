// Test-only fixed loopback service probe. No arbitrary destination, credentials,
// proxy, cookie jar, redirects, DNS lookup or user-supplied HTTP path is accepted.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"
)

const maximumBody = 65536

var errArguments = errors.New("expected one fixed service profile: object or metrics")

type receipt struct {
	Contract   string          `json:"contract"`
	Role       string          `json:"role"`
	Result     string          `json:"result"`
	Readiness  bool            `json:"readiness"`
	S3         map[string]bool `json:"s3,omitempty"`
	Prometheus map[string]bool `json:"prometheus,omitempty"`
}

func destination(arguments []string) (string, string, error) {
	if len(arguments) != 1 {
		return "", "", errArguments
	}
	switch arguments[0] {
	case "object":
		return "object", "127.0.0.1:9000", nil
	case "metrics":
		return "metrics", "127.0.0.1:9090", nil
	default:
		return "", "", errArguments
	}
}

func clientFor(address string) *http.Client {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	transport := &http.Transport{
		Proxy:                  nil,
		DisableKeepAlives:      true,
		MaxResponseHeaderBytes: 8192,
		DialContext: func(ctx context.Context, network, requested string) (net.Conn, error) {
			if network != "tcp" || requested != address {
				return nil, errors.New("destination refused")
			}
			return dialer.DialContext(ctx, "tcp4", address)
		},
	}
	return &http.Client{
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func request(ctx context.Context, client *http.Client, address, method, path string, payload []byte, seconds int) (int, []byte, error) {
	bounded, cancel := context.WithTimeout(ctx, time.Duration(seconds)*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(bounded, method, "http://"+address+path, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, errors.New("request construction failed")
	}
	req.Header.Set("Connection", "close")
	response, err := client.Do(req)
	if err != nil {
		return 0, nil, errors.New("fixed loopback request failed or exceeded deadline")
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maximumBody+1))
	if err != nil || len(body) > maximumBody {
		return 0, nil, errors.New("response body incomplete or exceeds bound")
	}
	if response.StatusCode >= 300 && response.StatusCode < 400 {
		return 0, nil, errors.New("redirect refused")
	}
	return response.StatusCode, body, nil
}

func exercise(ctx context.Context, arguments []string) (receipt, error) {
	role, address, err := destination(arguments)
	if err != nil {
		return receipt{}, err
	}
	client := clientFor(address)
	defer client.CloseIdleConnections()
	check := func(method, path string, body []byte, seconds, expected int) ([]byte, error) {
		status, actual, err := request(ctx, client, address, method, path, body, seconds)
		if err != nil {
			return nil, err
		}
		if status != expected {
			return nil, fmt.Errorf("fixed service request returned unexpected status %d", status)
		}
		return actual, nil
	}
	result := receipt{Contract: "orphic.fixed-service-http-probe.v1", Role: role, Result: "passed"}
	ready := "/-/ready"
	if role == "object" {
		ready = "/status"
	}
	if _, err := check("GET", ready, nil, 5, 200); err != nil {
		return receipt{}, err
	}
	result.Readiness = true
	if role == "metrics" {
		body, err := check("GET", "/api/v1/query?query=vector%281%29", nil, 5, 200)
		if err != nil {
			return receipt{}, err
		}
		var parsed struct {
			Status string `json:"status"`
			Data   struct {
				Result []struct {
					Value []json.RawMessage `json:"value"`
				} `json:"result"`
			} `json:"data"`
		}
		if json.Unmarshal(body, &parsed) != nil || parsed.Status != "success" || len(parsed.Data.Result) != 1 || len(parsed.Data.Result[0].Value) != 2 || string(parsed.Data.Result[0].Value[1]) != `"1"` {
			return receipt{}, errors.New("query did not evaluate vector one")
		}
		result.Prometheus = map[string]bool{"queryVectorOne": true}
		return result, nil
	}
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return receipt{}, errors.New("private test nonce unavailable")
	}
	bucket := "/orphic-probe-" + hex.EncodeToString(nonce)
	object := bucket + "/probe.txt"
	payload := []byte("orphic isolated payload " + hex.EncodeToString(nonce) + "\n")
	if _, err := check("PUT", bucket, nil, 5, 200); err != nil {
		return receipt{}, err
	}
	// A new Seaweed master intentionally delays its initial volume ID allocation
	// for about 15 seconds. This first actual object write has a 30-second bound.
	if _, err := check("PUT", object, payload, 30, 200); err != nil {
		return receipt{}, err
	}
	actual, err := check("GET", object, nil, 5, 200)
	if err != nil {
		return receipt{}, err
	}
	if !bytes.Equal(actual, payload) {
		return receipt{}, errors.New("object read differs from private written bytes")
	}
	if _, err := check("DELETE", object, nil, 5, 204); err != nil {
		return receipt{}, err
	}
	if _, err := check("GET", object, nil, 5, 404); err != nil {
		return receipt{}, err
	}
	if _, err := check("DELETE", bucket, nil, 5, 204); err != nil {
		return receipt{}, err
	}
	result.S3 = map[string]bool{"bucketCreate": true, "objectPutGetDelete": true, "deletedObjectMissing": true, "bucketDelete": true}
	return result, nil
}

func main() {
	if _, _, err := destination(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, errArguments)
		os.Exit(64)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 70*time.Second)
	defer cancel()
	result, err := exercise(ctx, os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "isolated service probe failed:", err)
		os.Exit(1)
	}
	if json.NewEncoder(os.Stdout).Encode(result) != nil {
		os.Exit(1)
	}
}
