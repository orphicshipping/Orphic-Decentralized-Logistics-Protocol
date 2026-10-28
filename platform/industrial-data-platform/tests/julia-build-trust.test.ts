import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createSecureContext, rootCertificates } from "node:tls"
import test from "node:test"

const dockerfile = fs.readFileSync("deploy/pilot/workers/Dockerfile.julia", "utf8")
const trust = dockerfile.split("\n").find(line => line.includes("if [ -s /run/secrets/proxy_ca ]"))!.trim().replace(/; \\$/, "")
const cleanup = dockerfile.split("\n").find(line => line.includes('if [ -n "$build_ca_bundle" ]'))!.trim()

function fixture(secret: string | null, vendorPresent = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "julia-build-trust-")), publicRoots = path.join(root, "vendor.pem"), proxy = path.join(root, "proxy.pem"), bundle = path.join(root, "roots.pem"), tools = path.join(root, "bin")
  fs.mkdirSync(tools)
  // Exercise the exact shell branch without ca-certificates tooling, system
  // certificate directories, Julia, npm, Docker, or a network connection.
  for (const command of ["cat", "rm"]) fs.symlinkSync(`/bin/${command}`, path.join(tools, command))
  if (vendorPresent) fs.writeFileSync(publicRoots, rootCertificates[0])
  if (secret !== null) fs.writeFileSync(proxy, secret)
  const replace = (fragment: string) => fragment.replaceAll("/run/secrets/proxy_ca", proxy).replaceAll("/usr/local/julia/share/julia/cert.pem", publicRoots).replaceAll("/build-trust/roots.pem", bundle)
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: tools }
  for (const key of ["NODE_EXTRA_CA_CERTS", "JULIA_SSL_CA_ROOTS_PATH", "SSL_CERT_FILE", "SSL_CERT_DIR"]) delete env[key]
  const code = `set -eu; build_ca_bundle=; ${replace(trust)}; printf '%s\\n' "\${NODE_EXTRA_CA_CERTS-}" "\${JULIA_SSL_CA_ROOTS_PATH-}" "\${SSL_CERT_FILE-}"; if [ -n "$build_ca_bundle" ]; then cat "$build_ca_bundle"; fi; ${replace(cleanup)}`
  const result = spawnSync("/bin/sh", ["-c", code], { env, encoding: "utf8", timeout: 5_000 })
  return { root, publicRoots, proxy, bundle, result, close: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test("optional proxy trust preserves public roots, sets both Julia consumers and removes its transient bundle without system CA tools", () => {
  const f = fixture(rootCertificates[1])
  try {
    assert.equal(f.result.status, 0, f.result.stderr)
    const [node, julia, ssl, ...pem] = f.result.stdout.split("\n")
    assert.equal(node, f.proxy); assert.equal(julia, f.bundle); assert.equal(ssl, f.bundle)
    assert.equal(pem.join("\n"), `${rootCertificates[0]}\n${rootCertificates[1]}`)
    assert.doesNotThrow(() => createSecureContext({ ca: pem.join("\n") }))
    assert.equal(fs.existsSync(f.bundle), false)
  } finally { f.close() }
})

for (const secret of [null, ""]) test(`an ${secret === null ? "absent" : "empty"} optional proxy does not replace default trust`, () => {
  const f = fixture(secret)
  try { assert.equal(f.result.status, 0, f.result.stderr); assert.equal(f.result.stdout, "\n\n\n"); assert.equal(fs.existsSync(f.bundle), false) }
  finally { f.close() }
})

test("missing vendor roots fail the optional proxy branch instead of substituting only the proxy", () => {
  const f = fixture(rootCertificates[1], false)
  try { assert.notEqual(f.result.status, 0); assert.equal(f.result.stdout, ""); assert.match(f.result.stderr, /vendor\.pem/) }
  finally { f.close() }
})

test("build-only trust uses tmpfs and retains both pinned Julia projects and the read-only vendor mount", () => {
  assert.match(dockerfile, /--mount=type=tmpfs,target=\/build-trust/)
  assert.match(dockerfile, /--mount=type=secret,id=proxy_ca,required=false/)
  assert.match(dockerfile, /--mount=from=julia_source,source=\/usr\/local\/julia,target=\/usr\/local\/julia,ro/)
  assert.deepEqual(dockerfile.split("\n").filter(line => line.includes("Pkg.instantiate()")), [
    "    JULIA_DEPOT_PATH=/opt/julia-depot julia --project=/app/julia -e 'using Pkg; Pkg.instantiate(); Pkg.precompile()'; \\",
    "    JULIA_DEPOT_PATH=/opt/julia-depot julia --startup-file=no --project=/app/julia/covariance -e 'using Pkg; Pkg.instantiate(); Pkg.precompile()'; \\",
  ])
  assert.doesNotMatch(dockerfile, /update-ca-certificates|\/usr\/local\/share\/ca-certificates|NODE_TLS_REJECT_UNAUTHORIZED|JULIA_SSL_NO_VERIFY|SSL_NO_VERIFY|strict-ssl=false/)
  const finalStage = dockerfile.slice(dockerfile.indexOf("FROM ${RUNTIME_IMAGE}"))
  assert.doesNotMatch(finalStage, /build-trust|proxy_ca|CA_ROOTS|SSL_CERT|NODE_EXTRA_CA_CERTS/)
  assert.doesNotMatch(dockerfile.split("\n").filter(line => line.startsWith("ENV ")).join("\n"), /CA_ROOTS|SSL_CERT|NODE_EXTRA_CA_CERTS/)
})
