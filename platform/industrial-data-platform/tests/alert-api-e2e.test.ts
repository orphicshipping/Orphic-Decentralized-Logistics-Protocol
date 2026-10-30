import assert from "node:assert/strict";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Pool } from "pg";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { S3Client, CreateBucketCommand, DeleteBucketCommand, ListObjectsV2Command, DeleteObjectCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { POST as alertPost } from "../src/app/api/pilot/alerts/route";
import { POST as observationPost } from "../src/app/api/pilot/observations/route";
import { PostgresComputeStore } from "../src/scaling/postgres";
import { alertApi, collectAlertFeedOnce, type AlertControllerConfig } from "../src/pilot/alert-controller";
import { rule, sample } from "./alert-fixtures";
const enabled = process.env.ORPHIC_ALERT_TEST === "true";
test("continuous local feed → retained intake → durable alerts → signed receiver ACK survives CLI restart and lost replies", { skip: !enabled, timeout: 45000 }, async () => {
    const oldEnv = { ...process.env }, ownerUrl = process.env.CLOSURE_PG_URL!, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT!;
    assert.equal(new URL(ownerUrl).hostname, "127.0.0.1");
    assert.equal(new URL(endpoint).hostname, "127.0.0.1");
    const nonce = randomBytes(6).toString("hex"), database = `orphic_alert_api_${nonce}`, bucket = `orphic-alert-${nonce}`, dir = await mkdtemp(path.join(tmpdir(), "orphic-alert-e2e-"));
    const admin = new Pool({ connectionString: ownerUrl }), url = new URL(ownerUrl);
    url.pathname = '/' + database;
    const apiUrl = new URL(url);
    apiUrl.username = "pilot_api";
    apiUrl.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!;
    const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId: process.env.CLOSURE_E2E_S3_ACCESS_KEY!, secretAccessKey: process.env.CLOSURE_E2E_S3_SECRET_KEY! } });
    let owner: PostgresComputeStore | null = null, child: ChildProcess | null = null, childOutput = "", receiverMode = "DROP_ACK";
    const servers: Server[] = [], receivedKeys: string[] = [], messages: Record<string, unknown>[] = [];
    const listen = async (server: Server) => { servers.push(server); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const a = server.address(); assert.ok(a && typeof a !== "string"); return `http://127.0.0.1:${a.port}`; };
    const { privateKey, publicKey } = await generateKeyPair("RS256"), jwk = { ...await exportJWK(publicKey), kid: `alert-${nonce}`, alg: "RS256", use: "sig" };
    const issuer = (await listen(createServer((_req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] }))))) + '/';
    const tenant = "tenant-alert-test", r = rule();
    r.deliveryDeadlineMs = 30000;
    r.maxAgeMs = 60000;
    const sign = async (roles: string[], serviceId: string, scope = true) => new SignJWT({ tenant_id: tenant, roles, client_id: serviceId, ...(scope ? { alert_rule: r.ruleId } : {}) }).setProtectedHeader({ alg: "RS256", kid: jwk.kid }).setSubject(serviceId).setIssuer(issuer).setAudience("orphic-pilot").setIssuedAt().setExpirationTime("10m").sign(privateKey);
    const manager = await sign(["pilot:alerts-manage", "pilot:observation-retain", "pilot:alerts-read"], "test-manager", false);
    const controller = await sign(["pilot:alerts-run", "pilot:alerts-read", "pilot:alerts-ingest", "pilot:observation-retain", "pilot:observation-read"], r.controllerServiceId);
    const receiver = await sign(["pilot:alerts-ack"], r.receiverServiceId), receiveSecret = randomBytes(32).toString("hex");
    const tokenFile = path.join(dir, "controller.jwt"), receiverTokenFile = path.join(dir, "receiver.token"), ackTokenFile = path.join(dir, "ack.jwt"), feedFile = path.join(dir, "feed.json");
    await writeFile(tokenFile, controller, { mode: 0o600 });
    await writeFile(receiverTokenFile, receiveSecret, { mode: 0o600 });
    await writeFile(ackTokenFile, receiver, { mode: 0o600 });
    const request = (body: unknown, token = manager, requestedTenant = tenant) => new Request("http://127.0.0.1/api/pilot/alerts", { method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": requestedTenant, "content-type": "application/json" }, body: JSON.stringify(body) });
    const stop = async () => {
        if (!child)
            return;
        const current = child;
        child = null;
        if (current.exitCode !== null || current.signalCode !== null)
            return;
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { current.kill("SIGKILL"); reject(Error("Owned alert controller did not stop")); }, 5000);
            current.once("exit", () => { clearTimeout(timer); resolve(); });
            current.kill("SIGTERM");
        });
    };
    const until = async (label: string, predicate: () => Promise<boolean>) => { const end = Date.now() + 15000; while (Date.now() < end) {
        if (await predicate())
            return;
        await delay(50);
    } assert.fail(`Alert rehearsal timed out: ${label}; child ${childOutput}`); };
    try {
        await admin.query(`CREATE DATABASE ${database}`);
        owner = new PostgresComputeStore(url.href);
        await owner.install();
        await owner.setQuota({ tenantId: tenant, maxQueued: 4, maxActive: 2, maxPayloadBytes: 65536 });
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
        Object.assign(process.env, { PILOT_DATABASE_URL: apiUrl.href, PILOT_SERVICE_ID: "pilot-api", PILOT_METRICS_TOKEN: randomBytes(32).toString("hex"), PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-pilot", PILOT_OIDC_JWKS_URL: issuer + "jwks", PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: bucket, PILOT_OBJECT_ACCESS_KEY: process.env.CLOSURE_E2E_S3_ACCESS_KEY!, PILOT_OBJECT_SECRET_KEY: process.env.CLOSURE_E2E_S3_SECRET_KEY!, PILOT_OBJECT_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-local-only", PILOT_RETENTION_DAYS: "1", PILOT_OBJECT_FORCE_PATH_STYLE: "true", PILOT_LOCAL_REHEARSAL: "true" });
        const api = await listen(createServer(async (req, res) => { try {
            const parts: Buffer[] = [];
            let bytes = 0;
            for await (const chunk of req) {
                bytes += chunk.length;
                if (bytes > 16384)
                    throw Error("bound");
                parts.push(chunk);
            }
            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers))
                if (typeof v === "string")
                    headers.set(k, v);
            const input = new Request(`http://127.0.0.1${req.url}`, { method: "POST", headers, body: Buffer.concat(parts) });
            const out = req.url === "/api/pilot/alerts" ? await alertPost(input) : req.url === "/api/pilot/observations" ? await observationPost(input) : new Response(null, { status: 404 });
            res.writeHead(out.status, Object.fromEntries(out.headers)).end(Buffer.from(await out.arrayBuffer()));
        }
        catch {
            res.writeHead(500).end();
        } }));
        const sink = await listen(createServer(async (req, res) => { try {
            const auth = Buffer.from(req.headers.authorization ?? ""), expected = Buffer.from(`Bearer ${receiveSecret}`);
            if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
                res.writeHead(403).end();
                return;
            }
            const parts: Buffer[] = [];
            let n = 0;
            for await (const b of req) {
                n += b.length;
                if (n > 8192)
                    throw Error("bound");
                parts.push(b);
            }
            const body = JSON.parse(Buffer.concat(parts).toString());
            assert.equal(body.tenantId, tenant);
            assert.equal(body.ruleId, r.ruleId);
            assert.equal(body.contract, "pilot.alert-delivery.v1");
            assert.equal(req.headers["idempotency-key"], body.occurrenceId);
            receivedKeys.push(body.occurrenceId);
            messages.push(body);
            if (receiverMode === "ACK") {
                await alertApi({ ...config, tokenFile: ackTokenFile }, { operation: "ack", occurrenceId: body.occurrenceId, attempt: body.attempt, leaseToken: body.leaseToken, messageDigest: body.messageDigest }, new AbortController().signal);
            }
            res.writeHead(202).end();
        }
        catch {
            res.writeHead(500).end();
        } }));
        const config: AlertControllerConfig = { api: api + "/api/pilot/alerts", receiver: sink + "/alerts", tokenFile, receiverTokenFile, tenantId: tenant, ruleId: r.ruleId, pollMs: 1000 };
        assert.equal((await alertPost(request({ operation: "configure", ruleId: r.ruleId, expectedRevision: 0, rule: r }))).status, 200);
        r.enabled = true;
        assert.equal((await alertPost(request({ operation: "configure", ruleId: r.ruleId, expectedRevision: 1, rule: r }))).status, 200);
        assert.equal((await alertPost(request({ operation: "claim", ruleId: r.ruleId }, manager))).status, 403);
        assert.equal((await alertPost(request({ operation: "claim", ruleId: r.ruleId }, controller, "another-tenant"))).status, 403);
        const values = [sample(new Date().toISOString())];
        await writeFile(feedFile, JSON.stringify(values), { mode: 0o600 });
        const launch = () => { child = spawn(process.execPath, ["--import", "tsx", "scripts/run-alert-controller.ts"], { cwd: process.cwd(), env: { ...process.env, PILOT_ALERT_API: config.api, PILOT_ALERT_RECEIVER: config.receiver, PILOT_ALERT_TOKEN_FILE: tokenFile, PILOT_ALERT_RECEIVER_TOKEN_FILE: receiverTokenFile, PILOT_ALERT_RULE_ID: r.ruleId, PILOT_TENANT_ID: tenant, PILOT_ALERT_FEED_FILE: feedFile, PILOT_ALERT_HEALTH_FILE:path.join(dir,"health.json") }, stdio: ["ignore", "pipe", "pipe"] }); child.stdout!.on("data", x => { childOutput += String(x).slice(0, 4096); }); child.stderr!.on("data", x => { childOutput += String(x).slice(0, 4096); }); };
        launch();
        await until("ambiguous delivery", async () => ((await owner!.pool.query("SELECT state FROM scale_runtime.alert_delivery")).rows[0]?.state === "UNKNOWN"));
        await until("supervised loop heartbeat",async()=>{try{return JSON.parse(await readFile(path.join(dir,"health.json"),"utf8")).state==="UNKNOWN"}catch{return false}});
        const healthCheck=()=>spawnSync(process.execPath,["--import","tsx","scripts/run-alert-controller.ts","--health-check"],{cwd:process.cwd(),env:{...process.env,PILOT_ALERT_HEALTH_FILE:path.join(dir,"health.json")},encoding:"utf8"});
        assert.equal(healthCheck().status,0);
        await stop();assert.notEqual(healthCheck().status,0);
        assert.equal(receivedKeys.length, 1);
        receiverMode = "ACK";
        launch();
        await until("restart acknowledgement", async () => ((await owner!.pool.query("SELECT state FROM scale_runtime.alert_delivery")).rows[0]?.state === "ACKNOWLEDGED"));
        await stop();
        assert.equal(receivedKeys.length, 2);
        assert.equal(receivedKeys[0], receivedKeys[1]);
        const lastMessage = messages.at(-1);
        assert.ok(lastMessage);
        const duplicate = await alertApi({ ...config, tokenFile: ackTokenFile }, { operation: "ack", occurrenceId: lastMessage!.occurrenceId, attempt: lastMessage!.attempt, leaseToken: lastMessage!.leaseToken, messageDigest: lastMessage!.messageDigest }, new AbortController().signal);
        assert.equal(duplicate.duplicate, true);
        values.push({ ...sample(new Date().toISOString()), id: "sample-1", sequence: 1, partial: true, value: 0 }, { ...sample(new Date().toISOString()), id: "sample-2", sequence: 2, value: 0 }, { ...sample(new Date().toISOString()), id: "sample-3", sequence: 3, value: 0, conflictsWith: ["other-sensor"] });
        await writeFile(feedFile, JSON.stringify(values));
        launch();
        await until("appended partial and clean samples", async () => ((await owner!.pool.query("SELECT count(*)::int n FROM scale_runtime.alert_occurrence")).rows[0]?.n === 4 && (await owner!.pool.query("SELECT count(*)::int n FROM scale_runtime.alert_delivery WHERE state='ACKNOWLEDGED'")).rows[0]?.n === 3));
        await stop();
        const rows = (await owner.pool.query("SELECT finding FROM scale_runtime.alert_occurrence ORDER BY sequence")).rows;
        assert.deepEqual(rows.map(x => x.finding), ["ALERT", "HELD", "NO_ALERT", "HELD"]);
        const changed = structuredClone(values);
        changed[0]!.value = 99;
        await writeFile(feedFile, JSON.stringify(changed));
        await assert.rejects(collectAlertFeedOnce(config, feedFile, new AbortController().signal), /prefix/);
        assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.alert_occurrence")).rows[0].n, 4);
        assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.audit_log WHERE action='observation.retain'")).rows[0].n >= 5, true);
        console.log(JSON.stringify({ case: "continuous-alert-api", result: "passed", observations: 4, firstDeliveryAttempts: 2, continuousCliRestarts: 2, receiverAckAuthenticated: true, changedFeedPrefixRejected: true, partialNeverCleared: true, conflictNeverCleared: true, physicalActionAuthorized: false }));
    }
    finally {
        await stop();
        for (const server of servers) {
            server.closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
        for (const key of Object.keys(process.env))
            if (!Object.hasOwn(oldEnv, key))
                delete process.env[key];
        Object.assign(process.env, oldEnv);
        let token: string | undefined;
        do {
            const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token })).catch(() => null);
            if (!page)
                break;
            for (const item of page.Contents ?? [])
                await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.Key }));
            token = page.NextContinuationToken;
        } while (token);
        await s3.send(new DeleteBucketCommand({ Bucket: bucket })).catch(e => { if (e?.$metadata?.httpStatusCode !== 404)
            throw e; });
        await assert.rejects(s3.send(new HeadBucketCommand({ Bucket: bucket })), (e: unknown) => Boolean(e && typeof e === "object" && "$metadata" in e && (e.$metadata as {
            httpStatusCode?: number;
        }).httpStatusCode === 404));
        s3.destroy();
        await owner?.close();
        await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await admin.end();
        await rm(dir, { recursive: true, force: true });
        console.log(JSON.stringify({ case: "continuous-alert-cleanup", databaseRemoved: true, bucketRemoved: true, privateDirectoryRemoved: true }));
    }
});
