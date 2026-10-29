import assert from "node:assert/strict";
import type { ProductFixture } from "../../platform/industrial-data-platform/tests/product-test-fixture";
import { POST } from "../../platform/industrial-data-platform/src/app/api/pilot/alerts/route";

// Runtime records come from the compiled authenticated API and are checked below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wire = any;
export async function rehearseBrowserAlerts(fixture: ProductFixture, stage: (target: string, body: unknown, confirm?: boolean, status?: number) => Promise<Wire>) {
  const tenant = "tenant-a", rule = { contract: "pilot.alert-rule.v1", ruleId: "acceptance-temperature", sourceId: "acceptance-logger",
    metric: "temperature", unit: "Celsius", comparison: "ABOVE", threshold: 8, maxAgeMs: 60_000,
    deliveryDeadlineMs: 60_000, maxAttempts: 3, backoffMs: 100, retentionMs: 60_000,
    controllerServiceId: "acceptance-alert-controller", receiverServiceId: "acceptance-alert-receiver", enabled: false };
  const first = await stage("alerts", { operation: "configure", ruleId: rule.ruleId, expectedRevision: 0, rule }, true, 200);
  assert.equal(first.revision, 1);
  rule.enabled = true;
  const enabled = await stage("alerts", { operation: "configure", ruleId: rule.ruleId, expectedRevision: 1, rule }, true, 200);
  assert.equal(enabled.revision, 2);
  const controller = await fixture.sign("acceptance-alert-controller", ["pilot:alerts-run", "pilot:alerts-ingest", "pilot:observation-read"], tenant, { client_id: rule.controllerServiceId, alert_rule: rule.ruleId });
  const receiver = await fixture.sign("acceptance-alert-receiver", ["pilot:alerts-ack"], tenant, { client_id: rule.receiverServiceId, alert_rule: rule.ruleId });
  const foreign = await fixture.sign("foreign-alert-receiver", ["pilot:alerts-ack"], "tenant-b", { client_id: rule.receiverServiceId, alert_rule: rule.ruleId });
  async function call(token: string, body: Record<string, unknown>, status = 200) {
    const response = await fixture.invoke(POST, new Request("http://local.test/api/pilot/alerts", { method: "POST",
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "content-type": "application/json" }, body: JSON.stringify({ ruleId: rule.ruleId, ...body }) }));
    const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result)); return result;
  }
  const at = new Date().toISOString(), sample = { contract: "pilot.telemetry-sample.v1", id: "acceptance-alert-sample", tenantId: tenant,
    sourceId: rule.sourceId, sequence: 0, metric: rule.metric, unit: rule.unit, value: 9, observedAt: at, receivedAt: at, partial: false, conflictsWith: [] };
  const saved = await stage("observation", { observation: sample });
  const observation = { observationId: saved.observationId, observationDigest: saved.observationDigest };
  const intake = await call(controller, { operation: "ingest", revision: 2, observation }); assert.equal(intake.finding, "ALERT");
  assert.equal((await call(controller, { operation: "ingest", revision: 2, observation })).duplicate, true);
  const lease = await call(controller, { operation: "claim" }); assert.equal(lease.claimed, true);
  const binding = { occurrenceId: lease.occurrenceId, attempt: lease.attempt, leaseToken: lease.leaseToken, messageDigest: lease.messageDigest };
  await call(controller, { operation: "ack", ...binding }, 403);
  await call(foreign, { operation: "ack", ...binding }, 403);
  await call(receiver, { operation: "ack", ...binding, messageDigest: `sha256:${"f".repeat(64)}` }, 409);
  assert.equal((await call(receiver, { operation: "ack", ...binding })).acknowledged, true);
  assert.equal((await call(receiver, { operation: "ack", ...binding })).duplicate, true);
  const partial = await stage("observation", { observation: { ...sample, id: "acceptance-partial-alert", sequence: 1, value: 0, partial: true } });
  assert.equal((await call(controller, { operation: "ingest", revision: 2, observation: { observationId: partial.observationId, observationDigest: partial.observationDigest } })).finding, "HELD");
  const heldLease = await call(controller, { operation: "claim" }); assert.equal(heldLease.claimed, true); assert.equal(heldLease.finding, "HELD");
  assert.notEqual(heldLease.occurrenceId, lease.occurrenceId);
  assert.equal((await call(receiver, { operation: "ack", occurrenceId: heldLease.occurrenceId, attempt: heldLease.attempt, leaseToken: heldLease.leaseToken, messageDigest: heldLease.messageDigest })).acknowledged, true);
  const status = await stage("alerts", { operation: "status", ruleId: rule.ruleId }, true, 200);
  assert.equal(status.nextSequence, 2); assert.equal(status.occurrences, 2);
  const rows = (await fixture.owner.pool.query("SELECT state FROM scale_runtime.alert_delivery WHERE tenant_id=$1 AND occurrence_id=$2", [tenant, lease.occurrenceId])).rows;
  assert.deepEqual(rows, [{ state: "ACKNOWLEDGED" }]);
  assert.equal((await fixture.owner.pool.query("SELECT count(*)::int n FROM scale_runtime.alert_delivery WHERE tenant_id=$1 AND state IN ('PENDING','LEASED','UNKNOWN')", [tenant])).rows[0].n, 0);
  return { ruleId: rule.ruleId, revisions: 2, retainedSamples: 2, duplicateIngestDeduplicated: true,
    independentAckVerified: true, acknowledgedDeliveries: 2, pendingDeliveries: 0, forgedAndForeignAcksRefused: true, partialHeld: true, cursor: 2, physicalActionAuthorized: false };
}
