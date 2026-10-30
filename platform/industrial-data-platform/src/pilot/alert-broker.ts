import { randomBytes } from "node:crypto";
import { FoundationError } from "../foundation/canonical";
import { exact, identity } from "../logistics/economic-contract";
import { PostgresComputeStore } from "../scaling/postgres";
import type { PilotPrincipal } from "./auth";
import type { PilotConfig } from "./config";
import { alertDigest, alertInteger, validateAlertRule, validateTelemetrySample } from "./alert-contract";
import { acquisitionReference } from "./acquisition-control";
import { MAX_RETAINED_OBSERVATION_BYTES, validateRetainedObservationEnvelope } from "./governed-compute";
import { retainPilotObservation } from "./governed-write";
import { PilotObjectStore } from "./object-store";
const roles: Record<string, string[]> = { configure: ["pilot:alerts-manage", "pilot:observation-retain"], ingest: ["pilot:alerts-ingest", "pilot:observation-read"], claim: ["pilot:alerts-run"], outcome: ["pilot:alerts-run"], ack: ["pilot:alerts-ack"], status: ["pilot:alerts-read"], prune: ["pilot:alerts-manage"] };
export async function alertBroker(config: PilotConfig, principal: PilotPrincipal, raw: Record<string, unknown>) {
    const operation = raw.operation, ruleId = identity(raw.ruleId);
    if (typeof operation !== "string" || !Object.hasOwn(roles, operation))
        throw new FoundationError("alert-input", "Unknown alert operation.");
    if (roles[operation]!.some(role => !principal.roles.includes(role)))
        throw new FoundationError("forbidden", "The verified identity lacks an alert role.", 403);
    if (["claim", "outcome", "ack"].includes(operation) && (principal.alertRuleId !== ruleId || !principal.serviceId))
        throw new FoundationError("forbidden", "Alert services require an exact verified rule scope.", 403);
    if (principal.alertRuleId !== undefined && principal.alertRuleId !== ruleId)
        throw new FoundationError("forbidden", "Rule scope differs from the verified identity.", 403);
    const store = new PostgresComputeStore(config.databaseUrl);
    try {
        if (operation === "configure") {
            exact(raw, ["operation", "ruleId", "expectedRevision", "rule"]);
            const rule = validateAlertRule(raw.rule), expectedRevision = alertInteger(raw.expectedRevision, 0, 999999);
            if (rule.ruleId !== ruleId)
                throw new FoundationError("alert-input", "Rule identity differs.");
            const retained = await retainPilotObservation(config, principal, { observation: { id: `alert-rule-${alertDigest(rule).slice(7)}`, tenantId: principal.tenantId, contract: "pilot.alert-rule-declaration.v1", rule, authoritative: false } });
            return await store.alertControl(principal.tenantId, principal.subject, principal.serviceId, operation, { ruleId, rule, expectedRevision, declaration: { observationId: retained.observationId, observationDigest: retained.observationDigest } });
        }
        if (operation === "ingest") {
            exact(raw, ["operation", "ruleId", "revision", "observation"]);
            const revision = alertInteger(raw.revision, 1, 999999), reference = acquisitionReference(raw.observation), objects = new PilotObjectStore(config.objectStore);
            const retained = validateRetainedObservationEnvelope(await objects.getJson(principal.tenantId, reference.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES), principal.tenantId, reference);
            await store.recordReadReceipt({ tenantId: principal.tenantId, subject: principal.subject, surface: "api", purpose: "observation-inspection", resource: `observations/${retained.observationId}/${retained.observationDigest.slice(7)}`, decision: "ALLOWED", resultDigest: retained.observationDigest.slice(7), resultCount: 1 });
            const sample = validateTelemetrySample(retained.observation);
            return await store.alertControl(principal.tenantId, principal.subject, principal.serviceId, operation, { ruleId, revision, observation: { observationId: reference.observationId, observationDigest: reference.observationDigest }, sample });
        }
        if (operation === "claim") {
            exact(raw, ["operation", "ruleId"]);
            return await store.alertControl(principal.tenantId, principal.subject, principal.serviceId, operation, { ruleId, leaseToken: randomBytes(32).toString("hex") });
        }
        if (operation === "outcome" || operation === "ack") {
            exact(raw, ["operation", "ruleId", "occurrenceId", "attempt", "leaseToken", ...(operation === "ack" ? ["messageDigest"] : [])]);
            const occurrenceId = identity(raw.occurrenceId), attempt = alertInteger(raw.attempt, 1, 8);
            if (typeof raw.leaseToken !== "string" || !/^\w{64}$/.test(raw.leaseToken) || !/^[a-f0-9]{64}$/.test(raw.leaseToken))
                throw new FoundationError("alert-input", "Exact delivery fence required.");
            if (operation === "ack" && (typeof raw.messageDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(raw.messageDigest)))
                throw new FoundationError("alert-input", "Exact message digest required.");
            return await store.alertControl(principal.tenantId, principal.subject, principal.serviceId, operation, { ruleId, occurrenceId, attempt, leaseToken: raw.leaseToken, ...(operation === "ack" ? { messageDigest: raw.messageDigest } : {}) });
        }
        exact(raw, ["operation", "ruleId"]);
        return await store.alertControl(principal.tenantId, principal.subject, principal.serviceId, operation, { ruleId });
    }
    finally {
        await store.close();
    }
}
