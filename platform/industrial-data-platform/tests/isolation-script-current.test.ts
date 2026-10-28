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

const database = process.env.PILOT_REHEARSAL_PG_URL
const repo = process.cwd()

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

    // Substitute only the container transport. The unchanged CLI, shared SQL,
    // real PostgreSQL, SET ROLE, ACL and tenant probes all execute. The shim
    // refuses any invocation other than the fixed Compose psql entry point.
    fs.writeFileSync(path.join(work, "docker"), `#!${process.execPath}
const fs=require("node:fs"),{createHash}=require("node:crypto"),{Pool}=require(${JSON.stringify(path.join(repo, "node_modules/pg"))});
const args=process.argv.slice(2);
if(args[0]!=="compose"||args[1]!=="-f"||args[3]!=="exec"||args[4]!=="-T"||args[5]!=="postgres"||args[6]!=="psql"||!args.includes("pilot_admin")||!args.includes("pilot"))throw Error("Unexpected Docker transport invocation");
const command=args.indexOf("--command"),sql=command<0?fs.readFileSync(0,"utf8"):args[command+1];
fs.appendFileSync(process.env.ORPHIC_ISOLATION_TEST_WITNESS,JSON.stringify({sqlSha256:createHash("sha256").update(sql).digest("hex")})+"\\n");
const pool=new Pool({connectionString:process.env.ORPHIC_ISOLATION_TEST_PG_URL,statement_timeout:15000});
(async()=>{try{const results=await pool.query(sql);for(const result of Array.isArray(results)?results:[results])for(const row of result.rows??[])for(const value of Object.values(row))if(value&&typeof value==="object"&&"contract"in value)process.stdout.write(JSON.stringify(value)+"\\n");}catch(error){process.stderr.write(error.message+"\\n");process.exitCode=1;}finally{await pool.end();}})();
`, { mode: 0o755 })
    const run = () => spawnSync("bash", ["scripts/verify-pilot-isolation.sh"], {
      cwd: repo, encoding: "utf8", timeout: 25_000,
      env: { ...process.env, PATH: `${work}:${process.env.PATH}`, ORPHIC_ISOLATION_TEST_PG_URL: url.href, ORPHIC_ISOLATION_TEST_WITNESS: witness },
    })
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
      const invoked = fs.readFileSync(witness, "utf8").trim().split("\n").map(line => JSON.parse(line) as { sqlSha256: string })
      const current = execFileSync("bash", ["scripts/verify-pilot-postgres-restore.sh", "--emit-validation-sql"], { cwd: repo, encoding: "utf8" })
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
