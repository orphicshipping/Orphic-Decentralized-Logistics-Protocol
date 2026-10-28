// Test-only fixed loopback service probe. Only owned synthetic credential files,
// never arbitrary destinations, credential arguments,
// proxy, cookie jar, redirects, DNS lookup or user-supplied HTTP path is accepted.
package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"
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

const credentialPath = "/run/orphic-probe-credentials.json"

type credentials struct {
	AccessKey string `json:"accessKey"`
	SecretKey string `json:"secretKey"`
	Bucket    string `json:"bucket"`
}

func loadCredentials() (*credentials, error) {
	info, err := os.Lstat(credentialPath)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0444 || info.Size() > 4096 {
		return nil, errors.New("owned synthetic credential file unavailable or invalid")
	}
	file, err := os.Open(credentialPath)
	if err != nil {
		return nil, errors.New("owned synthetic credential file unreadable")
	}
	defer file.Close()
	input, err := io.ReadAll(io.LimitReader(file, 4097))
	if err != nil || len(input) > 4096 {
		return nil, errors.New("owned synthetic credential file unreadable or exceeds bound")
	}
	decoder := json.NewDecoder(bytes.NewReader(input))
	decoder.DisallowUnknownFields()
	var value credentials
	if decoder.Decode(&value) != nil || decoder.Decode(&struct{}{}) != io.EOF || !regexp.MustCompile(`^[A-Za-z0-9]{16,64}$`).MatchString(value.AccessKey) || !regexp.MustCompile(`^[a-f0-9]{64}$`).MatchString(value.SecretKey) || !regexp.MustCompile(`^orphic-probe-[a-f0-9]{32}$`).MatchString(value.Bucket) {
		return nil, errors.New("owned synthetic credential schema invalid")
	}
	return &value, nil
}

func sumHex(value []byte) string {
	result := sha256.Sum256(value)
	return hex.EncodeToString(result[:])
}
func mac(key []byte, value string) []byte {
	h := hmac.New(sha256.New, key)
	_, _ = h.Write([]byte(value))
	return h.Sum(nil)
}

// AWS Signature V4 for the fixed path-style S3 requests below. Only the three
// explicitly named headers are signed; no token, proxy or user URL is accepted.
func sign(req *http.Request, payload []byte, identity credentials, now time.Time) {
	timestamp := now.UTC().Format("20060102T150405Z")
	date := now.UTC().Format("20060102")
	host := req.Host
	if host == "" {
		host = req.URL.Host
	}
	payloadHash := sumHex(payload)
	req.Header.Set("X-Amz-Date", timestamp)
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)
	headers := "host:" + host + "\nx-amz-content-sha256:" + payloadHash + "\nx-amz-date:" + timestamp + "\n"
	signed := "host;x-amz-content-sha256;x-amz-date"
	canonical := strings.Join([]string{req.Method, req.URL.EscapedPath(), req.URL.Query().Encode(), headers, signed, payloadHash}, "\n")
	scope := date + "/us-east-1/s3/aws4_request"
	text := "AWS4-HMAC-SHA256\n" + timestamp + "\n" + scope + "\n" + sumHex([]byte(canonical))
	key := mac(mac(mac(mac([]byte("AWS4"+identity.SecretKey), date), "us-east-1"), "s3"), "aws4_request")
	signature := hex.EncodeToString(mac(key, text))
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+identity.AccessKey+"/"+scope+", SignedHeaders="+signed+", Signature="+signature)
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

func request(ctx context.Context, client *http.Client, address, method, path string, payload []byte, seconds int, identity *credentials) (int, []byte, error) {
	bounded, cancel := context.WithTimeout(ctx, time.Duration(seconds)*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(bounded, method, "http://"+address+path, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, errors.New("request construction failed")
	}
	req.Header.Set("Connection", "close")
	if identity != nil {
		sign(req, payload, *identity, time.Now())
	}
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
	role, _, err := destination(arguments)
	if err != nil {
		return receipt{}, err
	}
	var identity *credentials
	if role == "object" {
		identity, err = loadCredentials()
		if err != nil {
			return receipt{}, err
		}
	}
	return exerciseWithCredentials(ctx, arguments, identity)
}

func exerciseWithCredentials(ctx context.Context, arguments []string, identity *credentials) (receipt, error) {
	role, address, err := destination(arguments)
	if err != nil {
		return receipt{}, err
	}
	client := clientFor(address)
	defer client.CloseIdleConnections()
	check := func(method, path string, body []byte, seconds, expected int) ([]byte, error) {
		status, actual, err := request(ctx, client, address, method, path, body, seconds, identity)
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
	if status, _, err := request(ctx, client, address, "GET", ready, nil, 5, nil); err != nil || status != 200 {
		return receipt{}, errors.New("fixed readiness request failed")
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
	if identity == nil {
		return receipt{}, errors.New("owned synthetic identity required")
	}
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return receipt{}, errors.New("private test nonce unavailable")
	}
	bucket := "/" + identity.Bucket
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
	badKey := *identity
	badKey.AccessKey = "ORPHICUNKNOWN000000000000"
	badSecret := *identity
	replacement := byte('0')
	if badSecret.SecretKey[0] == replacement {
		replacement = '1'
	}
	badSecret.SecretKey = string(replacement) + badSecret.SecretKey[1:]
	for _, rejected := range []*credentials{&badKey, &badSecret, nil} {
		status, _, err := request(ctx, client, address, "GET", object, nil, 5, rejected)
		if err != nil || status != 403 {
			return receipt{}, errors.New("invalid or absent S3 credentials were not denied")
		}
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
	result.S3 = map[string]bool{"bucketCreate": true, "objectPutGetDelete": true, "deletedObjectMissing": true, "bucketDelete": true, "wrongKeyDenied": true, "wrongSecretDenied": true, "anonymousDenied": true}
	return result, nil
}

func main() {
	if _, _, err := destination(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, errArguments)
		os.Exit(64)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Second)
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
