import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { Pool } from "pg"

import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "../src/pilot/release-image-map"
import { renderReleaseImageEnvironment, renderReleaseOverlay } from "../src/pilot/release-readiness"

const database = process.env.PILOT_REHEARSAL_PG_URL
const repo = process.cwd()


/** Byte-exact current source in its own clean fixture commit. The lock and
 * metadata are synthetic launcher inputs, never image/runtime attestation.
 * Only the SQL branch can reach a service: the caller's owned loopback DB.
 */
function sealedIsolationFixture(work: string) {
  const repository = path.join(work, "source"), backend = path.join(repository, "platform/industrial-data-platform"), deployment = path.join(backend, "deploy/pilot")
  const bin = path.join(work, "bin"), witness = path.join(work, "transport.jsonl"), project = `isolation-${randomUUID().replaceAll("-", "")}`
  fs.mkdirSync(backend, { recursive: true }); fs.mkdirSync(bin)
  const origin = path.resolve(repo, "../.."), copied: Record<string, string> = {}
  const copy = (relative: string) => {
    const from = path.join(origin, relative), to = path.join(repository, relative), stat = fs.lstatSync(from)
    assert.ok(!stat.isSymbolicLink(), "Fixture source cannot redirect through a link.")
    if (stat.isDirectory()) { fs.mkdirSync(to, { recursive: true }); for (const name of fs.readdirSync(from).sort()) copy(`${relative}/${name}`) }
    else { assert.ok(stat.isFile()); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); copied[relative] = createHash("sha256").update(fs.readFileSync(to)).digest("hex") }
  }
  const prefix = "platform/industrial-data-platform/"
  for (const relative of ["src", "package.json", "package-lock.json", "tsconfig.json", "python/stac_observation.py", "rust/spatial-index/src/main.rs", "julia", "native/process-guardian.c",
    "scripts/verify-pilot-isolation.sh", "scripts/verify-pilot-postgres-restore.sh", "scripts/pilot-compose-common.sh", "scripts/pilot-compose.ts"]) copy(`${prefix}${relative}`)
  for (const relative of RELEASE_CONFIGURATION_FILES) if (!(relative in copied)) copy(relative)
  const environment = { ...process.env }
  for (const key of Object.keys(environment)) if (key.startsWith("GIT_")) delete environment[key]
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Isolation source fixture", "-c", "user.email=fixture@example.invalid", ...args], { env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  fs.writeFileSync(path.join(repository, ".gitignore"), ["/platform/industrial-data-platform/node_modules", ...["image-lock.json", ".image-digests.env", "compose.images.yml", ".env.pilot"].map(name => `/platform/industrial-data-platform/deploy/pilot/${name}`)].join("\n") + "\n")
  fs.writeFileSync(path.join(repository, "fixture-source.json"), JSON.stringify({ contract: "test.current-source-snapshot.v1", scope: "SOURCE_COPY_AND_LAUNCH_METADATA_STUB_ONLY", files: copied }))
  git("init", "--initial-branch=main"); git("add", "."); git("commit", "--no-gpg-sign", "-m", "Retain exact current isolation source fixture")
  const commit = git("rev-parse", "HEAD")
  fs.symlinkSync(fs.realpathSync(path.join(repo, "node_modules")), path.join(backend, "node_modules"), "dir")
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((role, index) => [role, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
  const lock = createCompleteReleaseLock({ release: "isolation-source-fixture", commit, images, configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, copied[file]])) })
  for (const [name, bytes] of Object.entries({ "image-lock.json": JSON.stringify(lock), ".image-digests.env": renderReleaseImageEnvironment(images), "compose.images.yml": renderReleaseOverlay(images), ".env.pilot": "ORPHIC_TEST_SCOPE=launch-metadata-stub-only\n" })) fs.writeFileSync(path.join(deployment, name), bytes, { flag: "wx", mode: 0o600 })
  assert.equal(git("status", "--porcelain"), "")
  const config = path.join(work, "resolved-metadata.json"), containers = path.join(work, "container-metadata.json"), containerId = "abcdef123456"
  fs.writeFileSync(config, JSON.stringify({ services: Object.fromEntries(Object.entries(RELEASE_SERVICES).map(([service, role]) => [service, { image: images[role] }])) }), { mode: 0o600 })
  const container = { Image: images.postgres, Config: { Labels: { "com.docker.compose.project": project, "com.docker.compose.service": "postgres" } } }
  fs.writeFileSync(containers, JSON.stringify([container]), { mode: 0o600 })
  const composePrefix = ["compose", "--project-name", project, "--project-directory", deployment, "--env-file", path.join(deployment, ".env.pilot"), "--env-file", path.join(deployment, ".image-digests.env"), "-f", path.join(deployment, "compose.yml"), "-f", path.join(deployment, "compose.images.yml")]
  // This program never delegates to Docker or opens a Docker socket. All image,
  // config and container results are explicit metadata stubs. SQL is unchanged
  // and forwarded to native PostgreSQL only when the gated caller provides it.
  fs.writeFileSync(path.join(bin, "docker"), `#!${process.execPath}
const assert=require("node:assert/strict"),fs=require("node:fs"),{createHash}=require("node:crypto"),{Pool}=require(${JSON.stringify(path.join(repo, "node_modules/pg"))});
const args=process.argv.slice(2);assert.equal(args.shift(),"--host=unix:///var/run/docker.sock");
const images=${JSON.stringify(Object.values(images))},prefix=${JSON.stringify(composePrefix)},project=${JSON.stringify(project)},containerId=${JSON.stringify(containerId)};
const record=row=>fs.appendFileSync(process.env.ORPHIC_ISOLATION_TEST_WITNESS,JSON.stringify(row)+"\\n");
if(args[0]==="image"){assert.deepEqual(args.slice(0,4),["image","inspect","--format","{{.Id}}"]);assert.equal(args.length,5);assert.ok(images.includes(args[4]));record({kind:"docker-launch-metadata-stub",operation:"image-inspect",image:args[4]});process.stdout.write(args[4]+"\\n");}
else if(args[0]==="ps"){assert.deepEqual(args,["ps","--all","--filter","label=com.docker.compose.project="+project,"--format","{{.ID}}"]);record({kind:"docker-launch-metadata-stub",operation:"project-inventory"});process.stdout.write(containerId+"\\n");}
else if(args[0]==="container"){assert.deepEqual(args,["container","inspect",containerId]);record({kind:"docker-launch-metadata-stub",operation:"container-inspect"});process.stdout.write(fs.readFileSync(process.env.ORPHIC_ISOLATION_TEST_CONTAINERS));}
else {assert.deepEqual(args.slice(0,prefix.length),prefix);const command=args.slice(prefix.length);
if(JSON.stringify(command)===JSON.stringify(["--profile","*","config","--format","json"])){record({kind:"docker-launch-metadata-stub",operation:"compose-config"});process.stdout.write(fs.readFileSync(process.env.ORPHIC_ISOLATION_TEST_CONFIG));}
else if(JSON.stringify(command)===JSON.stringify(["ps"])){record({kind:"docker-launch-metadata-stub",operation:"compose-ps"});process.stdout.write(containerId+"\\n");}
else {assert.deepEqual(command.slice(0,4),["exec","-T","postgres","psql"]);const options=command.slice(4),at=options.indexOf("--command"),base=at<0?options:options.slice(0,at);assert.deepEqual(base,["--quiet","--tuples-only","--no-align","--set=ON_ERROR_STOP=1","--username","pilot_admin","--dbname","pilot"]);if(at>=0)assert.equal(at,options.length-2);
assert.ok(process.env.ORPHIC_ISOLATION_TEST_PG_URL,"Native PostgreSQL forwarding is not configured for this metadata-only probe");const target=new URL(process.env.ORPHIC_ISOLATION_TEST_PG_URL);assert.ok(["localhost","127.0.0.1","[::1]"].includes(target.hostname));
const sql=at<0?fs.readFileSync(0,"utf8"):options[at+1];record({kind:"native-loopback-postgres",sqlSha256:createHash("sha256").update(sql).digest("hex")});
const pool=new Pool({connectionString:target.href,statement_timeout:15000});(async()=>{try{const results=await pool.query(sql);for(const result of Array.isArray(results)?results:[results])for(const row of result.rows??[])for(const value of Object.values(row))if(value&&typeof value==="object"&&"contract"in value)process.stdout.write(JSON.stringify(value)+"\\n");}catch(error){process.stderr.write(error.message+"\\n");process.exitCode=1;}finally{await pool.end();}})();}}
`, { mode: 0o700 })
  const run = (script: string, args: string[], databaseUrl?: string) => spawnSync(script, args, { cwd: backend, encoding: "utf8", timeout: 25_000, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, PILOT_COMPOSE_PROJECT: project, ORPHIC_ISOLATION_TEST_PG_URL: databaseUrl ?? "", ORPHIC_ISOLATION_TEST_WITNESS: witness, ORPHIC_ISOLATION_TEST_CONFIG: config, ORPHIC_ISOLATION_TEST_CONTAINERS: containers } })
  return { backend, lock, witness, containers, container, runIsolation: (databaseUrl?: string) => run("bash", ["scripts/verify-pilot-isolation.sh"], databaseUrl), runMetadata: () => run(process.execPath, ["--import", "tsx", "scripts/pilot-compose.ts", "--project", project, "--", "ps"]) }
}

test("the sealed isolation fixture labels Docker metadata stubs and refuses image drift without a database", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-isolation-metadata-"))
  try {
    const fixture = sealedIsolationFixture(work), result = fixture.runMetadata()
    assert.equal(result.status, 0, result.stderr)
    const calls = fs.readFileSync(fixture.witness, "utf8").trim().split("\n").map(line => JSON.parse(line) as { kind: string; operation: string })
    assert.ok(calls.length > RELEASE_IMAGE_NAMES.length)
    assert.ok(calls.every(call => call.kind === "docker-launch-metadata-stub"))
    assert.equal(calls.filter(call => call.operation === "compose-ps").length, 1)
    fs.writeFileSync(fixture.containers, JSON.stringify([{ ...fixture.container, Image: fixture.lock.images.node }]))
    const drifted = fixture.runMetadata()
    assert.notEqual(drifted.status, 0); assert.match(drifted.stderr, /Sealed local deployment preflight/)
    fs.writeFileSync(fixture.containers, JSON.stringify([fixture.container]))
    const refused = fixture.runIsolation()
    assert.notEqual(refused.status, 0); assert.equal(refused.stdout, "")
    assert.match(refused.stderr, /Native PostgreSQL forwarding is not configured/)
    assert.equal(fs.readFileSync(fixture.witness, "utf8").includes('"native-loopback-postgres"'), false)
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
})

test("the isolation CLI qualifies the valid current schema without weakening its negative probes", { skip: !database, timeout: 180_000 }, async t => {
  const url = new URL(database!)
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  const admin = new Pool({ connectionString: url.href })
  const name = `recovery_source_${randomUUID().replaceAll("-", "")}`
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-isolation-cli-"))
  const witness = path.join(work, "transport.jsonl")
  let owner: PostgresComputeStore | null = null
  const rolePasswordDigests = async () => (await admin.query<{ digest: string }>(
    "SELECT md5(coalesce(rolpassword,'')) AS digest FROM pg_authid WHERE rolname LIKE 'pilot_%' ORDER BY rolname",
  )).rows.map(row => row.digest)
  const passwordsBefore = await rolePasswordDigests()
  try {
    await admin.query(`CREATE DATABASE "${name}"`)
    url.pathname = `/${name}`
    owner = new PostgresComputeStore(url.href)
    await owner.install()
    for (const contract of scalingTransformationCatalog(repo)) await owner.registerTransformation(contract)
    await owner.setQuota({ tenantId: "pilot-huron-south", maxQueued: 4, maxActive: 1, maxPayloadBytes: 65536 })
    await owner.recordAudit({ tenantId: "pilot-huron-south", actorId: "isolation-fixture", action: "isolation.seed", resource: "synthetic-only", outcome: "succeeded", detail: { synthetic: true } })

    // Metadata is stubbed; current sealed launcher/source/SQL execute unchanged.
    // This fixture's clean source commit is not an actual image build identity.
    const fixture = sealedIsolationFixture(work)
    const run = () => fixture.runIsolation(url.href)
    await t.test("the complete current catalog and exact API/reviewer privileges pass", async () => {
      const before = await owner!.pool.query("SELECT count(*) AS count FROM scale_runtime.action_proposal")
      const result = run()
      assert.equal(result.status, 0, result.stderr)
      const receipt = JSON.parse(result.stdout)
      assert.equal(receipt.contract, "pilot.tenant-isolation.v5")
      for (const field of ["actionProposalIsolation", "actionReviewIsolation", "readReceiptIsolation", "apiCapabilityBoundary", "reviewerCapabilityBoundary", "runtimeRoleLeastPrivilege", "metricsLeastPrivilege"]) assert.equal(receipt[field], "passed", field)
      assert.equal(receipt.crossTenantRead, "hidden")
      assert.equal(receipt.crossTenantWrite, "rejected")
      assert.equal(receipt.transactionPersisted, false)
      assert.equal(receipt.setRoleProbeScope, "acl-and-owner-path-only")
      assert.equal(receipt.serviceIdentityEvidence, "actual-login PostgreSQL regression")
      assert.deepEqual((await owner!.pool.query("SELECT count(*) AS count FROM scale_runtime.action_proposal")).rows, before.rows)
      const calls = fs.readFileSync(witness, "utf8").trim().split("\n").map(line => JSON.parse(line) as { kind: string; operation?: string; image?: string; sqlSha256?: string })
      const invoked = calls.filter(call => call.kind === "native-loopback-postgres")
      assert.deepEqual([...new Set(calls.filter(call => call.operation === "image-inspect").map(call => call.image))].sort(), Object.values(fixture.lock.images).sort())
      const current = execFileSync("bash", ["scripts/verify-pilot-postgres-restore.sh", "--emit-validation-sql"], { cwd: fixture.backend, encoding: "utf8" })
      assert.equal(invoked.length, 2, "Current capability validation must run before the existing transactional tenant probes.")
      assert.equal(invoked[0].sqlSha256, createHash("sha256").update(current.replace(/\n+$/, "")).digest("hex"))
    })
    for (const [label, damage, repair, refused] of [
      ["missing API projection capability", "REVOKE EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) FROM pilot_api", "GRANT EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) TO pilot_api", /exact hardened function signatures/],
      ["missing reviewer denial capability", "REVOKE EXECUTE ON FUNCTION scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text) FROM pilot_reviewer", "GRANT EXECUTE ON FUNCTION scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text) TO pilot_reviewer", /exact hardened function signatures/],
      ["private receipt append exposed to API", "GRANT EXECUTE ON FUNCTION scale_runtime.append_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamptz) TO pilot_api", "REVOKE EXECUTE ON FUNCTION scale_runtime.append_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamptz) FROM pilot_api", /exact hardened function signatures/],
      ["raw receipt read exposed to API", "GRANT SELECT ON scale_runtime.read_receipt TO pilot_api", "REVOKE SELECT ON scale_runtime.read_receipt FROM pilot_api", /direct table access/],
      ["raw temporal write exposed to API", "GRANT INSERT ON scale_runtime.temporal_claim TO pilot_api", "REVOKE INSERT ON scale_runtime.temporal_claim FROM pilot_api", /direct table access/],
      ["temporal read exposed to worker", "GRANT SELECT ON scale_runtime.temporal_claim TO pilot_worker_node", "REVOKE SELECT ON scale_runtime.temporal_claim FROM pilot_worker_node", /unapproved direct table access/],
      ["product read exposed to publisher", "GRANT SELECT ON scale_runtime.product_package TO pilot_publisher", "REVOKE SELECT ON scale_runtime.product_package FROM pilot_publisher", /unapproved direct table access/],
      ["raw job read exposed to metrics", "GRANT SELECT ON scale_runtime.compute_job TO pilot_metrics", "REVOKE SELECT ON scale_runtime.compute_job FROM pilot_metrics", /direct table access/],
      ["denial capability exposed to worker", "GRANT EXECUTE ON FUNCTION scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text) TO pilot_worker_node", "REVOKE EXECUTE ON FUNCTION scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text) FROM pilot_worker_node", /unapproved exact function capability/],
      ["worker capability exposed to publisher", "GRANT EXECUTE ON FUNCTION scale_runtime.worker_heartbeat_job_v1(text,text,text,integer) TO pilot_publisher", "REVOKE EXECUTE ON FUNCTION scale_runtime.worker_heartbeat_job_v1(text,text,text,integer) FROM pilot_publisher", /unapproved exact function capability/],
      ["worker lease capability missing", "REVOKE EXECUTE ON FUNCTION scale_runtime.worker_lease_next_v1(text,integer,text,text[],text[]) FROM pilot_worker_python", "GRANT EXECUTE ON FUNCTION scale_runtime.worker_lease_next_v1(text,integer,text,text[],text[]) TO pilot_worker_python", /missing an exact hardened capability/],
      ["catalog truncation exposed to worker", "GRANT TRUNCATE ON scale_runtime.transformation_contract TO pilot_worker_rust", "REVOKE TRUNCATE ON scale_runtime.transformation_contract FROM pilot_worker_rust", /unapproved direct table access/],
      ["direct sequence access exposed to publisher", "GRANT USAGE ON SEQUENCE scale_runtime.audit_log_seq_seq TO pilot_publisher", "REVOKE USAGE ON SEQUENCE scale_runtime.audit_log_seq_seq FROM pilot_publisher", /direct sequence access/],
      ["column-only job access exposed to worker", "GRANT SELECT(payload) ON scale_runtime.compute_job TO pilot_worker_node", "REVOKE SELECT(payload) ON scale_runtime.compute_job FROM pilot_worker_node", /sequence or column grants/],
      ["temporal RLS disabled", "ALTER TABLE scale_runtime.temporal_claim DISABLE ROW LEVEL SECURITY", "ALTER TABLE scale_runtime.temporal_claim ENABLE ROW LEVEL SECURITY", /direct table access or tenant RLS/],
      ["worker binding RLS disabled", "ALTER TABLE scale_runtime.worker_contract_binding DISABLE ROW LEVEL SECURITY", "ALTER TABLE scale_runtime.worker_contract_binding ENABLE ROW LEVEL SECURITY", /lost worker binding RLS/],
      ["API overload uses an approved name", "CREATE FUNCTION scale_runtime.project_read_receipt_v1(integer) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT $1'; REVOKE ALL ON FUNCTION scale_runtime.project_read_receipt_v1(integer) FROM PUBLIC; GRANT EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(integer) TO pilot_api", "DROP FUNCTION scale_runtime.project_read_receipt_v1(integer)", /exact hardened function signatures/],
      ["worker overload uses an approved name", "CREATE FUNCTION scale_runtime.worker_heartbeat_job_v1(integer) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT $1'; REVOKE ALL ON FUNCTION scale_runtime.worker_heartbeat_job_v1(integer) FROM PUBLIC; GRANT EXECUTE ON FUNCTION scale_runtime.worker_heartbeat_job_v1(integer) TO pilot_worker_julia", "DROP FUNCTION scale_runtime.worker_heartbeat_job_v1(integer)", /unapproved exact function capability/],
      ["worker capability loses its fixed search path", "ALTER FUNCTION scale_runtime.worker_lease_next_v1(text,integer,text,text[],text[]) RESET ALL", "ALTER FUNCTION scale_runtime.worker_lease_next_v1(text,integer,text,text[],text[]) SET search_path=pg_catalog", /missing an exact hardened capability/],
    ] as const) await t.test(label, async () => {
      await owner!.pool.query(damage)
      try {
        const result = run()
        assert.notEqual(result.status, 0, "Damaged isolation must never yield a passing CLI receipt.")
        assert.match(result.stderr, refused)
        assert.equal(result.stdout, "", "Intermediate preflight or failed probes cannot publish a passing receipt.")
      } finally { await owner!.pool.query(repair) }
    })
    await t.test("repaired state passes again without persisting any isolation probes", async () => {
      const result = run()
      assert.equal(result.status, 0, result.stderr)
      assert.equal(JSON.parse(result.stdout).result, "passed")
      const counts = await owner!.pool.query<{ proposals: string; reviews: string; receipts: string; audits: string }>(
        "SELECT (SELECT count(*) FROM scale_runtime.action_proposal) AS proposals,(SELECT count(*) FROM scale_runtime.action_review) AS reviews,(SELECT count(*) FROM scale_runtime.read_receipt) AS receipts,(SELECT count(*) FROM scale_runtime.audit_log) AS audits",
      )
      assert.deepEqual(counts.rows[0], { proposals: "0", reviews: "0", receipts: "0", audits: "1" })
    })
  } finally {
    await owner?.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally {
      try { assert.deepEqual(await rolePasswordDigests(), passwordsBefore, "Disposable schema qualification must never rotate shared runtime credentials.") }
      finally { await admin.end(); fs.rmSync(work, { recursive: true, force: true }) }
    }
  }
})
