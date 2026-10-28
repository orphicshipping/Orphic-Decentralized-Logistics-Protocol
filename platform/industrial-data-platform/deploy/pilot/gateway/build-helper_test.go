package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func writeFixture(t *testing.T, root, relative, data string) string {
	t.Helper()
	file := filepath.Join(root, relative)
	if err := os.MkdirAll(filepath.Dir(file), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(data), 0644); err != nil {
		t.Fatal(err)
	}
	return file
}

func TestLicenseCustodyPreservesNestedNoticesAndRejectsEscape(t *testing.T) {
	root, out := t.TempDir(), t.TempDir()
	license := "Copyright Example\r\nMIT permission bytes\n"
	writeFixture(t, root, "LICENSE", license)
	writeFixture(t, root, "internal/NOTICE.txt", "Separate notice\n")
	writeFixture(t, root, "license.go", "package source")
	proofs, err := collectLicenses(root, out, "example.org/module", "v1.0.0")
	if err != nil || len(proofs) != 2 {
		t.Fatalf("license custody: %v, %d notices", err, len(proofs))
	}
	for _, proof := range proofs {
		b, err := os.ReadFile(filepath.Join(out, proof.Path))
		if err != nil {
			t.Fatal(err)
		}
		original, err := os.ReadFile(filepath.Join(root, proof.SourcePath))
		if err != nil {
			t.Fatal(err)
		}
		if string(b) != string(original) || digest(b) != proof.SHA256 {
			t.Fatal("notice bytes or custody hash changed")
		}
	}
	if _, err := collectLicenses(t.TempDir(), t.TempDir(), "example.org/missing", "v1.0.0"); err == nil {
		t.Fatal("missing dependency license must fail")
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(root, "outside")); err != nil {
		t.Fatal(err)
	}
	if _, err := collectLicenses(root, t.TempDir(), "example.org/module", "v1.0.0"); err == nil {
		t.Fatal("module symlink must fail")
	}
}

func TestRuntimeInventoryBindsAllPackagesAndRejectsMalformedStatus(t *testing.T) {
	root := t.TempDir()
	for i := 0; i < 14; i++ {
		writeFixture(t, root, fmt.Sprintf("pkg%d", i), fmt.Sprintf("Package: pkg%d\nVersion: 1.2.3\nArchitecture: amd64\n", i))
	}
	writeFixture(t, root, "pkg0.md5sums", "not a status record\n")
	proof, err := inventory(root)
	if err != nil || len(proof.Packages) != 14 || len(proof.Files) != 14 {
		t.Fatalf("inventory: %v", err)
	}
	writeFixture(t, root, "opaque", "unexpected opaque data\n")
	if _, err := inventory(root); err == nil {
		t.Fatal("opaque data must not be treated as package custody")
	}
	if err := os.Remove(filepath.Join(root, "opaque")); err != nil {
		t.Fatal(err)
	}
	writeFixture(t, root, "duplicate", "Package: pkg0\nVersion: 9.9\nArchitecture: amd64\n")
	if _, err := inventory(root); err == nil {
		t.Fatal("conflicting package inventory must fail")
	}
}

func TestSourceClosureRejectsMissingChangedExtraAndSymlinkedFiles(t *testing.T) {
	root := t.TempDir()
	manifest := sourceManifest{Contract: "orphic/oauth2-proxy-source/v1", Version: appVersion}
	for i := 0; i < 31; i++ {
		manifest.RequiredFlags = append(manifest.RequiredFlags, fmt.Sprintf("flag%d", i))
	}
	for i := 0; i < 200; i++ {
		name := fmt.Sprintf("source%d.go", i)
		writeFixture(t, root, name, "package example\n")
		manifest.Files = append(manifest.Files, sourceFile{Path: name, SHA256: digest([]byte("package example\n"))})
	}
	b, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	writeFixture(t, root, "orphic-source.json", string(b))
	if _, _, err := verifySource(root); err != nil {
		t.Fatal(err)
	}
	writeFixture(t, root, "source0.go", "package changed\n")
	if _, _, err := verifySource(root); err == nil {
		t.Fatal("changed source must fail")
	}
	writeFixture(t, root, "source0.go", "package example\n")
	if err := os.Remove(filepath.Join(root, "source0.go")); err != nil {
		t.Fatal(err)
	}
	if _, _, err := verifySource(root); err == nil {
		t.Fatal("missing source must fail")
	}
	writeFixture(t, root, "source0.go", "package example\n")
	writeFixture(t, root, "unrecorded", "extra")
	if _, _, err := verifySource(root); err == nil {
		t.Fatal("unrecorded source must fail")
	}
	if err := os.Remove(filepath.Join(root, "unrecorded")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(root, "source0.go")); err != nil {
		t.Fatal(err)
	}
	outside := writeFixture(t, t.TempDir(), "source.go", "package example\n")
	if err := os.Symlink(outside, filepath.Join(root, "source0.go")); err != nil {
		t.Fatal(err)
	}
	if _, _, err := verifySource(root); err == nil {
		t.Fatal("symlinked source must fail even if bytes match")
	}
}

func TestSourcePathsCannotEscapeManifest(t *testing.T) {
	for _, name := range []string{"../secret", "/secret", "nested/../../secret", "nested/../source.go", "nested\\secret", "source\n.go"} {
		if safeRelative(name) {
			t.Fatalf("unsafe source path accepted: %q", name)
		}
	}
	if !safeRelative("pkg/sessions/persistence/ticket.go") {
		t.Fatal("normal source path rejected")
	}
}

func TestRuntimeCustodyReadableDespiteRestrictiveBuilderUmask(t *testing.T) {
	root := t.TempDir()
	file := writeFixture(t, root, "nested/LICENSE", "retained bytes\r\n")
	if err := os.Chmod(filepath.Dir(file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(file, 0600); err != nil {
		t.Fatal(err)
	}
	if err := makeReadable(root); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{root, filepath.Dir(file)} {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0755 {
			t.Fatal("runtime custody directory is not traversable by its nonroot identity")
		}
	}
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0644 {
		t.Fatal("runtime custody notice is not readable by its nonroot identity")
	}
	b, err := os.ReadFile(file)
	if err != nil || string(b) != "retained bytes\r\n" {
		t.Fatal("permission normalization changed retained bytes")
	}
}
