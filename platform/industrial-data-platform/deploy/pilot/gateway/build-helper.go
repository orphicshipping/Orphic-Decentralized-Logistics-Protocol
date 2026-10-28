// Build-only custody and qualification helper. This is never copied into the
// runtime image. It uses the pinned Go standard library and no extra module.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"debug/buildinfo"
	"debug/elf"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

const appVersion = "v7.15.5-orphic.2"
const goVersion = "go1.26.10"
const joseVersion = "v4.1.6"
const joseSum = "h1:sNRkftxFJxwsILiQukqp5z83QBSmntVwmgRY7AqBDO4="
const netVersion = "v0.60.0"
const netSum = "h1:79p50tfZlm0J9YfoDsSi639qSXNGVwEzOPLCxM2FsYU="

type sourceFile struct {
	Path           string `json:"path"`
	SHA256         string `json:"sha256"`
	UpstreamSHA256 string `json:"upstreamSha256,omitempty"`
	Disposition    string `json:"disposition"`
}
type sourceManifest struct {
	Contract      string       `json:"contract"`
	Version       string       `json:"version"`
	RequiredFlags []string     `json:"requiredFlags"`
	Files         []sourceFile `json:"files"`
}
type fileProof struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
}
type licenseProof struct {
	fileProof
	ModulePath    string `json:"modulePath"`
	ModuleVersion string `json:"moduleVersion"`
	SourcePath    string `json:"sourcePath"`
}
type moduleProof struct {
	Path    string      `json:"path"`
	Version string      `json:"version"`
	Sum     string      `json:"sum"`
	Files   []fileProof `json:"licenses"`
}
type packageProof struct {
	Name         string `json:"name"`
	Version      string `json:"version"`
	Architecture string `json:"architecture"`
}
type inventoryProof struct {
	Files    []fileProof    `json:"files"`
	Packages []packageProof `json:"packages"`
}
type buildManifest struct {
	Contract             string         `json:"contract"`
	Version              string         `json:"version"`
	GoVersion            string         `json:"goVersion"`
	GoImage              string         `json:"goImage,omitempty"`
	BuildMethod          string         `json:"buildMethod"`
	SDKArchiveSHA256     string         `json:"sdkArchiveSha256,omitempty"`
	SDKManifestSHA256    string         `json:"sdkFileManifestSha256,omitempty"`
	RuntimeImage         string         `json:"runtimeImage"`
	SourceManifestSHA256 string         `json:"sourceManifestSha256"`
	BinarySHA256         string         `json:"binarySha256"`
	ELF                  string         `json:"elf"`
	CGOEnabled           string         `json:"cgoEnabled"`
	Modules              []moduleProof  `json:"modules"`
	Licenses             []licenseProof `json:"licenses"`
	RuntimeInventory     inventoryProof `json:"runtimeInventory"`
	VersionOutput        string         `json:"versionOutput"`
	RequiredFlags        []string       `json:"requiredFlags"`
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "gateway qualification:", err)
	os.Exit(1)
}

func digest(b []byte) string { sum := sha256.Sum256(b); return hex.EncodeToString(sum[:]) }

func readRegular(path string) ([]byte, error) {
	i, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !i.Mode().IsRegular() {
		return nil, fmt.Errorf("not a regular file: %s", path)
	}
	return os.ReadFile(path)
}

func safeRelative(path string) bool {
	return path != "" && !filepath.IsAbs(path) && filepath.Clean(path) == path && path != ".." && !strings.HasPrefix(path, ".."+string(filepath.Separator)) && !strings.ContainsAny(path, "\\\x00\r\n")
}

func verifySource(source string) (sourceManifest, []byte, error) {
	var manifest sourceManifest
	data, err := readRegular(filepath.Join(source, "orphic-source.json"))
	if err != nil {
		return manifest, nil, err
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return manifest, nil, err
	}
	if manifest.Contract != "orphic/oauth2-proxy-source/v1" || manifest.Version != appVersion || len(manifest.RequiredFlags) != 31 || len(manifest.Files) < 200 {
		return manifest, nil, errors.New("unexpected source contract")
	}
	seenFlags := make(map[string]bool)
	for _, name := range manifest.RequiredFlags {
		if !regexp.MustCompile(`^[a-z0-9-]+$`).MatchString(name) || seenFlags[name] {
			return manifest, nil, errors.New("invalid or duplicate required flag")
		}
		seenFlags[name] = true
	}
	expected := make(map[string]string, len(manifest.Files))
	for _, f := range manifest.Files {
		if !safeRelative(f.Path) || f.Path == "orphic-source.json" || len(f.SHA256) != 64 || expected[f.Path] != "" {
			return manifest, nil, errors.New("unsafe or duplicate source path")
		}
		expected[f.Path] = f.SHA256
	}
	err = filepath.WalkDir(source, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("source symlink forbidden: %s", path)
		}
		if entry.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		if rel == "orphic-source.json" {
			return nil
		}
		want, ok := expected[rel]
		if !ok {
			return fmt.Errorf("unrecorded source file: %s", rel)
		}
		b, err := readRegular(path)
		if err != nil {
			return err
		}
		if digest(b) != want {
			return fmt.Errorf("source hash mismatch: %s", rel)
		}
		delete(expected, rel)
		return nil
	})
	if err == nil && len(expected) != 0 {
		err = errors.New("recorded source files are missing")
	}
	return manifest, data, err
}

func command(dir, name string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = dir
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("%s failed: %w: %.2000s", name, err, out.String())
	}
	if out.Len() > 4<<20 {
		return nil, errors.New("tool output exceeded bound")
	}
	return out.Bytes(), nil
}

func copyProof(source, target, relative string) (fileProof, error) {
	b, err := readRegular(source)
	if err != nil {
		return fileProof{}, err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
		return fileProof{}, err
	}
	if err := os.WriteFile(target, b, 0644); err != nil {
		return fileProof{}, err
	}
	return fileProof{Path: relative, SHA256: digest(b)}, nil
}

func licenseName(name string) bool {
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, ".go") {
		return false
	}
	for _, prefix := range []string{"license", "licence", "copying", "notice", "copyright", "authors", "patents"} {
		if lower == prefix || strings.HasPrefix(lower, prefix+".") || strings.HasPrefix(lower, prefix+"-") {
			return true
		}
	}
	return false
}

func collectLicenses(root, output, modulePath, moduleVersion string) ([]licenseProof, error) {
	var proofs []licenseProof
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("module symlink forbidden: %s", path)
		}
		if entry.IsDir() || !licenseName(entry.Name()) {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil || !safeRelative(rel) {
			return errors.New("unsafe license path")
		}
		targetRelative := filepath.Join("licenses", "oauth2-proxy", "dependencies", modulePath+"@"+moduleVersion, rel)
		if !safeRelative(targetRelative) {
			return errors.New("unsafe module license path")
		}
		proof, err := copyProof(path, filepath.Join(output, targetRelative), targetRelative)
		if err != nil {
			return err
		}
		proofs = append(proofs, licenseProof{fileProof: proof, ModulePath: modulePath, ModuleVersion: moduleVersion, SourcePath: rel})
		return nil
	})
	if err == nil && len(proofs) == 0 {
		err = fmt.Errorf("no upstream license retained for %s@%s", modulePath, moduleVersion)
	}
	return proofs, err
}

func inventory(root string) (inventoryProof, error) {
	var result inventoryProof
	entries, err := os.ReadDir(root)
	if err != nil {
		return result, err
	}
	seen := make(map[string]bool)
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), ".md5sums") {
			continue
		}
		b, err := readRegular(filepath.Join(root, entry.Name()))
		if err != nil {
			return result, err
		}
		fields := make(map[string]string)
		for _, line := range strings.Split(string(b), "\n") {
			if key, value, ok := strings.Cut(line, ": "); ok && (key == "Package" || key == "Version" || key == "Architecture") {
				if _, exists := fields[key]; exists {
					return result, errors.New("duplicate base package field")
				}
				fields[key] = value
			}
		}
		pkg := packageProof{Name: fields["Package"], Version: fields["Version"], Architecture: fields["Architecture"]}
		if pkg.Name == "" || pkg.Version == "" || pkg.Architecture == "" || seen[pkg.Name+":"+pkg.Architecture] {
			return result, errors.New("invalid base package inventory")
		}
		seen[pkg.Name+":"+pkg.Architecture] = true
		result.Files = append(result.Files, fileProof{Path: entry.Name(), SHA256: digest(b)})
		result.Packages = append(result.Packages, pkg)
	}
	if len(result.Packages) < 14 || len(result.Packages) > 128 {
		return result, errors.New("unexpected base package count")
	}
	return result, nil
}

func qualify(source, binary, output, runtimeInventory, goImage, runtimeImage string, verifiedHostSDK bool) error {
	manifest, rawManifest, err := verifySource(source)
	if err != nil {
		return err
	}
	if runtime.Version() != goVersion {
		return fmt.Errorf("wrong build toolchain: %s", runtime.Version())
	}
	immutable := regexp.MustCompile(`^[a-z0-9./:_-]+@sha256:[a-f0-9]{64}$`)
	if (!verifiedHostSDK && !immutable.MatchString(goImage)) || (verifiedHostSDK && goImage != "") || !immutable.MatchString(runtimeImage) {
		return errors.New("build and runtime bases must be immutable references")
	}
	b, err := readRegular(binary)
	if err != nil {
		return err
	}
	e, err := elf.NewFile(bytes.NewReader(b))
	if err != nil {
		return err
	}
	defer e.Close()
	if e.Class != elf.ELFCLASS64 || e.Data != elf.ELFDATA2LSB || e.Machine != elf.EM_X86_64 {
		return errors.New("only Linux AMD64 ELF is qualified")
	}
	for _, p := range e.Progs {
		if p.Type == elf.PT_INTERP || p.Type == elf.PT_DYNAMIC {
			return errors.New("gateway must be static with no interpreter or dynamic loader")
		}
	}
	info, err := buildinfo.Read(bytes.NewReader(b))
	if err != nil {
		return err
	}
	if info.GoVersion != goVersion || info.Path != "github.com/oauth2-proxy/oauth2-proxy/v7" {
		return errors.New("binary toolchain or main module mismatch")
	}
	cgo := ""
	for _, setting := range info.Settings {
		if setting.Key == "CGO_ENABLED" {
			cgo = setting.Value
		}
	}
	if cgo != "0" {
		return errors.New("CGO must be disabled")
	}
	version, err := command(source, binary, "--version")
	if err != nil {
		return err
	}
	if strings.TrimSpace(string(version)) != "oauth2-proxy "+appVersion+" (built with "+goVersion+")" {
		return errors.New("unexpected gateway version output")
	}
	help, err := command(source, binary, "--help")
	if err != nil {
		return err
	}
	for _, flag := range manifest.RequiredFlags {
		match := regexp.MustCompile(`(?m)^\s+--` + regexp.QuoteMeta(flag) + `(?:[ =]|$)`)
		if !match.Match(help) {
			return fmt.Errorf("required runtime flag missing: %s", flag)
		}
	}
	// Resolve only modules supplying the compiled package closure. Listing all
	// modules also expands unused lazy graph metadata and can require network
	// lookups after a completely successful offline build.
	listed, err := command(source, "go", "list", "-deps", "-json=Module", ".")
	if err != nil {
		return err
	}
	var dirs = map[string]string{}
	decoder := json.NewDecoder(bytes.NewReader(listed))
	for {
		var pkg struct {
			Module *struct {
				Path, Version, Dir string
				Replace            any
			}
		}
		err := decoder.Decode(&pkg)
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if pkg.Module == nil {
			continue
		}
		m := pkg.Module
		if m.Replace != nil {
			return errors.New("module replacements are not qualified")
		}
		dirs[m.Path+"@"+m.Version] = m.Dir
	}
	result := buildManifest{Contract: "orphic/oauth2-proxy-build/v1", Version: appVersion, GoVersion: goVersion, GoImage: goImage, RuntimeImage: runtimeImage, SourceManifestSHA256: digest(rawManifest), BinarySHA256: digest(b), ELF: "ELF64/LSB/AMD64/static", CGOEnabled: cgo, VersionOutput: strings.TrimSpace(string(version)), RequiredFlags: manifest.RequiredFlags}
	result.BuildMethod = "pinned-container-source-build"
	if verifiedHostSDK {
		result.BuildMethod = "verified-sdk-host-compile; isolated-container-qualification"
		result.SDKArchiveSHA256 = "ccfe7ae822d2c2f41f4fe7c956199967a4dac22d0ee0d2b2bfdb440aab3b20c5"
		result.SDKManifestSHA256 = "432550818391e1c9c5a0635c965855550047c98d4a63f14aade3220532ffbf12"
	}
	foundNet, foundJose := false, false
	for _, m := range info.Deps {
		if m.Replace != nil || dirs[m.Path+"@"+m.Version] == "" {
			return fmt.Errorf("unbound dependency %s", m.Path)
		}
		if m.Path == "github.com/go-jose/go-jose/v3" {
			return errors.New("unpatched go-jose/v3 must not be linked in the runtime")
		}
		if m.Path == "github.com/go-jose/go-jose/v4" {
			foundJose = m.Version == joseVersion && m.Sum == joseSum
		}
		if m.Path == "golang.org/x/net" {
			foundNet = m.Version == netVersion && m.Sum == netSum
		}
		proofs, err := collectLicenses(dirs[m.Path+"@"+m.Version], output, m.Path, m.Version)
		if err != nil {
			return err
		}
		mp := moduleProof{Path: m.Path, Version: m.Version, Sum: m.Sum}
		for _, p := range proofs {
			mp.Files = append(mp.Files, p.fileProof)
		}
		result.Modules = append(result.Modules, mp)
		result.Licenses = append(result.Licenses, proofs...)
	}
	if !foundJose {
		return errors.New("patched go-jose/v4 dependency is missing or has the wrong checksum")
	}
	if !foundNet {
		return errors.New("patched x/net dependency is missing or has the wrong checksum")
	}
	for _, spec := range []struct{ root, file, relative, module, version string }{
		{source, "LICENSE", "licenses/oauth2-proxy/LICENSE", "github.com/oauth2-proxy/oauth2-proxy/v7", appVersion},
		{runtime.GOROOT(), "LICENSE", "licenses/oauth2-proxy/go/LICENSE", "std", goVersion},
		{runtime.GOROOT(), "PATENTS", "licenses/oauth2-proxy/go/PATENTS", "std", goVersion},
	} {
		proof, err := copyProof(filepath.Join(spec.root, spec.file), filepath.Join(output, spec.relative), spec.relative)
		if err != nil {
			return err
		}
		result.Licenses = append(result.Licenses, licenseProof{fileProof: proof, ModulePath: spec.module, ModuleVersion: spec.version, SourcePath: spec.file})
	}
	result.RuntimeInventory, err = inventory(runtimeInventory)
	if err != nil {
		return err
	}
	sort.Slice(result.Modules, func(i, j int) bool { return result.Modules[i].Path < result.Modules[j].Path })
	sort.Slice(result.Licenses, func(i, j int) bool { return result.Licenses[i].Path < result.Licenses[j].Path })
	if _, err := copyProof(filepath.Join(source, "orphic-source.json"), filepath.Join(output, "orphic/gateway-source.json"), "orphic/gateway-source.json"); err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(output, "orphic/gateway-build.json"), append(encoded, '\n'), 0644); err != nil {
		return err
	}
	return makeReadable(output)
}

// Do not inherit a restrictive builder umask: the runtime identity must be
// able to read every retained notice and custody record without root.
func makeReadable(root string) error {
	return filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return errors.New("generated custody tree contains a symlink")
		}
		if entry.IsDir() {
			return os.Chmod(path, 0755)
		}
		return os.Chmod(path, 0644)
	})
}

func main() {
	if len(os.Args) < 2 {
		fail(errors.New("expected verify-source or qualify"))
	}
	flags := flag.NewFlagSet(os.Args[1], flag.ContinueOnError)
	source := flags.String("source", "", "source directory")
	binary := flags.String("binary", "", "compiled gateway")
	output := flags.String("output", "", "output share directory")
	inventory := flags.String("runtime-inventory", "", "runtime status.d directory")
	goImage := flags.String("go-image", "", "immutable builder reference")
	runtimeImage := flags.String("runtime-image", "", "immutable runtime reference")
	verifiedHostSDK := flags.Bool("verified-host-sdk", false, "host compilation with independently byte-verified Go SDK")
	if err := flags.Parse(os.Args[2:]); err != nil {
		fail(err)
	}
	if *source == "" {
		fail(errors.New("source is required"))
	}
	switch os.Args[1] {
	case "verify-source":
		_, _, err := verifySource(*source)
		if err != nil {
			fail(err)
		}
	case "qualify":
		if *binary == "" || *output == "" || *inventory == "" {
			fail(errors.New("binary, output and runtime-inventory are required"))
		}
		if err := qualify(*source, *binary, *output, *inventory, *goImage, *runtimeImage, *verifiedHostSDK); err != nil {
			fail(err)
		}
	default:
		fail(errors.New("unsupported build helper command"))
	}
}
