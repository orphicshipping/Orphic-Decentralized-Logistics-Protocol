package regression

import (
    "encoding/base64"
    "encoding/json"
    "math/big"
    "strings"
    "testing"

    jose "github.com/go-jose/go-jose/v4"
)

// This public JWK is small to construct and never invokes expensive private-key
// validation. The vulnerable release accepts its oversized RSA modulus; the
// fixed release rejects it before passing attacker-controlled values onward.
func TestRejectOversizedRSAJWK(t *testing.T) {
    modulus := new(big.Int).Lsh(big.NewInt(1), 4096)
    modulus.Add(modulus, big.NewInt(1))
    encoded, err := json.Marshal(map[string]string{
        "kty": "RSA",
        "n": base64.RawURLEncoding.EncodeToString(modulus.Bytes()),
        "e": "AQAB",
    })
    if err != nil { t.Fatal(err) }
    var key jose.JSONWebKey
    err = json.Unmarshal(encoded, &key)
    if err == nil || !strings.Contains(err.Error(), "modulus too large") {
        t.Fatalf("oversized RSA JWK was not rejected with the size-bound error: %v", err)
    }
}
