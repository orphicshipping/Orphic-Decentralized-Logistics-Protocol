package persistence

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/oauth2-proxy/oauth2-proxy/v7/pkg/apis/options"
	"github.com/oauth2-proxy/oauth2-proxy/v7/pkg/encryption"
)

// This exercises the real Redis ticket issuance/verification seam without a
// Redis server or an identity provider. In v7.12.0 makeCookie signed the empty
// Cookie.Secret instead of reading SecretFile; CSRF could still succeed while
// the issued session ticket failed on the next authenticated request.
func TestOrphicFileBackedTicketSecret(t *testing.T) {
	secret := []byte("0123456789abcdef0123456789abcdef")
	secretPath := filepath.Join(t.TempDir(), "cookie-secret")
	if err := os.WriteFile(secretPath, secret, 0600); err != nil {
		t.Fatal(err)
	}
	opts := &options.Cookie{
		Name: "__Host-orphic_twin_session", SecretFile: secretPath,
		Path: "/", Secure: true, HTTPOnly: true, SameSite: "lax", Expire: time.Hour,
	}
	ticket, err := newTicket(opts)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "https://orphic-stack.test/oauth2/callback", nil)
	cookie, err := ticket.makeCookie(req, ticket.encodeTicket(), opts.Expire, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if opts.Secret != "" {
		t.Fatal("test requires an unpopulated inline Secret")
	}
	if !cookie.Secure || !cookie.HttpOnly || cookie.Domain != "" || cookie.Path != "/" || cookie.SameSite != http.SameSiteLaxMode {
		t.Fatal("session ticket lost required host-only secure cookie attributes")
	}
	if _, _, ok := encryption.Validate(cookie, "", opts.Expire); ok {
		t.Fatal("file-backed ticket must not authenticate with an empty secret")
	}
	request := httptest.NewRequest(http.MethodGet, "https://orphic-stack.test/", nil)
	request.AddCookie(cookie)
	decoded, err := decodeTicketFromRequest(request, opts)
	if err != nil {
		t.Fatalf("issued file-backed session ticket must authenticate: %v", err)
	}
	if decoded.id != ticket.id || !bytes.Equal(decoded.secret, ticket.secret) {
		t.Fatal("session ticket identity changed across the request boundary")
	}

	if err := os.WriteFile(secretPath, []byte(strings.Repeat("z", 32)), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := decodeTicketFromRequest(request, opts); err == nil {
		t.Fatal("a ticket signed with an earlier file secret must not authenticate after rotation")
	}
}

func TestOrphicMissingFileBackedTicketSecret(t *testing.T) {
	opts := &options.Cookie{
		Name: "__Host-orphic_twin_session", SecretFile: filepath.Join(t.TempDir(), "missing"),
		Path: "/", Secure: true, HTTPOnly: true, SameSite: "lax", Expire: time.Hour,
	}
	ticket, err := newTicket(opts)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "https://orphic-stack.test/oauth2/callback", nil)
	if cookie, err := ticket.makeCookie(req, ticket.encodeTicket(), opts.Expire, time.Now()); err == nil || cookie != nil {
		t.Fatal("an unreadable file secret must fail issuance instead of signing with an empty secret")
	}
}
