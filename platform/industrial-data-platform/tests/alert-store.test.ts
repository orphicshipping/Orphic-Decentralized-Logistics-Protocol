import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Pool } from "pg";
import { PostgresComputeStore } from "../src/scaling/postgres";
import { alertDigest } from "../src/pilot/alert-contract";
import { rule, sample } from "./alert-fixtures";
const enabled = process.env.ORPHIC_ALERT_TEST === "true";
test("real alert SQL: source cursor, fenced retry, independently authenticated ACK and bounded actual retention", { skip: !enabled, timeout: 100000 }, async () => {
    const base = process.env.CLOSURE_PG_URL;
    assert.ok(base);
    assert.equal(new URL(base).hostname, "127.0.0.1");
    const database = `orphic_alert_${randomBytes(6).toString("hex")}`, admin = new Pool({ connectionString: base }), url = new URL(base);
    url.pathname = '/' + database;
    const apiUrl = new URL(url);
    apiUrl.username = "pilot_api";
    apiUrl.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD!;
    let owner: PostgresComputeStore | null = null, api: PostgresComputeStore | null = null;
    const tenant = "tenant-alert-test", r = rule(), at = new Date().toISOString(), s = sample(at), ref = { observationId: s.id, observationDigest: alertDigest(s) };
    const control = (op: string, value: Record<string, unknown>, service: string | null = null) => api!.alertControl(tenant, "test-actor", service, op, { ruleId: r.ruleId, ...value });
    try {
        await admin.query(`CREATE DATABASE ${database}`);
        owner = new PostgresComputeStore(url.href);
        await owner.install();
        api = new PostgresComputeStore(apiUrl.href);
        await owner.setQuota({ tenantId: tenant, maxQueued: 4, maxActive: 2, maxPayloadBytes: 65536 });
        for (const malformed of [{ ...r, comparison: null }, { ...r, maxAttempts: null }, { ...r, enabled: null }, { ...r, threshold: "8" }, { ...r, receiverServiceId: r.controllerServiceId }])
            await assert.rejects(control("configure", { expectedRevision: 0, rule: malformed, declaration: ref }));
        await control("configure", { expectedRevision: 0, rule: r, declaration: ref });
        r.enabled = true;
        await control("configure", { expectedRevision: 1, rule: r, declaration: ref });
        assert.equal((await control("configure", { expectedRevision: 1, rule: r, declaration: ref })).duplicate, true);
        assert.equal((await control("ingest", { revision: 2, sample: s, observation: ref })).finding, "ALERT");
        assert.equal((await control("ingest", { revision: 2, sample: s, observation: ref })).duplicate, true);
        await assert.rejects(control("ingest", { revision: 2, sample: { ...s, sequence: 2 }, observation: { ...ref, observationDigest: alertDigest({ ...s, sequence: 2 }) } }));
        assert.equal((await control("status", {})).prefixDigest, alertDigest({ previous: null, sample: s }));
        const first = await control("claim", { leaseToken: "a".repeat(64) }, r.controllerServiceId);
        assert.equal(first.claimed, true);
        const binding = { occurrenceId: first.occurrenceId, attempt: first.attempt, leaseToken: first.leaseToken };
        await assert.rejects(control("ack", { ...binding, messageDigest: first.messageDigest }, r.controllerServiceId));
        assert.equal((await control("outcome", binding, r.controllerServiceId)).state, "UNKNOWN");
        assert.equal((await control("claim", { leaseToken: "b".repeat(64) }, r.controllerServiceId)).claimed, false);
        await delay(130);
        const retry = await control("claim", { leaseToken: "b".repeat(64) }, r.controllerServiceId);
        assert.equal(retry.attempt, 2);
        assert.equal(retry.messageDigest, first.messageDigest);
        await assert.rejects(control("ack", { ...binding, messageDigest: first.messageDigest }, r.receiverServiceId));
        const ack = { occurrenceId: retry.occurrenceId, attempt: retry.attempt, leaseToken: retry.leaseToken, messageDigest: retry.messageDigest };
        await assert.rejects(control("ack", { ...ack, messageDigest: `sha256:${"f".repeat(64)}` }, r.receiverServiceId));
        assert.equal((await control("ack", ack, r.receiverServiceId)).acknowledged, true);
        assert.equal((await control("ack", ack, r.receiverServiceId)).duplicate, true);
        const partial = { ...s, id: "sample-1", sequence: 1, value: 0, partial: true };
        const partialRef = { observationId: partial.id, observationDigest: alertDigest(partial) };
        assert.equal((await control("ingest", { revision: 2, sample: partial, observation: partialRef })).finding, "HELD");
        const clean = { ...s, id: "sample-2", sequence: 2, value: 0 };
        assert.equal((await control("ingest", { revision: 2, sample: clean, observation: { observationId: clean.id, observationDigest: alertDigest(clean) } })).finding, "NO_ALERT");
        const status = await control("status", {});
        assert.equal(status.occurrences, 3);
        assert.equal((status.recent as {
            finding: string;
        }[]).filter(x => x.finding === "ALERT").length, 1);
        for (const role of ["pilot_worker_node", "pilot_publisher", "pilot_reviewer", "pilot_metrics"])
            assert.equal((await owner.pool.query("SELECT has_function_privilege($1,'scale_runtime.api_alert_control_v1(text,text,text,text,jsonb)','EXECUTE') allowed", [role])).rows[0].allowed, false);
        await assert.rejects(api.pool.query("SELECT * FROM scale_runtime.alert_delivery"));
        // An audit failure rolls back the entire occurrence/cursor transition.
        await owner.pool.query("CREATE FUNCTION public.reject_alert_audit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.action='alerts.ingest' THEN RAISE EXCEPTION 'synthetic-audit-failure'; END IF;RETURN NEW;END$$;CREATE TRIGGER reject_alert_audit BEFORE INSERT ON scale_runtime.audit_log FOR EACH ROW EXECUTE FUNCTION public.reject_alert_audit()");
        const later = { ...s, id: "sample-3", sequence: 3 };
        await assert.rejects(control("ingest", { revision: 2, sample: later, observation: { observationId: later.id, observationDigest: alertDigest(later) } }));
        assert.equal((await control("status", {})).nextSequence, 3);
        await owner.pool.query("DROP TRIGGER reject_alert_audit ON scale_runtime.audit_log;DROP FUNCTION public.reject_alert_audit()");
        // A vanished dispatcher leaves an ambiguous lease; recovery must not infer delivery.
        const lost = await control("claim", { leaseToken: "c".repeat(64) }, r.controllerServiceId);
        assert.equal(lost.claimed, true);
        await delay(5050);
        const recovered = await control("claim", { leaseToken: "d".repeat(64) }, r.controllerServiceId);
        assert.equal(recovered.recoveredAmbiguousAttempt, true);
        assert.equal((await owner.pool.query("SELECT state FROM scale_runtime.alert_delivery WHERE occurrence_id=$1", [lost.occurrenceId])).rows[0].state, "UNKNOWN");
        // A late, correctly signed receiver cannot turn an expired delivery into an ACK.
        const lateRule = { ...r, ruleId: "late-alert", deliveryDeadlineMs: 1000, enabled: false };
        await control("configure", { ruleId: lateRule.ruleId, expectedRevision: 0, rule: lateRule, declaration: ref });
        lateRule.enabled = true;
        await control("configure", { ruleId: lateRule.ruleId, expectedRevision: 1, rule: lateRule, declaration: ref });
        const lateSample = { ...sample(new Date().toISOString()), id: "late-sample" };
        await control("ingest", { ruleId: lateRule.ruleId, revision: 2, sample: lateSample, observation: { observationId: lateSample.id, observationDigest: alertDigest(lateSample) } });
        const late = await control("claim", { ruleId: lateRule.ruleId, leaseToken: "e".repeat(64) }, r.controllerServiceId);
        assert.equal(late.claimed, true);
        await delay(1050);
        await assert.rejects(control("ack", { ruleId: lateRule.ruleId, occurrenceId: late.occurrenceId, attempt: late.attempt, leaseToken: late.leaseToken, messageDigest: late.messageDigest }, r.receiverServiceId));
        assert.equal((await control("claim", { ruleId: lateRule.ruleId, leaseToken: "f".repeat(64) }, r.controllerServiceId)).claimed, false);
        assert.equal((await owner.pool.query("SELECT state FROM scale_runtime.alert_delivery WHERE occurrence_id=$1", [late.occurrenceId])).rows[0].state, "EXPIRED");
        assert.equal((await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.alert_delivery_event WHERE occurrence_id=$1 AND kind='EXPIRED'", [late.occurrenceId])).rows[0].n, 1);
        const exhaustedRule = { ...r, ruleId: "exhausted-alert", maxAttempts: 1, enabled: false };
        await control("configure", { ruleId: exhaustedRule.ruleId, expectedRevision: 0, rule: exhaustedRule, declaration: ref });
        exhaustedRule.enabled = true;
        await control("configure", { ruleId: exhaustedRule.ruleId, expectedRevision: 1, rule: exhaustedRule, declaration: ref });
        const exhaustedSample = { ...sample(new Date().toISOString()), id: "exhausted-sample" };
        await control("ingest", { ruleId: exhaustedRule.ruleId, revision: 2, sample: exhaustedSample, observation: { observationId: exhaustedSample.id, observationDigest: alertDigest(exhaustedSample) } });
        const exhausted = await control("claim", { ruleId: exhaustedRule.ruleId, leaseToken: "1".repeat(64) }, r.controllerServiceId);
        await control("outcome", { ruleId: exhaustedRule.ruleId, occurrenceId: exhausted.occurrenceId, attempt: exhausted.attempt, leaseToken: exhausted.leaseToken }, r.controllerServiceId);
        await delay(130);
        assert.equal((await control("claim", { ruleId: exhaustedRule.ruleId, leaseToken: "2".repeat(64) }, r.controllerServiceId)).exhausted, true);
        assert.equal((await owner.pool.query("SELECT state FROM scale_runtime.alert_delivery WHERE occurrence_id=$1", [exhausted.occurrenceId])).rows[0].state, "EXHAUSTED");
        const audit = (await owner.pool.query("SELECT count(*)::int n FROM scale_runtime.audit_log WHERE action='alerts.claim'")).rows[0].n;
        assert.ok(audit >= 6);
        // Actual time, never SQL timestamp backdating. Retain latest cursor/tombstone.
        const oldest = (await owner.pool.query("SELECT max(retain_until) at FROM scale_runtime.alert_occurrence")).rows[0].at as Date;
        const waitMs = Math.max(0, +oldest - Date.now()) + 100;
        console.log(JSON.stringify({ case: "alert-real-retention-wait", waitMs, timestampsModified: false }));
        await delay(waitMs);
        const pruned = await control("prune", {});
        assert.equal(pruned.removedOccurrences, 2);
        assert.equal((await control("status", {})).nextSequence, 3);
        await assert.rejects(control("ingest", { revision: 2, sample: s, observation: ref }), "Deleted old source sequence cannot become a new alert");
        console.log(JSON.stringify({ case: "alert-durable-store", result: "passed", actualRetention: true, physicalActionAuthorized: false }));
    }
    finally {
        await api?.close();
        await owner?.close();
        await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [database])).rowCount, 0);
        await admin.end();
    }
});
