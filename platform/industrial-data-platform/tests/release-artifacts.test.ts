import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { publishReleaseEvidence } from "../src/pilot/release-artifacts"

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "release-artifacts-")), repository = path.join(directory, "repo")
  const root = path.join(repository, "platform/industrial-data-platform"), outside = path.join(directory, "outside")
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(outside)
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Local receipt fixture", "-c", "user.email=fixture@example.invalid", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  git("init", "--initial-branch=main")
  fs.writeFileSync(path.join(repository, ".gitignore"), "/platform/industrial-data-platform/deploy/pilot/reports/\n")
  fs.writeFileSync(path.join(repository, "source.json"), '{"retained":"canonical"}\n')
  git("add", "."); git("commit", "--no-gpg-sign", "-m", "Source fixture")
  const validateSource = () => assert.equal(git("status", "--porcelain"), "", "The fixture source must stay clean.")
  const options = { root, release: "local-test", kind: "image-security", evidence: { result: "passed", productionAuthorized: false }, validateSource }
  return { directory, repository, root, outside, git, validateSource, options, close: () => fs.rmSync(directory, { recursive: true, force: true }) }
}

test("default receipts remain ignored and source-clean with private fresh output and two source checks", () => {
  const f = fixture(); let checks = 0
  try {
    const output = publishReleaseEvidence({ ...f.options, validateSource: () => { f.validateSource(); checks++ } })
    assert.equal(path.dirname(output), path.join(f.root, "deploy/pilot/reports/local-test"))
    assert.match(path.basename(output), /^image-security-[a-f0-9-]+\.json$/)
    assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")), f.options.evidence)
    assert.equal(fs.statSync(output).mode & 0o777, 0o600)
    assert.equal(checks, 2); f.validateSource()
    assert.notEqual(publishReleaseEvidence(f.options), output, "Each invocation creates a fresh receipt rather than replacing prior evidence.")
  } finally { f.close() }
})

test("relative outputs outside the whole Git repository are resolved against the caller root", () => {
  const f = fixture()
  try {
    const relative = path.relative(f.root, path.join(f.outside, "new/receipt.json"))
    const output = publishReleaseEvidence({ ...f.options, output: relative })
    assert.equal(output, path.resolve(f.root, relative)); assert.ok(fs.statSync(output).isFile()); f.validateSource()
  } finally { f.close() }
})

test("tracked output at the Git top level is preserved even when caller root is a nested backend", () => {
  const f = fixture()
  try {
    const output = path.join(f.repository, "source.json"), before = fs.readFileSync(output)
    assert.throws(() => publishReleaseEvidence({ ...f.options, output: path.relative(f.root, output) }), /existing|tracked/)
    assert.ok(fs.readFileSync(output).equals(before)); f.validateSource()
  } finally { f.close() }
})

test("an ignored tracked path remains protected even when its working file is absent", () => {
  const f = fixture()
  try {
    const output = path.join(f.repository, "source.json")
    fs.appendFileSync(path.join(f.repository, ".git/info/exclude"), "\n/source.json\n")
    fs.unlinkSync(output)
    assert.throws(() => publishReleaseEvidence({ ...f.options, output, validateSource: () => {} }), /tracked repository file/)
    assert.equal(fs.existsSync(output), false)
  } finally { f.close() }
})

test("nonignored new output paths anywhere in the repository are rejected before writing", () => {
  const f = fixture()
  try {
    for (const output of [path.join(f.root, "evidence/new.json"), path.join(f.repository, "other/new.json")]) {
      assert.throws(() => publishReleaseEvidence({ ...f.options, output }), /ignored output path/)
      assert.equal(fs.existsSync(path.dirname(output)), false)
    }
    f.validateSource()
  } finally { f.close() }
})

test("an ignored existing file or a linked/nonregular target is never replaced", () => {
  const f = fixture()
  try {
    const reports = path.join(f.root, "deploy/pilot/reports"); fs.mkdirSync(reports, { recursive: true })
    const existing = path.join(reports, "retained.json"); fs.writeFileSync(existing, "retained bytes")
    const dangling = path.join(reports, "dangling.json"); fs.symlinkSync(path.join(f.outside, "absent"), dangling)
    const linked = path.join(reports, "linked.json"); fs.symlinkSync(existing, linked)
    const directory = path.join(reports, "directory.json"); fs.mkdirSync(directory)
    for (const output of [existing, dangling, linked, directory]) assert.throws(() => publishReleaseEvidence({ ...f.options, output }), /existing|already exists/)
    assert.equal(fs.readFileSync(existing, "utf8"), "retained bytes"); assert.ok(fs.lstatSync(linked).isSymbolicLink())
    assert.equal(fs.existsSync(path.join(f.outside, "absent")), false); f.validateSource()
  } finally { f.close() }
})

test("in-repository and external symlink parents cannot redirect receipt publication", () => {
  const f = fixture()
  try {
    const reports = path.join(f.root, "deploy/pilot/reports"); fs.mkdirSync(reports, { recursive: true })
    const outward = path.join(reports, "redirect"); fs.symlinkSync(f.outside, outward)
    const inward = path.join(f.outside, "redirect"); fs.symlinkSync(f.repository, inward)
    for (const output of [path.join(outward, "new.json"), path.join(inward, "new.json")]) assert.throws(() => publishReleaseEvidence({ ...f.options, output }), /symlink redirection/)
    assert.equal(fs.existsSync(path.join(f.outside, "new.json")), false)
    assert.equal(fs.existsSync(path.join(f.repository, "new.json")), false); f.validateSource()
  } finally { f.close() }
})

test("a parent redirected during initial source validation is refused before publication", () => {
  const f = fixture()
  try {
    const parent = path.join(f.root, "deploy/pilot/reports/race"); fs.mkdirSync(parent, { recursive: true })
    assert.throws(() => publishReleaseEvidence({ ...f.options, output: path.join(parent, "receipt.json"), validateSource: () => {
      fs.rmdirSync(parent); fs.symlinkSync(f.outside, parent); f.validateSource()
    } }), /symlink redirection/)
    assert.equal(fs.existsSync(path.join(f.outside, "receipt.json")), false)
  } finally { f.close() }
})

test("failed validation before writing leaves no receipt directory", () => {
  const f = fixture()
  try {
    assert.throws(() => publishReleaseEvidence({ ...f.options, validateSource: () => { throw new Error("source already invalid") } }), /source already invalid/)
    assert.equal(fs.existsSync(path.join(f.root, "deploy")), false); f.validateSource()
  } finally { f.close() }
})

test("post-publication source mutation removes the fresh passed receipt", () => {
  const f = fixture(); let checks = 0
  try {
    const output = path.join(f.outside, "receipt.json")
    assert.throws(() => publishReleaseEvidence({ ...f.options, output, validateSource: () => {
      if (++checks === 2) {
        assert.equal(JSON.parse(fs.readFileSync(output, "utf8")).result, "passed")
        fs.writeFileSync(path.join(f.repository, "source.json"), '{"changed":true}\n')
      }
      f.validateSource()
    } }), /source must stay clean/)
    assert.equal(checks, 2); assert.equal(fs.existsSync(output), false)
    assert.equal(fs.readFileSync(path.join(f.repository, "source.json"), "utf8"), '{"changed":true}\n')
  } finally { f.close() }
})

test("a target created during validation is preserved when exclusive publication fails", () => {
  const f = fixture()
  try {
    const output = path.join(f.outside, "receipt.json")
    assert.throws(() => publishReleaseEvidence({ ...f.options, output, validateSource: () => { fs.writeFileSync(output, "other writer"); f.validateSource() } }), /EEXIST/)
    assert.equal(fs.readFileSync(output, "utf8"), "other writer"); f.validateSource()
  } finally { f.close() }
})

test("a receipt modified in place during final validation is refused and removed", () => {
  const f = fixture(); let checks = 0
  try {
    const output = path.join(f.outside, "receipt.json")
    assert.throws(() => publishReleaseEvidence({ ...f.options, output, validateSource: () => {
      if (++checks === 2) fs.writeFileSync(output, '{"result":"forged"}\n')
      f.validateSource()
    } }), /target changed/)
    assert.equal(fs.existsSync(output), false)
  } finally { f.close() }
})

test("unsafe slugs, unserializable evidence and asynchronous validation produce no receipt", () => {
  const f = fixture()
  try {
    for (const release of ["", "../escape", "a..b", "x".repeat(101)]) assert.throws(() => publishReleaseEvidence({ ...f.options, release }), /release name/)
    for (const kind of ["", "../escape", "x".repeat(65)]) assert.throws(() => publishReleaseEvidence({ ...f.options, kind }), /evidence kind/)
    assert.throws(() => publishReleaseEvidence({ ...f.options, evidence: undefined }), /JSON serializable/)
    assert.throws(() => publishReleaseEvidence({ ...f.options, validateSource: async () => {} }), /synchronously/)
    assert.equal(fs.existsSync(path.join(f.root, "deploy")), false); f.validateSource()
  } finally { f.close() }
})
